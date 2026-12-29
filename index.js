import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import User from './models/user.js';
import productRouter from './routes/productRouter.js';
import userRouter from './routes/userRouter.js';
import orderRouter from './routes/orderRoute.js';
import reviewRouter from './routes/reviewRouter.js';
import uploadRouter from './routes/uploadRouter.js';
import bannerRouter from './routes/bannerRouter.js';
import chatRouter from './routes/chatRouter.js';
import adminRouter from './routes/adminRouter.js';
import cookieParser from 'cookie-parser';

const app = express();

app.set("trust proxy", 1);

// 1. Helmet - Security Headers
app.use(helmet());

// 2. Data Parsing
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

// 3. CORS - Frontend Access
const envOrigins = (process.env.FRONTEND_URL || '')
    .split(',')
    .map(url => url.trim().replace(/\/+$/, ''))
    .filter(Boolean);

const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    ...envOrigins,
];

app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        console.log('CORS blocked origin:', origin);
        return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true
}));

// Health Check (before rate limiter, JWT middleware, and /api routes)
const DB_STATES = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
};

app.get("/health", (req, res) => {
    res.set("Cache-Control", "no-store");
    const dbState = DB_STATES[mongoose.connection.readyState] || "unknown";

    res.status(200).json({
        ok: true,
        db: dbState,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
    });
});

// 4. Rate Limiting - DDoS Protection
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: {
        error: "Too many requests from this IP, please try again after 15 minutes"
    },
    standardHeaders: true,
    legacyHeaders: false,
});
app.use('/api', limiter);

// 5. JWT Token Authentication Middleware
app.use(async (req, res, next) => {
    const tokenString = req.header("Authorization");

    if (tokenString != null) {
        const token = tokenString.replace(/^Bearer\s+/i, "").trim();

        try {
            const jwtSecret = process.env.JWT_SECRET || process.env.JWT_KEY;
            if (!jwtSecret) {
                console.error("JWT secret is missing in .env");
                return res.status(500).json({ message: "Server config error" });
            }

            const decoded = jwt.verify(token, jwtSecret);
            let userDoc = null;

            if (decoded.id || decoded.userId) {
                userDoc = await User.findById(decoded.id || decoded.userId);
            } else if (decoded.email) {
                userDoc = await User.findOne({ email: decoded.email });
            }

            if (userDoc) {
                req.user = {
                    ...decoded,
                    ...userDoc.toObject()
                };
            } else {
                req.user = decoded;
            }

        } catch (err) {
            console.log("Token verification failed:", err.name, err.message);
        }
    }
    next();
});

// 6. Require Auth Middleware
const requireAuth = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({
            message: "Authentication required. Please login first."
        });
    }
    next();
};

const requireAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== "admin") {
        return res.status(403).json({ message: "Admin access required." });
    }
    next();
};

// 7. API Routes
app.use("/api/products", productRouter);
app.use("/api/users", userRouter);
app.use("/api/banner", bannerRouter);
app.use("/api/chat", chatRouter);
app.use("/api/admin", requireAuth, requireAdmin, adminRouter); // Admin routes (Protected)

// Protected Routes
app.use("/api/orders", requireAuth, orderRouter);
app.use("/api/reviews", reviewRouter);
app.use("/api/upload", requireAuth, uploadRouter);

// 8. Connect MongoDB First, Then Start Server
const PORT = process.env.PORT || 3000;

async function startServer() {
    if (!process.env.MONGODB_URL) {
        console.error("MONGODB_URL is missing in environment variables");
        process.exit(1);
    }

    try {
        await mongoose.connect(process.env.MONGODB_URL);
        console.log("Connected to MongoDB");

        app.listen(PORT, () => {
            console.log(`Server is running securely on port ${PORT}`);
        });
    } catch (err) {
        console.error("MongoDB connection failed:", err.message);
        process.exit(1);
    }
}

startServer();