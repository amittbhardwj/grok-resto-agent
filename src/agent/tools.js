/**
 * Tool (function-calling) definitions and server-side execution.
 *
 * Every tool validates its own input and returns a JSON envelope:
 *   { ok: true, ...data }  or  { ok: false, error: { code, message, ...details } }
 *
 * Guardrails live here, not in the system prompt: the model cannot add a dish
 * that conflicts with a declared allergy, invent a dish id, or place an order
 * whose total it did not quote correctly.
 */
import {
  menu,
  getItem,
  itemName,
  itemDesc,
  modifierLabel,
  findModifier,
  searchItems,
  safeAlternatives,
  allergenLabel,
} from '../menu.js';
import {
  addLine,
  removeLine,
  updateLine,
  summarize,
  cleanName,
  allergyConflicts,
  MAX_QUANTITY,
} from '../cart.js';
import { computeTotals } from '../pricing.js';
import { money, normalize, clampInt } from '../util.js';

const ORDER_TYPES = ['pickup', 'dine_in'];

const ALLERGEN_ALIASES = new Map([
  ['gluten', 'gluten'], ['wheat', 'gluten'], ['ble', 'gluten'], ['blé', 'gluten'],
  ['dairy', 'dairy'], ['milk', 'dairy'], ['lait', 'dairy'], ['lactose', 'dairy'],
  ['cheese', 'dairy'], ['fromage', 'dairy'], ['cream', 'dairy'], ['creme', 'dairy'],
  ['egg', 'eggs'], ['eggs', 'eggs'], ['oeuf', 'eggs'], ['oeufs', 'eggs'], ['œuf', 'eggs'], ['œufs', 'eggs'],
  ['nut', 'nuts'], ['nuts', 'nuts'], ['noix', 'nuts'], ['tree nuts', 'nuts'], ['walnut', 'nuts'], ['noisette', 'nuts'],
  ['peanut', 'peanuts'], ['peanuts', 'peanuts'], ['arachide', 'peanuts'], ['arachides', 'peanuts'], ['cacahuete', 'peanuts'],
  ['soy', 'soy'], ['soya', 'soy'], ['soja', 'soy'],
  ['sesame', 'sesame'], ['sésame', 'sesame'], ['tahini', 'sesame'],
  ['fish', 'fish'], ['poisson', 'fish'],
  ['shellfish', 'shellfish'], ['fruits de mer', 'shellfish'], ['crustaces', 'shellfish'], ['shrimp', 'shellfish'], ['crevettes', 'shellfish'],
  ['mustard', 'mustard'], ['moutarde', 'mustard'],
  ['sulphites', 'sulphites'], ['sulfites', 'sulphites'], ['sulfite', 'sulphites'],
  ['celery', 'celery'], ['celeri', 'celery'], ['céleri', 'celery'],
]);

