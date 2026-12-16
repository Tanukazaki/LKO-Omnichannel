import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initDb } from './src/db.js';
import { createApiRouter } from './src/routes.js';
import { startShopeeAutoSync } from './src/shopee.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp({ dataDir } = {}) {
  initDb(dataDir);

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', createApiRouter());
  app.use(express.static(path.join(__dirname, 'public')));

  // Error handler
  app.use((err, req, res, _next) => {
    const status = err.status || 500;
    res.status(status).json({
      error: err.message || 'Terjadi kesalahan pada server.',
      code: err.code || 'INTERNAL_ERROR',
      existing: err.existing || undefined
    });
  });

  return app;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.listen(port, () => {
    console.log(`LKO Omnichannel Server berjalan di http://localhost:${port}`);
    startShopeeAutoSync({ runInitial: true });
  });
}
