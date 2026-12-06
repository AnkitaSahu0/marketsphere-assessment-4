import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import {
  createSandboxPaymentIntent,
  sendTransactionalEmail,
} from '../../infra/integrations.js';
import { evaluatePricingRemote, type PromotionInput } from '../../infra/pricingClient.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();

const checkoutSchema = z.object({
  shippingAddress: z.object({
    fullName: z.string().min(2).max(120),
    line1: z.string().min(4).max(200),
    city: z.string().min(2).max(100),
    state: z.string().min(2).max(60),
    postalCode: z.string().min(3).max(20),
    country: z.string().min(2).max(4).default('US'),
  }),
  shippingMethod: z.enum(['standard', 'express']).default('standard'),
  promoCode: z.string().max(64).nullable().optional(),
  items: z
    .array(
      z.object({
        variantId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
      })
    )
    .optional(),
  autoCaptureSandbox: z.boolean().default(false),
});

router.post('/', requireAuth, validateBody(checkoutSchema), async (req, res, next) => {
  try {
    const db = await getDb();
    const userId = req.user!.id;
    const idempotencyKey =
      req.header('idempotency-key')?.trim() || crypto.randomUUID();
    const requestHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(req.body))
      .digest('hex');

    // Check existing idempotency key first
    const existingIdem = await db.query<{
      request_hash: string;
      response_status: number;
      response_body: unknown;
    }>(
      'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE key = $1 AND scope = $2',
      [idempotencyKey, `checkout:${userId}`]
    );
    if (existingIdem.rows[0]) {
      if (existingIdem.rows[0].request_hash !== requestHash) {
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key reused with a different checkout payload'
        );
      }
      return res
        .status(existingIdem.rows[0].response_status)
        .json(existingIdem.rows[0].response_body);
    }

    const body = req.body as z.infer<typeof checkoutSchema>;

    // Resolve items from explicit payload or active cart
    let requestedItems = body.items;
    let activeCartId: string | null = null;
    let cartPromo: string | null = null;

    if (!requestedItems || requestedItems.length === 0) {
      const cartRes = await db.query<{ id: string; promo_code: string | null }>(
        'SELECT id, promo_code FROM carts WHERE user_id = $1',
        [userId]
      );
      if (!cartRes.rows[0]) {
        throw new AppError(400, 'EMPTY_CART', 'Your cart is empty');
      }
      activeCartId = cartRes.rows[0].id;
      cartPromo = cartRes.rows[0].promo_code;
      const itemsRes = await db.query<{ variant_id: string; quantity: number }>(
        'SELECT variant_id, quantity FROM cart_items WHERE cart_id = $1 ORDER BY variant_id ASC',
        [activeCartId]
      );
      requestedItems = itemsRes.rows.map((r) => ({
        variantId: r.variant_id,
        quantity: r.quantity,
      }));
    }

    if (!requestedItems || requestedItems.length === 0) {
      throw new AppError(400, 'EMPTY_CART', 'No items provided for checkout');
    }

    // Sort deterministically to prevent lock ordering deadlocks
    const sortedItems = [...requestedItems].sort((a, b) =>
      a.variantId.localeCompare(b.variantId)
    );

    const promoToApply =
      body.promoCode !== undefined ? body.promoCode : cartPromo;

    const checkoutResult = await db.withTransaction(async (tx) => {
      // Double check idempotency inside transaction
      const innerIdem = await tx.query<{
        response_status: number;
        response_body: unknown;
      }>(
        'SELECT response_status, response_body FROM idempotency_keys WHERE key = $1 AND scope = $2',
        [idempotencyKey, `checkout:${userId}`]
      );
      if (innerIdem.rows[0]) {
        return {
          status: innerIdem.rows[0].response_status,
          body: innerIdem.rows[0].response_body,
          deduplicated: true,
        };
      }

      // 1. Validate variant metadata + lock inventory rows FOR UPDATE
      const pricingLines: Array<{
        variant_id: string;
        product_id: string;
        seller_id: string;
        category_slug: string;
        sku: string;
        product_title: string;
        variant_title: string;
        warehouse_id: string;
        quantity: number;
        unit_price_cents: number;
        weight_grams: number;
        seller_commission_bps: number;
      }> = [];

      for (const reqItem of sortedItems) {
        const metaRes = await tx.query<{
          variant_id: string;
          product_id: string;
          seller_id: string;
          category_slug: string;
          sku: string;
          product_title: string;
          variant_title: string;
          price_cents: number;
          weight_grams: number;
          commission_rate_bps: number;
        }>(
          `SELECT pv.id AS variant_id, p.id AS product_id, s.id AS seller_id,
                  c.slug AS category_slug, pv.sku, p.title AS product_title,
                  pv.title AS variant_title, pv.price_cents, pv.weight_grams,
                  s.commission_rate_bps
           FROM product_variants pv
           JOIN products p ON p.id = pv.product_id
           JOIN categories c ON c.id = p.category_id
           JOIN sellers s ON s.id = p.seller_id
           WHERE pv.id = $1 AND pv.is_active = TRUE AND p.status = 'active' AND s.status = 'approved'`,
          [reqItem.variantId]
        );
        const meta = metaRes.rows[0];
        if (!meta) {
          throw new AppError(
            404,
            'VARIANT_UNAVAILABLE',
            `SKU ${reqItem.variantId} is not available for purchase`
          );
        }

        // Row-level lock on inventory_balances prevents concurrent overselling
        const balRes = await tx.query<{
          id: string;
          warehouse_id: string;
          on_hand: number;
          reserved: number;
        }>(
          `SELECT id, warehouse_id, on_hand, reserved
           FROM inventory_balances
           WHERE variant_id = $1
           ORDER BY (on_hand - reserved) DESC, warehouse_id ASC
           FOR UPDATE`,
          [reqItem.variantId]
        );

        const chosenWh = balRes.rows.find(
          (b) => b.on_hand - b.reserved >= reqItem.quantity
        );
        if (!chosenWh) {
          const totalAvail = balRes.rows.reduce(
            (sum, b) => sum + Math.max(0, b.on_hand - b.reserved),
            0
          );
          throw new AppError(
            409,
            'INSUFFICIENT_STOCK',
            `Insufficient available stock for ${meta.sku}. Requested ${reqItem.quantity}, available ${totalAvail}.`
          );
        }

        await tx.query(
          `UPDATE inventory_balances
           SET reserved = reserved + $1, updated_at = NOW()
           WHERE id = $2`,
          [reqItem.quantity, chosenWh.id]
        );

        pricingLines.push({
          ...meta,
          warehouse_id: chosenWh.warehouse_id,
          quantity: reqItem.quantity,
          unit_price_cents: meta.price_cents,
          seller_commission_bps: meta.commission_rate_bps,
        });
      }

      // 2. Validate promotion with row lock if supplied
      let promoInput: PromotionInput | null = null;
      let promoId: string | null = null;
      if (promoToApply) {
        const promoRes = await tx.query<{
          id: string;
          code: string;
          discount_type: 'percentage' | 'fixed_cents';
          discount_value: number;
          min_subtotal_cents: number;
          max_discount_cents: number | null;
          category_slug: string | null;
          max_uses: number | null;
          per_user_limit: number;
          uses_count: number;
          starts_at: string;
          ends_at: string;
          is_active: boolean;
        }>(
          `SELECT * FROM promotions WHERE UPPER(code) = UPPER($1) FOR UPDATE`,
          [promoToApply]
        );
        const promo = promoRes.rows[0];
        if (!promo || !promo.is_active) {
          throw new AppError(400, 'INVALID_PROMO', 'Promotion code is invalid or inactive');
        }
        if (
          new Date(promo.starts_at).getTime() > Date.now() ||
          new Date(promo.ends_at).getTime() < Date.now()
        ) {
          throw new AppError(400, 'PROMO_EXPIRED', 'Promotion code has expired');
        }
        if (promo.max_uses !== null && promo.uses_count >= promo.max_uses) {
          throw new AppError(409, 'PROMO_EXHAUSTED', 'Promotion redemption limit reached');
        }
        const userRedRes = await tx.query<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM promotion_redemptions WHERE promotion_id = $1 AND user_id = $2',
          [promo.id, userId]
        );
        if (Number(userRedRes.rows[0]?.count || '0') >= promo.per_user_limit) {
          throw new AppError(
            409,
            'PROMO_USER_LIMIT',
            'You have already reached the per-user limit for this promotion'
          );
        }
        promoId = promo.id;
        promoInput = {
          code: promo.code,
          discount_type: promo.discount_type,
          discount_value: promo.discount_value,
          min_subtotal_cents: promo.min_subtotal_cents,
          max_discount_cents: promo.max_discount_cents,
          category_slug: promo.category_slug,
        };
      }

      // 3. Authoritative Pricing Evaluation via Python FastAPI Engine
      const { result: pricing } = await evaluatePricingRemote(
        {
          currency: 'USD',
          items: pricingLines.map((l) => ({
            variant_id: l.variant_id,
            product_id: l.product_id,
            seller_id: l.seller_id,
            category_slug: l.category_slug,
            sku: l.sku,
            quantity: l.quantity,
            unit_price_cents: l.unit_price_cents,
            weight_grams: l.weight_grams,
            seller_commission_bps: l.seller_commission_bps,
          })),
          promotion: promoInput,
          shipping_method: body.shippingMethod,
        },
        req.requestId
      );

      // 4. Create Order, Order Items, Stock Reservations & Ledger
      const orderId = crypto.randomUUID();
      const orderNumber = `MS-${new Date().getFullYear()}-${orderId.slice(0, 6).toUpperCase()}`;
      const initialOrderStatus = body.autoCaptureSandbox
        ? 'processing'
        : 'awaiting_payment';

      await tx.query(
        `INSERT INTO orders (id, order_number, customer_id, status, currency, subtotal_cents, discount_cents, shipping_cents, tax_cents, total_cents, promo_code, shipping_address, shipping_method, idempotency_key)
         VALUES ($1, $2, $3, $4, 'USD', $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
        [
          orderId,
          orderNumber,
          userId,
          initialOrderStatus,
          pricing.subtotal_cents,
          pricing.discount_cents,
          pricing.shipping_cents,
          pricing.tax_cents,
          pricing.total_cents,
          pricing.promotion_applied ? promoInput?.code || null : null,
          JSON.stringify(body.shippingAddress),
          body.shippingMethod,
          idempotencyKey,
        ]
      );

      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      for (let i = 0; i < pricingLines.length; i++) {
        const line = pricingLines[i];
        const priced = pricing.lines[i];
        const orderItemId = crypto.randomUUID();
        const resId = crypto.randomUUID();

        await tx.query(
          `INSERT INTO order_items (id, order_id, seller_id, product_id, variant_id, warehouse_id, sku, product_title, variant_title, quantity, unit_price_cents, discount_share_cents, commission_cents, line_total_cents, fulfillment_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'pending')`,
          [
            orderItemId,
            orderId,
            line.seller_id,
            line.product_id,
            line.variant_id,
            line.warehouse_id,
            line.sku,
            line.product_title,
            line.variant_title,
            line.quantity,
            line.unit_price_cents,
            priced.discount_share_cents,
            priced.commission_cents,
            priced.taxable_amount_cents,
          ]
        );

        await tx.query(
          `INSERT INTO stock_reservations (id, variant_id, warehouse_id, cart_id, order_id, user_id, quantity, status, expires_at, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            resId,
            line.variant_id,
            line.warehouse_id,
            activeCartId,
            orderId,
            userId,
            line.quantity,
            body.autoCaptureSandbox ? 'committed' : 'active',
            expiresAt,
            `res:${orderId}:${line.variant_id}`,
          ]
        );

        await tx.query(
          `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
           VALUES ($1, $2, $3, 'reserve', 0, $4, 'order', $5, $6, $7, 'Checkout reservation')`,
          [
            crypto.randomUUID(),
            line.variant_id,
            line.warehouse_id,
            line.quantity,
            orderId,
            `ledger:res:${orderId}:${line.variant_id}`,
            userId,
          ]
        );

        if (body.autoCaptureSandbox) {
          await tx.query(
            `UPDATE inventory_balances
             SET on_hand = on_hand - $1, reserved = reserved - $1, updated_at = NOW()
             WHERE variant_id = $2 AND warehouse_id = $3`,
            [line.quantity, line.variant_id, line.warehouse_id]
          );
          await tx.query(
            `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
             VALUES ($1, $2, $3, 'commit', $4, $5, 'order', $6, $7, $8, 'Sandbox immediate capture commit')`,
            [
              crypto.randomUUID(),
              line.variant_id,
              line.warehouse_id,
              -line.quantity,
              -line.quantity,
              orderId,
              `ledger:commit:${orderId}:${line.variant_id}`,
              userId,
            ]
          );
        }

        await tx.query(
          `INSERT INTO browsing_events (id, user_id, product_id, event_type) VALUES ($1, $2, $3, 'purchase')`,
          [crypto.randomUUID(), userId, line.product_id]
        );
      }

      if (promoId && pricing.promotion_applied) {
        await tx.query(
          `UPDATE promotions SET uses_count = uses_count + 1 WHERE id = $1`,
          [promoId]
        );
        await tx.query(
          `INSERT INTO promotion_redemptions (id, promotion_id, user_id, order_id, discount_cents)
           VALUES ($1, $2, $3, $4, $5)`,
          [crypto.randomUUID(), promoId, userId, orderId, pricing.discount_cents]
        );
      }

      const intent = await createSandboxPaymentIntent({
        orderId,
        amountCents: pricing.total_cents,
        idempotencyKey: `pay:${idempotencyKey}`,
      });
      const paymentId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO payments (id, order_id, provider, provider_payment_id, status, amount_cents, idempotency_key)
         VALUES ($1, $2, 'sandbox_pay', $3, $4, $5, $6)`,
        [
          paymentId,
          orderId,
          intent.providerPaymentId,
          body.autoCaptureSandbox ? 'captured' : 'requires_payment',
          pricing.total_cents,
          `pay:${idempotencyKey}`,
        ]
      );

      if (activeCartId) {
        await tx.query('DELETE FROM cart_items WHERE cart_id = $1', [activeCartId]);
        await tx.query('UPDATE carts SET promo_code = NULL WHERE id = $1', [
          activeCartId,
        ]);
      }

      const responseBody = {
        order: {
          id: orderId,
          orderNumber,
          status: initialOrderStatus,
          subtotalCents: pricing.subtotal_cents,
          discountCents: pricing.discount_cents,
          shippingCents: pricing.shipping_cents,
          taxCents: pricing.tax_cents,
          totalCents: pricing.total_cents,
        },
        payment: {
          id: paymentId,
          providerPaymentId: intent.providerPaymentId,
          status: body.autoCaptureSandbox ? 'captured' : 'requires_payment',
          amountCents: pricing.total_cents,
        },
        reservationExpiresAt: expiresAt,
      };

      await tx.query(
        `INSERT INTO idempotency_keys (key, scope, user_id, request_hash, response_status, response_body)
         VALUES ($1, $2, $3, $4, 201, $5::jsonb)`,
        [
          idempotencyKey,
          `checkout:${userId}`,
          userId,
          requestHash,
          JSON.stringify(responseBody),
        ]
      );

      return { status: 201, body: responseBody, deduplicated: false };
    });

    await cache.invalidatePrefix('catalog:');
    if (!checkoutResult.deduplicated) {
      await sendTransactionalEmail({
        to: req.user!.email,
        subject: `MarketSphere Order Confirmation`,
        template: 'order_created',
      });
    }
    res.status(checkoutResult.status).json(checkoutResult.body);
  } catch (err) {
    next(err);
  }
});

export default router;
