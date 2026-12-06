import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getDb, type DbClient } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import {
  sendTransactionalEmail,
  verifyWebhookSignature,
} from '../../infra/integrations.js';
import { enqueueJob } from '../../infra/jobs.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();

const confirmSchema = z.object({
  orderId: z.string().uuid(),
});

async function commitOrderPaymentTx(
  tx: DbClient,
  orderId: string,
  providerPaymentId: string,
  actorUserId: string | null
) {
  const orderRes = await tx.query<{
    id: string;
    status: string;
    customer_id: string;
    order_number: string;
  }>('SELECT id, status, customer_id, order_number FROM orders WHERE id = $1 FOR UPDATE', [
    orderId,
  ]);
  const order = orderRes.rows[0];
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }

  // Idempotent if already paid/processing
  if (order.status !== 'awaiting_payment') {
    return { alreadyProcessed: true, status: order.status, order };
  }

  const resRows = await tx.query<{
    id: string;
    variant_id: string;
    warehouse_id: string;
    quantity: number;
    status: string;
  }>(
    `SELECT id, variant_id, warehouse_id, quantity, status
     FROM stock_reservations
     WHERE order_id = $1 AND status = 'active'
     FOR UPDATE`,
    [orderId]
  );

  for (const r of resRows.rows) {
    await tx.query(
      `UPDATE stock_reservations SET status = 'committed', updated_at = NOW() WHERE id = $1`,
      [r.id]
    );
    await tx.query(
      `UPDATE inventory_balances
       SET on_hand = on_hand - $1, reserved = reserved - $1, updated_at = NOW()
       WHERE variant_id = $2 AND warehouse_id = $3`,
      [r.quantity, r.variant_id, r.warehouse_id]
    );
    await tx.query(
      `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
       VALUES ($1, $2, $3, 'commit', $4, $5, 'payment_capture', $6, $7, $8, 'Payment captured; committed reserved inventory')
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        crypto.randomUUID(),
        r.variant_id,
        r.warehouse_id,
        -r.quantity,
        -r.quantity,
        orderId,
        `commit:${r.id}`,
        actorUserId,
      ]
    );
  }

  await tx.query(
    `UPDATE payments SET status = 'captured', updated_at = NOW() WHERE provider_payment_id = $1`,
    [providerPaymentId]
  );
  await tx.query(
    `UPDATE orders SET status = 'processing', updated_at = NOW() WHERE id = $1`,
    [orderId]
  );

  return { alreadyProcessed: false, status: 'processing', order };
}

router.post(
  '/sandbox-confirm',
  requireAuth,
  validateBody(confirmSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { orderId } = req.body;

      const payRes = await db.query<{
        id: string;
        provider_payment_id: string;
        customer_id: string;
      }>(
        `SELECT p.id, p.provider_payment_id, o.customer_id
         FROM payments p JOIN orders o ON o.id = p.order_id
         WHERE p.order_id = $1`,
        [orderId]
      );
      const pay = payRes.rows[0];
      if (!pay) {
        throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found');
      }
      if (pay.customer_id !== req.user!.id && req.user!.role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'You cannot confirm another user payment');
      }

      const outcome = await db.withTransaction((tx) =>
        commitOrderPaymentTx(tx, orderId, pay.provider_payment_id, req.user!.id)
      );
      await cache.invalidatePrefix('catalog:');

      if (!outcome.alreadyProcessed) {
        await sendTransactionalEmail({
          to: req.user!.email,
          subject: `Payment confirmed for ${outcome.order.order_number}`,
          template: 'payment_captured',
        });
      }

      res.json({
        orderId,
        status: outcome.status,
        alreadyProcessed: outcome.alreadyProcessed,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Signed Payment Webhook with Strict Event Deduplication (Assessment 08 & 15)
router.post('/webhooks/payments', async (req, res, next) => {
  try {
    const rawBody =
      typeof (req as { rawBody?: string }).rawBody === 'string'
        ? (req as { rawBody?: string }).rawBody!
        : JSON.stringify(req.body);
    const sig = req.header('x-marketsphere-signature');

    if (!verifyWebhookSignature(rawBody, sig, env.paymentWebhookSecret)) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook HMAC signature verification failed');
    }

    const eventSchema = z.object({
      eventId: z.string().min(4).max(128),
      eventType: z.enum(['payment.captured', 'payment.failed']),
      orderId: z.string().uuid(),
      providerPaymentId: z.string().min(4),
    });
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Invalid webhook payload');
    }

    const ev = parsed.data;
    const db = await getDb();

    const result = await db.withTransaction(async (tx) => {
      // Attempt atomic event insert for deduplication
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM webhook_events WHERE provider = 'sandbox_pay' AND provider_event_id = $1`,
        [ev.eventId]
      );
      if (existing.rows[0]) {
        return { duplicate: true, eventId: ev.eventId };
      }

      await tx.query(
        `INSERT INTO webhook_events (id, provider, provider_event_id, event_type, payload, signature_valid, status, processed_at)
         VALUES ($1, 'sandbox_pay', $2, $3, $4::jsonb, TRUE, 'processed', NOW())`,
        [crypto.randomUUID(), ev.eventId, ev.eventType, JSON.stringify(ev)]
      );

      if (ev.eventType === 'payment.captured') {
        const outcome = await commitOrderPaymentTx(
          tx,
          ev.orderId,
          ev.providerPaymentId,
          null
        );
        return { duplicate: false, orderStatus: outcome.status };
      }

      await tx.query(
        `UPDATE payments SET status = 'failed', updated_at = NOW() WHERE provider_payment_id = $1`,
        [ev.providerPaymentId]
      );
      return { duplicate: false, orderStatus: 'awaiting_payment' };
    });

    await cache.invalidatePrefix('catalog:');
    res.json({ received: true, ...result });
  } catch (err) {
    next(err);
  }
});

