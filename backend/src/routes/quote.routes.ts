import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Role } from '@prisma/client';
import {
  createQuote,
  getPublicQuote,
  respondToPublicQuote,
} from '../controllers/quote.controller';
import { requireAuth, requireRole } from '../middleware/auth';

const publicReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});

const publicRespondLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many response attempts. Please try again later.' },
});

export const quoteRouter = Router();

// Mounted at /api/quotes
// Note: Ensure `app.set('trust proxy', 1)` is configured when running behind a reverse proxy.

// Public client-facing routes (unauthenticated, rate-limited)
quoteRouter.get('/public/:publicToken', publicReadLimiter, getPublicQuote);
quoteRouter.patch(
  '/public/:publicToken/respond',
  publicRespondLimiter,
  respondToPublicQuote,
);

// Authenticated internal CRM routes
quoteRouter.post('/', requireAuth, requireRole(Role.USER, Role.ADMIN), createQuote);
