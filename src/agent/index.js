/** Agent runtime: language detection, history, provider dispatch, tool wiring. */
import { detectLang } from '../i18n.js';
import { executeTool, orderView, missingRequirements } from './tools.js';
import { grokTurn } from './grok.js';
import { mockTurn } from './mock.js';

export function createAgent({ config, store }) {
  const provider = config.provider;

  async function respond(session, text) {
    const detected = detectLang(text);
    if (detected) session.lang = detected;

    session.history.push({ role: 'user', content: String(text).slice(0, 1000) });
    const execute = (name, args) => executeTool({ session, store, config, provider }, name, args);

    let result;
    if (provider === 'grok') {
      result = await grokTurn({ session, config, executeTool: execute });
    } else {
      session.mock = session.mock || { awaitingConfirm: false };
      result = await mockTurn({ session, config, execute });
    }

    const reply = result.reply;
    session.history.push({ role: 'assistant', content: reply });
    if (session.history.length > 40) session.history.splice(0, session.history.length - 40);

    const view = orderView(session, config);
    return {
      reply,
      lang: session.lang,
      provider,
      model: provider === 'grok' ? config.model : 'mock',
      tool_calls: result.toolCalls || [],
      order: view,
      missing: missingRequirements(session),
      pending_confirm: Boolean(session.mock?.awaitingConfirm),
      placed_order: session.lastOrderId ? store.get(session.lastOrderId) : null,
      handoff: session.handoff,
    };
  }

  return { respond, provider, model: provider === 'grok' ? config.model : 'mock' };
}
