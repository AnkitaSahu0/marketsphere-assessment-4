import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getDb } from '../../db/pool.js';
import { cache } from '../../infra/cache.js';
import { validateAndSaveImageUpload } from '../../infra/integrations.js';
import {
  fetchRecommendationsRemote,
  normalizeFeedRemote,
} from '../../infra/pricingClient.js';
import {
  optionalAuth,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.uploadMaxBytes },
});

const createProductSchema = z.object({
  title: z.string().min(3).max(180),
  categorySlug: z.string().min(2).max(64),
  brand: z.string().min(1).max(80).default('Independent Maker'),
  description: z.string().min(10).max(4000),
  imageUrl: z.string().min(1).max(500).default('/products/headphones.jpg'),
  sku: z.string().min(3).max(40),
  variantTitle: z.string().min(2).max(120).default('Standard Edition'),
  priceCents: z.number().int().positive(),
  compareAtCents: z.number().int().positive().nullable().optional(),
  costCents: z.number().int().min(0).default(0),
  weightGrams: z.number().int().positive().default(500),
  initialStock: z.number().int().min(0).default(10),
  warehouseCode: z.string().default('WH-EAST-01'),
});

const updateProductSchema = z.object({
  title: z.string().min(3).max(180).optional(),
  description: z.string().min(10).max(4000).optional(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
  imageUrl: z.string().min(1).max(500).optional(),
});

const feedImportSchema = z.object({
  commit: z.boolean().default(false),
  warehouseCode: z.string().default('WH-EAST-01'),
  rows: z
    .array(
      z.object({
        row_number: z.number().int().min(1),
        sku: z.string(),
        title: z.string(),
        category: z.string(),
        price: z.union([z.string(), z.number()]),
        cost: z.union([z.string(), z.number()]).optional(),
        stock: z.number().int(),
        weight_grams: z.number().int().optional(),
        brand: z.string().optional(),
      })
    )
    .min(1)
    .max(1000),
});

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

router.get('/categories', async (_req, res, next) => {
  try {
    const cached = await cache.get('catalog:categories');
    if (cached) return res.json({ categories: cached });

    const db = await getDb();
    const result = await db.query(
      `SELECT c.id, c.name, c.slug, c.description,
              COUNT(p.id)::int AS product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.status = 'active'
       GROUP BY c.id
       ORDER BY c.name ASC`
    );
    await cache.set('catalog:categories', result.rows, 60);
    res.json({ categories: result.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/products', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category =
      typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const sellerSlug =
      typeof req.query.sellerSlug === 'string' ? req.query.sellerSlug.trim() : '';
    const inStock = req.query.inStock === 'true';
    const minPrice = req.query.minPrice ? Number(req.query.minPrice) : null;
    const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : null;
    const sort =
      typeof req.query.sort === 'string' ? req.query.sort : 'featured';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(48, Math.max(1, Number(req.query.limit || 12)));
    const offset = (page - 1) * limit;

    const cacheKey = `catalog:products:${JSON.stringify({
      q,
      category,
      sellerSlug,
      inStock,
      minPrice,
      maxPrice,
      sort,
      page,
      limit,
    })}`;
    const cached = await cache.get(cacheKey);
    if (cached) return res.json(cached);

    const db = await getDb();
    const where: string[] = [`p.status = 'active'`, `s.status = 'approved'`];
    const params: unknown[] = [];

    if (q) {
      params.push(`%${q.toLowerCase()}%`);
      where.push(
        `(LOWER(p.title) LIKE $${params.length} OR LOWER(p.brand) LIKE $${params.length} OR LOWER(p.description) LIKE $${params.length})`
      );
    }
    if (category) {
      params.push(category);
      where.push(`c.slug = $${params.length}`);
    }
    if (sellerSlug) {
      params.push(sellerSlug);
      where.push(`s.slug = $${params.length}`);
    }

    const having: string[] = [];
    if (inStock) {
      having.push(
        `COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0) > 0`
      );
    }
    if (minPrice !== null && Number.isFinite(minPrice)) {
      params.push(minPrice);
      having.push(`MIN(pv.price_cents) >= $${params.length}`);
    }
    if (maxPrice !== null && Number.isFinite(maxPrice)) {
      params.push(maxPrice);
      having.push(`MIN(pv.price_cents) <= $${params.length}`);
    }

    const orderBy =
      sort === 'price_asc'
        ? 'min_price_cents ASC'
        : sort === 'price_desc'
        ? 'min_price_cents DESC'
        : sort === 'rating'
        ? 'p.avg_rating DESC, p.review_count DESC'
        : 'p.created_at DESC';

    const whereSql = where.join(' AND ');
    const havingSql = having.length ? `HAVING ${having.join(' AND ')}` : '';

    const sql = `
      SELECT p.id, p.title, p.slug, p.brand, p.description, p.image_url,
             p.avg_rating::float AS avg_rating, p.review_count,
             c.name AS category_name, c.slug AS category_slug,
             s.id AS seller_id, s.store_name AS seller_name, s.slug AS seller_slug,
             MIN(pv.price_cents)::int AS min_price_cents,
             MAX(pv.compare_at_cents)::int AS max_compare_at_cents,
             (ARRAY_AGG(pv.id ORDER BY pv.price_cents ASC))[1] AS default_variant_id,
             (ARRAY_AGG(pv.sku ORDER BY pv.price_cents ASC))[1] AS default_sku,
             COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0)::int AS available_stock
      FROM products p
      JOIN categories c ON c.id = p.category_id
      JOIN sellers s ON s.id = p.seller_id
      JOIN product_variants pv ON pv.product_id = p.id AND pv.is_active = TRUE
      LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
      WHERE ${whereSql}
      GROUP BY p.id, c.name, c.slug, s.id, s.store_name, s.slug
      ${havingSql}
      ORDER BY ${orderBy}
      LIMIT ${limit} OFFSET ${offset}
    `;

    const countSql = `
      SELECT COUNT(*)::int AS total FROM (
        SELECT p.id
        FROM products p
        JOIN categories c ON c.id = p.category_id
        JOIN sellers s ON s.id = p.seller_id
        JOIN product_variants pv ON pv.product_id = p.id AND pv.is_active = TRUE
        LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
        WHERE ${whereSql}
        GROUP BY p.id
        ${havingSql}
      ) sub
    `;

    const [itemsRes, countRes] = await Promise.all([
      db.query(sql, params),
      db.query<{ total: number }>(countSql, params),
    ]);

    const payload = {
      items: itemsRes.rows,
      pagination: {
        page,
        limit,
        total: countRes.rows[0]?.total ?? 0,
        totalPages: Math.max(1, Math.ceil((countRes.rows[0]?.total ?? 0) / limit)),
      },
    };
    await cache.set(cacheKey, payload, 15);
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

router.get('/products/:slug', async (req, res, next) => {
  try {
    const db = await getDb();
    const prodRes = await db.query<{
      id: string;
      title: string;
      slug: string;
      brand: string;
      description: string;
      image_url: string;
      status: string;
      avg_rating: number;
      review_count: number;
      category_name: string;
      category_slug: string;
      seller_id: string;
      seller_name: string;
      seller_slug: string;
      seller_description: string;
    }>(
      `SELECT p.id, p.title, p.slug, p.brand, p.description, p.image_url, p.status,
              p.avg_rating::float AS avg_rating, p.review_count,
              c.name AS category_name, c.slug AS category_slug,
              s.id AS seller_id, s.store_name AS seller_name, s.slug AS seller_slug,
              s.description AS seller_description
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN sellers s ON s.id = p.seller_id
       WHERE p.slug = $1`,
      [req.params.slug]
    );

    const product = prodRes.rows[0];
    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const [variantsRes, reviewsRes] = await Promise.all([
      db.query(
        `SELECT pv.id, pv.sku, pv.title, pv.attributes, pv.price_cents,
                pv.compare_at_cents, pv.weight_grams,
                COALESCE(SUM(ib.on_hand), 0)::int AS on_hand,
                COALESCE(SUM(ib.reserved), 0)::int AS reserved,
                COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0)::int AS available
         FROM product_variants pv
         LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
         WHERE pv.product_id = $1 AND pv.is_active = TRUE
         GROUP BY pv.id
         ORDER BY pv.price_cents ASC`,
        [product.id]
      ),
      db.query(
        `SELECT r.id, r.rating, r.title, r.body, r.verified_purchase, r.created_at,
                u.full_name AS author_name
         FROM reviews r
         JOIN users u ON u.id = r.user_id
         WHERE r.product_id = $1
         ORDER BY r.created_at DESC
         LIMIT 20`,
        [product.id]
      ),
    ]);

    res.json({
      product,
      variants: variantsRes.rows,
      reviews: reviewsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/products/:id/events', optionalAuth, async (req, res, next) => {
  try {
    const eventType =
      req.body?.eventType === 'add_to_cart' ? 'add_to_cart' : 'view';
    const sessionToken =
      typeof req.body?.sessionToken === 'string'
        ? req.body.sessionToken
        : null;
    const db = await getDb();
    await db.query(
      `INSERT INTO browsing_events (id, user_id, session_token, product_id, event_type)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        crypto.randomUUID(),
        req.user?.id || null,
        sessionToken,
        req.params.id,
        eventType,
      ]
    );
    res.status(201).json({ recorded: true });
  } catch (err) {
    next(err);
  }
});

router.get('/recommendations', optionalAuth, async (req, res, next) => {
  try {
    const anchorProductId =
      typeof req.query.productId === 'string' ? req.query.productId : null;
    const preferredCategory =
      typeof req.query.category === 'string' ? req.query.category : null;
    const sessionToken =
      typeof req.query.sessionToken === 'string' ? req.query.sessionToken : null;
    const limit = Math.min(12, Math.max(1, Number(req.query.limit || 4)));

    const db = await getDb();
    const [catalogRes, eventsRes] = await Promise.all([
      db.query<{
        product_id: string;
        slug: string;
        title: string;
        category_slug: string;
        price_cents: number;
        avg_rating: number;
        review_count: number;
        in_stock: boolean;
      }>(
        `SELECT p.id AS product_id, p.slug, p.title, c.slug AS category_slug,
                MIN(pv.price_cents)::int AS price_cents,
                p.avg_rating::float AS avg_rating,
                p.review_count,
                (COALESCE(SUM(GREATEST(0, ib.on_hand - ib.reserved)), 0) > 0) AS in_stock
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN sellers s ON s.id = p.seller_id
         JOIN product_variants pv ON pv.product_id = p.id AND pv.is_active = TRUE
         LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
         WHERE p.status = 'active' AND s.status = 'approved'
         GROUP BY p.id, c.slug`
      ),
      db.query<{
        user_id: string | null;
        session_token: string | null;
        product_id: string;
        event_type: 'view' | 'add_to_cart' | 'purchase';
      }>(
        `SELECT user_id, session_token, product_id, event_type
         FROM browsing_events
         ORDER BY created_at DESC
         LIMIT 500`
      ),
    ]);

    // Enrich product details so frontend can render full product cards
    const extraRes = await db.query<{
      id: string;
      brand: string;
      image_url: string;
      seller_name: string;
      avg_rating: number;
    }>(
      `SELECT p.id, p.brand, p.image_url, s.store_name AS seller_name, p.avg_rating::float AS avg_rating
       FROM products p JOIN sellers s ON s.id = p.seller_id`
    );
    const extraById = new Map(extraRes.rows.map((r) => [r.id, r]));

    const rec = await fetchRecommendationsRemote(
      {
        user_id: req.user?.id || null,
        session_token: sessionToken,
        anchor_product_id: anchorProductId,
        preferred_category_slug: preferredCategory,
        limit,
        catalog: catalogRes.rows,
        events: eventsRes.rows,
      },
      req.requestId
    );

    const enriched = rec.recommendations.map((item) => ({
      ...item,
      ...(extraById.get(item.product_id) || {}),
    }));

    res.json({
      strategy: rec.strategy,
      personalized: rec.personalized,
      engine: rec.engine,
      recommendations: enriched,
    });
  } catch (err) {
    next(err);
  }
});

// Seller Catalog Management (Seller Ownership Enforced)
router.get(
  '/seller/products',
  requireAuth,
  requireRole('seller', 'admin'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const whereClause =
        req.user!.role === 'admin' ? '1=1' : 's.user_id = $1';
      const params = req.user!.role === 'admin' ? [] : [req.user!.id];

      const rows = await db.query(
        `SELECT p.id, p.title, p.slug, p.brand, p.status, p.image_url, p.avg_rating::float, p.review_count,
                c.name AS category_name, c.slug AS category_slug,
                pv.id AS variant_id, pv.sku, pv.title AS variant_title, pv.price_cents,
                COALESCE(SUM(ib.on_hand), 0)::int AS on_hand,
                COALESCE(SUM(ib.reserved), 0)::int AS reserved
         FROM products p
         JOIN sellers s ON s.id = p.seller_id
         JOIN categories c ON c.id = p.category_id
         JOIN product_variants pv ON pv.product_id = p.id
         LEFT JOIN inventory_balances ib ON ib.variant_id = pv.id
         WHERE ${whereClause}
         GROUP BY p.id, c.name, c.slug, pv.id
         ORDER BY p.created_at DESC`,
        params
      );
      res.json({ products: rows.rows });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/products',
  requireAuth,
  requireRole('seller', 'admin'),
  validateBody(createProductSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const body = req.body;

      let sellerId = req.user!.sellerId;
      if (req.user!.role === 'seller') {
        const sRes = await db.query<{ id: string; status: string }>(
          'SELECT id, status FROM sellers WHERE user_id = $1',
          [req.user!.id]
        );
        const seller = sRes.rows[0];
        if (!seller || seller.status !== 'approved') {
          throw new AppError(
            403,
            'SELLER_NOT_APPROVED',
            'Your seller account must be approved before publishing catalog products'
          );
        }
        sellerId = seller.id;
      } else if (!sellerId) {
        const firstSeller = await db.query<{ id: string }>(
          `SELECT id FROM sellers WHERE status = 'approved' LIMIT 1`
        );
        sellerId = firstSeller.rows[0]?.id;
      }

      if (!sellerId) {
        throw new AppError(400, 'NO_SELLER', 'No approved seller found');
      }

      const catRes = await db.query<{ id: string }>(
        'SELECT id FROM categories WHERE slug = $1',
        [body.categorySlug]
      );
      if (!catRes.rows[0]) {
        throw new AppError(400, 'INVALID_CATEGORY', 'Category slug not found');
      }

      const whRes = await db.query<{ id: string }>(
        'SELECT id FROM warehouses WHERE code = $1',
        [body.warehouseCode]
      );
      const warehouseId = whRes.rows[0]?.id;
      if (!warehouseId) {
        throw new AppError(400, 'INVALID_WAREHOUSE', 'Warehouse code not found');
      }

      const productId = crypto.randomUUID();
      const variantId = crypto.randomUUID();
      const slug = `${slugify(body.title)}-${productId.slice(0, 6)}`;

      await db.withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO products (id, seller_id, category_id, title, slug, brand, description, image_url, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')`,
          [
            productId,
            sellerId,
            catRes.rows[0].id,
            body.title,
            slug,
            body.brand,
            body.description,
            body.imageUrl,
          ]
        );

        await tx.query(
          `INSERT INTO product_variants (id, product_id, sku, title, price_cents, compare_at_cents, cost_cents, weight_grams)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            variantId,
            productId,
            body.sku.trim().toUpperCase(),
            body.variantTitle,
            body.priceCents,
            body.compareAtCents ?? null,
            body.costCents,
            body.weightGrams,
          ]
        );

        await tx.query(
          `INSERT INTO inventory_balances (id, variant_id, warehouse_id, on_hand, reserved)
           VALUES ($1, $2, $3, $4, 0)`,
          [crypto.randomUUID(), variantId, warehouseId, body.initialStock]
        );

        if (body.initialStock > 0) {
          await tx.query(
            `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
             VALUES ($1, $2, $3, 'initial_stock', $4, 0, 'product_create', $5, $6, $7, 'Initial SKU stock')`,
            [
              crypto.randomUUID(),
              variantId,
              warehouseId,
              body.initialStock,
              productId,
              `create:${variantId}`,
              req.user!.id,
            ]
          );
        }
      });

      await cache.invalidatePrefix('catalog:');
      res.status(201).json({ productId, variantId, slug });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/products/:id',
  requireAuth,
  requireRole('seller', 'admin'),
  validateBody(updateProductSchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const prodRes = await db.query<{ id: string; seller_id: string }>(
        'SELECT id, seller_id FROM products WHERE id = $1',
        [req.params.id]
      );
      const prod = prodRes.rows[0];
      if (!prod) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
      }
      if (req.user!.role === 'seller' && prod.seller_id !== req.user!.sellerId) {
        throw new AppError(
          403,
          'FORBIDDEN_OWNERSHIP',
          'You may only modify your own catalog products'
        );
      }

      const fields: string[] = [];
      const vals: unknown[] = [];
      if (req.body.title !== undefined) {
        vals.push(req.body.title);
        fields.push(`title = $${vals.length}`);
      }
      if (req.body.description !== undefined) {
        vals.push(req.body.description);
        fields.push(`description = $${vals.length}`);
      }
      if (req.body.status !== undefined) {
        vals.push(req.body.status);
        fields.push(`status = $${vals.length}`);
      }
      if (req.body.imageUrl !== undefined) {
        vals.push(req.body.imageUrl);
        fields.push(`image_url = $${vals.length}`);
      }

      if (fields.length > 0) {
        vals.push(prod.id);
        await db.query(
          `UPDATE products SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${vals.length}`,
          vals
        );
        await cache.invalidatePrefix('catalog:');
      }

      res.json({ updated: true, productId: prod.id });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/uploads/image',
  requireAuth,
  requireRole('seller', 'admin'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'FILE_REQUIRED', 'Image file is required');
      }
      const saved = validateAndSaveImageUpload({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
      });
      res.status(201).json(saved);
    } catch (err) {
      next(
        err instanceof AppError
          ? err
          : new AppError(
              400,
              'INVALID_UPLOAD',
              err instanceof Error ? err.message : 'Invalid upload'
            )
      );
    }
  }
);

router.post(
  '/feeds/import',
  requireAuth,
  requireRole('seller', 'admin'),
  validateBody(feedImportSchema),
  async (req, res, next) => {
    try {
      const sellerId = req.user!.sellerId || 'admin';
      const feedRes = await normalizeFeedRemote(
        {
          seller_id: sellerId,
          rows: req.body.rows,
        },
        req.requestId
      );

      if (feedRes.status >= 400) {
        return res.status(feedRes.status).json(feedRes.data);
      }

      const normalized = feedRes.data as {
        valid_count: number;
        error_count: number;
        normalized_items: Array<{
          sku: string;
          title: string;
          category_slug: string;
          brand: string;
          price_cents: number;
          cost_cents: number;
          stock: number;
          weight_grams: number;
        }>;
        errors: unknown[];
      };

      let committedCount = 0;
      if (req.body.commit && normalized.normalized_items.length > 0 && req.user!.sellerId) {
        const db = await getDb();
        const whRes = await db.query<{ id: string }>(
          'SELECT id FROM warehouses WHERE code = $1',
          [req.body.warehouseCode]
        );
        const warehouseId = whRes.rows[0]?.id;
        if (!warehouseId) {
          throw new AppError(400, 'INVALID_WAREHOUSE', 'Warehouse not found');
        }

        await db.withTransaction(async (tx) => {
          for (const item of normalized.normalized_items) {
            const catRes = await tx.query<{ id: string }>(
              'SELECT id FROM categories WHERE slug = $1',
              [item.category_slug]
            );
            if (!catRes.rows[0]) continue;

            const existingVar = await tx.query<{ id: string; product_id: string }>(
              `SELECT pv.id, pv.product_id FROM product_variants pv
               JOIN products p ON p.id = pv.product_id
               WHERE pv.sku = $1 AND p.seller_id = $2`,
              [item.sku, req.user!.sellerId]
            );

            if (existingVar.rows[0]) {
              await tx.query(
                `UPDATE product_variants SET price_cents = $1, cost_cents = $2, updated_at = NOW() WHERE id = $3`,
                [item.price_cents, item.cost_cents, existingVar.rows[0].id]
              );
              committedCount++;
            } else {
              const pId = crypto.randomUUID();
              const vId = crypto.randomUUID();
              await tx.query(
                `INSERT INTO products (id, seller_id, category_id, title, slug, brand, description, image_url, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, '/products/hub.jpg', 'active')`,
                [
                  pId,
                  req.user!.sellerId,
                  catRes.rows[0].id,
                  item.title,
                  `${slugify(item.title)}-${pId.slice(0, 6)}`,
                  item.brand,
                  `${item.title} imported via validated seller feed.`,
                ]
              );
              await tx.query(
                `INSERT INTO product_variants (id, product_id, sku, title, price_cents, cost_cents, weight_grams)
                 VALUES ($1, $2, $3, 'Standard Edition', $4, $5, $6)`,
                [vId, pId, item.sku, item.price_cents, item.cost_cents, item.weight_grams]
              );
              await tx.query(
                `INSERT INTO inventory_balances (id, variant_id, warehouse_id, on_hand, reserved)
                 VALUES ($1, $2, $3, $4, 0)`,
                [crypto.randomUUID(), vId, warehouseId, item.stock]
              );
              committedCount++;
            }
          }
        });
        await cache.invalidatePrefix('catalog:');
      }

      res.json({
        ...(normalized as object),
        committed: req.body.commit,
        committedCount,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
