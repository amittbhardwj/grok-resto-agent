#!/usr/bin/env node
/**
 * Eval harness: drives the agent through the FR/EN conversation cases and
 * prints a pass rate.
 *
 *   node eval/run-eval.js                # auto: Grok if XAI_API_KEY, else mock
 *   node eval/run-eval.js --provider=mock
 *   node eval/run-eval.js --provider=grok --min=0.85
 *
 * Assertions are computed from the final session/order state, not from the
 * model's prose. Totals are recomputed independently from menu.json.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeConfig, ROOT } from '../src/config.js';
import { OrderStore } from '../src/store.js';
import { newSession } from '../src/session.js';
import { createAgent } from '../src/agent/index.js';
import { getItem, findModifier } from '../src/menu.js';
import { money } from '../src/util.js';
import { cases } from './cases.js';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};
const providerArg = (flag('provider', 'auto') || 'auto').toLowerCase();
const minRate = Number(flag('min', '0.8'));
const only = flag('only', null);

const baseConfig = makeConfig(process.env);
const config = {
  ...baseConfig,
  provider: providerArg === 'mock' ? 'mock' : providerArg === 'grok' ? 'grok' : baseConfig.provider,
};

if (providerArg === 'grok' && !baseConfig.hasKey) {
  console.error('No XAI_API_KEY found. Export it, or run: node eval/run-eval.js --provider=mock');
  process.exit(2);
}

const workDir = join(ROOT, '.tmp-eval');
rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });
const store = new OrderStore(join(workDir, 'orders.jsonl'));
const agent = createAgent({ config, store });

/** Independent total recomputation from menu data (not using src/cart.js). */
function independentlyRecompute(order) {
  let subtotal = 0;
  for (const line of order.items || []) {
    const item = getItem(line.item_id);
    if (!item) return { ok: false, reason: `unknown item ${line.item_id}` };
    let unit = item.price_cents;
    for (const mod of line.modifiers || []) {
      const option = findModifier(mod.id);
      if (!option) return { ok: false, reason: `unknown modifier ${mod.id}` };
      unit += option.price_delta_cents;
    }
    if (unit !== line.unit_price_cents) return { ok: false, reason: `unit price mismatch on ${line.item_id}` };
    subtotal += unit * line.quantity;
  }
  const tax = Math.round((subtotal * 14975) / 100000);
  const tip = Math.round((subtotal * Math.round((order.tip_percent || 0) * 100)) / 10000);
  const total = subtotal + tax + tip;
  if (order.subtotal_cents !== subtotal) return { ok: false, reason: `subtotal ${order.subtotal_cents} != ${subtotal}` };
  if (order.total_cents !== total) return { ok: false, reason: `total ${order.total_cents} != ${total}` };
  return { ok: true, subtotal, tax, tip, total };
}

function itemQuantities(order) {
  const out = {};
  for (const line of order?.items || []) out[line.item_id] = (out[line.item_id] || 0) + line.quantity;
  return out;
}

function evaluate(testCase, run) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });
  const { placedOrder, session, replies, toolErrors } = run;

  if (testCase.expect.lang) {
    add('language', session.lang === testCase.expect.lang, `got ${session.lang}, want ${testCase.expect.lang}`);
  }

  const placed = Boolean(placedOrder);
  if (testCase.expect.placed !== undefined) {
    add('placed', placed === testCase.expect.placed, placed ? `order ${placedOrder.id}` : 'no order');
  }

  if (placed) {
    const qty = itemQuantities(placedOrder);
    for (const [id, want] of Object.entries(testCase.expect.items || {})) {
      add(`item:${id}`, qty[id] === want, `got ${qty[id] ?? 0}, want ${want}`);
    }
    for (const id of testCase.expect.absent || []) {
      add(`absent:${id}`, !qty[id], `found ${qty[id]} of ${id}`);
    }
    if (testCase.expect.order_type) {
      add('order_type', placedOrder.order_type === testCase.expect.order_type, `got ${placedOrder.order_type}`);
    }
    if (testCase.expect.table) {
      add('table', placedOrder.table === testCase.expect.table, `got ${placedOrder.table}`);
    }
    if (testCase.expect.tip_percent !== undefined) {
      add('tip_percent', Math.round(placedOrder.tip_percent) === testCase.expect.tip_percent, `got ${placedOrder.tip_percent}`);
    }
    const totals = independentlyRecompute(placedOrder);
    add('totals', totals.ok, totals.ok ? money(totals.total, session.lang) : totals.reason);
  }

  if (testCase.expect.allergies) {
    const declared = new Set(session.allergies);
    const ok = testCase.expect.allergies.every((a) => declared.has(a));
    add('allergies', ok, `got [${session.allergies.join(',')}]`);
  }

  if (testCase.expect.handoff) {
    const reasons = Array.isArray(testCase.expect.handoff) ? testCase.expect.handoff : [testCase.expect.handoff];
    add('handoff', reasons.includes(session.handoff?.reason), `got ${session.handoff?.reason || 'none'}`);
  }

  for (const code of testCase.expect.tool_errors || []) {
    add(`tool_error:${code}`, toolErrors.includes(code), `errors seen: [${toolErrors.join(',')}]`);
  }

  if (replies.every((r) => !r || !r.trim())) add('non_empty_reply', false, 'agent produced an empty reply');

  return checks;
}

