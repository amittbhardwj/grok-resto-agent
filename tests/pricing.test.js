import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals } from '../src/pricing.js';
import { money } from '../src/util.js';

test('applies Quebec tax with integer rounding', () => {
  const totals = computeTotals({ subtotalCents: 2100 });
  assert.equal(totals.taxCents, 314); // 21.00 * 0.14975 = 3.14475 -> 3.14
  assert.equal(totals.totalCents, 2414);
});

test('tip is computed on the pre-tax subtotal and is not taxed', () => {
  const totals = computeTotals({ subtotalCents: 2100, tipPercent: 15 });
  assert.equal(totals.tipCents, 315);
  assert.equal(totals.taxCents, 314);
  assert.equal(totals.totalCents, 2100 + 314 + 315);
});

test('handles zero subtotal and custom tax rate', () => {
  assert.deepEqual(
    { tax: computeTotals({ subtotalCents: 0 }).taxCents, total: computeTotals({ subtotalCents: 0 }).totalCents },
    { tax: 0, total: 0 },
  );
  assert.equal(computeTotals({ subtotalCents: 1000, taxRate: 0.1 }).taxCents, 100);
});

test('rejects invalid money inputs', () => {
  assert.throws(() => computeTotals({ subtotalCents: 10.5 }), RangeError);
  assert.throws(() => computeTotals({ subtotalCents: -1 }), RangeError);
  assert.throws(() => computeTotals({ subtotalCents: 1000, tipPercent: 99 }), RangeError);
  assert.throws(() => computeTotals({ subtotalCents: 1000, taxRate: 0.9 }), RangeError);
});

test('formats money per language', () => {
  assert.equal(money(2100, 'en'), '$21.00');
  assert.equal(money(2100, 'fr'), '21,00 $');
  assert.equal(money(5, 'en'), '$0.05');
});
