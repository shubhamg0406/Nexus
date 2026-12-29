import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { createApiApp } from './src/server/app.js';
import { closeStorage, getStorageAdapterAsync } from './src/server/storage/index.js';

export { createApiApp as createApp };

/** Same precedence as Vite; values already in the environment always win. */
function loadEnvFiles(mode: string) {
  for (const file of [`.env.${mode}.local`, `.env.${mode}`, '.env.local', '.env']) {
    try {
      process.loadEnvFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export async function startServer() {
  loadEnvFiles(process.env.NODE_ENV || 'development');

  // Fail at start rather than on the first request when the database is misconfigured.
  await getStorageAdapterAsync();

  const app = createApiApp();
  const port = Number(process.env.PORT || 6868);

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.join(process.cwd(), 'dist');
    app.use((_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      next();
    });
    app.use(express.static(distPath));
    app.use('/assets', (_req, res) => {
      res.status(404).end();
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${port}`);
  });

  const stop = () => {
    server.close(() => {
      void closeStorage().finally(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((error) => {
    console.error('Nexus could not start:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
