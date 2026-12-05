/**
 * Append-only local order store (JSONL). Small enough for a demo, durable
 * enough that the kitchen view can restart without losing tickets.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { orderCode, isoNow } from './util.js';

export const STATUSES = ['new', 'preparing', 'ready', 'completed', 'cancelled'];
export const STATUS_FLOW = {
  new: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['completed'],
  completed: [],
  cancelled: [],
};

export class OrderStore {
  constructor(path) {
    this.path = path;
    this.orders = new Map();
    this.load();
  }

  load() {
    if (!existsSync(this.path)) return;
    const text = readFileSync(this.path, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const order = JSON.parse(line);
        if (order && order.id) this.orders.set(order.id, order);
      } catch {
        // Skip a corrupt line rather than losing the rest of the history.
      }
    }
  }

  persist(order) {
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify(order)}\n`);
  }

  create(input) {
    let id = orderCode('LUM');
    let guard = 0;
    while (this.orders.has(id) && guard < 1000) {
      id = orderCode('LUM');
      guard += 1;
    }
    const now = isoNow();
    const order = {
      id,
      created_at: now,
      updated_at: now,
      status: 'new',
      ...input,
      status_history: [{ status: 'new', at: now }],
    };
    this.orders.set(id, order);
    this.persist(order);
    return order;
  }

  get(id) {
    return this.orders.get(id) || null;
  }

  list({ status = null, limit = 50 } = {}) {
    const wanted = status ? new Set(String(status).split(',')) : null;
    return [...this.orders.values()]
      .filter((order) => !wanted || wanted.has(order.status))
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, limit);
  }

  /** @returns {{ok:true, order:object}|{ok:false, code:string, details:object}} */
  updateStatus(id, status) {
    const order = this.orders.get(id);
    if (!order) return { ok: false, code: 'ORDER_NOT_FOUND', details: { order_id: id } };
    const allowed = STATUS_FLOW[order.status] || [];
    if (!allowed.includes(status)) {
      return {
        ok: false,
        code: 'INVALID_TRANSITION',
        details: { order_id: id, from: order.status, to: status, allowed },
      };
    }
    order.status = status;
    order.updated_at = isoNow();
    order.status_history.push({ status, at: order.updated_at });
    this.persist(order); // append-only log: newest record wins on load
    return { ok: true, order };
  }

  /** Test helper: wipe the in-memory store (file is left alone). */
  reset() {
    this.orders.clear();
  }

  static truncate(path) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '');
  }
}
