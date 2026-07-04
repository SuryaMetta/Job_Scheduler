import { Router } from 'express';
import { getJob, listJobs, getJobLogs, retryJob, cancelJob } from '../controllers/jobs';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.get('/', listJobs);
router.get('/:id', getJob);
router.get('/:id/logs', getJobLogs);
router.post('/:id/retry', retryJob);
router.post('/:id/cancel', cancelJob);

export default router;
