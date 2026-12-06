import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();

const updateProfileSchema = z.object({
  storeName: z.string().min(2).max(120).optional(),
  businessEmail: z.string().email().optional(),
  taxId: z.string().min(4).max(64).optional(),
  description: z.string().max(1000).optional(),
  payoutAccountLast4: z.string().regex(/^\d{4}$/).optional(),
});

const adminReviewSchema = z.object({
  status: z.enum(['pending', 'under_review', 'approved', 'rejected', 'suspended']),
  commissionRateBps: z.number().int().min(0).max(5000).optional(),
});

router.get('/', async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query(
      `SELECT s.id, s.store_name, s.slug, s.description, s.created_at,
              COUNT(p.id)::int AS active_products
       FROM sellers s
       LEFT JOIN products p ON p.seller_id = s.id AND p.status = 'active'
       WHERE s.status = 'approved'
       GROUP BY s.id
       ORDER BY s.store_name ASC`
    );
    res.json({ sellers: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, requireRole('seller'), async (req, res, next) => {
  try {
    const db = await getDb();
    const sRes = await db.query(
      `SELECT s.* FROM sellers s WHERE s.user_id = $1`,
      [req.user!.id]
    );
    const seller = sRes.rows[0];
    if (!seller) {
      throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller profile not found');
    }

    const [statsRes, settlementsRes] = await Promise.all([
      db.query(
        `SELECT COUNT(DISTINCT oi.order_id)::int AS orders_count,
                COALESCE(SUM(oi.line_total_cents), 0)::int AS gross_sales_cents,
                COALESCE(SUM(oi.commission_cents), 0)::int AS commission_cents
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.seller_id = $1 AND o.status NOT IN ('cancelled', 'awaiting_payment')`,
        [seller.id]
      ),
      db.query(
        `SELECT * FROM seller_settlements WHERE seller_id = $1 ORDER BY created_at DESC`,
        [seller.id]
      ),
    ]);

    res.json({
      seller,
      metrics: statsRes.rows[0],
      settlements: settlementsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/me',
  requireAuth,
  requireRole('seller'),
  validateBody(updateProfileSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const b = req.body;
      const updates: string[] = [];
      const vals: unknown[] = [];

      if (b.storeName) {
        vals.push(b.storeName.trim());
        updates.push(`store_name = $${vals.length}`);
      }
      if (b.businessEmail) {
        vals.push(b.businessEmail.trim());
        updates.push(`business_email = $${vals.length}`);
      }
      if (b.taxId) {
        vals.push(b.taxId.trim());
        updates.push(`tax_id = $${vals.length}`);
      }
      if (b.description !== undefined) {
        vals.push(b.description.trim());
        updates.push(`description = $${vals.length}`);
      }
      if (b.payoutAccountLast4) {
        vals.push(b.payoutAccountLast4);
        updates.push(`payout_account_last4 = $${vals.length}`);
      }

      if (updates.length > 0) {
        vals.push(req.user!.id);
        await db.query(
          `UPDATE sellers SET ${updates.join(', ')}, updated_at = NOW() WHERE user_id = $${vals.length}`,
          vals
        );
      }

      const updated = await db.query('SELECT * FROM sellers WHERE user_id = $1', [
        req.user!.id,
      ]);
      res.json({ seller: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/list',
  requireAuth,
  requireRole('admin'),
  async (_req, res, next) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT s.*, u.full_name AS owner_name, u.email AS owner_email
         FROM sellers s
         JOIN users u ON u.id = s.user_id
         ORDER BY s.created_at DESC`
      );
      res.json({ sellers: rows.rows });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/admin/:id/status',
  requireAuth,
  requireRole('admin'),
  validateBody(adminReviewSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { status, commissionRateBps } = req.body;
      const existing = await db.query<{ id: string }>(
        'SELECT id FROM sellers WHERE id = $1',
        [req.params.id]
      );
      if (!existing.rows[0]) {
        throw new AppError(404, 'SELLER_NOT_FOUND', 'Seller not found');
      }

      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE sellers
           SET status = $1,
               commission_rate_bps = COALESCE($2, commission_rate_bps),
               reviewed_by = $3,
               reviewed_at = NOW(),
               updated_at = NOW()
           WHERE id = $4`,
          [status, commissionRateBps ?? null, req.user!.id, req.params.id]
        );
        await tx.query(
          `INSERT INTO audit_logs (id, actor_user_id, actor_role, action, resource_type, resource_id, metadata, request_id)
           VALUES ($1, $2, $3, 'seller_status_updated', 'seller', $4, $5::jsonb, $6)`,
          [
            crypto.randomUUID(),
            req.user!.id,
            req.user!.role,
            req.params.id,
            JSON.stringify({ status, commissionRateBps }),
            req.requestId || null,
          ]
        );
      });

      await cache.invalidatePrefix('catalog:');
      const updated = await db.query('SELECT * FROM sellers WHERE id = $1', [
        req.params.id,
      ]);
      res.json({ seller: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/settlements',
  requireAuth,
  requireRole('seller', 'admin'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      if (req.user!.role === 'admin') {
        const all = await db.query(
          `SELECT ss.*, s.store_name, s.slug
           FROM seller_settlements ss
           JOIN sellers s ON s.id = ss.seller_id
           ORDER BY ss.created_at DESC`
        );
        return res.json({ settlements: all.rows });
      }
      const own = await db.query(
        `SELECT ss.*, s.store_name, s.slug
         FROM seller_settlements ss
         JOIN sellers s ON s.id = ss.seller_id
         WHERE s.user_id = $1
         ORDER BY ss.created_at DESC`,
        [req.user!.id]
      );
      res.json({ settlements: own.rows });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/settlements/generate',
  requireAuth,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const created: unknown[] = [];
      await db.withTransaction(async (tx) => {
        const sellersRes = await tx.query<{ id: string; store_name: string }>(
          `SELECT id, store_name FROM sellers WHERE status = 'approved'`
        );
        for (const s of sellersRes.rows) {
          const agg = await tx.query<{
            gross: number;
            comm: number;
            refunds: number;
          }>(
            `SELECT
               COALESCE(SUM(oi.line_total_cents), 0)::int AS gross,
               COALESCE(SUM(oi.commission_cents), 0)::int AS comm,
               COALESCE((
                 SELECT SUM(r.refund_amount_cents) FROM returns r
                 WHERE r.seller_id = $1 AND r.status = 'refunded'
               ), 0)::int AS refunds
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             WHERE oi.seller_id = $1 AND o.status IN ('paid', 'processing', 'partially_shipped', 'shipped', 'delivered')`,
            [s.id]
          );
          const row = agg.rows[0];
          const net = Math.max(0, row.gross - row.comm - row.refunds);
          if (row.gross > 0) {
            const stlId = crypto.randomUUID();
            const ref = `STL-${new Date().getFullYear()}-${stlId.slice(0, 6).toUpperCase()}`;
            await tx.query(
              `INSERT INTO seller_settlements (id, seller_id, period_start, period_end, gross_sales_cents, commission_cents, refunds_cents, net_payout_cents, status, payout_reference)
               VALUES ($1, $2, NOW() - INTERVAL '30 days', NOW(), $3, $4, $5, $6, 'approved', $7)`,
              [stlId, s.id, row.gross, row.comm, row.refunds, net, ref]
            );
            created.push({
              id: stlId,
              sellerId: s.id,
              storeName: s.store_name,
              netPayoutCents: net,
              payoutReference: ref,
            });
          }
        }
      });
      res.status(201).json({ settlementsCreated: created });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
