import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newCart,
  addLine,
  removeLine,
  updateLine,
  summarize,
  allergyConflicts,
  resetLineIds,
  cartSubtotal,
} from '../src/cart.js';
import { findModifier } from '../src/menu.js';

const fresh = () => {
  resetLineIds();
  return newCart();
};

test('adds an item with price and totals', () => {
  const cart = fresh();
  const res = addLine(cart, { item_id: 'burger-lumen' });
  assert.equal(res.ok, true);
  assert.equal(res.line.unit_price_cents, 2100);
  assert.equal(res.line.line_total_cents, 2100);
  assert.equal(cartSubtotal(cart), 2100);
});

test('merges identical lines instead of duplicating them', () => {
  const cart = fresh();
  addLine(cart, { item_id: 'cafe-filtre', quantity: 1 });
  const res = addLine(cart, { item_id: 'cafe-filtre', quantity: 2 });
  assert.equal(res.merged, true);
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].quantity, 3);
  assert.equal(cart.lines[0].line_total_cents, 1050);
});

test('different modifiers keep separate lines', () => {
  const cart = fresh();
  addLine(cart, { item_id: 'burger-lumen' });
  addLine(cart, { item_id: 'burger-lumen', modifier_ids: ['bacon'] });
  assert.equal(cart.lines.length, 2);
  assert.equal(cartSubtotal(cart), 2100 + 2350);
});

test('modifier price deltas are applied', () => {
  const cart = fresh();
  const res = addLine(cart, { item_id: 'burger-lumen', modifier_ids: ['extra-cheese', 'bacon'] });
  assert.equal(res.line.unit_price_cents, 2100 + 150 + 250);
});

test('rejects unknown dishes and modifiers', () => {
  const cart = fresh();
  assert.equal(addLine(cart, { item_id: 'sushi' }).code, 'ITEM_NOT_FOUND');
  const res = addLine(cart, { item_id: 'burger-lumen', modifier_ids: ['truffle-shave'] });
  assert.equal(res.code, 'MODIFIER_NOT_AVAILABLE');
  assert.ok(res.details.available_modifiers.includes('bacon'));
});

test('rejects two options from a single-choice group', () => {
  const cart = fresh();
  const res = addLine(cart, { item_id: 'steak-frites', modifier_ids: ['medium-rare', 'well-done'] });
  assert.equal(res.code, 'MODIFIER_CONFLICT');
});

test('blocks allergens on the dish', () => {
  const cart = fresh();
  const res = addLine(cart, { item_id: 'curry-pois-chiches', allergies: ['peanuts'] });
  assert.equal(res.code, 'ALLERGY_CONFLICT');
  assert.deepEqual(res.details.conflicts, ['peanuts']);
  assert.ok(res.details.alternatives.length > 0);
  assert.ok(!res.details.alternatives.some((a) => a.id === 'curry-pois-chiches'));
});

test('blocks allergens introduced by a modifier', () => {
  const cart = fresh();
  const res = addLine(cart, { item_id: 'ailes-erable', modifier_ids: ['extra-cheese'], allergies: ['dairy'] });
  assert.equal(res.code, 'ALLERGY_CONFLICT');
  assert.deepEqual(res.details.conflicts, ['dairy']);
});

test('flags conflicts when an allergy is declared after adding', () => {
  const cart = fresh();
  addLine(cart, { item_id: 'poutine-lumen' });
  const conflicts = allergyConflicts(cart, ['dairy']);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].item_id, 'poutine-lumen');
  assert.deepEqual(conflicts[0].conflicts, ['dairy']);
});

test('removes by line id and by item id', () => {
  const cart = fresh();
  const a = addLine(cart, { item_id: 'burger-lumen' });
  addLine(cart, { item_id: 'limonade-camerise' });
  assert.equal(removeLine(cart, { line_id: a.line.line_id }).ok, true);
  assert.equal(cart.lines.length, 1);
  assert.equal(removeLine(cart, { item_id: 'limonade-camerise' }).ok, true);
  assert.equal(cart.lines.length, 0);
  assert.equal(removeLine(cart, { item_id: 'limonade-camerise' }).code, 'LINE_NOT_FOUND');
});

test('updates quantity and removes at zero', () => {
  const cart = fresh();
  const a = addLine(cart, { item_id: 'burger-lumen' });
  updateLine(cart, { line_id: a.line.line_id, quantity: 3 });
  assert.equal(cart.lines[0].line_total_cents, 6300);
  const removed = updateLine(cart, { line_id: a.line.line_id, quantity: 0 });
  assert.equal(removed.ok, true);
  assert.equal(cart.lines.length, 0);
});

test('clamps quantities to 1..20', () => {
  const cart = fresh();
  const res = addLine(cart, { item_id: 'cafe-filtre', quantity: 99 });
  assert.equal(res.line.quantity, 20);
});

test('summarize includes localized names, modifiers and totals', () => {
  const cart = fresh();
  addLine(cart, { item_id: 'burger-lumen', modifier_ids: ['well-done'], quantity: 2 });
  const summary = summarize(cart, { lang: 'fr', tipPercent: 15, taxRate: 0.14975, getModifier: findModifier });
  assert.equal(summary.lines[0].name, 'Burger Lumen');
  assert.equal(summary.lines[0].modifiers[0].name, 'bien cuit');
  assert.equal(summary.subtotalCents, 4200);
  assert.equal(summary.tipCents, 630);
  assert.equal(summary.totalCents, 4200 + 629 + 630);
});
