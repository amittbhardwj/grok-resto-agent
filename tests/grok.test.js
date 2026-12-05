/**
 * Verifies the Grok client without an API key: a local server imitates the
 * xAI Chat Completions endpoint (OpenAI-compatible) and checks the tool loop.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { grokTurn, GrokError } from '../src/agent/grok.js';
import { newSession } from '../src/session.js';
import { makeConfig } from '../src/config.js';
import { executeTool } from '../src/agent/tools.js';
import { OrderStore } from '../src/store.js';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.js';

async function stubXai(handler) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body);
    seen.push({ url: req.url, headers: req.headers, body: parsed });
    const reply = handler(parsed, seen.length);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/v1`, server, seen, close: () => server.close() };
}

function makeSession() {
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true });
  const dir = mkdtempSync(join(ROOT, '.tmp-tests', 'grok-'));
  const store = new OrderStore(join(dir, 'orders.jsonl'));
  const session = newSession('grok-test', { lang: 'en' });
  session.history.push({ role: 'user', content: 'Do you have a burger?' });
  return { session, store, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('executes a tool call, feeds the result back, and returns the final reply', async () => {
  const stub = await stubXai((payload, call) => {
    if (call === 1) {
      assert.equal(payload.model, 'grok-4.7');
      assert.ok(Array.isArray(payload.tools) && payload.tools.length >= 9);
      return {
        choices: [
          {
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'get_menu', arguments: '{"query":"burger"}' } },
              ],
            },
          },
        ],
      };
    }
    const toolMessage = payload.messages.at(-1);
    assert.equal(toolMessage.role, 'tool');
    assert.equal(toolMessage.tool_call_id, 'call_1');
    const toolResult = JSON.parse(toolMessage.content);
    assert.equal(toolResult.ok, true);
    assert.ok(toolResult.items.some((i) => i.id === 'burger-lumen'));
    return { choices: [{ message: { role: 'assistant', content: 'Yes — the Lumen burger is $21.00.' } }] };
  });

  const { session, store, cleanup } = makeSession();
  try {
    const config = { ...makeConfig({}), provider: 'grok', apiKey: 'test-key', baseUrl: stub.url, model: 'grok-4.7' };
    const result = await grokTurn({
      session,
      config,
      executeTool: (name, args) => executeTool({ session, store, config, provider: 'grok' }, name, args),
    });
    assert.match(result.reply, /Lumen burger/);
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0].name, 'get_menu');
    assert.equal(stub.seen.length, 2);
    assert.equal(stub.seen[0].headers.authorization, 'Bearer test-key');
    assert.equal(stub.seen[0].url, '/v1/chat/completions');
  } finally {
    stub.close();
    cleanup();
  }
});

test('surfaces a bad API key as GrokError BAD_API_KEY', async () => {
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'bad key' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const { session, cleanup } = makeSession();
  try {
    const config = {
      ...makeConfig({}),
      provider: 'grok',
      apiKey: 'wrong',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'grok-4.7',
      requestTimeoutMs: 2000,
    };
    await assert.rejects(
      () => grokTurn({ session, config, executeTool: () => ({ ok: true }) }),
      (error) => error instanceof GrokError && error.code === 'BAD_API_KEY' && error.status === 401,
    );
  } finally {
    server.close();
    cleanup();
  }
});
