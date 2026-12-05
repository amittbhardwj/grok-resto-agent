import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.js';
import { OrderStore, STATUS_FLOW } from '../src/store.js';

const sample = {
  items: [{ item_id: 'burger-lumen', quantity: 1, name_fr: 'Burger Lumen', name_en: 'Lumen burger' }],
  total_cents: 2414,
  customer_name: 'Sam',
  order_type: 'pickup',
};

function withStore(fn) {
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true });
  const dir = mkdtempSync(join(ROOT, '.tmp-tests', 'store-'));
  const path = join(dir, 'orders.jsonl');
  const store = new OrderStore(path);
  try {
    return fn(store, path, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('creates an order with a readable id and default status', () => {
  withStore((store) => {
    const order = store.create(sample);
    assert.match(order.id, /^LUM-[2-9A-Z]{4}$/);
    assert.equal(order.status, 'new');
    assert.equal(order.status_history.length, 1);
    assert.equal(store.get(order.id).total_cents, 2414);
  });
});

test('ids are unique within a store', () => {
  withStore((store) => {
    const ids = new Set();
    for (let i = 0; i < 50; i += 1) ids.add(store.create(sample).id);
    assert.equal(ids.size, 50);
  });
});

test('enforces the status flow', () => {
  withStore((store) => {
    const order = store.create(sample);
    const illegal = store.updateStatus(order.id, 'ready');
    assert.equal(illegal.ok, false);
    assert.equal(illegal.code, 'INVALID_TRANSITION');
    assert.equal(store.updateStatus(order.id, 'preparing').ok, true);
    assert.equal(store.updateStatus(order.id, 'ready').ok, true);
    assert.equal(store.updateStatus(order.id, 'completed').ok, true);
    const bad = store.updateStatus(order.id, 'new');
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'INVALID_TRANSITION');
    assert.equal(store.get(order.id).status_history.length, 4);
    assert.deepEqual(STATUS_FLOW.completed, []);
  });
});

test('reloads orders from the JSONL file, newest record wins', () => {
  withStore((store, path) => {
    const order = store.create(sample);
    store.updateStatus(order.id, 'preparing');
    const reloaded = new OrderStore(path);
    assert.equal(reloaded.list().length, 1);
    assert.equal(reloaded.get(order.id).status, 'preparing');
  });
});

test('list filters by status and sorts newest first', () => {
  withStore((store) => {
    const a = store.create({ ...sample, customer_name: 'A' });
    const b = store.create({ ...sample, customer_name: 'B' });
    store.updateStatus(a.id, 'preparing');
    assert.equal(store.list({ status: 'new' }).length, 1);
    assert.equal(store.list({ status: 'new' })[0].id, b.id);
    assert.equal(store.list().length, 2);
  });
});

test('skips corrupt lines instead of losing history', () => {
  withStore((store, path) => {
    const order = store.create(sample);
    writeFileSync(path, `not json\n${JSON.stringify(order)}\n`);
    const reloaded = new OrderStore(path);
    assert.equal(reloaded.list().length, 1);
  });
});