// Signed Shipping Carrier Callback Webhook with Deduplication & Failure Recovery
router.post('/webhooks/shipping', async (req, res, next) => {
  try {
    const rawBody =
      typeof (req as { rawBody?: string }).rawBody === 'string'
        ? (req as { rawBody?: string }).rawBody!
        : JSON.stringify(req.body);
    const sig = req.header('x-marketsphere-signature');

    if (!verifyWebhookSignature(rawBody, sig, env.shippingWebhookSecret)) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Shipping webhook signature invalid');
    }

    const parsed = z
      .object({
        eventId: z.string().min(4).max(128),
        trackingNumber: z.string().min(4),
        status: z.enum(['in_transit', 'out_for_delivery', 'delivered', 'exception']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Invalid shipping webhook payload');
    }

    const ev = parsed.data;
    const db = await getDb();

    const existing = await db.query<{ id: string }>(
      `SELECT id FROM webhook_events WHERE provider = 'sandbox_ship' AND provider_event_id = $1`,
      [ev.eventId]
    );
    if (existing.rows[0]) {
      return res.json({ received: true, duplicate: true, eventId: ev.eventId });
    }

    const shipRes = await db.query<{ id: string; order_id: string }>(
      'SELECT id, order_id FROM shipments WHERE tracking_number = $1',
      [ev.trackingNumber]
    );

    if (!shipRes.rows[0]) {
      // Record failed callback and queue retry job for controlled recovery (Assessment 15)
      await db.query(
        `INSERT INTO webhook_events (id, provider, provider_event_id, event_type, payload, signature_valid, status, error_message)
         VALUES ($1, 'sandbox_ship', $2, 'shipping.status', $3::jsonb, TRUE, 'failed', 'Unknown tracking number')`,
        [crypto.randomUUID(), ev.eventId, JSON.stringify(ev)]
      );
      await enqueueJob({
        jobType: 'retry_shipping_callback',
        payload: ev,
        idempotencyKey: `shipcb:${ev.eventId}`,
      });
      return res.status(202).json({
        received: true,
        queuedForRecovery: true,
        message: 'Tracking number not yet synced; queued for retry recovery',
      });
    }

    const shipment = shipRes.rows[0];
    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO webhook_events (id, provider, provider_event_id, event_type, payload, signature_valid, status, processed_at)
         VALUES ($1, 'sandbox_ship', $2, 'shipping.status', $3::jsonb, TRUE, 'processed', NOW())`,
        [crypto.randomUUID(), ev.eventId, JSON.stringify(ev)]
      );

      await tx.query(
        `UPDATE shipments
         SET status = $1,
             delivered_at = CASE WHEN $1 = 'delivered' THEN NOW() ELSE delivered_at END,
             updated_at = NOW()
         WHERE id = $2`,
        [ev.status, shipment.id]
      );

      if (ev.status === 'delivered') {
        await tx.query(
          `UPDATE order_items SET fulfillment_status = 'delivered'
           WHERE id IN (SELECT order_item_id FROM shipment_items WHERE shipment_id = $1)`,
          [shipment.id]
        );
        const undelivered = await tx.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM order_items
           WHERE order_id = $1 AND fulfillment_status != 'delivered'`,
          [shipment.order_id]
        );
        if (Number(undelivered.rows[0]?.count || '0') === 0) {
          await tx.query(
            `UPDATE orders SET status = 'delivered', updated_at = NOW() WHERE id = $1`,
            [shipment.order_id]
          );
        }
      }
    });

    res.json({ received: true, duplicate: false, status: ev.status });
  } catch (err) {
    next(err);
  }
});

export default router;
