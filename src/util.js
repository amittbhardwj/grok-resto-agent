/** Small shared helpers: text normalization, money formatting, ids. */

/** Lowercase, strip diacritics, collapse punctuation to spaces. */
export function normalize(text = '') {
  return String(text)
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokens(text = '') {
  return normalize(text).split(' ').filter(Boolean);
}

/** Format integer cents as $12.34 / 12,34 $. */
export function money(cents, lang = 'en') {
  const value = (cents / 100).toFixed(2);
  if (lang === 'fr') {
    // Canadian French convention: 12,34 $
    return `${value.replace('.', ',')} $`;
  }
  return `$${value}`;
}

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O/1/I

/** Short human-readable order code, e.g. LUM-7K3Q. */
export function orderCode(prefix = 'LUM', length = 4, rand = Math.random) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  }
  return `${prefix}-${out}`;
}

export function clampInt(value, min, max, fallback = min) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function isoNow() {
  return new Date().toISOString();
}

/** Stable, order-insensitive key for a cart line. */
export function lineKey({ item_id, modifier_ids = [], notes = '' }) {
  return [item_id, [...modifier_ids].sort().join('+'), normalize(notes)].join('|');
}
