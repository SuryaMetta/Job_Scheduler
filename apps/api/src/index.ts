import express from 'express';
import cors from 'cors';
import http from 'http';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

import authRoutes from './routes/auth';
import orgsRoutes from './routes/orgs';
import projectsRoutes from './routes/projects';
import queuesRoutes from './routes/queues';
import jobsRoutes from './routes/jobs';
import workersRoutes from './routes/workers';
import dlqRoutes from './routes/dlq';
import metricsRoutes from './routes/metrics';
import docsRouter from './docs/openapi';

import { requestLogger } from './middleware/logger';
import { errorHandler } from './middleware/errorHandler';
import { connectRedis } from './services/redis';
import { initRealtime } from './services/realtime';

const app = express();
const server = http.createServer(app);

// Express config
app.use(cors());
app.use(express.json());
app.use(requestLogger);

// Setup routes
app.use('/auth', authRoutes);
app.use('/organizations', orgsRoutes);
app.use('/projects', projectsRoutes);
app.use('/queues', queuesRoutes);
app.use('/jobs', jobsRoutes);
app.use('/workers', workersRoutes);
app.use('/dlq', dlqRoutes);
app.use('/metrics', metricsRoutes);
app.use('/docs', docsRouter);

// Basic health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

// Centralized error handler
app.use(errorHandler);

const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    // Connect to Redis
    await connectRedis();

    // Initialize Realtime listening
    await initRealtime(server);

    server.listen(PORT, () => {
      console.log(`[API Server] Running in ${process.env.NODE_ENV || 'development'} mode`);
      console.log(`[API Server] Listening on port ${PORT}`);
      console.log(`[API Server] OpenAPI documentation available at http://localhost:${PORT}/docs`);
    });
  } catch (error) {
    console.error('Fatal server startup error:', error);
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== 'test') {
  startServer();
}

export { app, server };

