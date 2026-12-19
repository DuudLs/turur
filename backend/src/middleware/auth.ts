import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const AUTH_COOKIE_NAME = process.env.AUTH_COOKIE_NAME || 'access_token';
const AUTH_COOKIE_MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24 hours

const jwtPayloadSchema = z.object({
  sub: z.string().uuid(),
  email: z.string().email(),
  role: z.nativeEnum(Role),
});

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }
  return secret;
}

export function assertJwtConfig(): void {
  getJwtSecret();
}

export function signAuthToken(user: Pick<AuthUser, 'id' | 'email' | 'role'>): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: '24h',
    },
  );
}

export function setAuthCookie(res: Response, token: string): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: AUTH_COOKIE_MAX_AGE_MS,
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (typeof token !== 'string' || token.length === 0) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    });

    const parsed = jwtPayloadSchema.safeParse(decoded);
    if (!parsed.success) {
      clearAuthCookie(res);
      res.status(401).json({ error: 'Invalid authentication token' });
      return;
    }

    // Re-read the user so revoked/deleted accounts and role changes take effect immediately
    const user = await prisma.user.findUnique({
      where: { id: parsed.data.sub },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
      },
    });

    if (!user) {
      clearAuthCookie(res);
      res.status(401).json({ error: 'User account no longer exists' });
      return;
    }

    req.user = user;
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      clearAuthCookie(res);
      res.status(401).json({ error: 'Authentication token has expired' });
      return;
    }
    if (err instanceof jwt.JsonWebTokenError) {
      clearAuthCookie(res);
      res.status(401).json({ error: 'Invalid authentication token' });
      return;
    }
    console.error('[auth] Unexpected authentication error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    next();
  };
}
