/**
 * Pure cart/order-line logic. No I/O: every function takes and returns plain
 * data so it can be unit-tested without a server or an LLM.
 *
 * Guardrails enforced here (not in the prompt):
 *  - unknown dish / modifier ids are rejected
 *  - single-choice modifier groups accept one option
 *  - allergens declared for the diner block conflicting dishes AND modifiers
 *  - quantities are bounded (1..20)
 */
import {
  getItem as defaultGetItem,
  validateModifiers as defaultValidateModifiers,
  itemAllergens as defaultItemAllergens,
  safeAlternatives as defaultSafeAlternatives,
  itemName as defaultItemName,
} from './menu.js';
import { computeTotals } from './pricing.js';
import { lineKey, clampInt, normalize } from './util.js';

export const MAX_QUANTITY = 20;

let lineSeq = 0;
function nextLineId() {
  lineSeq += 1;
  return `L${lineSeq}`;
}
/** Test hook: reset the line-id counter. */
export function resetLineIds() {
  lineSeq = 0;
}

export function newCart() {
  return { lines: [] };
}

export function cartSubtotal(cart) {
  return cart.lines.reduce((sum, line) => sum + line.line_total_cents, 0);
}

function unitPrice(item, options) {
  return options.reduce((sum, option) => sum + option.price_delta_cents, item.price_cents);
}

/**
 * Add a dish to the cart.
 * @returns {{ok:true, line:object, merged:boolean}|{ok:false, code:string, details:object}}
 */
export function addLine(cart, input = {}, deps = {}) {
  const getItem = deps.getItem || defaultGetItem;
  const validateModifiers = deps.validateModifiers || defaultValidateModifiers;
  const itemAllergens = deps.itemAllergens || defaultItemAllergens;
  const safeAlternatives = deps.safeAlternatives || defaultSafeAlternatives;
  const itemName = deps.itemName || defaultItemName;

  const { item_id: itemId, modifier_ids: modifierIds = [], notes = '' } = input;
  const lang = input.lang || 'fr';
  const allergies = input.allergies || [];

  const item = getItem(itemId);
  if (!item) {
    return { ok: false, code: 'ITEM_NOT_FOUND', details: { item_id: itemId } };
  }

  const quantity = clampInt(input.quantity ?? 1, 1, MAX_QUANTITY, 1);

  const validated = validateModifiers(item, modifierIds);
  if (!validated.ok) return { ok: false, code: validated.code, details: validated.details };
  const options = validated.options;

  const allergens = itemAllergens(item, options);
  const blocked = new Set(allergies);
  const conflicts = allergens.filter((a) => blocked.has(a));
  if (conflicts.length > 0) {
    return {
      ok: false,
      code: 'ALLERGY_CONFLICT',
      details: {
        item_id: item.id,
        item_name: itemName(item, lang),
        conflicts,
        // The model can offer these to the diner instead of guessing.
        alternatives: safeAlternatives(allergies, { excludeId: item.id, limit: 3 }).map((alt) => ({
          id: alt.id,
          name: itemName(alt, lang),
          price_cents: alt.price_cents,
        })),
      },
    };
  }

  const modifierIdsSorted = options.map((o) => o.id).sort();
  const key = lineKey({ item_id: item.id, modifier_ids: modifierIdsSorted, notes });
  const existing = cart.lines.find((line) => line.key === key);
  if (existing) {
    existing.quantity = Math.min(MAX_QUANTITY, existing.quantity + quantity);
    existing.line_total_cents = existing.unit_price_cents * existing.quantity;
    return { ok: true, line: existing, merged: true };
  }

  const price = unitPrice(item, options);
  const line = {
    line_id: nextLineId(),
    key,
    item_id: item.id,
    quantity,
    modifier_ids: modifierIdsSorted,
    notes: String(notes || '').slice(0, 240),
    unit_price_cents: price,
    line_total_cents: price * quantity,
    allergens,
  };
  cart.lines.push(line);
  return { ok: true, line, merged: false };
}

/** Remove a line by id, or the last line containing an item id. */
export function removeLine(cart, input = {}) {
  let index = -1;
  if (input.line_id) {
    index = cart.lines.findIndex((line) => line.line_id === input.line_id);
  } else if (input.item_id) {
    index = cart.lines.map((l) => l.item_id).lastIndexOf(input.item_id);
  }
  if (index === -1) {
    return { ok: false, code: 'LINE_NOT_FOUND', details: { line_id: input.line_id || null, item_id: input.item_id || null } };
  }
  const [removed] = cart.lines.splice(index, 1);
  return { ok: true, removed };
}

