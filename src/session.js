/** In-memory chat sessions with a TTL. Cart + allergies + history live here. */
import { randomUUID } from 'node:crypto';
import { newCart } from './cart.js';

export function newSession(id, { lang = 'fr' } = {}) {
  return {
    id,
    lang,
    lang_locked: false,
    cart: newCart(),
    allergies: [],
    orderType: null,
    customerName: null,
    table: null,
    tipPercent: 0,
    history: [], // {role:'user'|'assistant', content}
    toolLog: [], // {name, args, ok, code}
    pendingQuote: null, // {total_cents, at} after the agent states a total
    lastOrderId: null,
    handoff: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export class SessionStore {
  constructor({ ttlMs = 30 * 60 * 1000, defaultLang = 'fr' } = {}) {
    this.ttlMs = ttlMs;
    this.defaultLang = defaultLang;
    this.sessions = new Map();
  }

  get(id, { create = true } = {}) {
    const key = id || randomUUID();
    let session = this.sessions.get(key);
    if (!session && create) {
      session = newSession(key, { lang: this.defaultLang });
      this.sessions.set(key, session);
    }
    if (session) session.updatedAt = Date.now();
    return session || null;
  }

  sweep(now = Date.now()) {
    for (const [id, session] of this.sessions) {
      if (now - session.updatedAt > this.ttlMs) this.sessions.delete(id);
    }
  }
}
