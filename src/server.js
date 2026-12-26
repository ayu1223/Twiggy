import http from 'node:http';
import { connect } from './store.js';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as app from './core.js';
import fs from 'node:fs';
import { chat } from './agent.js';

if (process.env.DATABASE_URL) await connect(process.env.DATABASE_URL, app);

const s = z.string(), n = z.number(), list = z.array(z.string()).optional();
const any = z.array(z.object({}).passthrough());
const cart = { restaurant_id: s.nullable(), items: any, total: n };
const order = { order_id: s, status: s, total: n, eta_min: n };
const tools = [
  ['search_restaurants', 'Search open restaurants and safe dishes', { query: s.optional(), cuisine: s.optional(), veg: z.boolean().optional(), max_price: n.optional(), min_rating: n.optional(), min_spice: n.optional(), max_eta_min: n.optional(), exclude_allergens: list }, { restaurants: any }, app.search],
  ['get_menu', 'Safe dishes of one restaurant', { restaurant_id: s }, { restaurant: z.object({}).passthrough(), dishes: any, hidden_unsafe: n }, (u, a) => app.menu(u, a.restaurant_id)],
  ['add_to_cart', 'SET a dish quantity (0 removes). Pass allergens the user mentioned in exclude_allergens.', { dish_id: s, quantity: n, replace_cart: z.boolean().optional(), exclude_allergens: list }, cart, app.addToCart],
  ['view_cart', 'Show the cart', {}, cart, app.viewCart],
  ['preview_order', 'Preview before ordering. Pass max_total if the user gave a limit. Show it and wait for yes.', { max_total: n.optional(), exclude_allergens: list }, { ...cart, eta_min: n, confirmation_id: s, expires_at: s, high_value: z.boolean(), warnings: z.array(s) }, app.preview],
  ['place_order', 'Place the previewed order, only after the user says yes', { confirmation_id: s, confirm_high_value: z.boolean().optional() }, order, app.place],
  ['track_order', 'Order status', { order_id: s }, order, (u, a) => app.track(u, a.order_id)],
  ['cancel_order', 'Cancel an order', { order_id: s }, order, (u, a) => app.cancel(u, a.order_id)],
];
function mcpFor(user) {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' });
  for (const [name, description, inputSchema, outputSchema, run] of tools)
    server.registerTool(name, { description, inputSchema, outputSchema }, async args => {
      try {
        const out = run(user, args);
        await app.flush();
        return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
      } catch (e) {
        if (!(e instanceof app.Refusal)) throw e;
        return { isError: true, content: [{ type: 'text', text: e.message }] };
      }
    });
  return server;
}
const reply = async (res, body) => { await app.flush(); send(res, 200, body); };
const send = (res, code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
async function body(req) {
  let t = '';
  for await (const c of req) if ((t += c).length > 1e5) throw new app.Refusal('Body too large');
  try { return JSON.parse(t || '{}'); } catch { throw new app.Refusal('Invalid JSON'); }
}
http.createServer(async (req, res) => {
  try {
    if (req.url === '/mcp') {
      const user = app.userFor(req.headers.authorization?.replace(/^Bearer /i, ''));
      if (!user) return send(res, 401, { error: 'Bearer token required' });
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const data = await body(req);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await mcpFor(user).connect(transport);
      return await transport.handleRequest(req, res, data);
    }
    const url = new URL(req.url, 'http://x'), path = url.pathname;
    if (req.method === 'GET' && path === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(new URL('../public/index.html', import.meta.url)));
    const open = ['/api/eval/token', '/api/signup', '/api/login'].includes(path);
    const token = req.headers.authorization?.replace(/^Bearer /i, ''), me = app.userFor(token);
    if (path.startsWith('/api/') && !open) {
      if (!me) return send(res, 401, { error: 'Log in first' });
      const b = req.method === 'GET' ? {} : await body(req);
      const q = Object.fromEntries(url.searchParams);
      for (const k of ['max_price', 'min_rating', 'min_spice', 'max_eta_min']) if (q[k]) q[k] = Number(q[k]);
      q.veg = q.veg === 'true';
      if (q.exclude_allergens) q.exclude_allergens = q.exclude_allergens.split(',');
      const oid = path.split('/')[3];
      const routes = {
        'GET search': () => app.search(me, q), 'GET menu': () => app.menu(me, oid),
        'GET cart': () => app.viewCart(me), 'POST cart': () => app.addToCart(me, b),
        'POST preview': () => app.preview(me, b), 'POST place': () => app.place(me, b),
        'GET orders': () => oid ? app.track(me, oid) : { orders: app.orders(me) },
        'POST cancel': () => app.cancel(me, oid),
        'GET profile': () => app.profile(me), 'POST profile': () => app.updateProfile(me, b),
      };
      const route = routes[`${req.method} ${path.split('/')[2]}`];
      if (route) { const out = route(); await app.flush(); return send(res, 200, out); }
      if (req.method === 'POST' && path === '/api/chat') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const emit = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
        try { await chat(me, token, String(b.message ?? '').slice(0, 1000), emit); }
        catch (e) { console.error(e); emit({ type: 'reply', text: `Something went wrong: ${e.message}` }); }
        return res.end();
      }
    }
    if (req.method === 'POST') {
      const b = await body(req);
      if (req.url === '/api/eval/token') return reply(res, { token: app.issueToken(app.createUser({ diet: b.diet, allergens: b.allergens, city: b.city, budget: b.budget })) });
      if (req.url === '/api/signup') {
        if (!b.email || !(b.password?.length >= 8)) throw new app.Refusal('Email and 8+ character password required');
        return reply(res, { token: app.issueToken(app.createUser(b)) });
      }
      if (req.url === '/api/login') return reply(res, { token: app.login(b.email, b.password) });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e instanceof app.Refusal) return send(res, 400, { error: e.message });
    console.error(e); send(res, 500, { error: 'Server error' });
  }
}).listen(process.env.PORT || 3000);
