/**
 * Configuration and .env loading (no dependencies).
 * Priority: real environment variables > .env file > defaults.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** Minimal .env parser: KEY=value, optional quotes, # comments. Never overrides real env. */
export function loadEnvFile(path = join(ROOT, '.env'), env = process.env) {
  if (!existsSync(path)) return false;
  const text = readFileSync(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (env[key] === undefined) env[key] = value;
  }
  return true;
}

loadEnvFile();

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/** Resolve the LLM provider: explicit override wins; otherwise Grok when a key exists. */
export function resolveProvider(env = process.env) {
  const requested = (env.AGENT_PROVIDER || 'auto').toLowerCase();
  const hasKey = Boolean(env.XAI_API_KEY && env.XAI_API_KEY.trim());
  if (requested === 'mock') return 'mock';
  if (requested === 'grok') return hasKey ? 'grok' : 'mock';
  return hasKey ? 'grok' : 'mock';
}

export function makeConfig(env = process.env) {
  return {
    host: env.HOST || '127.0.0.1',
    port: num(env.PORT, 8790),
    provider: resolveProvider(env),
    requestedProvider: (env.AGENT_PROVIDER || 'auto').toLowerCase(),
    hasKey: Boolean(env.XAI_API_KEY && env.XAI_API_KEY.trim()),
    apiKey: env.XAI_API_KEY || '',
    baseUrl: (env.XAI_BASE_URL || 'https://api.x.ai/v1').replace(/\/+$/, ''),
    model: env.GROK_MODEL || 'grok-4.7',
    temperature: num(env.GROK_TEMPERATURE, 0.2),
    maxToolSteps: num(env.MAX_TOOL_STEPS, 8),
    requestTimeoutMs: num(env.GROK_TIMEOUT_MS, 45_000),
    taxRate: num(env.TAX_RATE, 0.14975), // GST 5% + QST 9.975%
    defaultLang: env.DEFAULT_LANG === 'en' ? 'en' : 'fr',
    storePath: env.ORDER_STORE_PATH || join(ROOT, 'data', 'orders.jsonl'),
    sessionTtlMs: num(env.SESSION_TTL_MS, 30 * 60 * 1000),
  };
}

export const config = makeConfig();
