import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { prisma } from './lib/prisma';
import { authRouter } from './routes/auth.routes';
import { clientRouter } from './routes/client.routes';
import { quoteRouter } from './routes/quote.routes';
import { quoteManagementRouter } from './routes/quoteManagement.routes';

export function createApp() {
  const app = express();
  const frontendOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';

  app.use(
    cors({
      origin: frontendOrigin,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ status: 'ok', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'error', database: 'disconnected' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/clients', clientRouter);
  app.use('/api/quotes', quoteRouter);
  app.use('/api/quotes', quoteManagementRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err instanceof SyntaxError && 'body' in err) {
        res.status(400).json({ error: 'Invalid JSON body' });
        return;
      }
      console.error('[server] Unhandled error:', err);
      res.status(500).json({ error: 'Internal server error' });
    },
  );

  return app;
}
