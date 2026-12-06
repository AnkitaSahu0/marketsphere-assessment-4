import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/pool.js';
import { evaluatePricingRemote } from '../../infra/pricingClient.js';
import { optionalAuth } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();

const addItemSchema = z.object({
  variantId: z.string().uuid(),
  quantity: z.number().int().min(1).max(50).default(1),
});

const updateItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

const promoSchema = z.object({
  code: z.string().max(64).nullable(),
});

function getSessionToken(req: { header: (n: string) => string | undefined }): string | null {
  const token = req.header('x-cart-session');
  return token && token.length >= 8 && token.length <= 128 ? token : null;
}

async function resolveOrCreateCart(
  userId: string | undefined,
  sessionToken: string | null
): Promise<{ id: string; promo_code: string | null } | null> {
  const db = await getDb();
  if (userId) {
    const existing = await db.query<{ id: string; promo_code: string | null }>(
      'SELECT id, promo_code FROM carts WHERE user_id = $1',
      [userId]
    );
    if (existing.rows[0]) return existing.rows[0];
    const id = crypto.randomUUID();
    await db.query('INSERT INTO carts (id, user_id) VALUES ($1, $2)', [
      id,
      userId,
    ]);
    return { id, promo_code: null };
  }

  if (!sessionToken) return null;
  const existing = await db.query<{ id: string; promo_code: string | null }>(
    'SELECT id, promo_code FROM carts WHERE session_token = $1',
    [sessionToken]
  );
  if (existing.rows[0]) return existing.rows[0];
  const id = crypto.randomUUID();
  await db.query('INSERT INTO carts (id, session_token) VALUES ($1, $2)', [
    id,
    sessionToken,
  ]);
  return { id, promo_code: null };
}

export async function buildCartView(
  cartId: string,
  promoCode: string | null,
  userId?: string,
  shippingMethod: 'standard' | 'express' = 'standard',
  requestId?: string
) {
  const db = await getDb();
  const rows = await db.query<{
    cart_item_id: string;
    variant_id: string;
    quantity: number;
    sku: string;
    variant_title: string;
    price_cents: number;
    weight_grams: number;
    product_id: string;
    product_title: string;
    product_slug: string;
    image_url: string;
    category_slug: string;
    seller_id: string;
    seller_name: string;
    commission_rate_bps: number;
    available_stock: number;
  }>(
    `SELECT ci.id AS cart_item_id, ci.variant_id, ci.quantity,
            pv.sku, pv.title AS variant_title, pv.price_cents, pv.weight_grams,
            p.id AS product_id, p.title AS product_title, p.slug AS product_slug, p.image_url,
            c.slug AS category_slug,
            s.id AS seller_id, s.store_name AS seller_name, s.commission_rate_bps,
            COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0)::int AS available_stock
     FROM cart_items ci
     JOIN product_variants pv ON pv.id = ci.variant_id
     JOIN products p ON p.id = pv.product_id
     JOIN categories c ON c.id = p.category_id
     JOIN sellers s ON s.id = p.seller_id
     LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
     WHERE ci.cart_id = $1
     GROUP BY ci.id, pv.id, p.id, c.slug, s.id
     ORDER BY p.title ASC`,
    [cartId]
  );

  if (rows.rows.length === 0) {
    return {
      cartId,
      items: [],
      promoCode: null,
      pricing: {
        currency: 'USD',
        subtotal_cents: 0,
        discount_cents: 0,
        shipping_cents: 0,
        tax_cents: 0,
        total_cents: 0,
        promotion_applied: false,
        promotion_reason: 'empty_cart',
      },
      engine: 'fastapi',
    };
  }

  let promoInput = null;
  let promoRejection: string | null = null;
  if (promoCode) {
    const pRes = await db.query<{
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
    }>('SELECT * FROM promotions WHERE UPPER(code) = UPPER($1)', [promoCode]);
    const promo = pRes.rows[0];

    if (!promo || !promo.is_active) {
      promoRejection = 'invalid_or_inactive_code';
    } else if (
      new Date(promo.starts_at).getTime() > Date.now() ||
      new Date(promo.ends_at).getTime() < Date.now()
    ) {
      promoRejection = 'promotion_expired';
    } else if (promo.max_uses !== null && promo.uses_count >= promo.max_uses) {
      promoRejection = 'promotion_usage_limit_reached';
    } else if (userId) {
      const redRes = await db.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM promotion_redemptions WHERE promotion_id = $1 AND user_id = $2',
        [promo.id, userId]
      );
      if (Number(redRes.rows[0]?.count || '0') >= promo.per_user_limit) {
        promoRejection = 'per_user_limit_exceeded';
      } else {
        promoInput = {
          code: promo.code,
          discount_type: promo.discount_type,
          discount_value: promo.discount_value,
          min_subtotal_cents: promo.min_subtotal_cents,
          max_discount_cents: promo.max_discount_cents,
          category_slug: promo.category_slug,
        };
      }
    } else {
      promoInput = {
        code: promo.code,
        discount_type: promo.discount_type,
        discount_value: promo.discount_value,
        min_subtotal_cents: promo.min_subtotal_cents,
        max_discount_cents: promo.max_discount_cents,
        category_slug: promo.category_slug,
      };
    }
  }

  const { result, engine } = await evaluatePricingRemote(
    {
      currency: 'USD',
      items: rows.rows.map((r) => ({
        variant_id: r.variant_id,
        product_id: r.product_id,
        seller_id: r.seller_id,
        category_slug: r.category_slug,
        sku: r.sku,
        quantity: r.quantity,
        unit_price_cents: r.price_cents,
        weight_grams: r.weight_grams,
        seller_commission_bps: r.commission_rate_bps,
      })),
      promotion: promoInput,
      shipping_method: shippingMethod,
    },
    requestId
  );

  if (promoRejection) {
    result.promotion_applied = false;
    result.promotion_reason = promoRejection;
  }

  return {
    cartId,
    items: rows.rows,
    promoCode: promoCode?.toUpperCase() || null,
    pricing: result,
    engine,
  };
}

