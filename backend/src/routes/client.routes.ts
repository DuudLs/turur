import { Router } from 'express';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../middleware/auth';

const createClientSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    companyName: z.string().trim().max(200).optional().nullable(),
    email: z.string().trim().email('Valid email is required').max(255),
    phone: z.string().trim().max(50).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export const clientRouter = Router();

clientRouter.use(requireAuth, requireRole(Role.USER, Role.ADMIN));

clientRouter.get('/', async (req, res) => {
  const user = req.user!;

  try {
    const clients = await prisma.client.findMany({
      where: user.role === Role.ADMIN ? {} : { ownerId: user.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        companyName: true,
        email: true,
        phone: true,
        notes: true,
        ownerId: true,
        createdAt: true,
      },
    });

    res.status(200).json({ clients });
  } catch (err) {
    console.error('[clients:list] Unexpected error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

clientRouter.post('/', async (req, res) => {
  const user = req.user!;
  const parsed = createClientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten(),
    });
    return;
  }

  try {
    const client = await prisma.client.create({
      data: {
        name: parsed.data.name,
        companyName: parsed.data.companyName || null,
        email: parsed.data.email,
        phone: parsed.data.phone || null,
        notes: parsed.data.notes || null,
        ownerId: user.id,
      },
      select: {
        id: true,
        name: true,
        companyName: true,
        email: true,
        phone: true,
        notes: true,
        ownerId: true,
        createdAt: true,
      },
    });

    res.status(201).json({ client });
  } catch (err) {
    console.error('[clients:create] Unexpected error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
