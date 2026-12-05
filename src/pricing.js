/**
 * Order totals in integer cents.
 * Tax applies to food (and delivery, if added later); tips are computed on the
 * pre-tax subtotal and are not taxed. Integer math avoids float drift.
 */
export const MAX_CENTS = 10_000_000; // $100,000 sanity ceiling
const TAX_BP = 100_000; // basis-point denominator for the tax rate

const isCents = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_CENTS;

/**
 * @param {{subtotalCents:number, tipPercent?:number, taxRate?:number}} input
 * @returns {{subtotalCents:number, taxCents:number, tipCents:number, totalCents:number,
 *            tipPercent:number, taxRate:number}}
 */
export function computeTotals({ subtotalCents, tipPercent = 0, taxRate = 0.14975 } = {}) {
  if (!isCents(subtotalCents)) {
    throw new RangeError('subtotalCents must be a non-negative integer of cents');
  }
  if (!Number.isFinite(tipPercent) || tipPercent < 0 || tipPercent > 50) {
    throw new RangeError('tipPercent must be between 0 and 50');
  }
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 0.5) {
    throw new RangeError('taxRate must be between 0 and 0.5');
  }
  const tipBp = Math.round(tipPercent * 100); // 15% -> 1500 basis points
  const rateBp = Math.round(taxRate * TAX_BP);
  const taxCents = Math.round((subtotalCents * rateBp) / TAX_BP);
  const tipCents = Math.round((subtotalCents * tipBp) / 10_000);
  return {
    subtotalCents,
    taxCents,
    tipCents,
    totalCents: subtotalCents + taxCents + tipCents,
    tipPercent,
    taxRate,
  };
}
