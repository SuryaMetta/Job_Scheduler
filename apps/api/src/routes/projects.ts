import { Router } from 'express';
import { createProject, listProjects, listProjectMembers, addProjectMember } from '../controllers/projects';
import { requireAuth, requireRole } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';

const router = Router();

router.use(requireAuth);
router.use(rateLimiter);

router.post('/', createProject);
router.get('/', listProjects);

// RBAC checks: only ADMIN or MEMBER can list members, but only ADMIN can add members
router.get('/:id/members', requireRole('id', ['ADMIN', 'MEMBER']), listProjectMembers);
router.post('/:id/members', requireRole('id', ['ADMIN']), addProjectMember);

export default router;
