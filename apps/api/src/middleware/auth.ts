import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { getDb } from '../db/pool.js';
import { AppError } from './errors.js';

export type UserRole =
  | 'customer'
  | 'seller'
  | 'warehouse_operator'
  | 'support_agent'
  | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  sellerId?: string;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      user?: AuthUser;
    }
  }
}

interface JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  fullName: string;
  type: 'access';
}

export function signAccessToken(user: AuthUser): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      type: 'access',
    },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessTtl as jwt.SignOptions['expiresIn'] }
  );
}

function extractBearer(req: Request): string | null {
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = req.cookies?.ms_access_token;
  return typeof cookieToken === 'string' && cookieToken ? cookieToken : null;
}

async function ensureEphemeralUserIfServerless(user: AuthUser): Promise<void> {
  if (!env.isVercel || !env.usePglite) return;
  const db = await getDb();
  await db.query(
    `INSERT INTO users (id, email, password_hash, full_name, role)
     VALUES ($1, $2, 'ephemeral:jwt-verified', $3, $4)
     ON CONFLICT (id) DO NOTHING`,
    [user.id, user.email, user.fullName, user.role]
  );
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearer(req);
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as JwtPayload;
    if (decoded.type !== 'access') return next();
    const userObj: AuthUser = {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      fullName: decoded.fullName,
    };
    await ensureEphemeralUserIfServerless(userObj);
    req.user = userObj;
  } catch {
    // Ignore invalid optional token
  }
  next();
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearer(req);
  if (!token) {
    return next(
      new AppError(401, 'UNAUTHORIZED', 'Authentication credentials required')
    );
  }

  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as JwtPayload;
    if (decoded.type !== 'access') {
      return next(new AppError(401, 'INVALID_TOKEN', 'Invalid token type'));
    }
    const db = await getDb();
    let userRes = await db.query<{
      id: string;
      email: string;
      role: UserRole;
      full_name: string;
      is_active: boolean;
    }>('SELECT id, email, role, full_name, is_active FROM users WHERE id = $1', [
      decoded.sub,
    ]);
    if (!userRes.rows[0] && env.isVercel && env.usePglite) {
      await ensureEphemeralUserIfServerless({
        id: decoded.sub,
        email: decoded.email,
        role: decoded.role,
        fullName: decoded.fullName,
      });
      userRes = await db.query<{
        id: string;
        email: string;
        role: UserRole;
        full_name: string;
        is_active: boolean;
      }>('SELECT id, email, role, full_name, is_active FROM users WHERE id = $1', [
        decoded.sub,
      ]);
    }
    const row = userRes.rows[0];
    if (!row || !row.is_active) {
      return next(
        new AppError(401, 'ACCOUNT_INACTIVE', 'Account is disabled or not found')
      );
    }

    let sellerId: string | undefined;
    if (row.role === 'seller') {
      const sRes = await db.query<{ id: string }>(
        'SELECT id FROM sellers WHERE user_id = $1',
        [row.id]
      );
      sellerId = sRes.rows[0]?.id;
    }

    req.user = {
      id: row.id,
      email: row.email,
      role: row.role,
      fullName: row.full_name,
      sellerId,
    };
    next();
  } catch {
    next(new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token'));
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(
        new AppError(401, 'UNAUTHORIZED', 'Authentication credentials required')
      );
    }
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          'FORBIDDEN',
          `Role '${req.user.role}' is not permitted to perform this action`
        )
      );
    }
    next();
  };
}
