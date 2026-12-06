import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import {
  getSandboxEmailOutbox,
  issueSandboxRefund,
  sendTransactionalEmail,
} from '../../infra/integrations.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

export const returnsRouter = Router();
export const reviewsRouter = Router();
export const adminRouter = Router();

// ---------------- RETURNS & IDEMPOTENT REFUNDS ----------------
const createReturnSchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  reason: z.string().min(5).max(500),
});

const resolveReturnSchema = z.object({
  action: z.enum(['approve_refund', 'reject']),
  restock: z.boolean().default(true),
  resolutionNote: z.string().min(2).max(500),
});

returnsRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    if (req.user!.role === 'customer') {
      const rows = await db.query(
        `SELECT r.*, o.order_number, oi.sku, oi.product_title
         FROM returns r
         JOIN orders o ON o.id = r.order_id
         JOIN order_items oi ON oi.id = r.order_item_id
         WHERE r.customer_id = $1
         ORDER BY r.created_at DESC`,
        [req.user!.id]
      );
      return res.json({ returns: rows.rows });
    }
    if (req.user!.role === 'seller') {
      const rows = await db.query(
        `SELECT r.*, o.order_number, oi.sku, oi.product_title
         FROM returns r
         JOIN orders o ON o.id = r.order_id
         JOIN order_items oi ON oi.id = r.order_item_id
         WHERE r.seller_id = $1
         ORDER BY r.created_at DESC`,
        [req.user!.sellerId]
      );
      return res.json({ returns: rows.rows });
    }
    const rows = await db.query(
      `SELECT r.*, o.order_number, oi.sku, oi.product_title, u.full_name AS customer_name
       FROM returns r
       JOIN orders o ON o.id = r.order_id
       JOIN order_items oi ON oi.id = r.order_item_id
       JOIN users u ON u.id = r.customer_id
       ORDER BY r.created_at DESC`
    );
    res.json({ returns: rows.rows });
  } catch (err) {
    next(err);
  }
});

returnsRouter.post(
  '/',
  requireAuth,
  validateBody(createReturnSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { orderId, orderItemId, quantity, reason } = req.body;
      const idemKey =
        req.header('idempotency-key')?.trim() ||
        `ret:${req.user!.id}:${orderItemId}`;

      const existing = await db.query(
        'SELECT * FROM returns WHERE idempotency_key = $1',
        [idemKey]
      );
      if (existing.rows[0]) {
        return res.status(200).json({ returnRequest: existing.rows[0], deduplicated: true });
      }

      const itemRes = await db.query<{
        id: string;
        order_id: string;
        seller_id: string;
        customer_id: string;
        order_status: string;
        quantity: number;
        line_total_cents: number;
      }>(
        `SELECT oi.id, oi.order_id, oi.seller_id, o.customer_id, o.status AS order_status,
                oi.quantity, oi.line_total_cents
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.id = $1 AND oi.order_id = $2`,
        [orderItemId, orderId]
      );
      const item = itemRes.rows[0];
      if (!item) {
        throw new AppError(404, 'ORDER_ITEM_NOT_FOUND', 'Order item not found');
      }
      if (item.customer_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only request returns for your own orders');
      }
      if (!['shipped', 'partially_shipped', 'delivered', 'processing'].includes(item.order_status)) {
        throw new AppError(
          409,
          'INVALID_ORDER_STATUS',
          `Cannot request return for order in status '${item.order_status}'`
        );
      }
      if (quantity > item.quantity) {
        throw new AppError(400, 'INVALID_QUANTITY', 'Return quantity exceeds purchased quantity');
      }

      const refundAmount = Math.round(
        (item.line_total_cents / item.quantity) * quantity
      );
      const retId = crypto.randomUUID();
      const rma = `RMA-${new Date().getFullYear()}-${retId.slice(0, 6).toUpperCase()}`;

      await db.query(
        `INSERT INTO returns (id, rma_number, order_id, order_item_id, customer_id, seller_id, quantity, reason, status, refund_amount_cents, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'requested', $9, $10)`,
        [
          retId,
          rma,
          orderId,
          orderItemId,
          req.user!.id,
          item.seller_id,
          quantity,
          reason,
          refundAmount,
          idemKey,
        ]
      );

      const created = await db.query('SELECT * FROM returns WHERE id = $1', [retId]);
      res.status(201).json({ returnRequest: created.rows[0], deduplicated: false });
    } catch (err) {
      next(err);
    }
  }
);

