/** Chat UI: talks to /api/chat, renders the order panel, optional voice. */

const UI = {
  fr: {
    tagline: 'Bistro de quartier · démo fictive',
    kitchen: 'Cuisine',
    chat_sub: 'Assistant de commande · FR / EN',
    input_placeholder: 'Écrivez votre commande…',
    send: 'Envoyer',
    fineprint: 'Démo fictive · aucune vraie commande · propulsé par l’API xAI Grok',
    your_order: 'Votre commande',
    empty_order: 'Rien encore. Dites-moi ce qui vous ferait plaisir.',
    subtotal: 'Sous-total',
    tax: 'Taxes (14,975 %)',
    tip: 'Pourboire',
    total: 'Total',
    open_kitchen: 'Ouvrir la vue cuisine →',
    welcome: 'Bonjour ! Bienvenue chez Café Lumen. Je prends votre commande en français ou en anglais — allergies bienvenues, je vérifie chaque plat. Qu’est-ce qui vous ferait plaisir ?',
    chips: ['Je veux un burger bien cuit', 'Une limonade, s’il vous plaît', 'Je suis allergique aux arachides', 'Qu’est-ce que vous recommandez ?'],
    thinking: 'Lumen écrit…',
    key_needed: 'Clé xAI absente · mode démo',
    live: 'Grok en direct',
    listen: 'Écouter',
    allergy: 'Allergies',
    name: 'Nom',
    type: 'Type',
    table: 'Table',
    placed: 'Commande envoyée',
    ready_in: 'prête dans ~{n} min',
    new_order: 'Nouvelle commande',
    error: 'Je n’ai pas pu répondre. Réessayez dans un instant.',
    speech_unsupported: 'La dictée n’est pas disponible dans ce navigateur.',
  },
  en: {
    tagline: 'Neighbourhood bistro · fictional demo',
    kitchen: 'Kitchen',
    chat_sub: 'Ordering assistant · FR / EN',
    input_placeholder: 'Type your order…',
    send: 'Send',
    fineprint: 'Fictional demo · no real orders · powered by the xAI Grok API',
    your_order: 'Your order',
    empty_order: 'Nothing yet. Tell me what you feel like.',
    subtotal: 'Subtotal',
    tax: 'Tax (14.975%)',
    tip: 'Tip',
    total: 'Total',
    open_kitchen: 'Open the kitchen view →',
    welcome: 'Hi! Welcome to Café Lumen. I take orders in French or English — allergies welcome, I check every dish. What sounds good?',
    chips: ['I’ll have a burger, well done', 'A lemonade, please', 'I’m allergic to peanuts', 'What do you recommend?'],
    thinking: 'Lumen is typing…',
    key_needed: 'No xAI key · demo mode',
    live: 'Grok live',
    listen: 'Listen',
    allergy: 'Allergies',
    name: 'Name',
    type: 'Type',
    table: 'Table',
    placed: 'Order sent',
    ready_in: 'ready in ~{n} min',
    new_order: 'New order',
    error: 'I could not answer. Please try again.',
    speech_unsupported: 'Dictation is not available in this browser.',
  },
};

const state = {
  lang: localStorage.getItem('lumen-lang') || 'fr',
  sessionId: sessionStorage.getItem('lumen-session') || null,
  config: null,
  busy: false,
  recognition: null,
  lastReply: null,
};

const $ = (sel) => document.querySelector(sel);

