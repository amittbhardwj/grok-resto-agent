/**
 * Zero-dependency HTTP server: chat API, menu API, order/kitchen API and the
 * two static UIs. Binds to 127.0.0.1 by default (local demo).
 */
import { createServer as createHttpServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize as normalizePath } from 'node:path';
import { ROOT, config as defaultConfig } from './config.js';
import { OrderStore, STATUSES } from './store.js';
import { SessionStore } from './session.js';
import { publicMenu, menu } from './menu.js';
import { createAgent } from './agent/index.js';
import { GrokError } from './agent/grok.js';
import { money } from './util.js';

const PUBLIC_DIR = join(ROOT, 'public');
const MAX_BODY = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const error = new Error('Payload too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Invalid JSON body');
    error.status = 400;
    throw error;
  }
}

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname === '/kitchen' ? 'kitchen.html' : pathname.slice(1);
  const safe = normalizePath(relative).replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    json(res, 403, { error: { code: 'FORBIDDEN', message: 'Path outside public/' } });
    return true;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    const body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

export function createApp(overrides = {}) {
  const config = { ...defaultConfig, ...overrides };
  const store = overrides.store || new OrderStore(config.storePath);
  const sessions = new SessionStore({ ttlMs: config.sessionTtlMs, defaultLang: config.defaultLang });
  const agent = createAgent({ config, store });

  const server = createHttpServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const { pathname } = url;

    try {
      // --- API -------------------------------------------------------------
      if (pathname === '/api/health' && req.method === 'GET') {
        return json(res, 200, { ok: true, provider: agent.provider, model: agent.model, has_key: config.hasKey });
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        return json(res, 200, {
          restaurant: menu.restaurant,
          provider: agent.provider,
          model: agent.model,
          has_key: config.hasKey,
          requested_provider: config.requestedProvider,
          currency: menu.restaurant.currency,
          tax_rate: config.taxRate,
          default_lang: config.defaultLang,
          statuses: STATUSES,
        });
      }

      if (pathname === '/api/menu' && req.method === 'GET') {
        const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'fr';
        return json(res, 200, publicMenu(lang));
      }

      if (pathname === '/api/chat' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message) {
          return json(res, 400, { error: { code: 'EMPTY_MESSAGE', message: 'message is required' } });
        }
        if (message.length > 1000) {
          return json(res, 400, { error: { code: 'MESSAGE_TOO_LONG', message: 'message must be under 1000 characters' } });
        }
        const session = sessions.get(body.session_id);
        const result = await agent.respond(session, message);
        return json(res, 200, {
          session_id: session.id,
          reply: result.reply,
          lang: result.lang,
          provider: result.provider,
          model: result.model,
          tool_calls: result.tool_calls.map((c) => ({ name: c.name, ok: c.ok, code: c.code })),
          order: result.order,
          missing: result.missing,
          pending_confirm: result.pending_confirm,
          placed_order: result.placed_order
            ? {
                id: result.placed_order.id,
                status: result.placed_order.status,
                total_cents: result.placed_order.total_cents,
                total: money(result.placed_order.total_cents, result.lang),
                eta_minutes: result.placed_order.eta_minutes,
              }
            : null,
          handoff: result.handoff,
        });
      }

      if (pathname === '/api/orders' && req.method === 'GET') {
        const status = url.searchParams.get('status');
        const orders = store.list({ status, limit: 100 });
        return json(res, 200, { orders, count: orders.length });
      }

      const orderMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9-]+)$/);
      if (orderMatch && req.method === 'GET') {
        const order = store.get(orderMatch[1]);
        if (!order) return json(res, 404, { error: { code: 'ORDER_NOT_FOUND', message: 'No such order' } });
        return json(res, 200, { order });
      }

      const statusMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9-]+)\/status$/);
      if (statusMatch && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = store.updateStatus(statusMatch[1], body.status);
        if (!result.ok) {
          const status = result.code === 'ORDER_NOT_FOUND' ? 404 : 409;
          return json(res, status, { error: { code: result.code, message: 'Status change rejected', ...result.details } });
        }
        return json(res, 200, { order: result.order });
      }

      if (pathname.startsWith('/api/')) {
        return json(res, 404, { error: { code: 'NOT_FOUND', message: `No API route for ${pathname}` } });
      }

      // --- Static UI --------------------------------------------------------
      if (req.method === 'GET' || req.method === 'HEAD') {
        const served = await serveStatic(res, pathname);
        if (served) return undefined;
      }

      return json(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    } catch (error) {
      if (error instanceof GrokError) {
        const status = error.code === 'BAD_API_KEY' ? 502 : 502;
        return json(res, status, {
          error: {
            code: error.code,
            message:
              error.code === 'BAD_API_KEY'
                ? 'xAI rejected the API key. Check XAI_API_KEY, or run with AGENT_PROVIDER=mock.'
                : error.message,
            detail: error.body || undefined,
          },
        });
      }
      const status = error.status || 500;
      if (status >= 500) console.error('[server]', error);
      return json(res, status, { error: { code: status === 500 ? 'INTERNAL' : 'BAD_REQUEST', message: error.message } });
    }
  });

  const sweeper = setInterval(() => sessions.sweep(), 60_000);
  sweeper.unref?.();

  return { server, config, store, sessions, agent, close: () => { clearInterval(sweeper); server.close(); } };
}

// Direct run: node src/server.js
if (import.meta.url === `file://${process.argv[1]}`) {
  const { server, config, agent } = createApp();
  server.listen(config.port, config.host, () => {
    console.log(`Café Lumen — Grok restaurant agent`);
    console.log(`  provider: ${agent.provider}${agent.provider === 'mock' ? ' (no XAI_API_KEY found)' : ` (${agent.model})`}`);
    console.log(`  chat:     http://${config.host}:${config.port}/`);
    console.log(`  kitchen:  http://${config.host}:${config.port}/kitchen`);
    if (agent.provider === 'mock') {
      console.log('  note:     set XAI_API_KEY in .env to use Grok for real conversations');
    }
  });
}