/** Change quantity/modifiers/notes on an existing line. Quantity 0 removes it. */
export function updateLine(cart, input = {}, deps = {}) {
  const getItem = deps.getItem || defaultGetItem;
  const validateModifiers = deps.validateModifiers || defaultValidateModifiers;
  const itemAllergens = deps.itemAllergens || defaultItemAllergens;
  const itemName = deps.itemName || defaultItemName;

  const index = cart.lines.findIndex((line) => line.line_id === input.line_id);
  if (index === -1) {
    return { ok: false, code: 'LINE_NOT_FOUND', details: { line_id: input.line_id || null } };
  }
  const line = cart.lines[index];

  if (input.quantity !== undefined && Number(input.quantity) === 0) {
    cart.lines.splice(index, 1);
    return { ok: true, removed: line };
  }

  const item = getItem(line.item_id);
  const quantity = input.quantity !== undefined
    ? clampInt(input.quantity, 1, MAX_QUANTITY, line.quantity)
    : line.quantity;
  const modifierIds = input.modifier_ids !== undefined ? input.modifier_ids : line.modifier_ids;
  const notes = input.notes !== undefined ? input.notes : line.notes;

  const validated = validateModifiers(item, modifierIds);
  if (!validated.ok) return { ok: false, code: validated.code, details: validated.details };

  const allergens = itemAllergens(item, validated.options);
  const conflicts = allergens.filter((a) => (input.allergies || []).includes(a));
  if (conflicts.length > 0) {
    return {
      ok: false,
      code: 'ALLERGY_CONFLICT',
      details: { item_id: item.id, item_name: itemName(item, input.lang || 'fr'), conflicts },
    };
  }

  const price = unitPrice(item, validated.options);
  Object.assign(line, {
    quantity,
    modifier_ids: validated.options.map((o) => o.id).sort(),
    notes: String(notes || '').slice(0, 240),
    unit_price_cents: price,
    line_total_cents: price * quantity,
    allergens,
    key: lineKey({ item_id: item.id, modifier_ids: validated.options.map((o) => o.id), notes }),
  });
  return { ok: true, line };
}

/** Lines that conflict with the diner's declared allergies (re-check before placing). */
export function allergyConflicts(cart, allergies = [], deps = {}) {
  const blocked = new Set(allergies);
  return cart.lines
    .filter((line) => line.allergens.some((a) => blocked.has(a)))
    .map((line) => ({ line_id: line.line_id, item_id: line.item_id, conflicts: line.allergens.filter((a) => blocked.has(a)) }));
}

/**
 * Human/LLM-facing summary with localized names, line ids and totals.
 */
export function summarize(cart, opts = {}) {
  const lang = opts.lang || 'fr';
  const getItem = opts.getItem || defaultGetItem;
  const itemName = opts.itemName || defaultItemName;
  const getModifier = opts.getModifier || (() => null);

  const lines = cart.lines.map((line) => {
    const item = getItem(line.item_id);
    return {
      line_id: line.line_id,
      item_id: line.item_id,
      name: item ? itemName(item, lang) : line.item_id,
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
      line_total_cents: line.line_total_cents,
      modifiers: line.modifier_ids.map((id) => {
        const option = getModifier(id);
        return option ? { id, name: lang === 'fr' ? option.name_fr : option.name_en } : { id, name: id };
      }),
      notes: line.notes,
      allergens: line.allergens,
    };
  });

  const subtotalCents = cartSubtotal(cart);
  const totals = computeTotals({
    subtotalCents,
    tipPercent: opts.tipPercent || 0,
    taxRate: opts.taxRate ?? 0.14975,
  });

  return {
    lines,
    item_count: lines.reduce((n, l) => n + l.quantity, 0),
    ...totals,
    currency: opts.currency || 'CAD',
    allergies: opts.allergies || [],
    order_type: opts.orderType || null,
    customer_name: opts.customerName || null,
    table: opts.table || null,
  };
}

/** Trim/normalize a free-text customer name (defensive: model output is untrusted). */
export function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

export { normalize };
