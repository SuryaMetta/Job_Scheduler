import { 
  calculateBackoff, 
  calculateNextCronRun, 
  RegisterInputSchema, 
  LoginInputSchema,
  summarizeFailure
} from '@scheduler/shared';

describe('Unit Tests', () => {
  describe('Retry Backoff Calculator', () => {
    it('calculates FIXED delay correctly with jitter and cap', () => {
      // strategy = FIXED, baseDelay = 1000, maxDelay = 5000, attempts = 1
      // jitter = 0.5 -> 0.5 * 0.2 * 1000 = 100 -> delay = 1100
      const delay = calculateBackoff('FIXED', 1000, 5000, 1, 0.5);
      expect(delay).toBe(1100);
      
      const capped = calculateBackoff('FIXED', 10000, 5000, 1, 0.5);
      expect(capped).toBe(5000);
    });

    it('calculates LINEAR delay correctly with jitter and cap', () => {
      // LINEAR: base = 1000, attempts = 3 -> delay before jitter = 3000
      // jitter = 0.5 -> 3000 + 300 = 3300
      const delay = calculateBackoff('LINEAR', 1000, 5000, 3, 0.5);
      expect(delay).toBe(3300);

      const capped = calculateBackoff('LINEAR', 3000, 5000, 2, 0.5);
      expect(capped).toBe(5000);
    });

    it('calculates EXPONENTIAL delay correctly with jitter and cap', () => {
      // EXPONENTIAL: base = 1000, attempts = 2 -> 1000 * 2^2 = 4000
      // jitter = 0.5 -> 4000 + 400 = 4400
      const delay = calculateBackoff('EXPONENTIAL', 1000, 5000, 2, 0.5);
      expect(delay).toBe(4400);

      const capped = calculateBackoff('EXPONENTIAL', 1000, 2000, 3, 0.5);
      expect(capped).toBe(2000);
    });
  });

  describe('Cron Next-Run Calculation', () => {
    it('calculates next execution date correctly', () => {
      const fromDate = new Date('2026-07-04T12:00:00.000Z');
      const cronExpr = '0 * * * *'; // hourly
      const nextRun = calculateNextCronRun(cronExpr, fromDate);
      expect(nextRun.toISOString()).toBe('2026-07-04T13:00:00.000Z');
    });
  });

  describe('Zod Input Schemas', () => {
    it('validates correct register inputs and rejects invalid inputs', () => {
      const valid = RegisterInputSchema.safeParse({ email: 'test@example.com', password: 'password123', name: 'Test' });
      expect(valid.success).toBe(true);

      const invalidEmail = RegisterInputSchema.safeParse({ email: 'not-an-email', password: 'password123' });
      expect(invalidEmail.success).toBe(false);

      const shortPassword = RegisterInputSchema.safeParse({ email: 'test@example.com', password: '123' });
      expect(shortPassword.success).toBe(false);
    });

    it('validates correct login inputs and rejects invalid inputs', () => {
      const valid = LoginInputSchema.safeParse({ email: 'test@example.com', password: 'password123' });
      expect(valid.success).toBe(true);

      const missingPass = LoginInputSchema.safeParse({ email: 'test@example.com' });
      expect(missingPass.success).toBe(false);
    });
  });

  describe('Failure Summarizer Clustering Logic', () => {
    it('correctly clusters and normalizes errors', async () => {
      const mockJob = { id: 'job-1', type: 'test-job', queueId: 'q-1' };
      const mockExecutions = [
        { status: 'FAILED', error: 'Timeout error on port 5432 after 10000ms' },
        { status: 'FAILED', error: 'Timeout error on port 5432 after 15000ms' },
        { status: 'FAILED', error: 'Connection rejected from host 192.168.1.1' },
      ];

      const mockPrisma = {
        job: {
          findUnique: jest.fn().mockResolvedValue(mockJob),
        },
        jobExecution: {
          findMany: jest.fn().mockResolvedValue(mockExecutions),
        },
      };

      const summary = await summarizeFailure('job-1', mockPrisma);
      expect(summary).toContain('This job type failed 3 times');
      expect(summary).toContain('timeout error on port <number> after <number>ms');
    });
  });
});
