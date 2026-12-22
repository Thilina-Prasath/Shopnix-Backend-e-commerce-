import express from 'express';
import {
    handleChat,
    verifyBotKey,
    getOrderStatusForBot,
    getProductInfoForBot,
    filterProductsByPriceForBot,
} from '../controllers/chatController.js';

const chatRouter = express.Router();

// Frontend -> Backend -> Rasa
chatRouter.post('/', handleChat);

// Internal endpoints for Rasa Action Server (actions.py)
chatRouter.get('/bot/order', verifyBotKey, getOrderStatusForBot);
chatRouter.get('/bot/product', verifyBotKey, getProductInfoForBot);
chatRouter.get('/bot/products/filter', verifyBotKey, filterProductsByPriceForBot);

export default chatRouter;