import { Router } from 'express';
import { getMetrics } from '../controllers/metrics';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.get('/', getMetrics);

export default router;
