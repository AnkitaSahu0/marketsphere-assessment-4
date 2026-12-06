import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import {
  createSandboxShipmentLabel,
  sendTransactionalEmail,
} from '../../infra/integrations.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();

const shipSchema = z.object({
  orderItemIds: z.array(z.string().uuid()).min(1),
  carrier: z.string().min(2).max(80).default('MarketShip Express'),
});

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    const role = req.user!.role;

    if (role === 'customer') {
      const orders = await db.query(
        `SELECT o.*,
                COALESCE((
                  SELECT json_agg(json_build_object(
                    'id', oi.id,
                    'sku', oi.sku,
                    'product_title', oi.product_title,
                    'variant_title', oi.variant_title,
                    'quantity', oi.quantity,
                    'unit_price_cents', oi.unit_price_cents,
                    'line_total_cents', oi.line_total_cents,
                    'fulfillment_status', oi.fulfillment_status
                  )) FROM order_items oi WHERE oi.order_id = o.id
                ), '[]'::json) AS items
         FROM orders o
         WHERE o.customer_id = $1
         ORDER BY o.created_at DESC`,
        [req.user!.id]
      );
      return res.json({ orders: orders.rows });
    }

    if (role === 'seller') {
      const orders = await db.query(
        `SELECT o.id, o.order_number, o.status, o.created_at,
                o.shipping_method, o.shipping_address,
                (
                  SELECT json_agg(json_build_object(
                    'id', oi.id,
                    'sku', oi.sku,
                    'product_title', oi.product_title,
                    'variant_title', oi.variant_title,
                    'quantity', oi.quantity,
                    'line_total_cents', oi.line_total_cents,
                    'commission_cents', oi.commission_cents,
                    'fulfillment_status', oi.fulfillment_status,
                    'warehouse_id', oi.warehouse_id
                  ))
                  FROM order_items oi
                  WHERE oi.order_id = o.id AND oi.seller_id = $1
                ) AS items
         FROM orders o
         WHERE EXISTS (
           SELECT 1 FROM order_items oi2
           WHERE oi2.order_id = o.id AND oi2.seller_id = $1
         )
         ORDER BY o.created_at DESC`,
        [req.user!.sellerId]
      );
      return res.json({ orders: orders.rows });
    }

    // warehouse_operator, support_agent, admin
    const orders = await db.query(
      `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'id', oi.id,
                  'seller_id', oi.seller_id,
                  'sku', oi.sku,
                  'product_title', oi.product_title,
                  'variant_title', oi.variant_title,
                  'quantity', oi.quantity,
                  'line_total_cents', oi.line_total_cents,
                  'fulfillment_status', oi.fulfillment_status,
                  'warehouse_id', oi.warehouse_id
                )) FROM order_items oi WHERE oi.order_id = o.id
              ), '[]'::json) AS items
       FROM orders o
       JOIN users u ON u.id = o.customer_id
       ORDER BY o.created_at DESC
       LIMIT 100`
    );
    res.json({ orders: orders.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    const orderRes = await db.query<{
      id: string;
      customer_id: string;
      order_number: string;
      status: string;
      subtotal_cents: number;
      discount_cents: number;
      shipping_cents: number;
      tax_cents: number;
      total_cents: number;
      promo_code: string | null;
      shipping_address: unknown;
      shipping_method: string;
      created_at: string;
    }>('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    const order = orderRes.rows[0];
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }

    if (req.user!.role === 'customer' && order.customer_id !== req.user!.id) {
      throw new AppError(
        403,
        'FORBIDDEN_ORDER_PRIVACY',
        'You do not have permission to view this order'
      );
    }

    const itemsWhere =
      req.user!.role === 'seller'
        ? 'oi.order_id = $1 AND oi.seller_id = $2'
        : 'oi.order_id = $1';
    const itemsParams =
      req.user!.role === 'seller'
        ? [order.id, req.user!.sellerId]
        : [order.id];

    const [itemsRes, payRes, shipRes, retRes] = await Promise.all([
      db.query(
        `SELECT oi.*, s.store_name AS seller_name
         FROM order_items oi
         JOIN sellers s ON s.id = oi.seller_id
         WHERE ${itemsWhere}`,
        itemsParams
      ),
      db.query(
        'SELECT id, provider, provider_payment_id, status, amount_cents, refunded_cents, created_at FROM payments WHERE order_id = $1',
        [order.id]
      ),
      db.query(
        'SELECT * FROM shipments WHERE order_id = $1 ORDER BY created_at DESC',
        [order.id]
      ),
      db.query(
        'SELECT * FROM returns WHERE order_id = $1 ORDER BY created_at DESC',
        [order.id]
      ),
    ]);

    if (req.user!.role === 'seller' && itemsRes.rows.length === 0) {
      throw new AppError(
        403,
        'FORBIDDEN_ORDER_PRIVACY',
        'This order contains no items belonging to your store'
      );
    }

    res.json({
      order,
      items: itemsRes.rows,
      payments: payRes.rows,
      shipments: shipRes.rows,
      returns: retRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/shipments',
  requireAuth,
  requireRole('seller', 'warehouse_operator', 'admin'),
  validateBody(shipSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const orderRes = await db.query<{
        id: string;
        order_number: string;
        status: string;
        customer_id: string;
      }>('SELECT id, order_number, status, customer_id FROM orders WHERE id = $1', [
        req.params.id,
      ]);
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      }
      if (!['paid', 'processing', 'partially_shipped'].includes(order.status)) {
        throw new AppError(
          409,
          'INVALID_ORDER_STATE',
          `Cannot create shipment when order status is '${order.status}'`
        );
      }

      const { orderItemIds, carrier } = req.body as z.infer<typeof shipSchema>;

      const shipment = await db.withTransaction(async (tx) => {
        const itemsRes = await tx.query<{
          id: string;
          seller_id: string;
          warehouse_id: string;
          quantity: number;
          fulfillment_status: string;
        }>(
          `SELECT id, seller_id, warehouse_id, quantity, fulfillment_status
           FROM order_items
           WHERE order_id = $1 AND id = ANY($2::uuid[])`,
          [order.id, orderItemIds]
        );
        if (itemsRes.rows.length !== orderItemIds.length) {
          throw new AppError(
            400,
            'INVALID_ORDER_ITEMS',
            'One or more order items do not belong to this order'
          );
        }

        for (const item of itemsRes.rows) {
          if (req.user!.role === 'seller' && item.seller_id !== req.user!.sellerId) {
            throw new AppError(
              403,
              'FORBIDDEN_OWNERSHIP',
              'Sellers can only fulfill their own line items'
            );
          }
          if (!['pending', 'picking', 'packed'].includes(item.fulfillment_status)) {
            throw new AppError(
              409,
              'ALREADY_FULFILLED',
              `Order item ${item.id} is already '${item.fulfillment_status}'`
            );
          }
        }

        const first = itemsRes.rows[0];
        const label = await createSandboxShipmentLabel({
          orderNumber: order.order_number,
          sellerId: first.seller_id,
          carrier,
        });

        const shipmentId = crypto.randomUUID();
        await tx.query(
          `INSERT INTO shipments (id, order_id, seller_id, warehouse_id, carrier, tracking_number, label_url, status, shipped_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'in_transit', NOW())`,
          [
            shipmentId,
            order.id,
            first.seller_id,
            first.warehouse_id,
            label.carrier,
            label.trackingNumber,
            label.labelUrl,
          ]
        );

        for (const item of itemsRes.rows) {
          await tx.query(
            `INSERT INTO shipment_items (id, shipment_id, order_item_id, quantity) VALUES ($1, $2, $3, $4)`,
            [crypto.randomUUID(), shipmentId, item.id, item.quantity]
          );
          await tx.query(
            `UPDATE order_items SET fulfillment_status = 'shipped' WHERE id = $1`,
            [item.id]
          );
        }

        const remainingRes = await tx.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM order_items
           WHERE order_id = $1 AND fulfillment_status IN ('pending', 'picking', 'packed')`,
          [order.id]
        );
        const remaining = Number(remainingRes.rows[0]?.count || '0');
        const nextOrderStatus = remaining === 0 ? 'shipped' : 'partially_shipped';

        await tx.query(
          `UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2`,
          [nextOrderStatus, order.id]
        );

        return {
          id: shipmentId,
          carrier: label.carrier,
          trackingNumber: label.trackingNumber,
          labelUrl: label.labelUrl,
          orderStatus: nextOrderStatus,
        };
      });

      const cust = await db.query<{ email: string }>(
        'SELECT email FROM users WHERE id = $1',
        [order.customer_id]
      );
      if (cust.rows[0]) {
        await sendTransactionalEmail({
          to: cust.rows[0].email,
          subject: `Shipment dispatched for ${order.order_number}`,
          template: 'shipment_dispatched',
        });
      }

      res.status(201).json({ shipment });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    const result = await db.withTransaction(async (tx) => {
      const oRes = await tx.query<{
        id: string;
        customer_id: string;
        status: string;
      }>('SELECT id, customer_id, status FROM orders WHERE id = $1 FOR UPDATE', [
        req.params.id,
      ]);
      const order = oRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      }
      if (req.user!.role === 'customer' && order.customer_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'Not your order');
      }
      if (order.status !== 'awaiting_payment') {
        throw new AppError(
          409,
          'CANNOT_CANCEL',
          `Only awaiting_payment orders can be cancelled directly (current: ${order.status})`
        );
      }

      const activeRes = await tx.query<{
        id: string;
        variant_id: string;
        warehouse_id: string;
        quantity: number;
      }>(
        `SELECT id, variant_id, warehouse_id, quantity FROM stock_reservations
         WHERE order_id = $1 AND status = 'active' FOR UPDATE`,
        [order.id]
      );

      for (const r of activeRes.rows) {
        await tx.query(
          `UPDATE stock_reservations SET status = 'released', updated_at = NOW() WHERE id = $1`,
          [r.id]
        );
        await tx.query(
          `UPDATE inventory_balances SET reserved = GREATEST(0, reserved - $1), updated_at = NOW()
           WHERE variant_id = $2 AND warehouse_id = $3`,
          [r.quantity, r.variant_id, r.warehouse_id]
        );
        await tx.query(
          `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
           VALUES ($1, $2, $3, 'release', 0, $4, 'order_cancel', $5, $6, $7, 'Cancelled order released stock')
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            crypto.randomUUID(),
            r.variant_id,
            r.warehouse_id,
            -r.quantity,
            order.id,
            `cancel:${r.id}`,
            req.user!.id,
          ]
        );
      }

      await tx.query(
        `UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
        [order.id]
      );
      await tx.query(
        `UPDATE order_items SET fulfillment_status = 'cancelled' WHERE order_id = $1`,
        [order.id]
      );
      return { orderId: order.id, status: 'cancelled' };
    });

    await cache.invalidatePrefix('catalog:');
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
