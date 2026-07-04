import { Router } from 'express';
import { createOrganization, listOrganizations } from '../controllers/orgs';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.post('/', createOrganization);
router.get('/', listOrganizations);

export default router;
