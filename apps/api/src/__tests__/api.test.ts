import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { execSync } from 'child_process';
import request from 'supertest';
import { redis } from '../services/redis';
import path from 'path';

describe('API Tests', () => {
  let container: StartedTestContainer;
  let dbUrl: string;
  let app: any;

  beforeAll(async () => {
    // Start Postgres test container
    container = await new GenericContainer('postgres:15-alpine')
      .withExposedPorts(5432)
      .withEnvironment({
        POSTGRES_USER: 'postgres',
        POSTGRES_PASSWORD: 'password',
        POSTGRES_DB: 'jobsdb_test',
      })
      .start();

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    dbUrl = `postgresql://postgres:password@${host}:${port}/jobsdb_test?schema=public`;

    // Set DB_URL for the app to connect to before importing it
    process.env.DB_URL = dbUrl;
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'test-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

    const schemaPath = path.resolve(__dirname, '../../../../packages/shared/prisma/schema.prisma');

    // Push migrations using exact prisma version
    execSync(`npx prisma@5.14.0 db push --schema=${schemaPath}`, {
      env: { ...process.env, DB_URL: dbUrl },
      stdio: 'inherit',
    });

    // Import app now that DB_URL is set
    const index = require('../index');
    app = index.app;
  }, 90000);

  afterAll(async () => {
    if (container) {
      await container.stop();
    }
  });

  describe('Auth and RBAC Flows', () => {
    let user1Token = '';
    let user2Token = '';
    let orgId = '';
    let projectId = '';

    it('registers user 1 and user 2 successfully', async () => {
      const res1 = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'admin@example.com',
          password: 'password123',
          name: 'Admin User',
        });
      expect(res1.status).toBe(201);
      expect(res1.body).toHaveProperty('user');

      const res2 = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'member@example.com',
          password: 'password123',
          name: 'Member User',
        });
      expect(res2.status).toBe(201);
    });

    it('logs in user 1 and user 2 and returns tokens', async () => {
      const res1 = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'admin@example.com',
          password: 'password123',
        });
      expect(res1.status).toBe(200);
      expect(res1.body).toHaveProperty('accessToken');
      user1Token = res1.body.accessToken;

      const res2 = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'member@example.com',
          password: 'password123',
        });
      expect(res2.status).toBe(200);
      user2Token = res2.body.accessToken;
    });

    it('creates an organization', async () => {
      const res = await request(app)
        .post('/api/orgs')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ name: 'Test Org' });
      expect(res.status).toBe(201);
      orgId = res.body.id;
    });

    it('creates a project where user 1 is ADMIN', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ name: 'Test Project', orgId });
      expect(res.status).toBe(201);
      projectId = res.body.id;
    });

    it('allows ADMIN to add user 2 as MEMBER to the project', async () => {
      const res = await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          email: 'member@example.com',
          role: 'MEMBER',
        });
      expect(res.status).toBe(201);
    });

    it('denies user 2 (MEMBER) from adding new members (enforces RBAC 403)', async () => {
      const res = await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          email: 'another@example.com',
          role: 'MEMBER',
        });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('Structured Error Responses', () => {
    it('returns 400 with structured validation errors', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ email: 'bad-email' }); // missing password, bad email
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty('error');
      expect(res.body.error).toHaveProperty('code');
      expect(res.body.error).toHaveProperty('message');
    });
  });

  describe('Rate Limiter', () => {
    it('triggers a 429 when rate limit is exceeded', async () => {
      // Mock Redis calls for the rate limiter
      const isOpenSpy = jest.spyOn(redis, 'isOpen', 'get').mockReturnValue(true);
      const hGetAllSpy = jest.spyOn(redis, 'hGetAll').mockResolvedValue({
        tokens: '0',
        lastRefill: String(Date.now()),
      });

      const res = await request(app)
        .get('/api/orgs')
        .set('Authorization', `Bearer token`); // just enough to reach rate limiter

      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');

      isOpenSpy.mockRestore();
      hGetAllSpy.mockRestore();
    });
  });
});
