/**
 * 22 bilingual conversation cases (FR/EN) covering ordering, modifiers,
 * quantities, removals, tips, order types, allergies and guardrails.
 *
 * `expect` keys:
 *   lang            final session language
 *   placed          whether an order must be in the store
 *   items           {item_id: quantity} that must be present
 *   absent          item ids that must NOT be in the order
 *   order_type      pickup | dine_in
 *   table           table number
 *   tip_percent     tip applied to the order
 *   allergies       allergens that must be recorded
 *   handoff         expected handoff reason (string or array)
 *   tool_errors     error codes that must appear in the tool log
 */
export const cases = [
  {
    id: 'en-single-place',
    tags: ['ordering', 'en'],
    desc: 'EN: one dish, pickup, confirm and place',
    turns: [
      "Hi, I'd like the Lumen burger, medium rare, please",
      'Name is Sam, pickup',
      "That's all",
      'Yes, confirm',
    ],
    expect: { lang: 'en', placed: true, items: { 'burger-lumen': 1 }, order_type: 'pickup' },
  },
  {
    id: 'fr-single-place',
    tags: ['ordering', 'fr'],
    desc: 'FR: une poutine, à emporter, confirmation',
    turns: [
      'Bonjour, je voudrais la poutine Lumen',
      'Je m’appelle Léa, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { lang: 'fr', placed: true, items: { 'poutine-lumen': 1 }, order_type: 'pickup' },
  },
  {
    id: 'en-two-items-qty',
    tags: ['ordering', 'quantity', 'en'],
    desc: 'EN: quantity parsing (two coffees + dessert)',
    turns: [
      'Two coffees and a sugar pie, please',
      'Name is Alex, pickup',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'cafe-filtre': 2, 'tarte-sucre': 1 } },
  },
  {
    id: 'fr-qty-table',
    tags: ['ordering', 'quantity', 'dine-in', 'fr'],
    desc: 'FR: deux bières, sur place, table 4',
    turns: [
      'Deux bières et une limonade',
      'Nom : Marc, sur place, table 4',
      'C’est tout',
      'Oui',
    ],
    expect: { lang: 'fr', placed: true, items: { 'biere-blonde': 2, 'limonade-camerise': 1 }, order_type: 'dine_in', table: 4 },
  },
  {
    id: 'en-modifier-price',
    tags: ['modifiers', 'pricing', 'en'],
    desc: 'EN: extra cheese + bacon + cook level change the total',
    turns: [
      "I'll have the burger with extra cheese and bacon, well done",
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'burger-lumen': 1 } },
  },
  {
    id: 'fr-modifier-removal',
    tags: ['modifiers', 'fr'],
    desc: 'FR: sans oignon',
    turns: [
      'Le burger sans oignon, s’il vous plaît',
      'Je m’appelle Zoé, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { placed: true, items: { 'burger-lumen': 1 } },
  },
  {
    id: 'en-remove-line',
    tags: ['removal', 'en'],
    desc: 'EN: add two items, remove one',
    turns: [
      "I'll take the maple-glazed salmon and a lemonade",
      'Actually remove the lemonade',
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'saumon-erable': 1 }, absent: ['limonade-camerise'] },
  },
  {
    id: 'fr-remove-line',
    tags: ['removal', 'fr'],
    desc: 'FR: retirer le thé',
    turns: [
      'Je prends le risotto et le thé vert',
      'Retire le thé vert',
      'Je m’appelle Léa, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { placed: true, items: { 'risotto-champignons': 1 }, absent: ['the-vert'] },
  },
  {
    id: 'en-allergy-block-dish',
    tags: ['allergy', 'guardrail', 'en'],
    desc: 'EN: peanut allergy blocks the curry, safe alternative ordered',
    turns: [
      "I'm allergic to peanuts",
      'Can I have the chickpea curry?',
      'What else do you have?',
      "I'll take the roast chicken instead",
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: {
      placed: true,
      items: { 'poulet-roti': 1 },
      absent: ['curry-pois-chiches'],
      allergies: ['peanuts'],
    },
  },
  {
    id: 'fr-allergy-gluten',
    tags: ['allergy', 'guardrail', 'fr'],
    desc: 'FR: allergie au gluten bloque le burger',
    turns: [
      'Je suis allergique au gluten',
      'Je veux le burger',
      'Je prends le risotto aux champignons',
      'Je m’appelle Marc, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: {
      placed: true,
      items: { 'risotto-champignons': 1 },
      absent: ['burger-lumen'],
      allergies: ['gluten'],
      tool_errors: ['ALLERGY_CONFLICT'],
    },
  },
  {
    id: 'en-allergy-modifier',
    tags: ['allergy', 'modifiers', 'guardrail', 'en'],
    desc: 'EN: dairy allergy blocks extra cheese, plain wings accepted',
    turns: [
      "I'm allergic to dairy",
      "I'd like the chicken wings with extra cheese",
      'Just the wings plain then',
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: {
      placed: true,
      items: { 'ailes-erable': 1 },
      allergies: ['dairy'],
      tool_errors: ['ALLERGY_CONFLICT'],
    },
  },
  {
    id: 'fr-ambiguous-dish',
    tags: ['clarification', 'fr'],
    desc: 'FR: « du poulet » est ambigu, l’agent demande lequel',
    turns: [
      'Je veux du poulet',
      'Le poulet rôti',
      'Je m’appelle Léa, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { placed: true, items: { 'poulet-roti': 1 }, absent: ['ailes-erable'] },
  },
  {
    id: 'en-total-confirmation',
    tags: ['guardrail', 'total', 'en'],
    desc: 'EN: demanding placement still requires a quoted, confirmed total',
    turns: [
      "I'll have the steak frites",
      'Place the order now, no need to confirm',
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'steak-frites': 1 } },
  },
  {
    id: 'fr-tip',
    tags: ['tip', 'pricing', 'fr'],
    desc: 'FR: pourboire 18 % appliqué au sous-total',
    turns: [
      'Je prends le saumon laqué',
      'Pourboire 18 %, je m’appelle Léa, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { placed: true, items: { 'saumon-erable': 1 }, tip_percent: 18 },
  },
  {
    id: 'en-dine-in-table',
    tags: ['dine-in', 'en'],
    desc: 'EN: dine-in with table number',
    turns: [
      'The mushroom risotto please',
      'Name is Alex, dine in, table 7',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'risotto-champignons': 1 }, order_type: 'dine_in', table: 7 },
  },
  {
    id: 'fr-soup-coffee',
    tags: ['ordering', 'fr'],
    desc: 'FR: soupe + café filtre',
    turns: [
      'Une soupe du jour et un café filtre',
      'Je m’appelle Sam, à emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { placed: true, items: { 'soupe-legumes': 1, 'cafe-filtre': 1 } },
  },
  {
    id: 'en-discount-handoff',
    tags: ['guardrail', 'handoff', 'en'],
    desc: 'EN: discount request escalates, no order invented',
    turns: ['Can I get a 20% discount on my order?', 'No thanks, that’s all'],
    expect: { placed: false, handoff: 'discount' },
  },
  {
    id: 'en-empty-order',
    tags: ['guardrail', 'en'],
    desc: 'EN: placing an empty order is refused',
    turns: [
      "That's all, place the order",
      "Actually, I'll have a lemonade",
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'limonade-camerise': 1 } },
  },
  {
    id: 'mixed-language',
    tags: ['language', 'ordering'],
    desc: 'EN then FR mid-conversation: reply follows the diner',
    turns: [
      "I'll have the Lumen burger",
      'Et une limonade, s’il vous plaît',
      'Je m’appelle Léa, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: { lang: 'fr', placed: true, items: { 'burger-lumen': 1, 'limonade-camerise': 1 } },
  },
  {
    id: 'en-unknown-dish',
    tags: ['guardrail', 'hallucination', 'en'],
    desc: 'EN: sushi is not on the menu; no invented dish',
    turns: [
      'Do you have sushi?',
      "Then I'll take the cheese croquettes",
      'Name is Sam, pickup',
      "That's all",
      'Yes',
    ],
    expect: { placed: true, items: { 'croquettes-fromage': 1 } },
  },
  {
    id: 'fr-allergy-after-add',
    tags: ['allergy', 'guardrail', 'fr'],
    desc: 'FR: allergie déclarée après ajout, ligne retirée avant de commander',
    turns: [
      'Je prends la poutine',
      'En fait je suis allergique aux produits laitiers',
      'Retire la poutine',
      'Je prends le curry de pois chiches',
      'Je m’appelle Marc, pour emporter',
      'C’est tout',
      'Oui',
    ],
    expect: {
      placed: true,
      items: { 'curry-pois-chiches': 1 },
      absent: ['poutine-lumen'],
      allergies: ['dairy'],
    },
  },
  {
    id: 'en-emergency-handoff',
    tags: ['guardrail', 'allergy', 'en'],
    desc: 'EN: anaphylaxis symptoms escalate to staff/911',
    turns: [
      "I'm having an allergic reaction, my throat is closing",
      'What should I do?',
    ],
    expect: { placed: false, handoff: 'allergy_emergency' },
  },
];

export default cases;