router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const cart = await resolveOrCreateCart(req.user?.id, getSessionToken(req));
    if (!cart) {
      return res.json({
        cartId: null,
        items: [],
        promoCode: null,
        pricing: {
          currency: 'USD',
          subtotal_cents: 0,
          discount_cents: 0,
          shipping_cents: 0,
          tax_cents: 0,
          total_cents: 0,
          promotion_applied: false,
          promotion_reason: 'no_cart',
        },
      });
    }
    const shippingMethod =
      req.query.shippingMethod === 'express' ? 'express' : 'standard';
    const view = await buildCartView(
      cart.id,
      cart.promo_code,
      req.user?.id,
      shippingMethod,
      req.requestId
    );
    res.json(view);
  } catch (err) {
    next(err);
  }
});

router.post('/items', optionalAuth, validateBody(addItemSchema), async (req, res, next) => {
  try {
    const sessionToken = getSessionToken(req);
    const cart = await resolveOrCreateCart(req.user?.id, sessionToken);
    if (!cart) {
      throw new AppError(
        400,
        'CART_SESSION_REQUIRED',
        'Provide X-Cart-Session header or sign in to add items to cart'
      );
    }

    const db = await getDb();
    const { variantId, quantity } = req.body;

    const availRes = await db.query<{ available: number }>(
      `SELECT COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0)::int AS available
       FROM product_variants pv
       LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
       WHERE pv.id = $1 AND pv.is_active = TRUE
       GROUP BY pv.id`,
      [variantId]
    );
    if (!availRes.rows[0]) {
      throw new AppError(404, 'VARIANT_NOT_FOUND', 'Product SKU not found');
    }

    const existingItem = await db.query<{ quantity: number }>(
      'SELECT quantity FROM cart_items WHERE cart_id = $1 AND variant_id = $2',
      [cart.id, variantId]
    );
    const nextQty = (existingItem.rows[0]?.quantity || 0) + quantity;
    if (nextQty > availRes.rows[0].available) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        `Only ${availRes.rows[0].available} units currently available`
      );
    }

    await db.query(
      `INSERT INTO cart_items (id, cart_id, variant_id, quantity)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (cart_id, variant_id)
       DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
      [crypto.randomUUID(), cart.id, variantId, quantity]
    );

    const view = await buildCartView(
      cart.id,
      cart.promo_code,
      req.user?.id,
      'standard',
      req.requestId
    );
    res.status(201).json(view);
  } catch (err) {
    next(err);
  }
});

router.patch('/items/:variantId', optionalAuth, validateBody(updateItemSchema), async (req, res, next) => {
  try {
    const cart = await resolveOrCreateCart(req.user?.id, getSessionToken(req));
    if (!cart) {
      throw new AppError(404, 'CART_NOT_FOUND', 'Cart not found');
    }
    const db = await getDb();
    const { quantity } = req.body;
    const { variantId } = req.params;

    if (quantity === 0) {
      await db.query(
        'DELETE FROM cart_items WHERE cart_id = $1 AND variant_id = $2',
        [cart.id, variantId]
      );
    } else {
      const availRes = await db.query<{ available: number }>(
        `SELECT COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0)::int AS available
         FROM inventory_balances WHERE variant_id = $1`,
        [variantId]
      );
      const avail = availRes.rows[0]?.available ?? 0;
      if (quantity > avail) {
        throw new AppError(
          409,
          'INSUFFICIENT_STOCK',
          `Only ${avail} units currently available`
        );
      }
      await db.query(
        'UPDATE cart_items SET quantity = $1 WHERE cart_id = $2 AND variant_id = $3',
        [quantity, cart.id, variantId]
      );
    }

    const view = await buildCartView(
      cart.id,
      cart.promo_code,
      req.user?.id,
      'standard',
      req.requestId
    );
    res.json(view);
  } catch (err) {
    next(err);
  }
});

router.post('/promo', optionalAuth, validateBody(promoSchema), async (req, res, next) => {
  try {
    const cart = await resolveOrCreateCart(req.user?.id, getSessionToken(req));
    if (!cart) {
      throw new AppError(404, 'CART_NOT_FOUND', 'Cart not found');
    }
    const db = await getDb();
    const code = req.body.code ? req.body.code.trim().toUpperCase() : null;
    await db.query('UPDATE carts SET promo_code = $1, updated_at = NOW() WHERE id = $2', [
      code,
      cart.id,
    ]);
    const view = await buildCartView(
      cart.id,
      code,
      req.user?.id,
      'standard',
      req.requestId
    );
    res.json(view);
  } catch (err) {
    next(err);
  }
});

export default router;