function money(cents, lang = state.lang) {
  const v = (cents / 100).toFixed(2);
  return lang === 'fr' ? `${v.replace('.', ',')} $` : `$${v}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function t(key) {
  return UI[state.lang][key] ?? key;
}

function applyLang(lang) {
  state.lang = lang;
  localStorage.setItem('lumen-lang', lang);
  document.documentElement.lang = lang;
  document.title = lang === 'fr'
    ? 'Café Lumen · Commande bilingue avec Grok'
    : 'Café Lumen · Bilingual ordering with Grok';
  $('#lang-toggle').textContent = lang === 'fr' ? 'EN' : 'FR';
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  }
  renderChips();
  renderProvider();
}

function renderChips() {
  const wrap = $('#chips');
  wrap.replaceChildren();
  for (const text of UI[state.lang].chips) {
    const chip = el('button', 'chip', text);
    chip.type = 'button';
    chip.addEventListener('click', () => send(text));
    wrap.append(chip);
  }
}

function renderProvider() {
  const badge = $('#provider-badge');
  if (!state.config) return;
  if (state.config.provider === 'grok') {
    badge.textContent = `${t('live')} · ${state.config.model}`;
    badge.className = 'badge live';
    badge.title = 'xAI API key detected in the environment.';
  } else {
    badge.textContent = t('key_needed');
    badge.className = 'badge mock';
    badge.title = 'Set XAI_API_KEY in .env to use Grok. The demo runs a deterministic scripted agent meanwhile.';
  }
}

function appendMessage(role, text, { tools = [], error = false, speakable = false } = {}) {
  const wrap = el('div', `msg ${role}${error ? ' error' : ''}`);
  wrap.append(el('div', 'bubble', text));
  if (tools.length > 0) {
    const toolRow = el('div', 'msg-tools');
    for (const tool of tools) {
      const chip = el('span', `tool-chip${tool.ok ? '' : ' bad'}`, `⚙ ${tool.name}${tool.ok ? '' : ` · ${tool.code || 'error'}`}`);
      toolRow.append(chip);
    }
    wrap.append(toolRow);
  }
  if (speakable && 'speechSynthesis' in window) {
    const btn = el('button', 'speak-btn', `🔊 ${t('listen')}`);
    btn.type = 'button';
    btn.addEventListener('click', () => speak(text));
    wrap.append(btn);
  }
  const log = $('#chat-log');
  log.append(wrap);
  log.scrollTop = log.scrollHeight;
  return wrap;
}

function showTyping() {
  const wrap = el('div', 'msg agent');
  wrap.id = 'typing';
  const bubble = el('div', 'bubble typing');
  bubble.append(el('i'), el('i'), el('i'));
  wrap.append(bubble);
  $('#chat-log').append(wrap);
  $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
}

function hideTyping() {
  $('#typing')?.remove();
}

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = state.lang === 'fr' ? 'fr-CA' : 'en-CA';
  utter.rate = 1.02;
  window.speechSynthesis.speak(utter);
}

function renderOrder(order, { placed = null, missing = [], handoff = null } = {}) {
  if (!order) return;
  $('#order-count').textContent = order.item_count ?? 0;

  const lines = $('#order-lines');
  lines.replaceChildren();
  if (!order.lines || order.lines.length === 0) {
    lines.append(el('p', 'empty', t('empty_order')));
  } else {
    for (const line of order.lines) {
      const row = el('div', 'order-line');
      row.append(el('div', 'qty', `×${line.quantity}`));
      const mid = el('div');
      mid.append(el('div', 'line-name', line.name));
      if (line.modifiers?.length) mid.append(el('div', 'line-mods', line.modifiers.map((m) => m.name).join(' · ')));
      if (line.notes) mid.append(el('div', 'line-mods', line.notes));
      row.append(mid);
      row.append(el('div', 'line-price', money(line.line_total_cents)));
      lines.append(row);
    }
  }

  const allergyRow = $('#allergy-row');
  allergyRow.replaceChildren();
  if (order.allergies?.length) {
    allergyRow.hidden = false;
    for (const a of order.allergies) allergyRow.append(el('span', 'allergy-chip', `⚠ ${a}`));
  } else {
    allergyRow.hidden = true;
  }

  $('#t-subtotal').textContent = money(order.subtotalCents ?? 0);
  $('#t-tax').textContent = money(order.taxCents ?? 0);
  $('#t-tip').textContent = money(order.tipCents ?? 0);
  $('#t-total').textContent = money(order.totalCents ?? 0);
  if (document.activeElement !== $('#tip-select')) {
    $('#tip-select').value = String(order.tipPercent ?? 0);
  }

  const meta = $('#order-meta');
  meta.replaceChildren();
  const bits = [];
  if (order.customer_name) bits.push(`${t('name')} : ${order.customer_name}`);
  if (order.order_type) bits.push(`${t('type')} : ${order.order_type === 'dine_in' ? (state.lang === 'fr' ? 'sur place' : 'dine-in') : (state.lang === 'fr' ? 'à emporter' : 'pickup')}`);
  if (order.table) bits.push(`${t('table')} : ${order.table}`);
  if (bits.length) meta.append(el('div', '', bits.join(' · ')));

  const banner = $('#placed-banner');
  if (placed) {
    banner.hidden = false;
    banner.replaceChildren();
    banner.append(el('strong', '', `${t('placed')} · ${placed.id}`));
    banner.append(el('div', '', `${money(placed.total_cents)} — ${t('ready_in').replace('{n}', placed.eta_minutes)}`));
    const again = el('button', 'mini-btn', t('new_order'));
    again.type = 'button';
    again.style.marginTop = '8px';
    again.addEventListener('click', () => {
      sessionStorage.removeItem('lumen-session');
      location.reload();
    });
    banner.append(again);
  }
  // Keep the banner across turns once an order exists, but let a new cart hide it.
  if (!placed && order.item_count > 0) banner.hidden = true;
}

async function send(text) {
  const message = String(text || '').trim();
  if (!message || state.busy) return;
  state.busy = true;
  $('#send-btn').disabled = true;
  $('#message').value = '';
  appendMessage('user', message);
  showTyping();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: state.sessionId, message }),
    });
    const data = await res.json();
    hideTyping();

    if (!res.ok) {
      const detail = data?.error?.message || res.statusText;
      appendMessage('agent', `${t('error')} (${detail})`, { error: true });
      return;
    }

    state.sessionId = data.session_id;
    sessionStorage.setItem('lumen-session', data.session_id);
    if (data.lang && data.lang !== state.lang) applyLang(data.lang);

    state.lastReply = data.reply;
    appendMessage('agent', data.reply, { tools: data.tool_calls, speakable: true });
    renderOrder(data.order, { placed: data.placed_order });
  } catch (error) {
    hideTyping();
    appendMessage('agent', `${t('error')} (${error.message})`, { error: true });
  } finally {
    state.busy = false;
    $('#send-btn').disabled = false;
    $('#message').focus();
  }
}

function setupVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $('#mic-btn');
  if (!Recognition) {
    btn.hidden = true;
    return;
  }
  const recognition = new Recognition();
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.addEventListener('result', (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    if (transcript) send(transcript);
  });
  recognition.addEventListener('end', () => btn.classList.remove('rec'));
  recognition.addEventListener('error', () => btn.classList.remove('rec'));

  btn.addEventListener('click', () => {
    if (btn.classList.contains('rec')) {
      recognition.stop();
      return;
    }
    recognition.lang = state.lang === 'fr' ? 'fr-CA' : 'en-CA';
    try {
      recognition.start();
      btn.classList.add('rec');
    } catch {
      btn.classList.remove('rec');
    }
  });
}

async function init() {
  applyLang(state.lang);
  try {
    const [configRes, menuRes] = await Promise.all([fetch('/api/config'), fetch('/api/menu')]);
    state.config = await configRes.json();
    state.menu = await menuRes.json();
  } catch {
    state.config = { provider: 'mock', model: 'mock' };
  }
  renderProvider();
  appendMessage('agent', t('welcome'), { speakable: true });

  $('#chat-form').addEventListener('submit', (event) => {
    event.preventDefault();
    send($('#message').value);
  });
  $('#lang-toggle').addEventListener('click', () => {
    applyLang(state.lang === 'fr' ? 'en' : 'fr');
  });
  $('#tip-select').addEventListener('change', (event) => {
    const pct = Number(event.target.value);
    send(state.lang === 'fr' ? `Pourboire ${pct} %` : `Tip ${pct}%`);
  });
  setupVoice();
  $('#message').focus();
}

init();
