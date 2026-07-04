import swaggerUi from 'swagger-ui-express';
import { Router } from 'express';

const spec = {
  openapi: '3.0.0',
  info: {
    version: '1.0.0',
    title: 'Job Scheduler API Documentation',
    description: 'Distributed Job Scheduling API',
  },
  servers: [{ url: 'http://localhost:3000', description: 'Local Development Server' }],
  paths: {
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a new user',
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 6 }, name: { type: 'string' } }, required: ['email', 'password'] } } } },
        responses: { '201': { description: 'User created' }, '400': { description: 'Validation error' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Login and receive JWT tokens',
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { email: { type: 'string' }, password: { type: 'string' } }, required: ['email', 'password'] } } } },
        responses: { '200': { description: 'Returns accessToken, refreshToken, user' }, '401': { description: 'Invalid credentials' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Refresh access token',
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { refreshToken: { type: 'string' } }, required: ['refreshToken'] } } } },
        responses: { '200': { description: 'New token pair' }, '401': { description: 'Invalid refresh token' } },
      },
    },
    '/organizations': {
      post: { tags: ['Organizations'], summary: 'Create organization', responses: { '201': { description: 'Organization created' } } },
      get: { tags: ['Organizations'], summary: 'List organizations', responses: { '200': { description: 'Paginated organizations list' } } },
    },
    '/projects': {
      post: { tags: ['Projects'], summary: 'Create project', responses: { '201': { description: 'Project created' } } },
      get: { tags: ['Projects'], summary: 'List user projects', responses: { '200': { description: 'Paginated projects list' } } },
    },
    '/projects/{id}/members': {
      get: { tags: ['Projects'], summary: 'List project members', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Members list' } } },
      post: { tags: ['Projects'], summary: 'Add member (admin only)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { email: { type: 'string' }, role: { type: 'string', enum: ['ADMIN', 'MEMBER'] } } } } } }, responses: { '201': { description: 'Member added' }, '403': { description: 'Forbidden' } } },
    },
    '/queues': {
      post: { tags: ['Queues'], summary: 'Create queue', responses: { '201': { description: 'Queue created' } } },
      get: { tags: ['Queues'], summary: 'List queues', parameters: [{ name: 'projectId', in: 'query', schema: { type: 'string' } }], responses: { '200': { description: 'Paginated queues list' } } },
    },
    '/queues/{id}': {
      get: { tags: ['Queues'], summary: 'Get queue detail', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Queue detail' } } },
      patch: { tags: ['Queues'], summary: 'Update queue settings (admin only)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { isPaused: { type: 'boolean' }, concurrencyLimit: { type: 'integer' }, retryPolicy: { type: 'object', properties: { strategy: { type: 'string', enum: ['FIXED', 'LINEAR', 'EXPONENTIAL'] }, baseDelayMs: { type: 'integer' }, maxAttempts: { type: 'integer' }, maxDelayMs: { type: 'integer' } } } } } } } }, responses: { '200': { description: 'Queue updated' }, '403': { description: 'Admin only' } } },
    },
    '/queues/{id}/jobs': {
      post: { tags: ['Jobs'], summary: 'Create job(s) in queue', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '201': { description: 'Job(s) created' } } },
    },
    '/jobs': {
      get: { tags: ['Jobs'], summary: 'List jobs with filters', parameters: [
        { name: 'status', in: 'query', schema: { type: 'string' } },
        { name: 'queueId', in: 'query', schema: { type: 'string' } },
        { name: 'type', in: 'query', schema: { type: 'string' } },
        { name: 'dateFrom', in: 'query', schema: { type: 'string', format: 'date-time' } },
        { name: 'dateTo', in: 'query', schema: { type: 'string', format: 'date-time' } },
        { name: 'cursor', in: 'query', schema: { type: 'string' } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ], responses: { '200': { description: 'Paginated jobs list' } } },
    },
    '/jobs/{id}': {
      get: { tags: ['Jobs'], summary: 'Get job detail', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Job detail' } } },
    },
    '/jobs/{id}/logs': {
      get: { tags: ['Jobs'], summary: 'Get job logs', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Job logs' } } },
    },
    '/jobs/{id}/retry': {
      post: { tags: ['Jobs'], summary: 'Retry a failed/dead-letter job', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Job requeued' } } },
    },
    '/jobs/{id}/cancel': {
      post: { tags: ['Jobs'], summary: 'Cancel a queued job', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Job cancelled' } } },
    },
    '/workers': {
      get: { tags: ['Workers'], summary: 'List workers', responses: { '200': { description: 'Workers list with latest heartbeat' } } },
    },
    '/dlq': {
      get: { tags: ['DLQ'], summary: 'List dead letter entries', responses: { '200': { description: 'Paginated DLQ entries' } } },
    },
    '/dlq/{id}/requeue': {
      post: { tags: ['DLQ'], summary: 'Requeue a DLQ entry back to QUEUED', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Entry requeued' } } },
    },
    '/metrics': {
      get: { tags: ['Metrics'], summary: 'Get system metrics', parameters: [{ name: 'projectId', in: 'query', schema: { type: 'string' } }], responses: { '200': { description: 'Metrics: success rate, queue depths, time-series throughput' } } },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  security: [{ bearerAuth: [] }],
};

const router = Router();

router.use('/', swaggerUi.serve);
router.get('/', (req, res, next) => {
  try {
    res.send(swaggerUi.generateHTML(spec as any));
  } catch (error) {
    next(error);
  }
});

router.get('/json', (req, res) => {
  res.json(spec);
});

export default router;
