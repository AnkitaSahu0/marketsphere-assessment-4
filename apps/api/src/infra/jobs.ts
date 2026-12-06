import crypto from 'node:crypto';
import { getDb } from '../db/pool.js';
import { logger } from './logger.js';

export async function enqueueJob(params: {
  jobType: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  maxAttempts?: number;
}): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO background_jobs (id, job_type, payload, idempotency_key, max_attempts)
     VALUES ($1, $2, $3::jsonb, $4, $5)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      id,
      params.jobType,
      JSON.stringify(params.payload),
      params.idempotencyKey,
      params.maxAttempts ?? 3,
    ]
  );
  return id;
}

export async function expireStaleReservations(): Promise<number> {
  const db = await getDb();
  return db.withTransaction(async (tx) => {
    const expiredRes = await tx.query<{
      id: string;
      variant_id: string;
      warehouse_id: string;
      quantity: number;
    }>(
      `SELECT id, variant_id, warehouse_id, quantity
       FROM stock_reservations
       WHERE status = 'active' AND expires_at < NOW()
       FOR UPDATE`
    );

    let count = 0;
    for (const r of expiredRes.rows) {
      await tx.query(
        `UPDATE stock_reservations SET status = 'expired', updated_at = NOW() WHERE id = $1`,
        [r.id]
      );
      await tx.query(
        `UPDATE inventory_balances
         SET reserved = GREATEST(0, reserved - $1), updated_at = NOW()
         WHERE variant_id = $2 AND warehouse_id = $3`,
        [r.quantity, r.variant_id, r.warehouse_id]
      );
      await tx.query(
        `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, note)
         VALUES ($1, $2, $3, 'release', 0, $4, 'reservation_expiry', $5, $6, 'Auto-released expired reservation')
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          crypto.randomUUID(),
          r.variant_id,
          r.warehouse_id,
          -r.quantity,
          r.id,
          `expire:${r.id}`,
        ]
      );
      count++;
    }
    if (count > 0) {
      logger.info('Expired stale stock reservations', { count });
    }
    return count;
  });
}

let workerTimer: NodeJS.Timeout | null = null;

export function startBackgroundWorkers(): void {
  if (workerTimer || process.env.NODE_ENV === 'test') return;
  workerTimer = setInterval(() => {
    expireStaleReservations().catch((err) =>
      logger.error('Reservation expiry worker error', {
        error: err instanceof Error ? err.message : String(err),
      })
    );
  }, 15000);
}

export function stopBackgroundWorkers(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
