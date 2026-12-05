/** Menu loading, bilingual lookup, search and allergen helpers. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './config.js';
import { normalize } from './util.js';

export const MENU_PATH = process.env.MENU_PATH || join(ROOT, 'data', 'menu.json');
export const menu = JSON.parse(readFileSync(MENU_PATH, 'utf8'));

const itemById = new Map(menu.items.map((item) => [item.id, item]));
const allergenById = new Map(menu.allergens.map((a) => [a.id, a]));

export function getItem(id) {
  return itemById.get(id) || null;
}

export function allergenLabel(id, lang = 'fr') {
  const a = allergenById.get(id);
  if (!a) return id;
  return lang === 'fr' ? a.name_fr : a.name_en;
}

export function itemName(item, lang = 'fr') {
  return lang === 'fr' ? item.name_fr : item.name_en;
}

export function itemDesc(item, lang = 'fr') {
  return lang === 'fr' ? item.desc_fr : item.desc_en;
}

export function modifierLabel(option, lang = 'fr') {
  return lang === 'fr' ? option.name_fr : option.name_en;
}

const modifierById = new Map();
for (const group of Object.values(menu.modifier_groups)) {
  for (const option of group.options) modifierById.set(option.id, option);
}

export function findModifier(id) {
  return modifierById.get(id) || null;
}


/** All modifier options offered by a group, with their group attached. */
export function groupOptions(groupId) {
  const group = menu.modifier_groups[groupId];
  if (!group) return [];
  return group.options.map((option) => ({ ...option, group: groupId, groupType: group.type }));
}

/** Options allowed for a dish, keyed by id. */
export function optionsForItem(item) {
  const out = new Map();
  for (const groupId of item.modifier_groups || []) {
    for (const option of groupOptions(groupId)) out.set(option.id, option);
  }
  return out;
}

/**
 * Validate a list of modifier ids against a dish.
 * @returns {{ok:true, options:Array}|{ok:false, code:string, details:object}}
 */
export function validateModifiers(item, modifierIds = []) {
  const allowed = optionsForItem(item);
  const chosen = [];
  for (const id of modifierIds) {
    const option = allowed.get(id);
    if (!option) {
      return {
        ok: false,
        code: 'MODIFIER_NOT_AVAILABLE',
        details: {
          modifier_id: id,
          item_id: item.id,
          available_modifiers: [...allowed.values()].map((o) => o.id),
        },
      };
    }
    chosen.push(option);
  }
  // Single-choice groups accept at most one option.
  const seen = new Map();
  for (const option of chosen) {
    if (option.groupType !== 'single') continue;
    if (seen.has(option.group)) {
      return {
        ok: false,
        code: 'MODIFIER_CONFLICT',
        details: { group: option.group, modifiers: [seen.get(option.group), option.id] },
      };
    }
    seen.set(option.group, option.id);
  }
  return { ok: true, options: chosen };
}

export function itemAllergens(item, chosenOptions = []) {
  const set = new Set(item.allergens || []);
  for (const option of chosenOptions) {
    for (const allergen of option.allergens || []) set.add(allergen);
  }
  return [...set];
}

/** Items that contain none of the given allergens. */
export function safeAlternatives(allergens = [], { limit = 3, excludeId = null } = {}) {
  const blocked = new Set(allergens);
  return menu.items
    .filter((item) => item.id !== excludeId)
    .filter((item) => !(item.allergens || []).some((a) => blocked.has(a)))
    .slice(0, limit);
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'for', 'with', 'without', 'and', 'or', 'to', 'is', 'are', 'do', 'does',
  'can', 'could', 'would', 'like', 'want', 'have', 'my', 'me', 'i', 'please', 'just', 'then',
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'je', 'tu', 'vous', 'nous', 'mon', 'ma',
  'mes', 'svp', 'plait', 'merci', 'veux', 'voudrais', 'prends', 'avec', 'sans', 'pour', 'sur',
  'nom', 'name', 'table', 'hi', 'hello', 'bonjour', 'salut', 'that', 'this', 'some', 'any',
]);

/** Crude singular form: enough for menu nouns (coffees→coffee, bières→biere). */
function stem(word) {
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function hasWord(haystack, word) {
  return ` ${haystack} `.includes(` ${word} `);
}

/**
 * Bilingual keyword search over names, descriptions and keywords.
 * Returns items sorted by score (best first).
 */
export function searchItems(query = '', { category = null, excludeAllergens = [], maxPriceCents = null, tags = null, limit = 8 } = {}) {
  const needle = normalize(query);
  const words = needle
    .split(' ')
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map(stem);
  const usable = needle.length >= 3;
  const blocked = new Set(excludeAllergens);

  const scored = [];
  for (const item of menu.items) {
    if (category && item.category !== category) continue;
    if (maxPriceCents != null && item.price_cents > maxPriceCents) continue;
    if ((item.allergens || []).some((a) => blocked.has(a))) continue;
    if (tags && tags.length > 0 && !tags.every((tag) => (item.tags || []).includes(tag))) continue;

    let score = 0;
    if (!usable) {
      score = 1;
    } else {
      const nameFr = normalize(item.name_fr);
      const nameEn = normalize(item.name_en);
      const desc = normalize(`${item.desc_fr} ${item.desc_en}`);
      const keys = (item.keywords || []).map(normalize);
      // The head noun ("… burger", "… croquettes") is a stronger signal than an
      // ingredient word ("cheese"), so it earns a bonus.
      const headEn = nameEn.split(' ').at(-1);
      const headFr = nameFr.split(' ')[0];

      if (needle.length >= 4 && (nameFr === needle || nameEn === needle)) score += 100;
      if (needle.length >= 4 && (nameFr.includes(needle) || nameEn.includes(needle))) score += 40;
      for (const word of words) {
        if (hasWord(nameFr, word) || hasWord(nameEn, word)) {
          score += 12;
          if (word === headEn || word === headFr) score += 12;
        }
        if (keys.some((k) => k === word)) score += 16;
        else if (keys.some((k) => k.split(' ').map(stem).includes(word))) score += 8;
        if (hasWord(desc, word)) score += 2;
      }
    }
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.price_cents - b.item.price_cents);
  return scored.slice(0, limit).map(({ item, score }) => ({ ...item, score }));
}

/** Compact menu payload for tools/UI (allergen ids plus localized labels). */
export function publicMenu(lang = 'fr') {
  return {
    restaurant: menu.restaurant,
    categories: menu.categories,
    allergens: menu.allergens.map((a) => ({ ...a, label: lang === 'fr' ? a.name_fr : a.name_en })),
    items: menu.items.map((item) => ({
      id: item.id,
      category: item.category,
      name: itemName(item, lang),
      description: itemDesc(item, lang),
      price_cents: item.price_cents,
      allergens: item.allergens,
      allergen_labels: item.allergens.map((a) => allergenLabel(a, lang)),
      tags: item.tags,
      modifier_groups: (item.modifier_groups || []).map((groupId) => ({
        id: groupId,
        name: lang === 'fr' ? menu.modifier_groups[groupId].name_fr : menu.modifier_groups[groupId].name_en,
        type: menu.modifier_groups[groupId].type,
        options: menu.modifier_groups[groupId].options.map((o) => ({
          id: o.id,
          name: modifierLabel(o, lang),
          price_delta_cents: o.price_delta_cents,
          allergens: o.allergens || [],
        })),
      })),
    })),
  };
}
