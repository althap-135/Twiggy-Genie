import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import cors from 'cors';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, ROOT_DIR } from './config.js';
import { getDb } from './db/schema.js';
import { ensureSeeded } from './db/seed.js';
import { createMcpExpressHandler } from './mcp/server.js';
import { createAuthRouter } from './routes/auth.js';
import { createCommerceRouter } from './routes/commerce.js';
import { createGenieRouter } from './routes/genie.js';

export function createApp(customDb?: DatabaseSync) {
  const db = customDb ?? getDb();
  ensureSeeded(db);

  const app = express();
  app.use(
    cors({
      origin: true,
      credentials: true,
      exposedHeaders: ['Mcp-Session-Id'],
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const restCount = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
    const dishCount = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;
    res.json({
      status: 'ok',
      service: 'twiggy-genie',
      restaurants: restCount,
      dishes: dishCount,
      mcpEndpoint: '/mcp',
      evalTokenEndpoint: '/api/eval/token',
      timestamp: new Date().toISOString(),
    });
  });

  // Commerce, Auth, Eval Token & Genie SSE API
  app.use('/api', createAuthRouter(db));
  app.use('/api', createCommerceRouter(db));
  app.use('/api', createGenieRouter(db));

  // Official Remote MCP Endpoint (Streamable HTTP) — per-user Bearer token
  const mcpHandler = createMcpExpressHandler(db);
  app.all('/mcp', mcpHandler);

  // Serve built React frontend in production if present
  const webDist = path.join(ROOT_DIR, 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api\/|\/mcp(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return { app, db };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const { app } = createApp();
  app.listen(CONFIG.port, () => {
    console.log(`\n🍛 Twiggy Genie server listening on http://localhost:${CONFIG.port}`);
    console.log(`   - Health:     http://localhost:${CONFIG.port}/api/health`);
    console.log(`   - Eval Token: POST http://localhost:${CONFIG.port}/api/eval/token`);
    console.log(`   - MCP HTTP:   http://localhost:${CONFIG.port}/mcp`);
  });
}
