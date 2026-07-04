import { Router } from 'express';
import { listDLQ, requeueDLQEntry } from '../controllers/jobs';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.get('/', listDLQ);
router.post('/:id/requeue', requeueDLQEntry);

export default router;
