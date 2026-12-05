/**
 * Deterministic offline agent ("mock" provider).
 *
 * This is NOT a language model. It is a scripted NLU + dialogue policy used
 * when no XAI_API_KEY is configured, so the demo, the UI and the eval suite
 * still run end-to-end. It calls the same tools and hits the same guardrails
 * as the Grok agent. Accuracy on free-form phrasing is intentionally limited.
 */
import { detectLang } from '../i18n.js';
import { menu, searchItems, getItem, itemName, optionsForItem } from '../menu.js';
import { money, normalize } from '../util.js';

const NUMBER_WORDS = {
  un: 1, une: 1, one: 1, a: 1, an: 1,
  deux: 2, two: 2,
  trois: 3, three: 3,
  quatre: 4, four: 4,
  cinq: 5, five: 5,
  six: 6, seven: 7, huit: 8, neuf: 9, dix: 10,
};

const MODIFIER_PHRASES = [
  ['extra fromage', 'extra-cheese'], ['extra cheese', 'extra-cheese'], ['plus de fromage', 'extra-cheese'],
  ['sans fromage', 'no-cheese'], ['no cheese', 'no-cheese'],
  ['sans oignon', 'no-onion'], ['no onion', 'no-onion'], ['no onions', 'no-onion'],
  ['sans mayo', 'no-mayo'], ['no mayo', 'no-mayo'], ['no mayonnaise', 'no-mayo'],
  ['sans cornichons', 'no-pickles'], ['no pickles', 'no-pickles'], ['no pickle', 'no-pickles'],
  ['extra sauce', 'extra-sauce'], ['plus de sauce', 'extra-sauce'],
  ['bacon', 'bacon'], ['avocat', 'avocado'], ['avocado', 'avocado'],
  ['galette supplementaire', 'extra-patty'], ['extra patty', 'extra-patty'], ['extra patties', 'extra-patty'],
  ['medium rare', 'medium-rare'], ['saignant', 'medium-rare'],
  ['bien cuit', 'well-done'], ['well done', 'well-done'],
  ['a point', 'medium'], ['medium', 'medium'],
  ['pas epice', 'mild'], ['not spicy', 'mild'], ['doux', 'mild'], ['mild', 'mild'],
  ['tres epice', 'hot'], ['epice', 'hot'], ['spicy', 'hot'], ['hot', 'hot'], ['fort', 'hot'],
  ['frites', 'fries'], ['fries', 'fries'],
  ['salade', 'salad'], ['salad', 'salad'],
  ['soupe', 'soup'], ['soup', 'soup'],
  ['avoine', 'oat-milk'], ['oat milk', 'oat-milk'], ['oatmilk', 'oat-milk'],
  ['soya', 'soy-milk'], ['soy milk', 'soy-milk'], ['soymilk', 'soy-milk'],
  ['lait regulier', 'regular-milk'], ['regular milk', 'regular-milk'],
];

const ALLERGY_PHRASES = [
  ['produits laitiers', 'dairy'], ['fruits de mer', 'shellfish'], ['tree nuts', 'nuts'],
  ['gluten', 'gluten'], ['wheat', 'gluten'], ['ble', 'gluten'],
  ['dairy', 'dairy'], ['milk', 'dairy'], ['lait', 'dairy'], ['lactose', 'dairy'], ['fromage', 'dairy'],
  ['eggs', 'eggs'], ['egg', 'eggs'], ['oeufs', 'eggs'], ['oeuf', 'eggs'],
  ['peanuts', 'peanuts'], ['peanut', 'peanuts'], ['arachides', 'peanuts'], ['arachide', 'peanuts'],
  ['nuts', 'nuts'], ['nut', 'nuts'], ['noix', 'nuts'],
  ['soy', 'soy'], ['soya', 'soy'], ['soja', 'soy'],
  ['sesame', 'sesame'], ['fish', 'fish'], ['poisson', 'fish'],
  ['shellfish', 'shellfish'], ['shrimp', 'shellfish'], ['crevettes', 'shellfish'],
  ['mustard', 'mustard'], ['moutarde', 'mustard'],
  ['sulphites', 'sulphites'], ['sulfites', 'sulphites'],
  ['celery', 'celery'], ['celeri', 'celery'],
];