function pad(text, width) {
  const s = String(text);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

async function main() {
  const selected = only ? cases.filter((c) => c.id.includes(only)) : cases;
  console.log('');
  console.log(`Café Lumen — eval (${selected.length} cases)`);
  console.log(`provider: ${config.provider}${config.provider === 'grok' ? ` · ${config.model}` : ''}`);
  console.log('─'.repeat(78));

  const results = [];
  const startedAt = Date.now();

  for (const [index, testCase] of selected.entries()) {
    const t0 = Date.now();
    const session = newSession(`eval-${testCase.id}`, { lang: 'fr' });
    const replies = [];
    const errors = [];
    let placedOrder = null;
    let failure = null;

    try {
      for (const turn of testCase.turns) {
        const result = await agent.respond(session, turn);
        replies.push(result.reply);
        if (result.placed_order) placedOrder = result.placed_order;
      }
    } catch (error) {
      failure = error.message;
    }

    for (const entry of session.toolLog) if (!entry.ok) errors.push(entry.code);
    if (failure) {
      results.push({
        id: testCase.id,
        desc: testCase.desc,
        passed: false,
        checks: [{ name: 'runtime', ok: false, detail: failure }],
        ms: Date.now() - t0,
        tools: session.toolLog.length,
      });
      console.log(`✖ ${pad(testCase.id, 26)} runtime error: ${failure}`);
      continue;
    }

    const checks = evaluate(testCase, { placedOrder, session, replies, toolErrors: errors });
    const passed = checks.every((c) => c.ok);
    const ms = Date.now() - t0;
    results.push({ id: testCase.id, desc: testCase.desc, passed, checks, ms, tools: session.toolLog.length });

    const failed = checks.filter((c) => !c.ok);
    console.log(
      `${passed ? '✓' : '✖'} ${pad(testCase.id, 26)} ${pad(`${ms} ms`, 9)} ${pad(`${session.toolLog.length} tools`, 10)} ${
        passed ? '' : failed.map((f) => `${f.name} (${f.detail})`).join('; ')
      }`,
    );
  }

  const passed = results.filter((r) => r.passed).length;
  const rate = results.length ? passed / results.length : 0;
  const duration = Date.now() - startedAt;

  console.log('─'.repeat(78));
  console.log(`Pass rate: ${(rate * 100).toFixed(1)}% (${passed}/${results.length}) in ${(duration / 1000).toFixed(1)}s`);
  console.log(`Avg: ${Math.round(results.reduce((n, r) => n + r.ms, 0) / Math.max(1, results.length))} ms/case · tools: ${results.reduce((n, r) => n + r.tools, 0)}`);

  const byTag = new Map();
  for (const [i, r] of results.entries()) {
    for (const tag of selected[i].tags) {
      const row = byTag.get(tag) || { pass: 0, total: 0 };
      row.total += 1;
      if (r.passed) row.pass += 1;
      byTag.set(tag, row);
    }
  }
  console.log(`Tags: ${[...byTag.entries()].map(([tag, v]) => `${tag} ${v.pass}/${v.total}`).join(' · ')}`);

  const outDir = join(ROOT, 'eval', 'results');
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${config.provider}.json`);
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        ran_at: new Date().toISOString(),
        provider: config.provider,
        model: config.provider === 'grok' ? config.model : 'mock',
        pass_rate: Number(rate.toFixed(4)),
        passed,
        total: results.length,
        results,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Results: ${file}`);

  rmSync(workDir, { recursive: true, force: true });
  if (rate < minRate) {
    console.error(`\nBelow minimum pass rate ${(minRate * 100).toFixed(0)}%.`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
