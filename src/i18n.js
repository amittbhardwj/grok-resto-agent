/** Language detection + tiny bilingual string helper. */

const FR_WORDS = new Set([
  'bonjour', 'salut', 'je', 'j', 'tu', 'vous', 'nous', 'veux', 'voudrais', 'aimerais',
  'avec', 'sans', 'pour', 'une', 'un', 'le', 'la', 'les', 'des', 'du', 'est', 'et',
  'merci', 'combien', 'coute', 'coûte', 'commande', 'commander', 'plait', 'plaît',
  'oui', 'non', 'tout', 'toute', 'allergique', 'allergie', 'arachides', 'noix',
  'poulet', 'boeuf', 'bœuf', 'biere', 'bière', 'addition', 'svp', 'ca', 'ça', 'ce',
  'cette', 'mon', 'ma', 'mes', 'prends', 'ajoute', 'ajouter', 'enleve', 'enlève',
  'retire', 'retirer', 'manger', 'boire', 'plat', 'entree', 'entrée', 'dessert',
  'boisson', 'soupe', 'salade', 'frites', 'fromage', "s'il", 'aussi',
  'plus', 'pas', 'bien', 'cuit', 'epice', 'épicé', 'piquant', 'lait', 'glace',
  'table', 'pour', 'emporter', 'sur', 'place', 'commande', 'total', 'prix',
]);

const EN_WORDS = new Set([
  'hello', 'hi', 'hey', 'i', 'im', "i'm", 'want', 'would', 'like', 'the', 'a', 'an',
  'with', 'without', 'for', 'please', 'thanks', 'thank', 'you', 'how', 'much', 'is',
  'are', 'and', 'my', 'order', 'add', 'remove', 'take', 'have', 'allergy', 'allergic',
  'to', 'of', 'it', 'that', 'this', 'can', 'could', 'do', 'does', 'what', 'which',
  'checkout', 'total', 'bill', 'get', 'some', 'one', 'two', 'three', 'four', 'five',
  'no', 'yes', 'okay', 'ok', 'not', 'extra', 'side', 'spicy', 'mild', 'well', 'done',
  'pickup', 'pick', 'up', 'dine', 'in', 'table', 'name', 'milk', 'coffee', 'beer',
  'chicken', 'beef', 'soup', 'salad', 'fries', 'cheese', 'burger', 'dessert', 'drink',
]);

const ACCENTS = /[éèêëàâäôöûüîïçœ]/i;

/**
 * Score FR vs EN function words. Accents are a weak FR signal (English menus
 * still say "café"), so only break ties with them.
 * @returns {'fr'|'en'|null} null when there is no evidence
 */
export function detectLang(text = '') {
  const words = String(text)
    .toLowerCase()
    .replace(/[^a-zà-ÿ' ]+/gi, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let fr = 0;
  let en = 0;
  for (const word of words) {
    if (FR_WORDS.has(word)) fr += 1;
    if (EN_WORDS.has(word)) en += 1;
  }
  if (ACCENTS.test(text)) fr += 1;
  if (fr === 0 && en === 0) return null;
  if (fr === en) return ACCENTS.test(text) ? 'fr' : null;
  return fr > en ? 'fr' : 'en';
}

export function pick(lang, fr, en) {
  return lang === 'fr' ? fr : en;
}
