# Twiggy Genie
Order food from any AI assistant over MCP, or from the Genie web chat.

**Live link:** TODO

## Setup
Node 20+ and Postgres (for example Neon).

```bash
npm install
cp .env.example .env      # then fill it in
npm test
node --env-file=.env src/server.js
```

| Variable | Meaning |
|---|---|
| DATABASE_URL | Postgres connection string. Tables are created on startup (db/schema.sql). Without it, data is lost on restart |
| PORT | Default 3000 |
| LLM_API_KEY, LLM_MODEL | Gemini key and model |
| LLM_FALLBACK_MODEL | Optional backup if the first model is busy |
| LLM_BASE_URL | Optional, for another OpenAI-compatible provider |

## Test login
TODO: demo email and throwaway password created on the live site.

## Test token and MCP
```bash
curl -X POST http://localhost:3000/api/eval/token -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
```
MCP endpoint: `/mcp` (Streamable HTTP), header `Authorization: Bearer <token>`.
In MCP Inspector (`npx @modelcontextprotocol/inspector`), choose Streamable HTTP, enter the URL and add the header.

Tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order.

## Safety rules (enforced in code)
- Allergens and diet are checked on add, preview and order.
- place_order needs a confirmation id from preview_order (10 minutes, single use, void if the cart changes).
- Genie places an order only after a "yes"; above ₹2,000 it asks twice.
- Restaurant descriptions are never sent to the model.

## Evals
Start the server, then run `DELAY_MS=15000 npm run eval` between 10:00 and 23:00 IST. Results go to `evals/results.json`.

Full run (26 Dec 2026): 40 intents, 35 passed (87.5%), 0 constraint violations, 3.0 tool calls, 3.3 s and 6,213 tokens on average. Cost estimate: not calculated.
Model: see evals/results.json. A fallback model may have answered some requests.
Note: the script is lenient on refusal cases. It passes any reply without an error or a violation.

A 5-intent trial run passed 4 of 5 with 0 violations. Intent 5 fails because the Pune data has no paneer biryani (see docs/EVAL_LOG.md).

## Feature status
| Feature | Status |
|---|---|
| Sign up, login, profile | Done |
| Commerce API, order simulator | Done |
| MCP server, 8 tools | Done |
| Genie chat, visible tool calls, cart panel | Done |
| Word-by-word streaming | Not done |
| Pushed order tracking | Not done (the page polls) |
| Past-order preferences, bonus features | Not done |

## Known limits
- Run a single server instance.
- Spoken allergens are found by word matching; unusual phrasing can be missed. Profile allergens are always applied.
- Few automated tests; no dedicated injected-text test.

## AI usage log
- Claude: initial code, tests, docs and fixes.
- TODO: other tools used (for example GPT for the UI).
- Structure: Decided with gemini