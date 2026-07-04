import { Router } from 'express';
import { register, login, refresh } from '../controllers/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

// Apply rate limiter to auth requests as well
router.post('/register', rateLimiter, register);
router.post('/login', rateLimiter, login);
router.post('/refresh', rateLimiter, refresh);

export default router;