/** Map free text / synonyms to a menu allergen id. */
export function normalizeAllergen(value) {
  const key = normalize(value);
  if (ALLERGEN_ALIASES.has(key)) return ALLERGEN_ALIASES.get(key);
  const direct = menu.allergens.find((a) => a.id === key);
  return direct ? direct.id : null;
}

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'get_menu',
      description:
        'Browse or search the restaurant menu. Use this before recommending anything. ' +
        'All prices are integers in Canadian cents. Filter by category, text query, ' +
        'max price, or exclude allergens the diner declared.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Free-text search, e.g. "chicken", "végétarien", "poutine".' },
          category: { type: 'string', enum: ['starters', 'mains', 'desserts', 'drinks'] },
          exclude_allergens: {
            type: 'array',
            items: { type: 'string' },
            description: 'Allergen ids to exclude, e.g. ["dairy","nuts"].',
          },
          tags: {
            type: 'array',
            items: { type: 'string', enum: ['vegan', 'vegetarian', 'gluten_free'] },
            description: 'Dietary filters that must all apply.',
          },
          max_price_cents: { type: 'integer', minimum: 0 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_item',
      description:
        'Get full details for one dish: description, price, allergens, tags and every ' +
        'modifier option id with its price delta and allergens.',
      parameters: {
        type: 'object',
        properties: { item_id: { type: 'string' } },
        required: ['item_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_item',
      description:
        'Add a dish to the current order. Use exact item_id and modifier ids from get_menu/get_item. ' +
        'Returns an ALLERGY_CONFLICT error if the dish or a modifier contains a declared allergen — ' +
        'in that case do NOT retry with the same dish; offer the alternatives returned.',
      parameters: {
        type: 'object',
        properties: {
          item_id: { type: 'string' },
          quantity: { type: 'integer', minimum: 1, maximum: MAX_QUANTITY, default: 1 },
          modifier_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Option ids, e.g. ["well-done","extra-cheese","no-onion"].',
          },
          notes: { type: 'string', description: 'Kitchen note, e.g. "sauce à part".' },
        },
        required: ['item_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_item',
      description: 'Change quantity, modifiers or notes on an existing order line. quantity 0 removes it.',
      parameters: {
        type: 'object',
        properties: {
          line_id: { type: 'string' },
          quantity: { type: 'integer', minimum: 0, maximum: MAX_QUANTITY },
          modifier_ids: { type: 'array', items: { type: 'string' } },
          notes: { type: 'string' },
        },
        required: ['line_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_item',
      description: 'Remove an order line by line_id, or the last line for a given item_id.',
      parameters: {
        type: 'object',
        properties: {
          line_id: { type: 'string' },
          item_id: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_allergies',
      description:
        'Record the allergens the diner has declared (replaces the previous list). ' +
        'Call this as soon as they mention an allergy or intolerance, before adding more food. ' +
        'Existing order lines are re-checked and conflicts are returned.',
      parameters: {
        type: 'object',
        properties: {
          allergens: {
            type: 'array',
            items: { type: 'string' },
            description: 'Allergen ids or plain words: gluten, dairy, eggs, nuts, peanuts, soy, sesame, fish, shellfish, mustard, sulphites, celery.',
          },
        },
        required: ['allergens'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_order',
      description:
        'Read the current order: lines with line_id, quantities, modifiers, subtotal, tax, tip, total. ' +
        'Also returns what is still missing before the order can be placed. Call this before quoting a total.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_order_details',
      description:
        'Set fulfilment details: order_type (pickup or dine_in), customer_name, table number, tip_percent (0-30, applied to the pre-tax subtotal).',
      parameters: {
        type: 'object',
        properties: {
          order_type: { type: 'string', enum: ORDER_TYPES },
          customer_name: { type: 'string' },
          table: { type: 'integer', minimum: 1, maximum: 200 },
          tip_percent: { type: 'number', minimum: 0, maximum: 30 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'place_order',
      description:
        'Send the order to the kitchen. Only call this after the diner explicitly confirmed the total ' +
        'in a previous message. confirmed_total_cents MUST be the exact integer total you quoted ' +
        '(including tax and tip); the server rejects any mismatch. Requires a non-empty order, ' +
        'a customer name, and order_type (plus a table for dine_in).',
      parameters: {
        type: 'object',
        properties: {
          confirmed_total_cents: { type: 'integer', minimum: 1, description: 'Exact total the diner agreed to, in cents.' },
        },
        required: ['confirmed_total_cents'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'handoff_to_staff',
      description:
        'Escalate to a human when the request is outside ordering: refunds, discounts, complaints, ' +
        'health emergencies, delivery, catering, large groups. Do not invent policies.',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', enum: ['billing', 'discount', 'complaint', 'allergy_emergency', 'delivery', 'catering', 'other'] },
          note: { type: 'string', description: 'One-line summary for staff.' },
        },
        required: ['reason'],
        additionalProperties: false,
      },
    },
  },
];

function fail(code, message, details = {}) {
  return { ok: false, error: { code, message, ...details } };
}

function logTool(session, name, args, result) {
  session.toolLog.push({
    name,
    args,
    ok: result.ok !== false,
    ...(result.ok === false ? { code: result.error?.code } : {}),
  });
  if (session.toolLog.length > 200) session.toolLog.shift();
}

/** Localized order view used by tools and the HTTP API. */
export function orderView(session, config, { lang = session.lang } = {}) {
  return summarize(session.cart, {
    lang,
    tipPercent: session.tipPercent,
    taxRate: config.taxRate,
    allergies: session.allergies,
    orderType: session.orderType,
    customerName: session.customerName,
    table: session.table,
    getModifier: findModifier,
  });
}

/** What still blocks placement. */
export function missingRequirements(session) {
  const missing = [];
  if (session.cart.lines.length === 0) missing.push('items');
  if (!session.customerName) missing.push('customer_name');
  if (!session.orderType) missing.push('order_type');
  if (session.orderType === 'dine_in' && !session.table) missing.push('table');
  return missing;
}

function compactItem(item, lang) {
  return {
    id: item.id,
    category: item.category,
    name: itemName(item, lang),
    description: itemDesc(item, lang),
    price_cents: item.price_cents,
    price: money(item.price_cents, lang),
    allergens: item.allergens,
    allergen_labels: item.allergens.map((a) => allergenLabel(a, lang)),
    tags: item.tags || [],
    modifier_groups: item.modifier_groups || [],
  };
}

function cartMutation(session) {
  // Any change invalidates a previously quoted total.
  session.pendingQuote = null;
}

function applyOrderDetails(session, args, lang) {
  if (args.order_type !== undefined) {
    if (!ORDER_TYPES.includes(args.order_type)) {
      return { code: 'INVALID_ORDER_TYPE', message: `order_type must be one of ${ORDER_TYPES.join(', ')}` };
    }
    session.orderType = args.order_type;
  }
  if (args.customer_name !== undefined) {
    const name = cleanName(args.customer_name);
    if (!name) return { code: 'INVALID_NAME', message: 'customer_name must be a non-empty name' };
    session.customerName = name;
  }
  if (args.table !== undefined) {
    const table = clampInt(args.table, 1, 200, 1);
    session.table = table;
  }
  if (args.tip_percent !== undefined) {
    const tip = Number(args.tip_percent);
    if (!Number.isFinite(tip) || tip < 0 || tip > 30) {
      return { code: 'INVALID_TIP', message: 'tip_percent must be between 0 and 30' };
    }
    session.tipPercent = Math.round(tip * 100) / 100;
  }
  return null;
}

/**
 * Execute one tool call. Never throws for bad input: returns an error envelope
 * so the model can recover (and the eval can assert on codes).
 *
 * @param {{session:object, store:object, config:object, provider?:string}} ctx
 * @param {string} name
 * @param {object} args
 */
export function executeTool(ctx, name, args = {}) {
  const { session, store, config } = ctx;
  const lang = session.lang || 'fr';
  let result;

  switch (name) {
    case 'get_menu': {
      const exclude = (args.exclude_allergens || []).map(normalizeAllergen).filter(Boolean);
      const items = searchItems(args.query || '', {
        category: args.category || null,
        excludeAllergens: exclude,
        maxPriceCents: Number.isInteger(args.max_price_cents) ? args.max_price_cents : null,
        tags: Array.isArray(args.tags) && args.tags.length ? args.tags : null,
        limit: 30,
      });
      result = items.length
        ? {
            ok: true,
            item_count: items.length,
            currency: menu.restaurant.currency,
            note: 'Prices are integer cents. Use exact item ids with add_item.',
            items: items.map((item) => compactItem(item, lang)),
          }
        : {
            ok: true,
            item_count: 0,
            items: [],
            note: 'No dish matches. Tell the diner it is not on the menu and offer a close alternative from get_menu without filters.',
          };
      break;
    }

    case 'get_item': {
      const item = getItem(args.item_id);
      if (!item) {
        const suggestion = searchItems(String(args.item_id || '').replace(/-/g, ' '), { limit: 3 });
        result = fail('ITEM_NOT_FOUND', `No menu item with id "${args.item_id}".`, {
          suggestions: suggestion.map((s) => ({ id: s.id, name: itemName(s, lang) })),
        });
        break;
      }
      result = {
        ok: true,
        item: compactItem(item, lang),
        modifiers: (item.modifier_groups || []).flatMap((groupId) => {
          const group = menu.modifier_groups[groupId];
          return group.options.map((option) => ({
            id: option.id,
            group: groupId,
            group_type: group.type,
            group_name: lang === 'fr' ? group.name_fr : group.name_en,
            name: modifierLabel(option, lang),
            price_delta_cents: option.price_delta_cents,
            allergens: option.allergens || [],
          }));
        }),
      };
      break;
    }

    case 'add_item': {
      const added = addLine(session.cart, {
        item_id: args.item_id,
        quantity: args.quantity,
        modifier_ids: args.modifier_ids || [],
        notes: args.notes || '',
        allergies: session.allergies,
        lang,
      });
      if (!added.ok) {
        const extra = { ...added.details };
        if (added.code === 'ITEM_NOT_FOUND') {
          extra.suggestions = searchItems(String(args.item_id || '').replace(/-/g, ' '), { limit: 3 })
            .map((s) => ({ id: s.id, name: itemName(s, lang) }));
        }
        result = fail(added.code, describeAddError(added.code, extra, lang), extra);
        if (added.code === 'ALLERGY_CONFLICT') {
          result.hint = 'Do not add this dish. Tell the diner which allergen conflicts and offer the alternatives listed.';
        }
        break;
      }
      cartMutation(session);
      const view = orderView(session, config, { lang });
      result = {
        ok: true,
        added: {
          line_id: added.line.line_id,
          item_id: added.line.item_id,
          name: itemName(getItem(added.line.item_id), lang),
          quantity: added.line.quantity,
          unit_price_cents: added.line.unit_price_cents,
          line_total_cents: added.line.line_total_cents,
          modifiers: view.lines.find((l) => l.line_id === added.line.line_id)?.modifiers || [],
          allergens: added.line.allergens,
        },
        merged: added.merged,
        order: { item_count: view.item_count, subtotal_cents: view.subtotalCents, total_cents: view.totalCents, currency: view.currency },
      };
      break;
    }

    case 'update_item': {
      const updated = updateLine(session.cart, {
        ...args,
        allergies: session.allergies,
        lang,
      });
      if (!updated.ok) {
        result = fail(updated.code, `Could not update the line: ${updated.code}.`, updated.details);
        break;
      }
      cartMutation(session);
      const view = orderView(session, config, { lang });
      result = { ok: true, removed: Boolean(updated.removed), order: { item_count: view.item_count, total_cents: view.totalCents } };
      break;
    }

    case 'remove_item': {
      const removed = removeLine(session.cart, args);
      if (!removed.ok) {
        result = fail('LINE_NOT_FOUND', 'No matching order line. Call get_order to see current line ids.', removed.details);
        break;
      }
      cartMutation(session);
      const view = orderView(session, config, { lang });
      result = {
        ok: true,
        removed: { line_id: removed.removed.line_id, item_id: removed.removed.item_id },
        order: { item_count: view.item_count, total_cents: view.totalCents },
      };
      break;
    }

    case 'set_allergies': {
      const requested = Array.isArray(args.allergens) ? args.allergens : [];
      const normalized = [];
      const unknown = [];
      for (const value of requested) {
        const id = normalizeAllergen(value);
        if (id) normalized.push(id);
        else unknown.push(value);
      }
      if (unknown.length > 0) {
        result = fail('UNKNOWN_ALLERGEN', `Unknown allergen(s): ${unknown.join(', ')}.`, {
          supported: menu.allergens.map((a) => a.id),
        });
        break;
      }
      session.allergies = [...new Set(normalized)];
      cartMutation(session);
      const conflicts = allergyConflicts(session.cart, session.allergies);
      result = {
        ok: true,
        allergies: session.allergies,
        allergy_labels: session.allergies.map((a) => allergenLabel(a, lang)),
        conflicts,
        note: conflicts.length
          ? 'Existing lines conflict with these allergies. Tell the diner and offer to replace them before placing the order.'
          : 'No conflicts with the current order.',
      };
      break;
    }

    case 'get_order': {
      const view = orderView(session, config, { lang });
      // Reading the order is what "arms" a placement: place_order can only be
      // called with a total the agent actually fetched.
      session.pendingQuote = { total_cents: view.totalCents, at: Date.now() };
      result = {
        ok: true,
        order: view,
        allergies: session.allergies,
        order_type: session.orderType,
        customer_name: session.customerName,
        table: session.table,
        missing: missingRequirements(session),
        pending_quote_cents: session.pendingQuote?.total_cents ?? null,
        currency: 'CAD',
      };
      break;
    }

    case 'set_order_details': {
      const error = applyOrderDetails(session, args, lang);
      if (error) {
        result = fail(error.code, error.message);
        break;
      }
      cartMutation(session);
      const view = orderView(session, config, { lang });
      result = {
        ok: true,
        order_type: session.orderType,
        customer_name: session.customerName,
        table: session.table,
        tip_percent: session.tipPercent,
        total_cents: view.totalCents,
        missing: missingRequirements(session),
      };
      break;
    }

    case 'place_order': {
      const confirmed = args.confirmed_total_cents;
      if (!Number.isInteger(confirmed)) {
        result = fail('CONFIRMATION_REQUIRED', 'confirmed_total_cents must be the integer total the diner confirmed.');
        break;
      }
      if (!session.pendingQuote) {
        result = fail(
          'CONFIRMATION_REQUIRED',
          'Call get_order, quote the subtotal/tax/total to the diner, and wait for an explicit yes before placing the order.',
        );
        break;
      }
      if (session.cart.lines.length === 0) {
        result = fail('EMPTY_ORDER', 'The order is empty. Add at least one dish before placing it.');
        break;
      }
      const conflicts = allergyConflicts(session.cart, session.allergies);
      if (conflicts.length > 0) {
        result = fail('ALLERGY_CONFLICT', 'The order contains a declared allergen and cannot be placed.', {
          conflicts,
          hint: 'Remove or replace the conflicting lines, then re-confirm the total.',
        });
        break;
      }
      const view = orderView(session, config, { lang });
      if (confirmed !== view.totalCents) {
        session.pendingQuote = null;
        result = fail(
          'TOTAL_MISMATCH',
          `The total is ${money(view.totalCents, lang)}, not ${money(confirmed, lang)}. Quote the correct total and ask the diner to confirm again.`,
          { quoted_cents: confirmed, actual_total_cents: view.totalCents },
        );
        break;
      }
      if (!session.customerName) {
        result = fail('MISSING_CUSTOMER_NAME', 'Ask for a name for the order before placing it.');
        break;
      }
      if (!session.orderType) {
        result = fail('MISSING_ORDER_TYPE', 'Ask whether it is pickup or dine-in before placing the order.');
        break;
      }
      if (session.orderType === 'dine_in' && !session.table) {
        result = fail('MISSING_TABLE', 'Dine-in orders need a table number.');
        break;
      }

      const items = view.lines.map((line) => {
        const item = getItem(line.item_id);
        return {
          line_id: line.line_id,
          item_id: line.item_id,
          name_fr: item.name_fr,
          name_en: item.name_en,
          quantity: line.quantity,
          unit_price_cents: line.unit_price_cents,
          line_total_cents: line.line_total_cents,
          modifiers: line.modifiers.map((m) => {
            const option = findModifier(m.id);
            return { id: m.id, name_fr: option.name_fr, name_en: option.name_en };
          }),
          notes: line.notes,
          allergens: line.allergens,
        };
      });

      const order = store.create({
        restaurant: menu.restaurant.name,
        items,
        item_count: view.item_count,
        subtotal_cents: view.subtotalCents,
        tax_cents: view.taxCents,
        tip_cents: view.tipCents,
        total_cents: view.totalCents,
        tip_percent: view.tipPercent,
        tax_rate: view.taxRate,
        currency: view.currency,
        allergies: session.allergies,
        order_type: session.orderType,
        customer_name: session.customerName,
        table: session.table,
        lang,
        provider: ctx.provider || 'mock',
        eta_minutes: Math.min(40, 10 + view.item_count * 3),
      });

      session.lastOrderId = order.id;
      session.cart.lines = [];
      session.pendingQuote = null;
      session.handoff = null;
      const eta = order.eta_minutes;
      result = {
        ok: true,
        order: {
          id: order.id,
          status: order.status,
          total_cents: order.total_cents,
          total: money(order.total_cents, lang),
          eta_minutes: eta,
          order_type: order.order_type,
          customer_name: order.customer_name,
          table: order.table,
          item_count: order.item_count,
        },
        message: lang === 'fr'
          ? `Commande ${order.id} envoyée en cuisine. Prête dans environ ${eta} minutes.`
          : `Order ${order.id} sent to the kitchen. Ready in about ${eta} minutes.`,
      };
      break;
    }

    case 'handoff_to_staff': {
      session.handoff = {
        reason: args.reason || 'other',
        note: String(args.note || '').slice(0, 240),
        at: new Date().toISOString(),
      };
      result = {
        ok: true,
        handoff: session.handoff,
        message: 'A staff member has been notified. Do not promise any refund, discount or timeline yourself.',
      };
      break;
    }

    default:
      result = fail('UNKNOWN_TOOL', `No tool named "${name}".`, {
        available: TOOL_DEFS.map((t) => t.function.name),
      });
  }

  logTool(session, name, args, result);
  return result;
}

function describeAddError(code, details, lang) {
  if (code === 'ALLERGY_CONFLICT') {
    const conflicts = (details.conflicts || []).map((a) => allergenLabel(a, lang)).join(', ');
    return `Contains a declared allergen (${conflicts}).`;
  }
  if (code === 'ITEM_NOT_FOUND') return `No dish with id "${details.item_id}".`;
  if (code === 'MODIFIER_NOT_AVAILABLE') return `That modifier is not available for this dish.`;
  if (code === 'MODIFIER_CONFLICT') return `Two options from the same single-choice group were selected.`;
  return code;
}
