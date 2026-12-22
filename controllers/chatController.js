import crypto from 'crypto';
import mongoose from 'mongoose';

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ensureDbConnected = (res) => {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
        res.status(503).json({ error: 'Database is not connected yet' });
        return false;
    }
    return true;
};

// Internal API Key check for requests coming from shopnix-bot/actions/actions.py
export const verifyBotKey = (req, res, next) => {
    const expectedKey = process.env.BOT_API_KEY;
    if (!expectedKey) {
        console.error('BOT_API_KEY is missing in backend environment variables');
        return res.status(500).json({ error: 'Bot API key is not configured' });
    }

    const providedKey = String(req.header('x-bot-api-key') || '');
    const expectedBuf = Buffer.from(expectedKey, 'utf8');
    const providedBuf = Buffer.from(providedKey, 'utf8');

    if (
        expectedBuf.length !== providedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
        return res.status(401).json({ error: 'Unauthorized bot request' });
    }

    next();
};

// POST /api/chat — Frontend -> Backend -> Rasa
export const handleChat = async (req, res) => {
    try {
        const { sender, message } = req.body;

        if (!message || !String(message).trim()) {
            return res.status(400).json({ error: 'Message is required' });
        }

        // Windows Node.js fetch එක IPv6 (::1) වලට යන එක වළක්වන්න 127.0.0.1 පාවිච්චි කරලා තියෙනවා
        const rasaBaseUrl = (process.env.RASA_URL || 'http://127.0.0.1:5005').replace(/\/+$/, '');
        const senderId = String(sender || req.user?._id || 'guest');

        const rasaRes = await fetch(`${rasaBaseUrl}/webhooks/rest/webhook`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'ngrok-skip-browser-warning': '1',
            },
            body: JSON.stringify({
                sender: senderId,
                message: String(message).trim(),
            }),
            signal: AbortSignal.timeout(30000),
        });

        if (!rasaRes.ok) {
            const errText = await rasaRes.text();
            console.error('Rasa server error:', rasaRes.status, errText);
            return res.status(502).json({ error: 'Chatbot server error' });
        }

        const botReplies = await rasaRes.json();
        return res.status(200).json(Array.isArray(botReplies) ? botReplies : []);
    } catch (error) {
        console.error('Chat controller error:', error.message);
        return res.status(500).json({
            error: 'Failed to reach chatbot server',
        });
    }
};

// GET /api/chat/bot/order?orderId=CBC00002
export const getOrderStatusForBot = async (req, res) => {
    if (!ensureDbConnected(res)) return;

    const orderId = String(req.query.orderId || '').trim();
    if (!orderId) {
        return res.status(400).json({ error: 'orderId is required' });
    }

    try {
        const order = await mongoose.connection.db.collection('orders').findOne({
            orderId: { $regex: `^${escapeRegex(orderId)}$`, $options: 'i' },
        });

        if (!order) {
            return res.status(404).json({ found: false });
        }

        return res.status(200).json({
            found: true,
            orderId: order.orderId || orderId,
            status: order.orderStatus || order.status || 'Processing',
        });
    } catch (error) {
        console.error('Bot order lookup error:', error.message);
        return res.status(500).json({ error: 'Database query failed' });
    }
};

// GET /api/chat/bot/product?name=Nike%20Motiva%202
export const getProductInfoForBot = async (req, res) => {
    if (!ensureDbConnected(res)) return;

    const name = String(req.query.name || '').trim();
    if (!name) {
        return res.status(400).json({ error: 'Product name is required' });
    }

    try {
        const product = await mongoose.connection.db.collection('products').findOne({
            name: { $regex: escapeRegex(name), $options: 'i' },
        });

        if (!product) {
            return res.status(404).json({ found: false });
        }

        return res.status(200).json({
            found: true,
            product: {
                name: product.name || name,
                price: product.price ?? null,
                colors: Array.isArray(product.colors) ? product.colors : [],
            },
        });
    } catch (error) {
        console.error('Bot product lookup error:', error.message);
        return res.status(500).json({ error: 'Database query failed' });
    }
};

// GET /api/chat/bot/products/filter?op=gt&amount=20000&limit=10
export const filterProductsByPriceForBot = async (req, res) => {
    if (!ensureDbConnected(res)) return;

    const rawOp = String(req.query.op || 'lte').toLowerCase();
    const opMap = { gt: '$gt', lt: '$lt', lte: '$lte' };
    const mongoOp = opMap[rawOp];

    if (!mongoOp) {
        return res.status(400).json({ error: 'Invalid op. Use gt, lt, or lte.' });
    }

    const rawAmount = String(req.query.amount ?? '').trim();
    const amount = Number(rawAmount);
    if (!rawAmount || !Number.isFinite(amount) || amount < 0) {
        return res.status(400).json({ error: 'Valid non-negative amount is required' });
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 25);

    try {
        const pipeline = [
            {
                $addFields: {
                    _numericPrice: {
                        $convert: {
                            input: '$price',
                            to: 'double',
                            onError: null,
                            onNull: null,
                        },
                    },
                },
            },
            { $match: { _numericPrice: { $ne: null, [mongoOp]: amount } } },
            { $sort: { _numericPrice: 1 } },
            { $limit: limit },
            { $project: { _id: 0, name: 1, price: '$_numericPrice' } },
        ];

        const products = await mongoose.connection.db
            .collection('products')
            .aggregate(pipeline)
            .toArray();

        return res.status(200).json({ products });
    } catch (error) {
        console.error('Bot price filter error:', error.message);
        return res.status(500).json({ error: 'Database query failed' });
    }
};