import { Router } from 'express';
import { listWorkers } from '../controllers/workers';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.get('/', listWorkers);

export default router;
