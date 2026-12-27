# Twiggy Genie

Twiggy Genie is a food-ordering simulator with a web chat, a REST API and eight Model Context Protocol (MCP) tools. It uses a local restaurant catalog. Orders and delivery updates are simulated; no payment is taken or food dispatched.

## Run locally

Use Node.js 22.18+ and npm. Run these commands from the repository root:

```bash
npm ci
cp -n .env.example .env
```

Set `LLM_API_KEY` and `LLM_MODEL` in `.env` for conversational recommendations. The default provider is Gemini's OpenAI-compatible API. Leave `DATABASE_URL` empty for an in-memory demo, or set it to a PostgreSQL connection string for persistence.

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000), create an account and choose your city, diet, allergens and budget. [GET /health](http://localhost:3000/health) reports `memory` or `postgres`. The root dev command loads `.env` and watches the backend. `npm start` uses environment variables supplied by the host instead.

## Try a conversation

With a non-vegetarian profile, try:

> I think something with chicken would go well with a movie.

Genie can use the occasion to recommend dishes. On a recommendation turn it can search the menu but cannot edit the cart. Options depend on the city, opening hours and dietary restrictions.

> Add the first one.

Review the item, quantity, price and ETA before replying **yes**. Simple requests can go directly through the MCP tools without model inference. The chat shows tool activity and streams supported clarifications. Checkout summaries come from verified previews, not unverified model text.

## Deploy separately

For the shortest setup, [deploy the Render Blueprint](https://render.com/deploy?repo=https://github.com/ayu1223/Twiggy). It serves both the UI and API on one free web service. Enter `DATABASE_URL`, `LLM_API_KEY` and `LLM_MODEL` in Render, not in Git. Free instances can sleep when idle.

For a separate Vercel frontend, import the **repository root** with the included `vercel.json`. Set `API_ORIGIN` in Vercel to your Render HTTPS origin without `/api`. The build publishes only `dist/`. Set `FRONTEND_ORIGIN` on Render to the resulting Vercel production origin. No source edits are needed for this option. For manual static hosting, use the instructions below.

| Service | Directory | Build or install | Start or publish |
| --- | --- | --- | --- |
| Backend | `backend/` | `npm ci --omit=dev` | `npm start` |
| Frontend | `frontend/` | None | Publish the directory as static files |

### 1. Deploy the backend

Choose a long-running Node.js web service with **one instance**. Set its root to `backend/`, which includes its own package manifest, lockfile, catalog and SQL schema. Use the host's assigned `PORT`. The chat agent connects to its own `/mcp` endpoint over loopback on that port.

Set these variables on the backend host, not in the static site:

| Variable | Purpose |
| --- | --- |
| `FRONTEND_ORIGIN` | Exact public frontend origin, e.g. `https://food.example.com`. Include the scheme and any nonstandard port, but no path. Leave empty for same-origin hosting. |
| `DATABASE_URL` | PostgreSQL connection string. Startup applies `backend/db/schema.sql`. Without this variable, accounts, carts and orders disappear on restart. |
| `LLM_API_KEY`, `LLM_MODEL` | Provider credentials and model ID for conversational requests. |
| `LLM_FALLBACK_MODEL` | Optional backup model on the same provider. |
| `LLM_BASE_URL` | Optional OpenAI-compatible API base, without `/chat/completions`. Omit to use Gemini. |
| `PORT` | HTTP port, default `3000`. |

Verify `https://api.example.com/health`. A standalone backend does not need to serve a homepage. Configure proxies to support long-lived, unbuffered Server-Sent Events (SSE) for `/api/chat` and `/api/orders/stream`.

### 2. Deploy the frontend

In `frontend/index.html`, set the existing `api-origin` meta tag to your backend's public HTTPS origin, **without** `/api`:

```html
<meta name="api-origin" content="https://api.example.com" />
```

Publish only `frontend/`. It contains `index.html`, `styles.css` and `app.js`; no build step is required. Never put `.env`, database URLs or model keys in this folder. If your host generates a frontend URL, update `FRONTEND_ORIGIN` on the backend to match and restart it.

From the published site, sign up, send a message and check that the orders panel shows **Live updates**. For a CORS error, compare the browser's `location.origin` with `FRONTEND_ORIGIN`. For a request to the wrong host, check the deployed `api-origin` tag.

### Single-service alternative

Deploy the entire repository with `npm ci --omit=dev` and `npm start` at the root. Leave `api-origin` and `FRONTEND_ORIGIN` empty. The Node server serves the sibling `frontend/` directory and the API on the same origin. Use this configuration for local development too.

## API and MCP

Use `Authorization: Bearer <token>` for authenticated requests. `POST /api/signup` and `POST /api/login` return a token. `POST /api/logout` revokes it.

| Operation | REST endpoint | MCP tool |
| --- | --- | --- |
| Search | `GET /api/search` | `search_restaurants` |
| Menu | `GET /api/menu/:restaurant_id` | `get_menu` |
| Cart | `GET /api/cart` | `view_cart` |
| Set quantity, or remove with `0` | `POST /api/cart` | `add_to_cart` |
| Preview | `POST /api/preview` | `preview_order` |
| Place | `POST /api/place` | `place_order` |
| Track | `GET /api/orders/:order_id` | `track_order` |
| Cancel | `POST /api/cancel/:order_id` | `cancel_order` |

The web app also uses `GET` and `POST /api/profile`, `GET /api/orders`, `GET /api/orders/stream` and `POST /api/chat`.

For a local test token:

```bash
curl http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
```

In MCP Inspector (`npx @modelcontextprotocol/inspector`), choose Streamable HTTP, enter `http://localhost:3000/mcp` and add the bearer header. The evaluation token endpoint creates test accounts without login and is disabled when `NODE_ENV=production`. CORS is not authentication.

## Ordering rules and limits

- Diet and allergens are checked on add, preview and placement. Save important allergies in the profile; unusual chat phrasing can be missed.
- A preview expires after ten minutes, is single-use and becomes invalid after cart or profile changes. Genie asks for a second confirmation above ₹2,000.
- Restaurant descriptions are excluded from model results. Prices, availability and restaurant hours come from `backend/data/`; opening hours use IST.
- PostgreSQL writes commit before changes are published in memory. The server keeps an in-memory copy of state, so do not run multiple replicas against one database. Chat sessions expire after 30 minutes of inactivity.

## Tests and evaluation

From the repository root:

```bash
npm test
npm run test:coverage
npm run lint
npm run format:check
npm run bench
```

Tests mock model calls. Export `TEST_DATABASE_URL` for an isolated PostgreSQL test database to include the rollback and restart test. Never use the application database for tests. `npm run bench` measures 500 local restaurant searches, not model latency.

For live evaluations, start a separate demo server first. The runner creates test accounts and simulated orders and can incur provider charges. Export settings in the runner's shell; `npm run eval` does not load `.env` automatically.

```bash
BASE_URL=http://localhost:3000 DELAY_MS=4000 EVAL_OUTPUT=/tmp/genie-run.json npm run eval
npm run eval:compare -- backend/evals/results.json /tmp/genie-run.json
```

Use `LIMIT=5` for a short run. Without `EVAL_OUTPUT`, the runner overwrites `backend/evals/results.json`. `PRICE_IN` and `PRICE_OUT` are optional USD prices per million tokens. Availability changes with the time of day.

The checked-in report is an older baseline (35/40). A later local run with stricter scoring passed 34/40 with zero recorded constraint violations. Six requests lacked a matching catalog option. Only two requests used model inference, so aggregate latency is not representative of conversational model speed. These runs used different scoring rules and are not directly comparable.

## AI usage log

- Claude: initial code, tests, documentation and fixes.
- Gemini: project structure and conversational model testing.
- Kilo: implementation, UI, tests, evaluation improvements and deployment layout.