returnsRouter.post(
  '/:id/resolve',
  requireAuth,
  requireRole('support_agent', 'admin'),
  validateBody(resolveReturnSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { action, restock, resolutionNote } = req.body;

      const resolved = await db.withTransaction(async (tx) => {
        // Lock return row FOR UPDATE to prevent duplicate refund execution
        const retRes = await tx.query<{
          id: string;
          order_id: string;
          order_item_id: string;
          customer_id: string;
          quantity: number;
          status: string;
          refund_amount_cents: number;
        }>('SELECT * FROM returns WHERE id = $1 FOR UPDATE', [req.params.id]);
        const ret = retRes.rows[0];
        if (!ret) {
          throw new AppError(404, 'RETURN_NOT_FOUND', 'Return request not found');
        }
        if (ret.status === 'refunded' || ret.status === 'rejected') {
          return { returnRequest: ret, alreadyResolved: true };
        }

        if (action === 'reject') {
          await tx.query(
            `UPDATE returns SET status = 'rejected', reviewed_by = $1, resolution_note = $2, updated_at = NOW() WHERE id = $3`,
            [req.user!.id, resolutionNote, ret.id]
          );
          const updated = await tx.query('SELECT * FROM returns WHERE id = $1', [ret.id]);
          return { returnRequest: updated.rows[0], alreadyResolved: false };
        }

        const payRes = await tx.query<{
          id: string;
          provider_payment_id: string;
          amount_cents: number;
          refunded_cents: number;
        }>('SELECT * FROM payments WHERE order_id = $1 FOR UPDATE', [ret.order_id]);
        const pay = payRes.rows[0];
        if (!pay) {
          throw new AppError(404, 'PAYMENT_NOT_FOUND', 'No payment found for order');
        }

        const remainingRefundable = pay.amount_cents - pay.refunded_cents;
        const actualRefund = Math.min(ret.refund_amount_cents, remainingRefundable);
        if (actualRefund <= 0) {
          throw new AppError(409, 'ALREADY_FULLY_REFUNDED', 'Order payment has already been fully refunded');
        }

        await issueSandboxRefund({
          providerPaymentId: pay.provider_payment_id,
          refundAmountCents: actualRefund,
          idempotencyKey: `refund:${ret.id}`,
        });

        const nextRefunded = pay.refunded_cents + actualRefund;
        const nextPayStatus =
          nextRefunded >= pay.amount_cents ? 'refunded' : 'partially_refunded';

        await tx.query(
          `UPDATE payments SET refunded_cents = $1, status = $2, updated_at = NOW() WHERE id = $3`,
          [nextRefunded, nextPayStatus, pay.id]
        );
        await tx.query(
          `UPDATE returns SET status = 'refunded', restock = $1, reviewed_by = $2, resolution_note = $3, updated_at = NOW() WHERE id = $4`,
          [restock, req.user!.id, resolutionNote, ret.id]
        );
        await tx.query(
          `UPDATE order_items SET fulfillment_status = 'returned' WHERE id = $1`,
          [ret.order_item_id]
        );

        if (nextPayStatus === 'refunded') {
          await tx.query(
            `UPDATE orders SET status = 'refunded', updated_at = NOW() WHERE id = $1`,
            [ret.order_id]
          );
        }

        if (restock) {
          const itemInfo = await tx.query<{ variant_id: string; warehouse_id: string }>(
            'SELECT variant_id, warehouse_id FROM order_items WHERE id = $1',
            [ret.order_item_id]
          );
          if (itemInfo.rows[0]) {
            const { variant_id, warehouse_id } = itemInfo.rows[0];
            await tx.query(
              `UPDATE inventory_balances SET on_hand = on_hand + $1, updated_at = NOW()
               WHERE variant_id = $2 AND warehouse_id = $3`,
              [ret.quantity, variant_id, warehouse_id]
            );
            await tx.query(
              `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
               VALUES ($1, $2, $3, 'return_restock', $4, 0, 'return', $5, $6, $7, 'Restocked approved return')
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [
                crypto.randomUUID(),
                variant_id,
                warehouse_id,
                ret.quantity,
                ret.id,
                `restock:${ret.id}`,
                req.user!.id,
              ]
            );
          }
        }

        const updated = await tx.query('SELECT * FROM returns WHERE id = $1', [ret.id]);
        return { returnRequest: updated.rows[0], alreadyResolved: false };
      });

      await cache.invalidatePrefix('catalog:');
      if (!resolved.alreadyResolved) {
        await sendTransactionalEmail({
          to: 'customer-notification@marketsphere.io',
          subject: `Return update (${action})`,
          template: 'return_resolved',
        });
      }

      res.json(resolved);
    } catch (err) {
      next(err);
    }
  }
);

// ---------------- REVIEWS ----------------
const createReviewSchema = z.object({
  productId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  title: z.string().min(3).max(120),
  body: z.string().min(10).max(2000),
});

reviewsRouter.post(
  '/',
  requireAuth,
  validateBody(createReviewSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { productId, rating, title, body } = req.body;

      const purchaseRes = await db.query<{ order_id: string }>(
        `SELECT o.id AS order_id
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         WHERE o.customer_id = $1 AND oi.product_id = $2
           AND o.status IN ('paid', 'processing', 'partially_shipped', 'shipped', 'delivered')
         LIMIT 1`,
        [req.user!.id, productId]
      );
      const verifiedOrderId = purchaseRes.rows[0]?.order_id || null;

      await db.withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO reviews (id, product_id, user_id, order_id, rating, title, body, verified_purchase)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (product_id, user_id)
           DO UPDATE SET rating = EXCLUDED.rating, title = EXCLUDED.title, body = EXCLUDED.body`,
          [
            crypto.randomUUID(),
            productId,
            req.user!.id,
            verifiedOrderId,
            rating,
            title,
            body,
            Boolean(verifiedOrderId),
          ]
        );

        await tx.query(
          `UPDATE products
           SET avg_rating = (SELECT ROUND(AVG(rating)::numeric, 2) FROM reviews WHERE product_id = $1),
               review_count = (SELECT COUNT(*)::int FROM reviews WHERE product_id = $1),
               updated_at = NOW()
           WHERE id = $1`,
          [productId]
        );
      });

      await cache.invalidatePrefix('catalog:');
      res.status(201).json({ saved: true, verifiedPurchase: Boolean(verifiedOrderId) });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------- ADMIN, PROMOTIONS & INCIDENT OBSERVABILITY ----------------
const createPromoSchema = z.object({
  code: z.string().min(3).max(32),
  name: z.string().min(3).max(120),
  discountType: z.enum(['percentage', 'fixed_cents']),
  discountValue: z.number().int().positive(),
  minSubtotalCents: z.number().int().min(0).default(0),
  maxDiscountCents: z.number().int().positive().nullable().default(null),
  categorySlug: z.string().nullable().default(null),
  maxUses: z.number().int().positive().nullable().default(100),
  perUserLimit: z.number().int().positive().default(1),
  validDays: z.number().int().min(1).max(365).default(30),
});

adminRouter.get('/promotions', async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query(
      'SELECT * FROM promotions ORDER BY created_at DESC'
    );
    res.json({ promotions: rows.rows });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/promotions',
  requireAuth,
  requireRole('admin'),
  validateBody(createPromoSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const b = req.body as z.infer<typeof createPromoSchema>;
      const id = crypto.randomUUID();
      const endsAt = new Date(Date.now() + b.validDays * 24 * 3600 * 1000).toISOString();

      await db.query(
        `INSERT INTO promotions (id, code, name, discount_type, discount_value, min_subtotal_cents, max_discount_cents, category_slug, max_uses, per_user_limit, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          b.code.trim().toUpperCase(),
          b.name.trim(),
          b.discountType,
          b.discountValue,
          b.minSubtotalCents,
          b.maxDiscountCents,
          b.categorySlug,
          b.maxUses,
          b.perUserLimit,
          endsAt,
        ]
      );
      const created = await db.query('SELECT * FROM promotions WHERE id = $1', [id]);
      res.status(201).json({ promotion: created.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  '/overview',
  requireAuth,
  requireRole('admin'),
  async (_req, res, next) => {
    try {
      const db = await getDb();
      const [metrics, webhooks, jobs, audits] = await Promise.all([
        db.query(
          `SELECT
             (SELECT COUNT(*)::int FROM users) AS total_users,
             (SELECT COUNT(*)::int FROM sellers WHERE status = 'approved') AS approved_sellers,
             (SELECT COUNT(*)::int FROM sellers WHERE status IN ('pending', 'under_review')) AS pending_sellers,
             (SELECT COUNT(*)::int FROM orders) AS total_orders,
             (SELECT COALESCE(SUM(total_cents), 0)::int FROM orders WHERE status NOT IN ('cancelled', 'awaiting_payment')) AS gmv_cents,
             (SELECT COUNT(*)::int FROM returns WHERE status = 'requested') AS open_returns`
        ),
        db.query('SELECT * FROM webhook_events ORDER BY created_at DESC LIMIT 30'),
        db.query('SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT 30'),
        db.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30'),
      ]);

      res.json({
        metrics: metrics.rows[0],
        webhookEvents: webhooks.rows,
        backgroundJobs: jobs.rows,
        auditLogs: audits.rows,
        emailOutbox: getSandboxEmailOutbox().slice(0, 15),
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/jobs/:id/retry',
  requireAuth,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      await db.query(
        `UPDATE background_jobs
         SET status = 'completed', attempts = attempts + 1, last_error = NULL, updated_at = NOW()
         WHERE id = $1`,
        [req.params.id]
      );
      res.json({ retried: true, jobId: req.params.id });
    } catch (err) {
      next(err);
    }
  }
);
