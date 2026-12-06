import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import { expireStaleReservations } from '../../infra/jobs.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();

const adjustStockSchema = z.object({
  variantId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  deltaOnHand: z.number().int().min(-10000).max(10000),
  note: z.string().min(2).max(240),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

router.get('/warehouses', async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query(
      'SELECT id, code, name, city, region, country FROM warehouses WHERE is_active = TRUE ORDER BY code ASC'
    );
    res.json({ warehouses: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.get(
  '/',
  requireAuth,
  requireRole('seller', 'warehouse_operator', 'admin'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const isSeller = req.user!.role === 'seller';
      const rows = await db.query(
        `SELECT ib.id, ib.variant_id, ib.warehouse_id, ib.on_hand, ib.reserved,
                (ib.on_hand - ib.reserved)::int AS available,
                ib.reorder_point, ib.updated_at,
                pv.sku, pv.title AS variant_title, pv.price_cents,
                p.id AS product_id, p.title AS product_title,
                s.id AS seller_id, s.store_name AS seller_name,
                w.code AS warehouse_code, w.name AS warehouse_name
         FROM inventory_balances ib
         JOIN product_variants pv ON pv.id = ib.variant_id
         JOIN products p ON p.id = pv.product_id
         JOIN sellers s ON s.id = p.seller_id
         JOIN warehouses w ON w.id = ib.warehouse_id
         ${isSeller ? 'WHERE s.user_id = $1' : ''}
         ORDER BY p.title ASC, pv.sku ASC, w.code ASC`,
        isSeller ? [req.user!.id] : []
      );
      res.json({ inventory: rows.rows });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/ledger',
  requireAuth,
  requireRole('seller', 'warehouse_operator', 'admin'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const isSeller = req.user!.role === 'seller';
      const rows = await db.query(
        `SELECT sl.*, pv.sku, p.title AS product_title, w.code AS warehouse_code
         FROM stock_ledger sl
         JOIN product_variants pv ON pv.id = sl.variant_id
         JOIN products p ON p.id = pv.product_id
         JOIN sellers s ON s.id = p.seller_id
         JOIN warehouses w ON w.id = sl.warehouse_id
         ${isSeller ? 'WHERE s.user_id = $1' : ''}
         ORDER BY sl.created_at DESC
         LIMIT 100`,
        isSeller ? [req.user!.id] : []
      );
      res.json({ ledger: rows.rows });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/reservations',
  requireAuth,
  requireRole('warehouse_operator', 'admin'),
  async (_req, res, next) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT sr.*, pv.sku, p.title AS product_title, w.code AS warehouse_code, o.order_number
         FROM stock_reservations sr
         JOIN product_variants pv ON pv.id = sr.variant_id
         JOIN products p ON p.id = pv.product_id
         JOIN warehouses w ON w.id = sr.warehouse_id
         LEFT JOIN orders o ON o.id = sr.order_id
         ORDER BY sr.created_at DESC
         LIMIT 100`
      );
      res.json({ reservations: rows.rows });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/adjust',
  requireAuth,
  requireRole('seller', 'warehouse_operator', 'admin'),
  validateBody(adjustStockSchema),
  async (req, res, next) => {
    try {
      const { variantId, warehouseId, deltaOnHand, note, idempotencyKey } =
        req.body;
      const db = await getDb();

      // Verify ownership for seller role
      if (req.user!.role === 'seller') {
        const ownCheck = await db.query<{ seller_id: string }>(
          `SELECT p.seller_id FROM product_variants pv
           JOIN products p ON p.id = pv.product_id
           WHERE pv.id = $1`,
          [variantId]
        );
        if (!ownCheck.rows[0] || ownCheck.rows[0].seller_id !== req.user!.sellerId) {
          throw new AppError(
            403,
            'FORBIDDEN_OWNERSHIP',
            'Sellers may only adjust stock for their own SKUs'
          );
        }
      }

      const idemKey =
        idempotencyKey || `adj:${variantId}:${warehouseId}:${crypto.randomUUID()}`;

      const updated = await db.withTransaction(async (tx) => {
        // Idempotent ledger check
        const dup = await tx.query<{ id: string }>(
          'SELECT id FROM stock_ledger WHERE idempotency_key = $1',
          [idemKey]
        );
        if (dup.rows[0]) {
          const cur = await tx.query(
            'SELECT * FROM inventory_balances WHERE variant_id = $1 AND warehouse_id = $2',
            [variantId, warehouseId]
          );
          return { balance: cur.rows[0], deduplicated: true };
        }

        const balRes = await tx.query<{
          id: string;
          on_hand: number;
          reserved: number;
        }>(
          `SELECT id, on_hand, reserved FROM inventory_balances
           WHERE variant_id = $1 AND warehouse_id = $2
           FOR UPDATE`,
          [variantId, warehouseId]
        );

        let currentOnHand = balRes.rows[0]?.on_hand ?? 0;
        let currentReserved = balRes.rows[0]?.reserved ?? 0;
        const nextOnHand = currentOnHand + deltaOnHand;

        if (nextOnHand < currentReserved) {
          throw new AppError(
            409,
            'STOCK_BELOW_RESERVED',
            `Cannot reduce on-hand stock (${nextOnHand}) below active reservations (${currentReserved})`
          );
        }

        if (balRes.rows[0]) {
          await tx.query(
            `UPDATE inventory_balances SET on_hand = $1, updated_at = NOW() WHERE id = $2`,
            [nextOnHand, balRes.rows[0].id]
          );
        } else {
          await tx.query(
            `INSERT INTO inventory_balances (id, variant_id, warehouse_id, on_hand, reserved)
             VALUES ($1, $2, $3, $4, 0)`,
            [crypto.randomUUID(), variantId, warehouseId, nextOnHand]
          );
        }

        await tx.query(
          `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
           VALUES ($1, $2, $3, 'adjustment', $4, 0, 'manual_adjust', $5, $6, $7, $8)`,
          [
            crypto.randomUUID(),
            variantId,
            warehouseId,
            deltaOnHand,
            variantId,
            idemKey,
            req.user!.id,
            note,
          ]
        );

        const after = await tx.query(
          'SELECT *, (on_hand - reserved)::int AS available FROM inventory_balances WHERE variant_id = $1 AND warehouse_id = $2',
          [variantId, warehouseId]
        );
        return { balance: after.rows[0], deduplicated: false };
      });

      await cache.invalidatePrefix('catalog:');
      res.json(updated);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/reservations/expire',
  requireAuth,
  requireRole('warehouse_operator', 'admin'),
  async (_req, res, next) => {
    try {
      const releasedCount = await expireStaleReservations();
      await cache.invalidatePrefix('catalog:');
      res.json({ releasedCount });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
