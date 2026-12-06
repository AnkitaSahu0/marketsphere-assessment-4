import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getDb } from '../../db/pool.js';
import { requireAuth, signAccessToken, type UserRole } from '../../middleware/auth.js';
import { AppError, validateBody } from '../../middleware/errors.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  accountType: z.enum(['customer', 'seller']).default('customer'),
  storeName: z.string().min(2).max(120).optional(),
  taxId: z.string().min(4).max(64).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  guestSessionToken: z.string().max(128).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10).optional(),
});

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

async function issueTokenPair(user: {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  sellerId?: string;
}, existingFamilyId?: string) {
  const db = await getDb();
  const accessToken = signAccessToken(user);
  const rawRefresh = crypto.randomBytes(40).toString('hex');
  const familyId = existingFamilyId || crypto.randomUUID();
  const expiresAt = new Date(
    Date.now() + env.jwtRefreshTtlDays * 24 * 3600 * 1000
  ).toISOString();

  await db.query(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [crypto.randomUUID(), user.id, hashToken(rawRefresh), familyId, expiresAt]
  );

  return { accessToken, refreshToken: rawRefresh, expiresAt };
}

router.post('/register', validateBody(registerSchema), async (req, res, next) => {
  try {
    const { email, password, fullName, accountType, storeName, taxId } = req.body;
    const normalizedEmail = email.trim().toLowerCase();
    const db = await getDb();

    if (accountType === 'seller' && (!storeName || storeName.trim().length < 2)) {
      throw new AppError(
        400,
        'STORE_NAME_REQUIRED',
        'Store name is required when registering a seller account'
      );
    }

    const existing = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail]
    );
    if (existing.rows.length > 0) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }

    const userId = crypto.randomUUID();
    let sellerId: string | undefined;

    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, full_name, role)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, normalizedEmail, hashPassword(password), fullName.trim(), accountType]
      );

      if (accountType === 'seller' && storeName) {
        sellerId = crypto.randomUUID();
        const baseSlug = slugify(storeName) || `seller-${userId.slice(0, 6)}`;
        const uniqueSlug = `${baseSlug}-${userId.slice(0, 4)}`;
        await tx.query(
          `INSERT INTO sellers (id, user_id, store_name, slug, business_email, tax_id, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending')`,
          [
            sellerId,
            userId,
            storeName.trim(),
            uniqueSlug,
            normalizedEmail,
            (taxId || 'PENDING-TAX-ID').trim(),
          ]
        );
      }
    });

    const userObj = {
      id: userId,
      email: normalizedEmail,
      role: accountType as UserRole,
      fullName: fullName.trim(),
      sellerId,
    };
    const tokens = await issueTokenPair(userObj);

    res.status(201).json({
      user: userObj,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password, guestSessionToken } = req.body;
    const normalizedEmail = email.trim().toLowerCase();
    const db = await getDb();

    const userRes = await db.query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role: UserRole;
      is_active: boolean;
    }>(
      'SELECT id, email, password_hash, full_name, role, is_active FROM users WHERE email = $1',
      [normalizedEmail]
    );
    const row = userRes.rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!row.is_active) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
    }

    let sellerId: string | undefined;
    let sellerStatus: string | undefined;
    if (row.role === 'seller') {
      const sRes = await db.query<{ id: string; status: string }>(
        'SELECT id, status FROM sellers WHERE user_id = $1',
        [row.id]
      );
      sellerId = sRes.rows[0]?.id;
      sellerStatus = sRes.rows[0]?.status;
    }

    // Merge guest cart if provided
    if (guestSessionToken) {
      await db.withTransaction(async (tx) => {
        const guestCart = await tx.query<{ id: string }>(
          'SELECT id FROM carts WHERE session_token = $1',
          [guestSessionToken]
        );
        if (guestCart.rows[0]) {
          let userCart = await tx.query<{ id: string }>(
            'SELECT id FROM carts WHERE user_id = $1',
            [row.id]
          );
          if (!userCart.rows[0]) {
            await tx.query(
              'UPDATE carts SET user_id = $1, session_token = NULL, updated_at = NOW() WHERE id = $2',
              [row.id, guestCart.rows[0].id]
            );
          } else {
            const gItems = await tx.query<{ variant_id: string; quantity: number }>(
              'SELECT variant_id, quantity FROM cart_items WHERE cart_id = $1',
              [guestCart.rows[0].id]
            );
            for (const gi of gItems.rows) {
              await tx.query(
                `INSERT INTO cart_items (id, cart_id, variant_id, quantity)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (cart_id, variant_id)
                 DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
                [crypto.randomUUID(), userCart.rows[0].id, gi.variant_id, gi.quantity]
              );
            }
            await tx.query('DELETE FROM carts WHERE id = $1', [guestCart.rows[0].id]);
          }
        }
      });
    }

    const userObj = {
      id: row.id,
      email: row.email,
      role: row.role,
      fullName: row.full_name,
      sellerId,
      ...(sellerStatus ? { sellerStatus } : {}),
    };
    const tokens = await issueTokenPair(userObj);

    res.json({
      user: userObj,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', validateBody(refreshSchema), async (req, res, next) => {
  try {
    const rawRefresh = req.body.refreshToken || req.cookies?.ms_refresh_token;
    if (!rawRefresh) {
      throw new AppError(401, 'REFRESH_REQUIRED', 'Refresh token is required');
    }
    const db = await getDb();
    const tokenHash = hashToken(rawRefresh);

    const tokenRes = await db.query<{
      id: string;
      user_id: string;
      family_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>(
      'SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1',
      [tokenHash]
    );
    const existing = tokenRes.rows[0];
    if (!existing) {
      throw new AppError(401, 'INVALID_REFRESH', 'Refresh token is invalid');
    }

    // Refresh token reuse detection: revoke entire token family if already revoked
    if (existing.revoked_at) {
      await db.query(
        'UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL',
        [existing.family_id]
      );
      throw new AppError(
        401,
        'REFRESH_REUSE_DETECTED',
        'Refresh token reuse detected. All sessions in family revoked.'
      );
    }

    if (new Date(existing.expires_at).getTime() < Date.now()) {
      throw new AppError(401, 'REFRESH_EXPIRED', 'Refresh token has expired');
    }

    const userRes = await db.query<{
      id: string;
      email: string;
      role: UserRole;
      full_name: string;
      is_active: boolean;
    }>('SELECT id, email, role, full_name, is_active FROM users WHERE id = $1', [
      existing.user_id,
    ]);
    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      throw new AppError(401, 'ACCOUNT_INACTIVE', 'Account is inactive');
    }

    await db.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1', [
      existing.id,
    ]);

    const tokens = await issueTokenPair(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        fullName: user.full_name,
      },
      existing.family_id
    );

    res.json({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    const rawRefresh = req.body?.refreshToken || req.cookies?.ms_refresh_token;
    if (rawRefresh) {
      const db = await getDb();
      await db.query(
        'UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1',
        [hashToken(rawRefresh)]
      );
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/logout-all', requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    await db.query(
      'UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
      [req.user!.id]
    );
    res.json({ success: true, message: 'All active sessions revoked' });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    let seller = null;
    if (req.user!.role === 'seller') {
      const sRes = await db.query(
        'SELECT id, store_name, slug, status, commission_rate_bps, business_email FROM sellers WHERE user_id = $1',
        [req.user!.id]
      );
      seller = sRes.rows[0] || null;
    }
    res.json({ user: req.user, seller });
  } catch (err) {
    next(err);
  }
});

export default router;
