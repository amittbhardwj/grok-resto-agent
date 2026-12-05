import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, makeConfig } from '../src/config.js';
import { OrderStore } from '../src/store.js';
import { newSession } from '../src/session.js';
import { executeTool, orderView, normalizeAllergen } from '../src/agent/tools.js';

function makeCtx(lang = 'en') {
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true });
  const dir = mkdtempSync(join(ROOT, '.tmp-tests', 'tools-'));
  const store = new OrderStore(join(dir, 'orders.jsonl'));
  const config = { ...makeConfig({}), taxRate: 0.14975 };
  const session = newSession('test-session', { lang });
  return {
    ctx: { session, store, config, provider: 'mock' },
    session,
    store,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('unknown tool returns a structured error', () => {
  const { ctx, cleanup } = makeCtx();
  const res = executeTool(ctx, 'delete_everything', {});
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'UNKNOWN_TOOL');
  assert.ok(res.error.available.includes('place_order'));
  cleanup();
});

test('get_menu searches and filters allergens/tags', () => {
  const { ctx, cleanup } = makeCtx();
  const all = executeTool(ctx, 'get_menu', {});
  assert.equal(all.ok, true);
  assert.ok(all.items.length >= 15);

  const dairyFree = executeTool(ctx, 'get_menu', { exclude_allergens: ['dairy'] });
  assert.ok(dairyFree.items.every((item) => !item.allergens.includes('dairy')));

  const vegan = executeTool(ctx, 'get_menu', { tags: ['vegan'] });
  assert.ok(vegan.items.length > 0);
  assert.ok(vegan.items.every((item) => item.tags.includes('vegan')));

  const nomatch = executeTool(ctx, 'get_menu', { query: 'sushi' });
  assert.equal(nomatch.items.length, 0);
  cleanup();
});

