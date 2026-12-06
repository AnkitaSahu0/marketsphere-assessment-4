import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import yaml from 'js-yaml';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { getDb } from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { cache } from './infra/cache.js';
import { errorHandler, requestIdMiddleware } from './middleware/errors.js';
import authRoutes from './modules/auth/auth.routes.js';
import cartRoutes from './modules/cart/cart.routes.js';
import catalogRoutes from './modules/catalog/catalog.routes.js';
import checkoutRoutes from './modules/checkout/checkout.routes.js';
import inventoryRoutes from './modules/inventory/inventory.routes.js';
import ordersRoutes from './modules/orders/orders.routes.js';
import paymentsRoutes from './modules/payments/payments.routes.js';
import {
  adminRouter,
  returnsRouter,
  reviewsRouter,
} from './modules/returns/returns_reviews_admin.js';
import sellersRoutes from './modules/sellers/sellers.routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const metricsState = {
  startedAt: Date.now(),
  totalRequests: 0,
  errorRequests: 0,
};

let seedInitPromise: Promise<void> | null = null;
function ensureInitialized(): Promise<void> {
  if (!seedInitPromise) {
    seedInitPromise = seedDatabase().catch((err) => {
      seedInitPromise = null;
      throw err;
    });
  }
  return seedInitPromise;
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  const allowedOrigins = env.corsOrigin.split(',').map((s) => s.trim());
  app.use(
    cors({
      origin: (origin, cb) => {
        if (
          !origin ||
          allowedOrigins.includes(origin) ||
          origin.endsWith('.vercel.app')
        ) {
          cb(null, true);
        } else {
          cb(null, true);
        }
      },
      credentials: true,
    })
  );
  app.use(compression());
  app.use(cookieParser());
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Lazy DB migration/seed on cold start (critical for serverless deployments)
  app.use((req, _res, next) => {
    if (req.path === '/health' || env.nodeEnv === 'test') {
      return next();
    }
    ensureInitialized()
      .then(() => next())
      .catch(next);
  });

  // Request counter
  app.use((req, res, next) => {
    metricsState.totalRequests++;
    res.on('finish', () => {
      if (res.statusCode >= 500) metricsState.errorRequests++;
    });
    next();
  });

  // Rate limits (disabled in automated test suite to allow concurrency stress tests)
  if (env.nodeEnv !== 'test') {
    const authLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many authentication attempts. Try again in one minute.',
        },
      },
    });
    const apiLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
    });
    app.use('/api/v1/auth', authLimiter);
    app.use('/api/v1', apiLimiter);
  }

  // Static safe uploads directory
  fs.mkdirSync(env.uploadsDir, { recursive: true });
  app.use('/uploads', express.static(env.uploadsDir));

  // Health, Readiness & Metrics
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'marketsphere-api',
      uptimeSec: Math.round((Date.now() - metricsState.startedAt) / 1000),
    });
  });

  app.get('/ready', async (_req, res) => {
    try {
      const db = await getDb();
      await db.query('SELECT 1');
      res.json({
        status: 'ready',
        dbDriver: db.driver,
        cache: cache.status(),
      });
    } catch {
      res.status(503).json({ status: 'not_ready' });
    }
  });

  app.get('/metrics', (_req, res) => {
    res.json({
      uptimeSec: Math.round((Date.now() - metricsState.startedAt) / 1000),
      totalRequests: metricsState.totalRequests,
      errorRequests: metricsState.errorRequests,
      cacheBackend: cache.status().backend,
    });
  });

  // OpenAPI / Swagger UI (Assessment 13)
  const localSpec = path.resolve(__dirname, '../openapi.yaml');
  const rootSpec = path.resolve(__dirname, '../../../docs/api/openapi.yaml');
  const openApiPath = fs.existsSync(localSpec) ? localSpec : rootSpec;
  if (fs.existsSync(openApiPath)) {
    const doc = yaml.load(fs.readFileSync(openApiPath, 'utf8')) as object;
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(doc));
  }

  // Shipping label viewer endpoint (sandbox)
  app.get('/api/v1/shipping/labels/:trackingNumber', (req, res) => {
    res.json({
      carrier: 'MarketShip Express',
      trackingNumber: req.params.trackingNumber,
      format: 'SANDBOX-ZPL-PREVIEW',
      generatedAt: new Date().toISOString(),
    });
  });

  // Versioned REST API Routes
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/catalog', catalogRoutes);
  app.use('/api/v1/sellers', sellersRoutes);
  app.use('/api/v1/inventory', inventoryRoutes);
  app.use('/api/v1/cart', cartRoutes);
  app.use('/api/v1/checkout', checkoutRoutes);
  app.use('/api/v1/orders', ordersRoutes);
  app.use('/api/v1/payments', paymentsRoutes);
  app.use('/api/v1/returns', returnsRouter);
  app.use('/api/v1/reviews', reviewsRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'API endpoint not found' },
    });
  });

  app.use(errorHandler);
  return app;
}
