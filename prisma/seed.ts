import 'dotenv/config';
import { Prisma, PrismaClient, QuoteStatus, Role } from '@prisma/client';
import { hashPassword } from '../backend/src/utils/password';

const prisma = new PrismaClient();

const SEED_ADMIN_EMAIL = 'admin@microcrm.local';
const SEED_USER_EMAIL = 'user@microcrm.local';
const SEED_CLIENT_ID_1 = '11111111-1111-4111-8111-111111111101';
const SEED_CLIENT_ID_2 = '11111111-1111-4111-8111-111111111102';
const SEED_ADMIN_CLIENT_ID = '11111111-1111-4111-8111-111111111199';
const SEED_PUBLIC_TOKEN = '22222222-2222-4222-8222-222222222201';

async function main() {
  const admin = await prisma.user.upsert({
    where: { email: SEED_ADMIN_EMAIL },
    update: {},
    create: {
      email: SEED_ADMIN_EMAIL,
      name: 'Admin Manager',
      role: Role.ADMIN,
      passwordHash: hashPassword('Admin123!'),
    },
  });

  const user = await prisma.user.upsert({
    where: { email: SEED_USER_EMAIL },
    update: {},
    create: {
      email: SEED_USER_EMAIL,
      name: 'Karl Freelancer',
      role: Role.USER,
      passwordHash: hashPassword('User123!'),
    },
  });

  const client1 = await prisma.client.upsert({
    where: { id: SEED_CLIENT_ID_1 },
    update: {},
    create: {
      id: SEED_CLIENT_ID_1,
      name: 'Mari Tamm',
      companyName: 'Nordic Digital OÜ',
      email: 'mari@nordicdigital.ee',
      phone: '+372 5550 1234',
      notes: 'INTERNAL: Prefers milestone billing and quick weekly check-ins.',
      ownerId: user.id,
    },
  });

  await prisma.client.upsert({
    where: { id: SEED_CLIENT_ID_2 },
    update: {},
    create: {
      id: SEED_CLIENT_ID_2,
      name: 'Toomas Kask',
      companyName: 'Tallinn Roastery',
      email: 'toomas@tallinnroastery.ee',
      phone: '+372 5550 5678',
      notes: 'INTERNAL: Repeat client, potential retainer in Q1.',
      ownerId: user.id,
    },
  });

  await prisma.client.upsert({
    where: { id: SEED_ADMIN_CLIENT_ID },
    update: {},
    create: {
      id: SEED_ADMIN_CLIENT_ID,
      name: 'Laura Saar',
      companyName: 'Admin Private Account',
      email: 'laura@adminclient.ee',
      phone: '+372 5550 9999',
      notes: 'INTERNAL: Should NOT be visible to regular USER accounts.',
      ownerId: admin.id,
    },
  });

  const year = new Date().getUTCFullYear();
  const sampleQuoteNumber = `Q-${year}-0001`;
  const existingQuote = await prisma.quote.findUnique({
    where: { publicToken: SEED_PUBLIC_TOKEN },
  });

  if (!existingQuote) {
    const validUntil = new Date();
    validUntil.setDate(validUntil.getDate() + 30);

    await prisma.$transaction(async (tx) => {
      await tx.quoteCounter.upsert({
        where: { year },
        create: { year, lastNumber: 1 },
        update: {},
      });

      await tx.quote.create({
        data: {
          quoteNumber: sampleQuoteNumber,
          clientId: client1.id,
          ownerId: user.id,
          status: QuoteStatus.SENT,
          publicToken: SEED_PUBLIC_TOKEN,
          subtotal: new Prisma.Decimal('2400.00'),
          taxAmount: new Prisma.Decimal('528.00'),
          total: new Prisma.Decimal('2928.00'),
          validUntil,
          items: {
            create: [
              {
                position: 0,
                description: 'UX discovery & wireframing workshop',
                quantity: new Prisma.Decimal('1.00'),
                unitPrice: new Prisma.Decimal('900.00'),
                taxRate: new Prisma.Decimal('22.00'),
              },
              {
                position: 1,
                description: 'Frontend implementation (React + Tailwind)',
                quantity: new Prisma.Decimal('15.00'),
                unitPrice: new Prisma.Decimal('100.00'),
                taxRate: new Prisma.Decimal('22.00'),
              },
            ],
          },
        },
      });
    });
  }

  console.log('Seed completed successfully!');
  console.log(`  USER login:  ${SEED_USER_EMAIL} / User123!`);
  console.log(`  ADMIN login: ${SEED_ADMIN_EMAIL} / Admin123!`);
  console.log(`  Sample public quote: http://localhost:5173/quote/${SEED_PUBLIC_TOKEN}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
