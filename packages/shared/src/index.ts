import { z } from 'zod';
import cronParser from 'cron-parser';

export const UserRole = {
  USER: 'USER',
  ADMIN: 'ADMIN',
} as const;

export type UserRoleType = typeof UserRole[keyof typeof UserRole];

export const RegisterInputSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().optional(),
});

export const LoginInputSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export type RegisterInput = z.infer<typeof RegisterInputSchema>;
export type LoginInput = z.infer<typeof LoginInputSchema>;

export const JobStatus = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;

export type JobStatusType = typeof JobStatus[keyof typeof JobStatus];

export async function summarizeFailure(jobId: string, prisma: any): Promise<string> {
  if (process.env.LLM_API_KEY) {
    // Clearly marked extension point for LLM calls:
    // const response = await callLLMService(process.env.LLM_API_KEY, jobId);
    // return response;
  }

  const job = await prisma.job.findUnique({
    where: { id: jobId },
  });

  if (!job) {
    return 'Job not found';
  }

  const recentFailures = await prisma.jobExecution.findMany({
    where: {
      status: 'FAILED',
      job: {
        type: job.type,
        queueId: job.queueId,
      },
    },
    orderBy: { startedAt: 'desc' },
    take: 10,
  });

  if (recentFailures.length === 0) {
    return 'This job type failed. No recent failed executions recorded.';
  }

  const normalizeError = (msg: string): string => {
    if (!msg) return 'unknown error';
    return msg
      .toLowerCase()
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
      .replace(/\d{4}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})?/gi, '<timestamp>')
      .replace(/\d+/g, '<number>')
      .trim();
  };

  const clusters: Record<string, number> = {};
  for (const exec of recentFailures) {
    const normalized = normalizeError(exec.error || 'unknown error');
    clusters[normalized] = (clusters[normalized] || 0) + 1;
  }

  let mostCommon = '';
  let maxCount = 0;
  for (const [msg, count] of Object.entries(clusters)) {
    if (count > maxCount) {
      maxCount = count;
      mostCommon = msg;
    }
  }

  return `This job type failed ${recentFailures.length} times in the last period, most commonly with "${mostCommon}" (${maxCount} occurrences).`;
}

export function calculateBackoff(
  strategy: 'FIXED' | 'LINEAR' | 'EXPONENTIAL',
  baseDelayMs: number,
  maxDelayMs: number,
  attempts: number,
  randomJitterValue?: number
): number {
  let delay = baseDelayMs;
  if (strategy === 'LINEAR') {
    delay = baseDelayMs * attempts;
  } else if (strategy === 'EXPONENTIAL') {
    delay = baseDelayMs * Math.pow(2, attempts);
  }

  // Jitter (positive randomized value up to 20% of delay)
  const jitterVal = randomJitterValue !== undefined ? randomJitterValue : Math.random();
  const jitter = jitterVal * 0.2 * delay;
  delay = delay + jitter;

  return Math.min(delay, maxDelayMs);
}

export function calculateNextCronRun(cronExpr: string, fromDate?: Date): Date {
  return cronParser.parse(cronExpr, { currentDate: fromDate }).next().toDate();
}


