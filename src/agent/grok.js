/**
 * xAI Grok client — OpenAI-compatible Chat Completions with function calling.
 * Docs: https://docs.x.ai  (base URL https://api.x.ai/v1)
 */
import { systemPrompt, stateMessage } from './prompt.js';
import { TOOL_DEFS } from './tools.js';

export class GrokError extends Error {
  constructor(message, { status = 0, body = '', code = 'GROK_ERROR' } = {}) {
    super(message);
    this.name = 'GrokError';
    this.status = status;
    this.body = body;
    this.code = code;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One HTTP call, with a single retry on 429/5xx/network failure. */
async function callGrok(config, payload) {
  const url = `${config.baseUrl}/chat/completions`;
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt === 0) {
          await sleep(600);
          continue;
        }
        throw new GrokError(`xAI API returned ${res.status}`, {
          status: res.status,
          body: body.slice(0, 800),
          code: res.status === 401 ? 'BAD_API_KEY' : res.status === 429 ? 'RATE_LIMITED' : 'GROK_HTTP_ERROR',
        });
      }
      return await res.json();
    } catch (error) {
      lastError = error;
      if (error instanceof GrokError) throw error;
      if (attempt === 0) {
        await sleep(600);
        continue;
      }
      throw new GrokError(`Could not reach xAI: ${error.message}`, { code: 'GROK_NETWORK_ERROR' });
    }
  }
  throw lastError;
}

/**
 * Run one conversational turn against Grok, executing tool calls until the
 * model produces a final answer (or we hit the step limit).
 *
 * The caller (runtime) has already appended the user's message to
 * session.history and detected session.lang.
 *
 * @param {{session:object, config:object, executeTool:Function}} args
 * @returns {Promise<{reply:string, toolCalls:Array}>}
 */
export async function grokTurn({ session, config, executeTool }) {
  const messages = [
    { role: 'system', content: `${systemPrompt(config)}\n\n${stateMessage(session)}` },
    ...session.history.slice(-24).map((m) => ({ role: m.role, content: m.content })),
  ];

  const toolCalls = [];
  let lastErrorNote = '';

  for (let step = 0; step < config.maxToolSteps; step += 1) {
    const payload = {
      model: config.model,
      messages,
      tools: TOOL_DEFS,
      tool_choice: 'auto',
      temperature: config.temperature,
    };

    const data = await callGrok(config, payload);
    const message = data?.choices?.[0]?.message;
    if (!message) throw new GrokError('xAI returned no message', { code: 'GROK_EMPTY_RESPONSE' });

    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      messages.push({ role: 'assistant', content: message.content ?? '', tool_calls: message.tool_calls });
      for (const call of message.tool_calls) {
        const name = call.function?.name || '';
        let args = {};
        try {
          args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          args = {};
        }
        const result = executeTool(name, args);
        toolCalls.push({
          name,
          args,
          ok: result.ok !== false,
          code: result.ok === false ? result.error?.code : undefined,
        });
        if (result.ok === false) lastErrorNote = result.error?.message || '';
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result).slice(0, 6000),
        });
      }
      continue;
    }

    const reply = (message.content || '').trim();
    if (!reply) {
      return {
        reply: lastErrorNote
          || (session.lang === 'fr' ? "Désolé, pouvez-vous reformuler ?" : 'Sorry, could you rephrase that?'),
        toolCalls,
      };
    }
    return { reply, toolCalls };
  }

  return {
    reply:
      session.lang === 'fr'
        ? 'Je bloque sur cette demande. Pouvez-vous la reformuler, ou je peux appeler un collègue ?'
        : "I'm stuck on that one. Could you rephrase, or should I get a staff member?",
    toolCalls,
  };
}
