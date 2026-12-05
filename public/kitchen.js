/** Kitchen display: polls /api/orders and advances ticket status. */

const LABELS = {
  fr: {
    title: 'Café Lumen · Cuisine',
    sub: 'Tickets en direct · mise à jour automatique',
    chat: '← Commande',
    new: 'Nouvelles',
    preparing: 'En préparation',
    ready: 'Prêtes',
    start: 'Commencer',
    done: 'Prête',
    served: 'Servie',
    cancel: 'Annuler',
    empty: 'Aucun ticket.',
    ago: 'il y a {n} min',
    now: 'à l’instant',
    allergy: 'ALLERGIE',
    pickup: 'à emporter',
    dine_in: 'sur place',
    table: 'Table',
    items: '{n} article',
    items_plural: '{n} articles',
    offline: 'Serveur hors ligne — nouvelle tentative…',
  },
  en: {
    title: 'Café Lumen · Kitchen',
    sub: 'Live tickets · auto-refresh',
    chat: '← Order',
    new: 'New',
    preparing: 'Preparing',
    ready: 'Ready',
    start: 'Start',
    done: 'Ready',
    served: 'Served',
    cancel: 'Cancel',
    empty: 'No tickets.',
    ago: '{n} min ago',
    now: 'just now',
    allergy: 'ALLERGY',
    pickup: 'pickup',
    dine_in: 'dine-in',
    table: 'Table',
    items: '{n} item',
    items_plural: '{n} items',
    offline: 'Server offline — retrying…',
  },
};

const state = {
  lang: localStorage.getItem('lumen-lang') || 'fr',
  orders: [],
  timer: null,
};

const COLUMNS = ['new', 'preparing', 'ready'];
const $ = (s) => document.querySelector(s);

function t(key) {
  return LABELS[state.lang][key] ?? key;
}

function money(cents) {
  const v = (cents / 100).toFixed(2);
  return state.lang === 'fr' ? `${v.replace('.', ',')} $` : `$${v}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function elapsed(iso) {
  const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  return mins < 1 ? t('now') : t('ago').replace('{n}', String(mins));
}

function applyLang(lang) {
  state.lang = lang;
  localStorage.setItem('lumen-lang', lang);
  document.documentElement.lang = lang;
  document.title = `${t('title')}`;
  $('#k-title').textContent = t('title');
  $('#k-sub').textContent = t('sub');
  $('#k-chat').textContent = t('chat');
  $('#k-lang').textContent = lang === 'fr' ? 'EN' : 'FR';
  for (const node of document.querySelectorAll('[data-col]')) node.textContent = t(node.dataset.col);
  render();
}

function ticket(order) {
  const box = el('article', `ticket ${order.status}`);
  const top = el('div', 'ticket-top');
  top.append(el('span', 'ticket-id', order.id));
  top.append(el('span', 'ticket-time', elapsed(order.created_at)));
  box.append(top);

  box.append(el('div', 'ticket-name', order.customer_name || '—'));
  const meta = [
    order.order_type ? t(order.order_type) : '',
    order.table ? `${t('table')} ${order.table}` : '',
    (order.item_count === 1 ? t('items') : t('items_plural')).replace('{n}', String(order.item_count || 0)),
  ].filter(Boolean).join(' · ');
  box.append(el('div', 'ticket-meta', meta));

  if (order.allergies?.length) {
    box.append(el('div', 'ticket-allergy', `⚠ ${t('allergy')} : ${order.allergies.join(', ')}`));
  }

  const list = el('ul', 'ticket-items');
  for (const item of order.items || []) {
    const li = el('li');
    li.append(el('span', '', `${item.quantity} × ${state.lang === 'fr' ? item.name_fr : item.name_en}`));
    const mods = (item.modifiers || []).map((m) => (state.lang === 'fr' ? m.name_fr : m.name_en));
    if (mods.length) li.append(el('div', 'mods', mods.join(' · ')));
    if (item.notes) li.append(el('div', 'mods', `“${item.notes}”`));
    list.append(li);
  }
  box.append(list);

  const foot = el('div', 'ticket-foot');
  foot.append(el('span', 'ticket-total', money(order.total_cents)));
  const actions = el('div', 'ticket-actions');

  const next = order.status === 'new' ? 'preparing' : order.status === 'preparing' ? 'ready' : 'completed';
  if (order.status !== 'completed') {
    const label = order.status === 'new' ? t('start') : order.status === 'preparing' ? t('done') : t('served');
    const btn = el('button', 'mini-btn primary', label);
    btn.type = 'button';
    btn.addEventListener('click', () => setStatus(order.id, next));
    actions.append(btn);
  }
  if (order.status === 'new' || order.status === 'preparing') {
    const cancel = el('button', 'mini-btn danger', t('cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', () => setStatus(order.id, 'cancelled'));
    actions.append(cancel);
  }
  foot.append(actions);
  box.append(foot);
  return box;
}

function render() {
  for (const status of COLUMNS) {
    const col = document.getElementById(`col-${status}`);
    col.replaceChildren();
    const orders = state.orders.filter((o) => o.status === status);
    document.getElementById(`count-${status}`).textContent = String(orders.length);
    if (orders.length === 0) col.append(el('div', 'column-empty', t('empty')));
    else for (const order of orders) col.append(ticket(order));
  }
  const counts = COLUMNS.map((s) => state.orders.filter((o) => o.status === s).length);
  document.title = `${counts.reduce((a, b) => a + b, 0)} · ${t('title')}`;
}

async function setStatus(id, status) {
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (res.ok) await refresh();
  } catch {
    /* the next poll will retry */
  }
}

async function refresh() {
  try {
    const res = await fetch('/api/orders');
    const data = await res.json();
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    state.orders = (data.orders || []).filter(
      (o) => Date.parse(o.created_at) > cutoff && ['new', 'preparing', 'ready'].includes(o.status),
    );
    render();
    $('#k-clock').textContent = new Date().toLocaleTimeString(state.lang === 'fr' ? 'fr-CA' : 'en-CA', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    $('#k-clock').textContent = t('offline');
  }
}

async function init() {
  applyLang(state.lang);
  try {
    const res = await fetch('/api/config');
    const config = await res.json();
    const badge = $('#k-provider');
    badge.textContent = config.provider === 'grok' ? `Grok · ${config.model}` : 'Demo · mock';
    badge.className = `badge ${config.provider === 'grok' ? 'live' : 'mock'}`;
  } catch {
    /* ignore */
  }
  $('#k-lang').addEventListener('click', () => applyLang(state.lang === 'fr' ? 'en' : 'fr'));
  await refresh();
  state.timer = setInterval(refresh, 2500);
}

init();
