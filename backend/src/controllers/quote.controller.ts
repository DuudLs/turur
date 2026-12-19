import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { Prisma, QuoteStatus, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import {
  createQuoteSchema,
  publicTokenParamSchema,
  respondQuoteSchema,
} from '../schemas/quote.schema';
import {
  calculateQuoteTotals,
  PricingOverflowError,
} from '../utils/quotePricing';

class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

// Explicit allow-list for unauthenticated client-facing responses:
// Excludes internal client notes, client email/phone, client/owner IDs, and all owner details.
const publicQuoteSelect = {
  quoteNumber: true,
  status: true,
  subtotal: true,
  taxAmount: true,
  total: true,
  validUntil: true,
  respondedAt: true,
  createdAt: true,
  client: {
    select: {
      name: true,
      companyName: true,
    },
  },
  items: {
    orderBy: { position: 'asc' as const },
    select: {
      id: true,
      description: true,
      quantity: true,
      unitPrice: true,
      taxRate: true,
    },
  },
} satisfies Prisma.QuoteSelect;

type PublicQuoteRecord = Prisma.QuoteGetPayload<{
  select: typeof publicQuoteSelect;
}>;

function setPublicSecurityHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function serializePublicQuote(quote: PublicQuoteRecord, now: Date) {
  return {
    quoteNumber: quote.quoteNumber,
    status: quote.status,
    subtotal: quote.subtotal.toFixed(2),
    taxAmount: quote.taxAmount.toFixed(2),
    total: quote.total.toFixed(2),
    validUntil: quote.validUntil.toISOString(),
    respondedAt: quote.respondedAt ? quote.respondedAt.toISOString() : null,
    createdAt: quote.createdAt.toISOString(),
    isExpired: quote.validUntil.getTime() < now.getTime(),
    client: {
      name: quote.client.name,
      companyName: quote.client.companyName,
    },
    items: quote.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: item.quantity.toFixed(2),
      unitPrice: item.unitPrice.toFixed(2),
      taxRate: item.taxRate.toFixed(2),
    })),
  };
}

function handleControllerError(
  res: Response,
  err: unknown,
  context: string,
): void {
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if (err instanceof PricingOverflowError) {
    res.status(400).json({ error: err.message });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({ error: 'A quote with conflicting unique details already exists' });
      return;
    }
    if (err.code === 'P2003') {
      res.status(400).json({ error: 'Invalid reference provided' });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'Requested resource was not found' });
      return;
    }
  }

  console.error(`[quotes:${context}] Unexpected error:`, err);
  res.status(500).json({ error: 'Internal server error' });
}

/**
 * POST /api/quotes (Authenticated: USER | ADMIN)
 * Creates a quote and its line items atomically. All monetary totals are computed
 * server-side from line items; client-supplied totals or ownership fields are rejected.
 */
export async function createQuote(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const parsed = createQuoteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten(),
    });
    return;
  }

  const { clientId, validUntil, items } = parsed.data;
  const user = req.user;

  try {
    const calculated = calculateQuoteTotals(items);
    const currentYear = new Date().getUTCFullYear();

    const createdQuote = await prisma.$transaction(async (tx) => {
      // Enforce ownership scope inside the transaction.
      // Returning 404 for both missing and unowned clients avoids IDOR existence leakage.
      const client = await tx.client.findFirst({
        where: {
          id: clientId,
          ...(user.role === Role.ADMIN ? {} : { ownerId: user.id }),
        },
        select: { id: true },
      });

      if (!client) {
        throw new HttpError(404, 'Client not found');
      }

      const counter = await tx.quoteCounter.upsert({
        where: { year: currentYear },
        create: { year: currentYear, lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
      });

      const quoteNumber = `Q-${currentYear}-${String(counter.lastNumber).padStart(4, '0')}`;

      return tx.quote.create({
        data: {
          quoteNumber,
          clientId: client.id,
          ownerId: user.id,
          status: QuoteStatus.DRAFT,
          publicToken: randomUUID(),
          subtotal: calculated.subtotal,
          taxAmount: calculated.taxAmount,
          total: calculated.total,
          validUntil,
          items: {
            create: calculated.items,
          },
        },
        select: {
          id: true,
          quoteNumber: true,
          clientId: true,
          ownerId: true,
          status: true,
          publicToken: true,
          subtotal: true,
          taxAmount: true,
          total: true,
          validUntil: true,
          createdAt: true,
          items: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              description: true,
              quantity: true,
              unitPrice: true,
              taxRate: true,
            },
          },
        },
      });
    });

    res.status(201).json({
      id: createdQuote.id,
      quoteNumber: createdQuote.quoteNumber,
      clientId: createdQuote.clientId,
      ownerId: createdQuote.ownerId,
      status: createdQuote.status,
      publicToken: createdQuote.publicToken,
      subtotal: createdQuote.subtotal.toFixed(2),
      taxAmount: createdQuote.taxAmount.toFixed(2),
      total: createdQuote.total.toFixed(2),
      validUntil: createdQuote.validUntil.toISOString(),
      createdAt: createdQuote.createdAt.toISOString(),
      items: createdQuote.items.map((item) => ({
        id: item.id,
        description: item.description,
        quantity: item.quantity.toFixed(2),
        unitPrice: item.unitPrice.toFixed(2),
        taxRate: item.taxRate.toFixed(2),
      })),
    });
  } catch (err) {
    handleControllerError(res, err, 'createQuote');
  }
}

