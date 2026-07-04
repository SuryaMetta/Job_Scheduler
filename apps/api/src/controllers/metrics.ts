import { Response, NextFunction } from 'express';
import { prisma } from '../services/db';
import { AuthenticatedRequest } from '../middleware/auth';

export async function getMetrics(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const projectId = req.query.projectId as string | undefined;

    // Filter by project if projectId is provided
    const queueFilter = projectId 
      ? { queue: { projectId } } 
      : {};

    // 1. Queue depths (count of jobs by status and queue)
    const queueDepthsRaw = await prisma.job.groupBy({
      by: ['queueId', 'status'],
      where: queueFilter,
      _count: {
        id: true,
      },
    });

    // Format queue depths
    const queueDepths: Record<string, Record<string, number>> = {};
    for (const item of queueDepthsRaw) {
      if (!queueDepths[item.queueId]) {
        queueDepths[item.queueId] = {};
      }
      queueDepths[item.queueId][item.status] = item._count.id;
    }

    // 2. Throughput aggregates (completed vs failed jobs)
    const completedCount = await prisma.job.count({
      where: {
        ...queueFilter,
        status: 'COMPLETED',
      },
    });

    const failedCount = await prisma.job.count({
      where: {
        ...queueFilter,
        status: 'FAILED',
      },
    });

    const totalFinished = completedCount + failedCount;
    const successRate = totalFinished > 0 ? (completedCount / totalFinished) * 100 : 100;

    // 3. Time-series throughput (completed/failed in the last 24 hours grouped by hour)
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const jobsLastDay = await prisma.job.findMany({
      where: {
        ...queueFilter,
        status: { in: ['COMPLETED', 'FAILED'] },
        completedAt: { gte: oneDayAgo },
      },
      select: {
        status: true,
        completedAt: true,
      },
      orderBy: {
        completedAt: 'asc',
      },
    });

    // Aggregate by hour
    const hourlyData: Record<string, { throughput: number; failures: number }> = {};
    
    // Pre-populate last 24 hours
    for (let i = 23; i >= 0; i--) {
      const timeLabel = new Date(Date.now() - i * 60 * 60 * 1000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      hourlyData[timeLabel] = { throughput: 0, failures: 0 };
    }

    for (const job of jobsLastDay) {
      if (!job.completedAt) continue;
      const timeLabel = job.completedAt.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      
      // Match the closest pre-populated label or add it
      const keys = Object.keys(hourlyData);
      const match = keys.find(k => k.split(':')[0] === timeLabel.split(':')[0]) || timeLabel;

      if (!hourlyData[match]) {
        hourlyData[match] = { throughput: 0, failures: 0 };
      }

      if (job.status === 'COMPLETED') {
        hourlyData[match].throughput += 1;
      } else {
        hourlyData[match].failures += 1;
      }
    }

    const timeSeries = Object.entries(hourlyData).map(([time, val]) => ({
      time,
      throughput: val.throughput,
      failures: val.failures,
    }));

    res.json({
      successRate,
      completedCount,
      failedCount,
      queueDepths,
      timeSeries,
    });
  } catch (error) {
    next(error);
  }
}
