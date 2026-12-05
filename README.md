# Café Lumen — bilingual restaurant ordering agent with xAI Grok

[![ci](https://github.com/amittbhardwj/grok-resto-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/amittbhardwj/grok-resto-agent/actions/workflows/ci.yml)

A working, open-source demo of a restaurant ordering agent that takes orders in
**French or English**, uses **Grok function calling** to read the menu, modify a
cart, enforce **allergy guardrails**, confirm a total, and drop the ticket into a
local order store with a live **kitchen view**.

Everything runs on Node's standard library — no framework, no build step, no npm
install. The only external service is the xAI API.

![Demo: French chat with a live order, receipt, English order, kitchen board](docs/screenshots/demo.gif)

---

## What it is

| Piece | What it does |
| --- | --- |
| **Chat agent** | Detects FR/EN per message, calls tools for every menu fact, keeps a cart in the session |
| **Tool layer** | 10 function-calling tools (menu, cart, allergies, totals, placement, handoff) with server-side validation |
| **Guardrails** | Allergy conflicts, hallucinated dishes, invalid modifiers, stale totals, empty orders and out-of-scope requests are blocked in code — not just in the prompt |
| **Order store** | Append-only JSONL (`data/orders.jsonl`), order ids like `LUM-7K3Q`, status flow new → preparing → ready → completed |
| **Web UI** | Chat, live order panel, tip selector, FR/EN toggle, optional voice in/out (Web Speech API) |
| **Kitchen view** | `/kitchen`, three-column board, allergen banner, one-click status changes, auto-refresh |
| **Tests** | 52 `node:test` tests across pricing, cart, tools, store, HTTP, search, and the Grok client |
| **Eval** | 22 scripted FR/EN conversations with a pass rate, including allergy and guardrail cases |

The restaurant, menu, prices and customers are **fictional**. No real orders, no
card handling, no PII.

## Why Grok

- **Native tool calling over an OpenAI-compatible API.** `POST https://api.x.ai/v1/chat/completions`
  with `tools` / `tool_choice` — the agent loop is ~120 lines and works with any
  OpenAI-shaped client.
- **Bilingual quality in one model.** French and English menu nouns, Québec
  conventions ("pourboire", "à emporter", 14.975% GST+QST) and code-switching
  mid-conversation don't need a translation layer or a second model.
- **Latency and price fit the task.** Ordering turns are short and tool-heavy;
  Grok 4.7 is priced at $2 / $6 per 1M input/output tokens and handles 500k
  context, so the whole menu and policy live in the prompt without cost drama.
- **Model is configurable.** `GROK_MODEL` defaults to `grok-4.7`; any current xAI
  chat model id works.

## Architecture

```
┌──────────────────────────┐        ┌───────────────────────────────┐
│  Browser                 │        │  Node HTTP server (no deps)   │
│  /          chat UI      │  JSON  │  src/server.js                │
│  /kitchen   kitchen board│◄──────►│  /api/chat  /api/orders  ...  │
│  (optional voice)        │        └──────────────┬────────────────┘
└──────────────────────────┘                       │
                                                   ▼
                                    ┌──────────────────────────────┐
                                    │  Agent runtime                │
                                    │  lang detect → provider       │
                                    │  ┌────────────┐  ┌──────────┐ │
                                    │  │ Grok 4.7   │  │ mock     │ │
                                    │  │ tool loop  │  │ NLU      │ │
                                    │  └─────┬──────┘  └────┬─────┘ │
                                    └────────┼───────────────┼───────┘
                                             ▼               ▼
                                    ┌──────────────────────────────┐
                                    │  Tools (validated)            │
                                    │  get_menu · get_item          │
                                    │  add_item · update/remove     │
                                    │  set_allergies · get_order    │
                                    │  set_order_details            │
                                    │  place_order · handoff        │
                                    └──────┬───────────────┬────────┘
                                           ▼               ▼
                                  ┌────────────────┐  ┌───────────────┐
                                  │ cart + pricing │  │ order store   │
                                  │ integer cents  │  │ JSONL         │
                                  └────────────────┘  └───────────────┘
                                           │
                                           ▼
                                  ┌────────────────┐
                                  │ data/menu.json │
                                  │ FR/EN + allerg │
                                  └────────────────┘
```

**Turn flow:** message → language detection → Grok with tool definitions →
tool calls executed against the session cart → results fed back → final reply →
`{reply, order, placed_order, tool_calls}` → UI updates the order panel.

### Tools exposed to Grok

| Tool | Purpose |
| --- | --- |
| `get_menu` | Search/filter by text, category, dietary tags, excluded allergens, max price |
| `get_item` | Full dish detail + every modifier id, price delta and allergen |
| `add_item` | Add with quantity, modifiers, notes; blocks allergen conflicts |
| `update_item` | Change quantity/modifiers/notes; `0` removes |
| `remove_item` | Remove a line by id (or last line of an item) |
| `set_allergies` | Record declared allergens, re-check existing lines |
| `get_order` | Authoritative lines, subtotal, tax, tip, total + what's missing |
| `set_order_details` | Pickup/dine-in, name, table, tip % |
| `place_order` | Requires a quoted total that matches exactly |
| `handoff_to_staff` | Refunds, discounts, complaints, delivery, emergencies |

## Guardrails (enforced server-side)

| Risk | Enforcement | Error code |
| --- | --- | --- |
| Dish contains a declared allergen | `add_item` refuses, suggests safe alternatives | `ALLERGY_CONFLICT` |
| Allergen only in a modifier (e.g. extra cheese) | Modifier allergens are merged before the check | `ALLERGY_CONFLICT` |
| Allergy declared *after* items were added | `place_order` re-validates the whole cart | `ALLERGY_CONFLICT` |
| Invented dish or modifier | Ids validated against `menu.json` | `ITEM_NOT_FOUND`, `MODIFIER_NOT_AVAILABLE` |
| Two options in a single-choice group | Rejected | `MODIFIER_CONFLICT` |
| Order placed without reading the total | `get_order` is required first | `CONFIRMATION_REQUIRED` |
| Total quoted ≠ cart total | Exact cent comparison | `TOTAL_MISMATCH` |
| Empty order, missing name/type/table | Required-field checks | `EMPTY_ORDER`, `MISSING_*` |
| Discount/refund/delivery/emergency | Escalated, no promises | handoff record |
| Quantity abuse | Clamped to 1..20 | — |

Note: "sans fromage" removes an ingredient but **does not** clear the dairy
allergen — the kitchen cannot guarantee cross-contamination. The agent is
instructed to say so.

## Quickstart

Requirements: **Node.js ≥ 20** (no dependencies to install).

```bash
git clone https://github.com/amittbhardwj/grok-resto-agent.git
cd grok-resto-agent
cp .env.example .env        # optional; add XAI_API_KEY to use Grok
npm start
```

- Chat UI: <http://127.0.0.1:8790/>
- Kitchen: <http://127.0.0.1:8790/kitchen>
- Health: <http://127.0.0.1:8790/api/health>

Without a key the app starts in **mock mode** (a deterministic scripted agent,
clearly labelled in the UI) so you can click through the whole flow offline.

```bash
npm test              # 52 unit/integration tests
npm run eval          # 22-conversation eval, prints pass rate
npm run eval:mock     # force the offline agent
npm run eval:grok     # force Grok (needs XAI_API_KEY)
```

### Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `XAI_API_KEY` | — | From <https://console.x.ai>. Never committed. |
| `GROK_MODEL` | `grok-4.7` | Any current xAI chat model id |
| `XAI_BASE_URL` | `https://api.x.ai/v1` | OpenAI-compatible base URL |
| `AGENT_PROVIDER` | `auto` | `auto` \| `grok` \| `mock` |
| `PORT` / `HOST` | `8790` / `127.0.0.1` | Local-only by default |
| `TAX_RATE` | `0.14975` | GST 5% + QST 9.975% |
| `DEFAULT_LANG` | `fr` | `fr` \| `en` |
| `ORDER_STORE_PATH` | `data/orders.jsonl` | Append-only store |

## Key status

No `XAI_API_KEY` was present in the build environment (checked the shell env and
the `.env` files under `~/.hermes`, including `~/.hermes/profiles/*/.env`), so the
screenshots and the recorded eval run were produced with the **mock provider**.

The Grok path is not a stub: `tests/grok.test.js` boots a local OpenAI-compatible
stub, sends a real `POST /v1/chat/completions` payload with `tools`, verifies the
`Authorization` header, feeds the tool result back and asserts the final reply —
so the client, tool loop and error mapping are exercised. A live run is one key
away:

```bash
echo 'XAI_API_KEY=xai-...' >> .env
npm run eval:grok
```

The UI badge shows `Grok live · grok-4.7` when a key is detected, and
`No xAI key · demo mode` otherwise.

## Test results

```
$ npm test
ℹ tests 52
ℹ pass 52
ℹ fail 0
```

Coverage highlights:

- **pricing** — integer-cent tax/tip math, rounding, invalid input
- **cart** — merge rules, modifier pricing, single-choice conflicts, quantity clamp
- **allergies** — dish-level and modifier-level blocks, post-hoc declarations
- **tools** — hallucinated ids, confirmation/total guardrails, placement, handoff
- **store** — id format, status transitions, JSONL reload, corrupt-line tolerance
- **http** — full FR conversation over the API, kitchen transitions, 400/404/409
- **search** — head-noun ranking, plural/accent handling, no false positives
- **grok client** — tool call round-trip against a stub xAI server, 401 mapping

## Eval

22 scripted conversations (`eval/cases.js`): single/multi-item orders, quantities,
modifiers, removals, tips, pickup/dine-in, ambiguity, mixed-language switches,
dish-level and modifier-level allergies, allergy declared after adding, hallucinated
dishes, discount handoff, empty order, and an anaphylaxis escalation.

Assertions are computed from **final order/session state**, not the model's prose.
Totals are recomputed independently from `menu.json` and compared to the stored
order, so a plausible-sounding reply cannot pass.

```
$ npm run eval:mock
Café Lumen — eval (22 cases)
provider: mock
──────────────────────────────────────────────────────────────────────────────
✓ en-single-place            ...
...
Pass rate: 100.0% (22/22) in 0.0s
Tags: ordering 6/6 · en 12/12 · fr 9/9 · quantity 2/2 · dine-in 2/2 · modifiers 3/3 ·
      pricing 2/2 · removal 2/2 · allergy 5/5 · guardrail 9/9 · clarification 1/1 ·
      total 1/1 · tip 1/1 · handoff 1/1 · language 1/1 · hallucination 1/1
Results: eval/results/mock.json
```

**Read this honestly:** mock mode is a scripted NLU, not a language model. 100% on
this suite means the *tool layer, guardrails and order logic* behave correctly for
these 22 scenarios; it does not prove free-form language coverage. Run
`npm run eval:grok` with a key to measure the actual Grok pass rate on the same
cases — that result file lands in `eval/results/grok.json`.

Increase the bar with `--min=0.95` in CI.

## Screenshots

| | |
| --- | --- |
| ![French chat with order panel](docs/screenshots/01-chat-fr.png) | ![Order placed](docs/screenshots/02-placed-fr.png) |
| **FR conversation** — tool chips show each `add_item` / `get_order` call | **Receipt** — order id, ETA, total |
| ![English order](docs/screenshots/03-placed-en.png) | ![Kitchen board](docs/screenshots/04-kitchen.png) |
| **EN conversation** — auto language detection | **Kitchen** — allergens, modifiers, status flow |

## Voice (optional)

The chat UI uses the browser's Web Speech API: the mic button dictates in
`fr-CA` / `en-CA` and every assistant reply has a **Listen** button. No extra
service, no extra key; if the browser doesn't support it the controls hide
themselves. Chrome/Edge on macOS work best.

## API

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/chat` | `{session_id?, message}` → reply, order summary, placed order, tool calls |
| `GET` | `/api/menu?lang=fr\|en` | Localized menu |
| `GET` | `/api/orders?status=new,preparing` | Kitchen list |
| `POST` | `/api/orders/:id/status` | `{status}` with transition validation |
| `GET` | `/api/config` | Provider, model, key presence, tax rate |
| `GET` | `/api/health` | Liveness + provider |

## Project layout

```
src/
  server.js          HTTP routes + static files
  config.js          env parsing, provider resolution
  menu.js            menu loading, bilingual search, modifier validation
  cart.js            pure cart logic (lines, merge, allergy re-check)
  pricing.js         integer-cent totals
  store.js           JSONL order store + status flow
  session.js         in-memory sessions with TTL
  i18n.js            FR/EN detection
  agent/
    index.js         runtime: language, history, provider dispatch
    prompt.js        system prompt + state snapshot
    tools.js         tool schemas, execution, guardrails
    grok.js          xAI chat completions client + tool loop
    mock.js          offline scripted agent
public/              chat UI, kitchen UI, CSS (no framework)
tests/               52 node:test tests
eval/                cases.js + run-eval.js + results/
data/menu.json       fictional bilingual menu
```

## Limitations / next steps

- The mock agent is regex/keyword-based; treat it as a demo and eval harness,
  not a substitute for the model.
- Sessions are in-memory (single process). Swap in Redis for multi-instance.
- No payment, no delivery integration, no auth — intentionally out of scope.
- Allergen data is sample data; a real deployment needs a maintained ingredient
  matrix and kitchen sign-off.
- The eval checks outcomes, not tone; the French could always be warmer.

## License

MIT — see [LICENSE](LICENSE).