test('add_item on a hallucinated id suggests real dishes', () => {
  const { ctx, cleanup } = makeCtx();
  const res = executeTool(ctx, 'add_item', { item_id: 'sushi-deluxe' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'ITEM_NOT_FOUND');
  assert.ok(Array.isArray(res.error.suggestions));
  cleanup();
});

test('allergy guardrail blocks dish and modifier conflicts', () => {
  const { ctx, session, cleanup } = makeCtx();
  executeTool(ctx, 'set_allergies', { allergens: ['peanuts'] });
  const dish = executeTool(ctx, 'add_item', { item_id: 'curry-pois-chiches' });
  assert.equal(dish.error.code, 'ALLERGY_CONFLICT');
  assert.ok(dish.error.alternatives.length > 0);

  executeTool(ctx, 'set_allergies', { allergens: ['dairy'] });
  const modifier = executeTool(ctx, 'add_item', { item_id: 'ailes-erable', modifier_ids: ['extra-cheese'] });
  assert.equal(modifier.error.code, 'ALLERGY_CONFLICT');
  assert.equal(session.cart.lines.length, 0);
  cleanup();
});

test('unknown allergen is rejected with the supported list', () => {
  const { ctx, cleanup } = makeCtx();
  const res = executeTool(ctx, 'set_allergies', { allergens: ['kryptonite'] });
  assert.equal(res.error.code, 'UNKNOWN_ALLERGEN');
  assert.ok(res.error.supported.includes('dairy'));
  cleanup();
});

test('allergen aliases normalize to menu ids', () => {
  assert.equal(normalizeAllergen('lait'), 'dairy');
  assert.equal(normalizeAllergen('arachides'), 'peanuts');
  assert.equal(normalizeAllergen('œufs'), 'eggs');
  assert.equal(normalizeAllergen('tree nuts'), 'nuts');
  assert.equal(normalizeAllergen('nope'), null);
});

test('place_order requires an order that was read and quoted', () => {
  const { ctx, cleanup } = makeCtx();
  executeTool(ctx, 'add_item', { item_id: 'burger-lumen' });
  const blind = executeTool(ctx, 'place_order', { confirmed_total_cents: 2100 });
  assert.equal(blind.error.code, 'CONFIRMATION_REQUIRED');

  const view = executeTool(ctx, 'get_order', {});
  assert.equal(view.order.totalCents, 2414);
  const wrong = executeTool(ctx, 'place_order', { confirmed_total_cents: 2100 });
  assert.equal(wrong.error.code, 'TOTAL_MISMATCH');
  assert.equal(wrong.error.actual_total_cents, 2414);
  cleanup();
});

test('place_order rejects an empty order', () => {
  const { ctx, cleanup } = makeCtx();
  executeTool(ctx, 'get_order', {});
  const res = executeTool(ctx, 'place_order', { confirmed_total_cents: 100 });
  assert.equal(res.error.code, 'EMPTY_ORDER');
  cleanup();
});

test('place_order enforces name, order type and table', () => {
  const { ctx, cleanup } = makeCtx();
  executeTool(ctx, 'add_item', { item_id: 'cafe-filtre' });
  let view = executeTool(ctx, 'get_order', {});
  let res = executeTool(ctx, 'place_order', { confirmed_total_cents: view.order.totalCents });
  assert.equal(res.error.code, 'MISSING_CUSTOMER_NAME');

  executeTool(ctx, 'set_order_details', { customer_name: 'Sam', order_type: 'dine_in' });
  view = executeTool(ctx, 'get_order', {});
  res = executeTool(ctx, 'place_order', { confirmed_total_cents: view.order.totalCents });
  assert.equal(res.error.code, 'MISSING_TABLE');
  cleanup();
});

test('successful placement creates a stored order and clears the cart', () => {
  const { ctx, session, store, cleanup } = makeCtx();
  executeTool(ctx, 'set_allergies', { allergens: ['nuts'] });
  executeTool(ctx, 'add_item', { item_id: 'burger-lumen', quantity: 2, modifier_ids: ['well-done'] });
  executeTool(ctx, 'set_order_details', { customer_name: 'Sam', order_type: 'pickup', tip_percent: 15 });
  const view = executeTool(ctx, 'get_order', {});
  const expected = view.order.totalCents;

  const res = executeTool(ctx, 'place_order', { confirmed_total_cents: expected });
  assert.equal(res.ok, true);
  assert.match(res.order.id, /^LUM-[2-9A-Z]{4}$/);
  assert.equal(res.order.total_cents, expected);
  assert.equal(session.cart.lines.length, 0);

  const stored = store.get(res.order.id);
  assert.equal(stored.status, 'new');
  assert.equal(stored.items[0].quantity, 2);
  assert.equal(stored.items[0].modifiers[0].id, 'well-done');
  assert.deepEqual(stored.allergies, ['nuts']);
  assert.equal(stored.tip_cents, Math.round(4200 * 0.15));
  cleanup();
});

test('an allergy declared after adding blocks placement', () => {
  const { ctx, cleanup } = makeCtx();
  executeTool(ctx, 'add_item', { item_id: 'poutine-lumen' });
  executeTool(ctx, 'set_allergies', { allergens: ['dairy'] });
  const view = executeTool(ctx, 'get_order', {});
  executeTool(ctx, 'set_order_details', { customer_name: 'Sam', order_type: 'pickup' });
  const view2 = executeTool(ctx, 'get_order', {});
  const res = executeTool(ctx, 'place_order', { confirmed_total_cents: view2.order.totalCents });
  assert.equal(res.error.code, 'ALLERGY_CONFLICT');
  assert.equal(res.error.conflicts[0].item_id, 'poutine-lumen');
  assert.ok(view.order.totalCents > 0);
  cleanup();
});

test('handoff records a reason and does not create an order', () => {
  const { ctx, session, store, cleanup } = makeCtx();
  executeTool(ctx, 'add_item', { item_id: 'cafe-filtre' });
  const res = executeTool(ctx, 'handoff_to_staff', { reason: 'discount', note: 'asked for 20% off' });
  assert.equal(res.ok, true);
  assert.equal(session.handoff.reason, 'discount');
  assert.equal(store.list().length, 0);
  cleanup();
});

test('order view stays consistent after mutations', () => {
  const { ctx, session, cleanup } = makeCtx('fr');
  executeTool(ctx, 'add_item', { item_id: 'limonade-camerise', quantity: 2 });
  let view = orderView(session, ctx.config);
  assert.equal(view.item_count, 2);
  assert.equal(view.subtotalCents, 1200);
  executeTool(ctx, 'update_item', { line_id: view.lines[0].line_id, quantity: 1 });
  view = orderView(session, ctx.config);
  assert.equal(view.item_count, 1);
  assert.equal(view.subtotalCents, 600);
  cleanup();
});
