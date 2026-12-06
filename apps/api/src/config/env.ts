import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isVercel,
  port: Number(process.env.API_PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://marketsphere:marketsphere_dev_pass@localhost:5432/marketsphere',
  usePglite:
    process.env.USE_PGLITE === 'true' ||
    process.env.NODE_ENV === 'test' ||
    !process.env.DATABASE_URL,
  pgliteDataDir:
    process.env.PGLITE_DATA_DIR ||
    (isVercel
      ? '/tmp/.pglite-data'
      : path.resolve(__dirname, '../../.pglite-data')),
  redisUrl: process.env.REDIS_URL || '',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET ||
    'ms_dev_access_secret_change_in_production_32chars',
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET ||
    'ms_dev_refresh_secret_change_in_production_32chars',
  jwtAccessTtl: process.env.JWT_ACCESS_TTL || '15m',
  jwtRefreshTtlDays: Number(process.env.JWT_REFRESH_TTL_DAYS || 7),
  pricingServiceUrl: process.env.PRICING_SERVICE_URL || 'http://127.0.0.1:8001',
  pricingServiceTimeoutMs: Number(process.env.PRICING_SERVICE_TIMEOUT_MS || 3000),
  paymentWebhookSecret:
    process.env.PAYMENT_WEBHOOK_SECRET || 'ms_sandbox_pay_webhook_secret_2026',
  shippingWebhookSecret:
    process.env.SHIPPING_WEBHOOK_SECRET || 'ms_sandbox_ship_webhook_secret_2026',
  uploadMaxBytes: Number(process.env.UPLOAD_MAX_BYTES || 2 * 1024 * 1024),
  uploadsDir: isVercel
    ? '/tmp/uploads'
    : path.resolve(__dirname, '../../uploads'),
};
