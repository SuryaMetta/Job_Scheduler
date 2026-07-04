import http from 'http';
import { Server } from 'socket.io';
import { Client } from 'pg';
import { prisma } from './db';

let io: Server;
let pgClient: Client;

export async function initRealtime(server: http.Server) {
  // Initialize Socket.io
  io = new Server(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket) => {
    console.log(`Socket client connected: ${socket.id}`);

    // Join a project-specific room for updates
    socket.on('join-project', (projectId: string) => {
      socket.join(`project:${projectId}`);
      console.log(`Socket ${socket.id} joined project room: project:${projectId}`);
    });

    socket.on('leave-project', (projectId: string) => {
      socket.leave(`project:${projectId}`);
      console.log(`Socket ${socket.id} left project room: project:${projectId}`);
    });

    socket.on('disconnect', () => {
      console.log(`Socket client disconnected: ${socket.id}`);
    });
  });

  // Setup Postgres Triggers and Listeners
  await setupPostgresTriggers();
  await startPostgresListener();
}

async function setupPostgresTriggers() {
  try {
    // 1. Job events trigger
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION notify_job_event()
      RETURNS TRIGGER AS $$
      DECLARE
        project_id TEXT;
        payload JSON;
      BEGIN
        SELECT "projectId" INTO project_id FROM "Queue" WHERE "id" = NEW."queueId";
        payload := json_build_object(
          'jobId', NEW."id",
          'queueId', NEW."queueId",
          'status', NEW."status",
          'projectId', project_id
        );
        PERFORM pg_notify('job_events', payload::text);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);

    await prisma.$executeRawUnsafe(`
      DROP TRIGGER IF EXISTS job_status_notify_trigger ON "Job";
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER job_status_notify_trigger
      AFTER INSERT OR UPDATE OF "status" ON "Job"
      FOR EACH ROW
      EXECUTE FUNCTION notify_job_event();
    `);

    // 2. Worker heartbeat trigger
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION notify_worker_heartbeat()
      RETURNS TRIGGER AS $$
      DECLARE
        payload JSON;
      BEGIN
        payload := json_build_object(
          'id', NEW."id",
          'workerId', NEW."workerId",
          'lastSeen', NEW."lastSeen",
          'currentJobCount', NEW."currentJobCount"
        );
        PERFORM pg_notify('worker_heartbeats', payload::text);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);

    await prisma.$executeRawUnsafe(`
      DROP TRIGGER IF EXISTS worker_heartbeat_notify_trigger ON "WorkerHeartbeat";
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER worker_heartbeat_notify_trigger
      AFTER INSERT OR UPDATE ON "WorkerHeartbeat"
      FOR EACH ROW
      EXECUTE FUNCTION notify_worker_heartbeat();
    `);

    console.log('Postgres realtime trigger setup completed successfully');
  } catch (error) {
    console.error('Failed to configure Postgres triggers:', error);
  }
}

async function startPostgresListener() {
  const dbUrl = process.env.DB_URL || 'postgresql://postgres:postgres@localhost:5432/jobsdb?schema=public';
  pgClient = new Client({
    connectionString: dbUrl,
  });

  try {
    await pgClient.connect();
    await pgClient.query('LISTEN job_events');
    await pgClient.query('LISTEN worker_heartbeats');

    pgClient.on('notification', (msg) => {
      if (!msg.payload) return;

      try {
        const data = JSON.parse(msg.payload);

        if (msg.channel === 'job_events') {
          // Emit to all users in the project room
          if (io && data.projectId) {
            io.to(`project:${data.projectId}`).emit('job:status', data);
          }
        } else if (msg.channel === 'worker_heartbeats') {
          // Broadcast worker heartbeats globally or to a general room
          if (io) {
            io.emit('worker:heartbeat', data);
          }
        }
      } catch (err) {
        console.error('Error parsing pg notification payload:', err);
      }
    });

    console.log('Postgres LISTEN channel listeners started');
  } catch (error) {
    console.error('Failed to connect Postgres LISTEN client:', error);
  }
}

// Fallback manual notification if Postgres triggers fail or are bypassed
export async function notifyJobEvent(
  jobId: string,
  queueId: string,
  status: string,
  projectId: string
) {
  if (io) {
    io.to(`project:${projectId}`).emit('job:status', { jobId, queueId, status, projectId });
  }
}
