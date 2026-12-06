import express from 'express';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { getDb } from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { cache } from './infra/cache.js';
import { startBackgroundWorkers, stopBackgroundWorkers } from './infra/jobs.js';
import { logger } from './infra/logger.js';

const app: express.Express = createApp();

async function bootstrap() {
  await seedDatabase();
  const server = app.listen(env.port, () => {
    logger.info('MarketSphere API listening', {
      port: env.port,
      nodeEnv: env.nodeEnv,
      usePglite: env.usePglite,
    });
  });

  startBackgroundWorkers();

  const shutdown = async (signal: string) => {
    logger.info('Graceful shutdown initiated', { signal });
    stopBackgroundWorkers();
    server.close(async () => {
      await cache.close();
      const db = await getDb();
      await db.close();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

if (!env.isVercel && env.nodeEnv !== 'test') {
  bootstrap().catch((err) => {
    logger.error('Failed to start API server', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}

export default app;
