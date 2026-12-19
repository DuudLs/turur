import path from 'node:path';
import dotenv from 'dotenv';
import { createApp } from './app';
import { assertJwtConfig } from './middleware/auth';
import { prisma } from './lib/prisma';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

assertJwtConfig();

const port = Number(process.env.PORT) || 3001;
const app = createApp();

const server = app.listen(port, '127.0.0.1', () => {
  console.log(`[backend] Micro-CRM API running on http://localhost:${port}`);
});

async function shutdown(signal: string) {
  console.log(`[backend] Received ${signal}, shutting down...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
