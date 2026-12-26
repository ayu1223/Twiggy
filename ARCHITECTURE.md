# Architecture

```mermaid
flowchart LR
  Browser -->|chat SSE, REST| Server
  Server --> Genie
  Genie -->|MCP over HTTP| MCP
  External[Claude / Cursor / Inspector] -->|bearer token| MCP
  Genie --> LLM
  MCP --> Core[core.js: rules and guardrails]
  Server --> Core
  Core --> State[(Postgres tables)]
```

## Data model
users (profile, password hash), tokens (hashed), carts (one per user, one restaurant, session exclusions), confirmations (user, cart hash, expiry, limit), orders (items, total, ETA, placed, cancelled). Restaurants and dishes are read from JSON.

## Trade-offs
- Confirmation id lives in code: it is bound to user and cart contents, expires in 10 minutes and works once.
- Genie's model has no place_order tool. Code places the order after a clear yes. External MCP clients are only held to the confirmation id.
- Ask vs act: the prompt asks only when the item is unknown. This is model behaviour, so evals measure it.
- Order status is computed from elapsed time, so no background worker.
- Descriptions are never returned by tools, which removes that injection route.
- State is cached in memory and written to tables (db/schema.sql) after each change, so run one server instance. Responses wait for the write to finish. Restaurants and dishes are read from JSON.
