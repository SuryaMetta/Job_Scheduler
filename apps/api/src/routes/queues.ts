import { Router } from 'express';
import { createQueue, listQueues, getQueue, patchQueue } from '../controllers/queues';
import { createJob } from '../controllers/jobs';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.post('/', createQueue);
router.get('/', listQueues);
router.get('/:id', getQueue);
router.patch('/:id', patchQueue);

// Job creation under a specific queue
router.post('/:id/jobs', createJob);

export default router;
