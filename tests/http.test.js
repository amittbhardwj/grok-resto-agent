import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.js';
import { createApp } from '../src/server.js';

async function boot() {
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true });
  const dir = mkdtempSync(join(ROOT, '.tmp-tests', 'http-'));
  const app = createApp({ provider: 'mock', storePath: join(dir, 'orders.jsonl'), host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  return { app, base, cleanup: () => { app.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test('health, config and menu endpoints', async () => {
  const { base, cleanup } = await boot();
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.provider, 'mock');

    const config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(config.provider, 'mock');
    assert.equal(config.restaurant.currency, 'CAD');

    const menu = await (await fetch(`${base}/api/menu?lang=en`)).json();
    assert.ok(menu.items.length >= 15);
    assert.equal(menu.items.find((i) => i.id === 'burger-lumen').name, 'Lumen burger');
  } finally {
    cleanup();
  }
});

test('chat endpoint runs a full FR order', async () => {
  const { base, cleanup } = await boot();
  try {
    const first = await postJson(`${base}/api/chat`, {
      message: 'Bonjour, je voudrais le burger bien cuit et une limonade',
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.lang, 'fr');
    assert.equal(first.body.order.item_count, 2);
    assert.ok(first.body.tool_calls.some((c) => c.name === 'add_item' && c.ok));

    const second = await postJson(`${base}/api/chat`, {
      session_id: first.body.session_id,
      message: 'Je m’appelle Amitt, pour emporter',
    });
    assert.equal(second.body.order.customer_name, 'Amitt');
    assert.equal(second.body.order.order_type, 'pickup');

    const third = await postJson(`${base}/api/chat`, {
      session_id: first.body.session_id,
      message: 'C’est tout',
    });
    assert.equal(third.body.pending_confirm, true);
    assert.equal(third.body.order.totalCents, third.body.order.subtotalCents + third.body.order.taxCents);

    const fourth = await postJson(`${base}/api/chat`, {
      session_id: first.body.session_id,
      message: 'Oui, confirme',
    });
    assert.ok(fourth.body.placed_order?.id);
    assert.match(fourth.body.placed_order.id, /^LUM-/);
    assert.equal(fourth.body.order.item_count, 0);
  } finally {
    cleanup();
  }
});

test('kitchen API lists and advances tickets', async () => {
  const { base, cleanup } = await boot();
  try {
    const chat = await postJson(`${base}/api/chat`, { message: 'A coffee please, name is Sam, pickup' });
    assert.equal(chat.body.order.item_count, 1);
    const quote = await postJson(`${base}/api/chat`, { session_id: chat.body.session_id, message: 'That’s all' });
    assert.equal(quote.body.pending_confirm, true);
    const placed = await postJson(`${base}/api/chat`, { session_id: chat.body.session_id, message: 'yes' });
    assert.equal(placed.status, 200);
    const id = placed.body.placed_order.id;

    const list = await (await fetch(`${base}/api/orders?status=new`)).json();
    assert.equal(list.count, 1);

    const advance = await postJson(`${base}/api/orders/${id}/status`, { status: 'preparing' });
    assert.equal(advance.status, 200);
    assert.equal(advance.body.order.status, 'preparing');

    const illegal = await postJson(`${base}/api/orders/${id}/status`, { status: 'completed' });
    assert.equal(illegal.status, 409);
    assert.equal(illegal.body.error.code, 'INVALID_TRANSITION');

    const missing = await postJson(`${base}/api/orders/LUM-NOPE/status`, { status: 'preparing' });
    assert.equal(missing.status, 404);
  } finally {
    cleanup();
  }
});

test('validates requests and serves both UIs', async () => {
  const { base, cleanup } = await boot();
  try {
    const empty = await postJson(`${base}/api/chat`, { message: '   ' });
    assert.equal(empty.status, 400);

    const tooLong = await postJson(`${base}/api/chat`, { message: 'x'.repeat(1001) });
    assert.equal(tooLong.status, 400);

    const badRoute = await fetch(`${base}/api/nope`);
    assert.equal(badRoute.status, 404);

    const chat = await fetch(`${base}/`);
    assert.equal(chat.status, 200);
    assert.match(await chat.text(), /Café Lumen/);

    const kitchen = await fetch(`${base}/kitchen`);
    assert.equal(kitchen.status, 200);
    assert.match(await kitchen.text(), /board/);

    const traversal = await fetch(`${base}/../src/config.js`);
    assert.notEqual(traversal.status, 200);
  } finally {
    cleanup();
  }
});