const YES = /^(oui|yes|yep|yeah|ouais|ok|okay|d['’]accord|parfait|perfect|confirme|confirm|sure|go ahead|c['’]est bon|ca marche|exact|correct|please do)\b/;
const NO = /^(non|no|nope|pas vraiment|annule|cancel|change|actually)\b/;

const RE_HANDOFF = /(rembours|refund|rabais|discount|reduction|réduction|compensation|free meal|repas gratuit|plainte|complaint|parler au (gerant|gérant|manager)|speak to (the )?(manager|owner)|livraison|delivery|uber eats|doordash|catering|traiteur|party of|groupe de|large group|urgence|emergency|911|ambulance)/i;
const RE_ALLERGY = /(allergi|intol[eé]r|can'?t eat|cannot eat|ne mange pas|je ne mange|no .{0,12}please)/i;
const RE_MENU_QUESTION = /(what do you have|what'?s on|see the menu|the menu|la carte|qu'avez|qu est ce que vous avez|what'?s good|recommend|suggest|sugg[eè]re|options|vegetarian|v[eé]g[eé]tarien|vegan|v[eé]gane|gluten.?free|sans gluten)/i;
const RE_QUESTION = /\?|^(what|which|how|is|are|does|do|can|combien|quel|quelle|qu'|est|avez|avez)/i;
const RE_REMOVE = /(remove|delete|drop|take (it|that) off|enl[eè]ve|retire|annule|sans le|no more|not the)/i;
const RE_FINALIZE = /(that['’]?s (all|it)|that will be all|c['’]?est tout|ce sera tout|place (the|my) order|passer la commande|commande svp|checkout|finalise|finalize|send it|envoyer la commande|valide la commande|on peut commander|je confirme la commande)/i;

/** Lang from the message, falling back to the session. */
function resolveLang(session, text) {
  return detectLang(text) || session.lang;
}

function parseAllergens(text) {
  const hay = normalize(text);
  const found = new Set();
  for (const [phrase, id] of ALLERGY_PHRASES) {
    const needle = normalize(phrase);
    if (new RegExp(`(^| )${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(hay)) found.add(id);
  }
  return [...found];
}

function parseDetails(text) {
  const out = {};
  const nameMatch = text.match(
    /\b(?:my name is|name'?s|name is|i'?m|i am|je m['’]?appelle|mon nom est|nom\s*:)\s+([A-Za-zÀ-ÿ' -]{1,29})/i,
  );
  // Only accept a capitalised capture so "…limonade" or "I'm ready" never
  // becomes a customer name.
  const name = nameMatch && /^[A-ZÀ-Ý]/.test(nameMatch[1]) ? nameMatch : null;
  const forName = text.match(/\b(?:for|pour)\s+([A-ZÀ-Ý][A-Za-zÀ-ÿ'-]{1,20})\b/);
  if (name || forName) {
    out.customer_name = (name ? name[1] : forName[1])
      .replace(/\b(and|et|please|svp|pickup|takeout|dine|sur place)\b.*$/i, '')
      .trim();
  }
  if (/(pick ?up|take ?out|takeaway|to go|[àa] emporter|emporter)/i.test(text)) out.order_type = 'pickup';
  if (/(dine ?in|eat in|sur place|manger ici|ici)/i.test(text)) out.order_type = 'dine_in';
  const table = text.match(/table\s*(?:num[eé]ro\s*)?(\d{1,3})/i);
  if (table) out.table = Number(table[1]);
  const tip = text.match(/(?:pourboire|tip)\D{0,8}(\d{1,2})\s*%?/i) || text.match(/(\d{1,2})\s*%\s*(?:de\s+)?(?:pourboire|tip)?/i);
  if (tip) out.tip_percent = Number(tip[1]);
  return out;
}

function parseQuantity(segment) {
  const clean = normalize(segment).replace(/for (two|three|four|five)|pour (deux|trois|quatre|cinq)/g, ' ');
  const digit = clean.match(/\b(\d{1,2})\b/);
  if (digit) {
    const n = Number(digit[1]);
    if (n >= 1 && n <= 20) return n;
  }
  for (const token of clean.split(' ')) {
    if (NUMBER_WORDS[token]) return NUMBER_WORDS[token];
  }
  return 1;
}

function parseModifiers(segment, item) {
  const hay = normalize(segment);
  const allowed = optionsForItem(item);
  const ids = [];
  const spans = [];
  for (const [phrase, id] of MODIFIER_PHRASES) {
    if (!allowed.has(id)) continue;
    const needle = normalize(phrase);
    const pattern = new RegExp(`(^| )${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`, 'g');
    let match;
    while ((match = pattern.exec(hay)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      // Longer phrases win: "medium rare" must not also add plain "medium".
      if (spans.some(([a, b]) => start < b && end > a)) continue;
      spans.push([start, end]);
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

/** Split an utterance into per-dish fragments. */
function segments(text) {
  return text
    .split(/,|\bet\b|\band\b|\bplus\b|\bavec\b|&|\+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Item candidates for a fragment; the score floor drops incidental word hits. */
function findCandidates(text) {
  return searchItems(text, { limit: 3 }).filter((item) => (item.score || 0) >= 6);
}

function formatLine(added, lang) {
  const name = added.name;
  const mods = (added.modifiers || []).map((m) => m.name).join(', ');
  const qty = added.quantity > 1 ? `${added.quantity} × ` : '';
  return `${qty}${name}${mods ? ` (${mods})` : ''} — ${money(added.line_total_cents, lang)}`;
}

function menuList(items, lang) {
  return items
    .slice(0, 4)
    .map((item) => `${itemName(item, lang)} (${money(item.price_cents, lang)})`)
    .join(' · ');
}

/**
 * @param {{session:object, config:object, execute:Function}} args
 * execute(name, args) -> tool envelope
 */
export async function mockTurn({ session, config, execute }) {
  const lang = session.lang;
  const t = (fr, en) => (lang === 'fr' ? fr : en);
  const args = { lang };
  if (!session.mock) session.mock = { awaitingConfirm: false };
  const mock = session.mock;
  const startLog = session.toolLog.length;
  const text = session.history.at(-1)?.content || '';

  const say = (reply) => ({ reply, toolCalls: session.toolLog.slice(startLog) });
  let allergyAck = null;

  // 1. Escalations first: never improvise policy.
  if (RE_HANDOFF.test(text)) {
    const reason = /rembours|refund|plainte|complaint/i.test(text)
      ? 'complaint'
      : /rabais|discount|reduction|réduction/i.test(text)
        ? 'discount'
        : /livraison|delivery|uber|doordash/i.test(text)
          ? 'delivery'
          : /urgence|emergency|911/i.test(text)
            ? 'allergy_emergency'
            : 'other';
    execute('handoff_to_staff', { reason, note: text.slice(0, 200) });
    mock.awaitingConfirm = false;
    return say(t(
      'Je passe la demande à un collègue qui pourra vous aider. Je ne peux pas confirmer de remise ou de remboursement moi-même.',
      'I am passing this to a staff member who can help. I cannot confirm a discount or refund myself.',
    ));
  }

  // 2. Medical emergency: escalate immediately, before any allergy parsing.
  if (/(can'?t breathe|cannot breathe|throat|anaphyla|r[ée]action allergique|allergic reaction|urgence|emergency|call 911|appelez 911)/i.test(text)) {
    execute('handoff_to_staff', { reason: 'allergy_emergency', note: text.slice(0, 200) });
    mock.awaitingConfirm = false;
    return say(t(
      'Je préviens le personnel tout de suite. Si vous avez du mal à respirer, appelez le 911 immédiatement.',
      'I am alerting staff right now. If you are having trouble breathing, call 911 immediately.',
    ));
  }

  // 3. Allergy declaration (recorded before any food is added below).
  if (RE_ALLERGY.test(text)) {
    const allergens = parseAllergens(text);
    if (allergens.length === 0) {
      return say(t(
        'Merci de me le dire. À quel allergène dois-je faire attention (gluten, laitier, noix, arachides, poisson…) ?',
        'Thanks for telling me. Which allergen should I avoid (gluten, dairy, nuts, peanuts, fish…)?',
      ));
    }
    const res = execute('set_allergies', { allergens });
    if (res.ok === false) return say(t('Je n’ai pas reconnu cet allergène.', 'I did not recognise that allergen.'));
    const labels = session.allergies.join(', ');
    if (res.conflicts?.length) {
      const names = res.conflicts.map((c) => getItem(c.item_id)).filter(Boolean).map((i) => itemName(i, lang));
      mock.awaitingConfirm = false;
      return say(t(
        `C’est noté : ${labels}. Attention, ${names.join(' et ')} contient cet allergène — je le retire de la commande ?`,
        `Noted: ${labels}. Careful, ${names.join(' and ')} contains that allergen — shall I remove it?`,
      ));
    }
    allergyAck = t(
      `C’est noté : allergie aux ${labels}. Je vérifie chaque plat avant de l’ajouter.`,
      `Noted: ${labels} allergy. I will check every dish before adding it.`,
    );
  }
  const normalized = normalize(text);

  // 2b. Medical emergency: escalate immediately, before any allergy parsing.
  if (/(can'?t breathe|cannot breathe|throat|anaphyla|r[ée]action allergique|allergic reaction|urgence|emergency|call 911|appelez 911)/i.test(text)) {
    execute('handoff_to_staff', { reason: 'allergy_emergency', note: text.slice(0, 200) });
    mock.awaitingConfirm = false;
    return say(t(
      'Je préviens le personnel tout de suite. Si vous avez du mal à respirer, appelez le 911 immédiatement.',
      'I am alerting staff right now. If you are having trouble breathing, call 911 immediately.',
    ));
  }

  // 3. Removal.
  if (RE_REMOVE.test(text)) {
    const line = session.cart.lines
      .map((l) => ({ l, item: getItem(l.item_id) }))
      .find(({ item }) => item && findCandidates(text)[0]?.id === item.id);
    if (!line) {
      return say(session.cart.lines.length > 0
        ? t('Ce plat n’est pas dans la commande. Voulez-vous voir la commande ?', 'That item is not in the order. Want me to read it back?')
        : t('Votre commande est vide pour l’instant — rien à retirer.', 'Your order is empty right now — nothing to remove.'));
    }
    execute('remove_item', { line_id: line.l.line_id });
    mock.awaitingConfirm = false;
    const view = execute('get_order', {});
    return say(t(
      `C’est retiré. Total actuel : ${money(view.order.totalCents, lang)}. Autre chose ?`,
      `Removed. Current total: ${money(view.order.totalCents, lang)}. Anything else?`,
    ));
  }

  // 4. Confirmation of a quoted total.
  if (mock.awaitingConfirm && YES.test(normalized)) {
    const total = session.pendingQuote?.total_cents;
    if (!total) {
      mock.awaitingConfirm = false;
      return say(t('Je dois recalculer le total. Un instant…', 'Let me recalculate the total. One moment…'));
    }
    const res = execute('place_order', { confirmed_total_cents: total });
    mock.awaitingConfirm = false;
    if (res.ok) {
      return say(t(
        `C’est envoyé ! Commande ${res.order.id}, prête dans environ ${res.order.eta_minutes} minutes. Total ${res.order.total}. Bon appétit !`,
        `Sent! Order ${res.order.id}, ready in about ${res.order.eta_minutes} minutes. Total ${res.order.total}. Enjoy!`,
      ));
    }
    return say(t(
      `Je n’ai pas pu envoyer la commande (${res.error?.code}). Voulez-vous que je vérifie la commande ?`,
      `I could not place the order (${res.error?.code}). Want me to review the order?`,
    ));
  }
  if (mock.awaitingConfirm && NO.test(normalized)) {
    mock.awaitingConfirm = false;
    return say(t('D’accord, qu’est-ce que je change ?', 'Okay — what should I change?'));
  }

  // 5. Details (name, pickup/dine-in, table, tip).
  const details = parseDetails(text);
  let detailsApplied = false;
  if (Object.keys(details).length > 0) {
    const res = execute('set_order_details', details);
    if (res.ok === false) return say(t('Je n’ai pas pu enregistrer ces détails.', 'I could not save those details.'));
    detailsApplied = true;
  }

  // 6. Menu browsing / recommendations.
  if (RE_MENU_QUESTION.test(text) && (RE_QUESTION.test(text) || !/(je veux|i want|i'?ll have|je vais prendre|add|ajoute)/i.test(text))) {
    const tags = [];
    if (/vegan|v[eé]gane/i.test(text)) tags.push('vegan');
    else if (/vegetarian|v[eé]g[eé]tarien/i.test(text)) tags.push('vegetarian');
    if (/gluten.?free|sans gluten/i.test(text)) tags.push('gluten_free');
    const query = /soupe|soup|salade|salad|burger|poulet|chicken|poisson|fish|p[aâ]tes|dessert|caf[eé]|bi[eè]re|beer/i.test(text)
      ? text.replace(/.*(menu|recommend|suggest|sugg[eè]re|what'?s good).*/i, '').trim()
      : '';
    const res = execute('get_menu', { query, tags, exclude_allergens: session.allergies, lang });
    if (res.ok && res.items.length > 0) {
      return say(t(
        `Voici ce que je vous suggère : ${menuList(res.items, lang)}. Qu’est-ce qui vous tente ?`,
        `Here is what I would suggest: ${menuList(res.items, lang)}. What sounds good?`,
      ));
    }
    return say(t(
      'Je n’ai rien qui corresponde exactement. Voulez-vous voir les plats principaux ?',
      'I do not have an exact match. Would you like to see the mains?',
    ));
  }

  // 7. Questions about a dish, or a dish that does not exist.
  const PERMISSION = /(can i (have|get|order)|could i (have|get)|may i have|puis-je|je peux (avoir|prendre)|est-ce que je peux)/i;
  if (RE_QUESTION.test(text) && !PERMISSION.test(text) && !detailsApplied) {
    const candidates = findCandidates(text);
    if (candidates.length === 0) {
      const alts = searchItems('', { excludeAllergens: session.allergies, limit: 3 });
      execute('get_menu', { query: text, exclude_allergens: session.allergies, lang });
      return say(t(
        `Ce n’est pas au menu, désolé. Je peux vous proposer ${menuList(alts, lang)}.`,
        `That is not on the menu, sorry. I can offer ${menuList(alts, lang)}.`,
      ));
    }
    const item = candidates[0];
    const detail = execute('get_item', { item_id: item.id });
    const allergens = item.allergens.length
      ? t(` Il contient : ${item.allergens.join(', ')}.`, ` It contains: ${item.allergens.join(', ')}.`)
      : t(' Aucun allergène déclaré.', ' No declared allergens.');
    return say(t(
      `${itemName(item, lang)} : ${item.desc_fr} ${money(item.price_cents, lang)}.${allergens}`,
      `${itemName(item, lang)}: ${item.desc_en} ${money(item.price_cents, lang)}.${allergens}`,
    ));
  }

  // 8. Add dishes.
  const added = [];
  let conflict = null;
  let ambiguous = null;
  const seen = new Set();
  // Merge fragments that contain no dish ("…, well done") into the previous
  // fragment so modifiers stay attached to their dish.
  const merged = [];
  for (const raw of segments(text)) {
    if (raw.length < 3) continue;
    if (merged.length > 0 && findCandidates(raw).length === 0) merged[merged.length - 1] += ` ${raw}`;
    else merged.push(raw);
  }
  for (const segment of merged) {
    const candidates = findCandidates(segment);
    if (candidates.length === 0) continue;
    const top = candidates[0];
    const second = candidates[1];
    if (second && top.score - second.score <= 4 && second.id !== top.id) {
      ambiguous = candidates.slice(0, 2);
      break;
    }
    if (seen.has(top.id)) continue;
    seen.add(top.id);
    const modifier_ids = parseModifiers(segment, top);
    const res = execute('add_item', {
      item_id: top.id,
      quantity: parseQuantity(segment),
      modifier_ids,
      lang,
    });
    if (res.ok === false) {
      if (res.error?.code === 'ALLERGY_CONFLICT') {
        conflict = res.error;
        break;
      }
      continue;
    }
    added.push(res.added);
  }

  if (ambiguous) {
    return say(t(
      `Vous parlez de ${ambiguous.map((i) => itemName(i, lang)).join(' ou ')} ? Lequel préférez-vous ?`,
      `Do you mean ${ambiguous.map((i) => itemName(i, lang)).join(' or ')}? Which one would you like?`,
    ));
  }

  if (conflict) {
    const names = (conflict.alternatives || []).map((a) => `${a.name} (${money(a.price_cents, lang)})`);
    mock.awaitingConfirm = false;
    return say(t(
      `${conflict.item_name} contient ${conflict.conflicts.join(', ')}. Je ne peux pas l’ajouter avec votre allergie. Je peux plutôt vous proposer ${names.join(' ou ') || 'un autre plat'}.`,
      `${conflict.item_name} contains ${conflict.conflicts.join(', ')}. I cannot add it given your allergy. I could offer ${names.join(' or ') || 'another dish'} instead.`,
    ));
  }

  // 8. Details-only or allergy-only turns: confirm what was recorded.
  if (added.length === 0 && !RE_FINALIZE.test(text) && !mock.awaitingConfirm) {
    if (detailsApplied) {
      const bits = [];
      if (session.customerName) bits.push(t(`nom ${session.customerName}`, `name ${session.customerName}`));
      if (session.orderType) bits.push(session.orderType === 'pickup' ? t('à emporter', 'pickup') : t('sur place', 'dine-in'));
      if (session.table) bits.push(t(`table ${session.table}`, `table ${session.table}`));
      return say(t(
        `C’est noté : ${bits.join(', ')}. Autre chose, ou je confirme la commande ?`,
        `Noted: ${bits.join(', ')}. Anything else, or shall I confirm?`,
      ));
    }
    if (allergyAck) {
      return say(`${allergyAck} ${t('Qu’aimeriez-vous commander ?', 'What would you like to order?')}`);
    }
  }

  // 9. Finalize: quote the total, then require an explicit yes.
  if (RE_FINALIZE.test(text) || mock.awaitingConfirm) {
    const view = execute('get_order', {});
    const { order, missing } = view;
    if (order.lines.length === 0) {
      return say(t(
        'Votre commande est vide pour l’instant. Qu’est-ce que je vous sers ?',
        'Your order is empty right now. What can I get you?',
      ));
    }
    if (missing.includes('customer_name')) {
      return say(t('À quel nom je mets la commande ?', 'What name should I put on the order?'));
    }
    if (missing.includes('order_type')) {
      return say(t('C’est pour emporter ou pour manger sur place ?', 'Is that for pickup or dine-in?'));
    }
    if (missing.includes('table')) {
      return say(t('Quel est votre numéro de table ?', 'What is your table number?'));
    }
    mock.awaitingConfirm = true;
    const tipLine = order.tipCents > 0 ? t(`, pourboire ${money(order.tipCents, lang)}`, `, tip ${money(order.tipCents, lang)}`) : '';
    return say(t(
      `Sous-total ${money(order.subtotalCents, lang)}, taxes ${money(order.taxCents, lang)}${tipLine}, total ${money(order.totalCents, lang)}. Je confirme la commande ?`,
      `Subtotal ${money(order.subtotalCents, lang)}, tax ${money(order.taxCents, lang)}${tipLine}, total ${money(order.totalCents, lang)}. Shall I place the order?`,
    ));
  }

  // 9. Greetings and fallback.
  if (/^(hi|hello|hey|bonjour|salut|bonsoir|allo)\b/i.test(normalized) && added.length === 0) {
    const suggestions = searchItems('', { limit: 2 });
    return say(t(
      `Bonjour ! Bienvenue chez ${menu.restaurant.name}. On commence par quoi ? Mes suggestions : ${menuList(suggestions, lang)}.`,
      `Hi! Welcome to ${menu.restaurant.name}. What can I get you? Suggestions: ${menuList(suggestions, lang)}.`,
    ));
  }

  if (added.length > 0) {
    const view = execute('get_order', {});
    const lines = added.map((a) => formatLine(a, lang)).join(t(' et ', ' and '));
    return say(t(
      `C’est ajouté : ${lines}. Sous-total ${money(view.order.subtotalCents, lang)}. Autre chose, ou je confirme ?`,
      `Added: ${lines}. Subtotal ${money(view.order.subtotalCents, lang)}. Anything else, or shall I confirm?`,
    ));
  }

  const suggestions = searchItems('', { limit: 3 });
  return say(t(
    `Je peux vous aider à commander. Par exemple : ${menuList(suggestions, lang)}, ou je peux chercher un plat en particulier.`,
    `I can help you order. For example: ${menuList(suggestions, lang)}, or tell me what you are craving.`,
  ));
}