/**
 * GET /api/quotes/public/:publicToken (Unauthenticated)
 * Returns a sanitized client-facing view of a non-DRAFT quote.
 * Internal notes, owner details, and private client contact fields are excluded via Prisma `select`.
 */
export async function getPublicQuote(req: Request, res: Response): Promise<void> {
  setPublicSecurityHeaders(res);

  const paramParsed = publicTokenParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    res.status(400).json({ error: 'Invalid quote token format' });
    return;
  }

  try {
    const quote = await prisma.quote.findFirst({
      where: {
        publicToken: paramParsed.data.publicToken,
        status: {
          in: [QuoteStatus.SENT, QuoteStatus.ACCEPTED, QuoteStatus.REJECTED],
        },
      },
      select: publicQuoteSelect,
    });

    if (!quote) {
      res.status(404).json({ error: 'Quote not found' });
      return;
    }

    res.status(200).json(serializePublicQuote(quote, new Date()));
  } catch (err) {
    handleControllerError(res, err, 'getPublicQuote');
  }
}

/**
 * PATCH /api/quotes/public/:publicToken/respond (Unauthenticated)
 * Allows a client to ACCEPT or REJECT a quote if and only if its current status is SENT.
 * Uses an atomic conditional update inside a transaction to prevent double-response race conditions.
 */
export async function respondToPublicQuote(req: Request, res: Response): Promise<void> {
  setPublicSecurityHeaders(res);

  const paramParsed = publicTokenParamSchema.safeParse(req.params);
  if (!paramParsed.success) {
    res.status(400).json({ error: 'Invalid quote token format' });
    return;
  }

  const bodyParsed = respondQuoteSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: bodyParsed.error.flatten(),
    });
    return;
  }

  const { publicToken } = paramParsed.data;
  const { decision } = bodyParsed.data;
  const now = new Date();

  try {
    const updatedQuote = await prisma.$transaction(async (tx) => {
      const result = await tx.quote.updateMany({
        where: {
          publicToken,
          status: QuoteStatus.SENT,
          // Prevent accepting an expired quote while still allowing explicit rejection
          ...(decision === 'ACCEPTED' ? { validUntil: { gte: now } } : {}),
        },
        data: {
          status: decision === 'ACCEPTED' ? QuoteStatus.ACCEPTED : QuoteStatus.REJECTED,
          respondedAt: now,
        },
      });

      if (result.count === 0) {
        const existing = await tx.quote.findUnique({
          where: { publicToken },
          select: { status: true, validUntil: true },
        });

        if (!existing || existing.status === QuoteStatus.DRAFT) {
          throw new HttpError(404, 'Quote not found');
        }

        if (existing.status !== QuoteStatus.SENT) {
          throw new HttpError(409, 'This quote has already been responded to');
        }

        if (decision === 'ACCEPTED' && existing.validUntil.getTime() < now.getTime()) {
          throw new HttpError(410, 'This quote has expired and can no longer be accepted');
        }

        throw new HttpError(409, 'Unable to update quote status');
      }

      const quote = await tx.quote.findUnique({
        where: { publicToken },
        select: publicQuoteSelect,
      });

      if (!quote) {
        throw new HttpError(404, 'Quote not found');
      }

      return quote;
    });

    res.status(200).json(serializePublicQuote(updatedQuote, now));
  } catch (err) {
    handleControllerError(res, err, 'respondToPublicQuote');
  }
}
