import { Router } from 'express';
import { QuoteStatus, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../middleware/auth';

const quoteIdParamSchema = z.object({
  id: z.string().uuid('Invalid quote ID'),
});

export const quoteManagementRouter = Router();

quoteManagementRouter.get(
  '/',
  requireAuth,
  requireRole(Role.USER, Role.ADMIN),
  async (req, res) => {
    const user = req.user!;

    try {
      const quotes = await prisma.quote.findMany({
        where: user.role === Role.ADMIN ? {} : { ownerId: user.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          quoteNumber: true,
          status: true,
          publicToken: true,
          subtotal: true,
          taxAmount: true,
          total: true,
          validUntil: true,
          respondedAt: true,
          createdAt: true,
          client: {
            select: {
              id: true,
              name: true,
              companyName: true,
            },
          },
          owner: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      });

      res.status(200).json({
        quotes: quotes.map((q) => ({
          ...q,
          subtotal: q.subtotal.toFixed(2),
          taxAmount: q.taxAmount.toFixed(2),
          total: q.total.toFixed(2),
          validUntil: q.validUntil.toISOString(),
          respondedAt: q.respondedAt ? q.respondedAt.toISOString() : null,
          createdAt: q.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error('[quotes:list] Unexpected error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },
);

quoteManagementRouter.patch(
  '/:id/send',
  requireAuth,
  requireRole(Role.USER, Role.ADMIN),
  async (req, res) => {
    const user = req.user!;
    const parsed = quoteIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid quote ID' });
      return;
    }

    try {
      const updated = await prisma.quote.updateMany({
        where: {
          id: parsed.data.id,
          status: QuoteStatus.DRAFT,
          ...(user.role === Role.ADMIN ? {} : { ownerId: user.id }),
        },
        data: {
          status: QuoteStatus.SENT,
        },
      });

      if (updated.count === 0) {
        const existing = await prisma.quote.findFirst({
          where: {
            id: parsed.data.id,
            ...(user.role === Role.ADMIN ? {} : { ownerId: user.id }),
          },
          select: { status: true },
        });

        if (!existing) {
          res.status(404).json({ error: 'Quote not found' });
          return;
        }

        res.status(409).json({
          error: `Only DRAFT quotes can be marked as sent (current status: ${existing.status})`,
        });
        return;
      }

      const quote = await prisma.quote.findUnique({
        where: { id: parsed.data.id },
        select: {
          id: true,
          quoteNumber: true,
          status: true,
          publicToken: true,
        },
      });

      res.status(200).json({ quote });
    } catch (err) {
      console.error('[quotes:send] Unexpected error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },
);
