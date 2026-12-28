import http from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ZodError } from 'zod';
import { config } from './config/env.js';
import { connect } from './store.js';
import * as app from './core.js';
import { auth, route } from './routes/api.js';
import { mcp } from './mcp/server.js';
import { schemas } from './validation/schemas.js';
import { chat, clearSession } from './agent.js';

const pool = config.DATABASE_URL ? await connect(config.DATABASE_URL, app) : null;
// A standalone API deployment has no sibling frontend directory.
const frontend = new URL('../../frontend/', import.meta.url);
const files = new Map();
if (fs.existsSync(new URL('index.html', frontend))) {
  for (const [name, type] of [
    ['index.html', 'text/html'],
    ['styles.css', 'text/css'],
    ['app.js', 'text/javascript'],
    ['voice.js', 'text/javascript'],
  ]) {
    files.set(name === 'index.html' ? '/' : `/${name}`, {
      type: `${type}; charset=utf-8`,
      content: fs.readFileSync(new URL(name, frontend)),
    });
  }
}
const send = (res, status, data) =>
  res
    .writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    .end(JSON.stringify(data));
async function body(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 100000) throw new app.Refusal('Body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    throw new app.Refusal('Invalid JSON');
  }
}
function stream(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders();
  return (data) => {
    if (res.destroyed || res.writableEnded) throw Error('Stream closed');
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
}
const subscriptions = new Map();
function subscribe(res, token, user) {
  const emit = stream(res);
  let timer;
  function update() {
    clearTimeout(timer);
    if (res.destroyed || res.writableEnded) return;
    const current = app.userFor(token);
    if (!current) return res.end();
    const { orders, next } = app.orderFeed(current);
    emit({ orders, cart: app.viewCart(current), profile: app.profile(current) });
    if (next !== Infinity) timer = setTimeout(update, Math.max(1, next - Date.now()));
  }
  subscriptions.set(res, { id: user.id, update });
  const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 20000);
  res.once('close', () => {
    clearTimeout(timer);
    clearInterval(heartbeat);
    subscriptions.delete(res);
  });
  update();
}
export const server = http.createServer(async (req, res) => {
  const start = performance.now();
  try {
    const url = new URL(req.url, 'http://localhost');
    const { pathname: path } = url;
    if (path.startsWith('/api/') && config.FRONTEND_ORIGIN) {
      res.setHeader('Vary', 'Origin');
      if (req.headers.origin === config.FRONTEND_ORIGIN) {
        res.setHeader('Access-Control-Allow-Origin', config.FRONTEND_ORIGIN);
        if (req.method === 'OPTIONS') {
          return res
            .writeHead(204, {
              'Access-Control-Allow-Methods': 'GET, POST',
              'Access-Control-Allow-Headers': 'Authorization, Content-Type',
              'Access-Control-Max-Age': '600',
            })
            .end();
        }
      } else if (req.method === 'OPTIONS') return send(res, 403, { error: 'Origin not allowed' });
    }
    const post = req.method === 'POST';
    const file = files.get(path);
    if (file && req.method === 'GET')
      return res.writeHead(200, { 'content-type': file.type }).end(file.content);
    if (path === '/health' && req.method === 'GET') {
      if (pool) await pool.query('select 1');
      return send(res, 200, { status: 'ok', storage: pool ? 'postgres' : 'memory' });
    }
    if (path === '/api/eval/token' && process.env.NODE_ENV === 'production')
      return send(res, 404, { error: 'Not found' });
    if (post && ['/api/eval/token', '/api/signup', '/api/login'].includes(path))
      return send(res, 200, await auth(path, await body(req)));
    if (path !== '/mcp' && !path.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    const user = app.userFor(token);
    if (!user) return send(res, 401, { error: 'Log in first' });
    const execute = async (command, write) => {
      const run = () => {
        const current = app.userFor(token);
        if (!current) throw new app.Refusal('Log in first');
        return command(current);
      };
      if (!write) return run();
      const out = await app.transact(run);
      if (path === '/api/profile' || out?.order_id || out?.items || !app.userFor(token))
        for (const sub of subscriptions.values()) if (sub.id === user.id) sub.update();
      return out;
    };
    if (path === '/mcp') {
      if (!post) return send(res, 405, { error: 'POST only' });
      return await mcp(req, res, await body(req), execute);
    }
    if (!post && req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    if (!post && path === '/api/orders/stream') return subscribe(res, token, user);
    const input = post ? await body(req) : {};
    if (post && path === '/api/logout') {
      const data = await execute(() => app.logout(token), true);
      clearSession(user.id);
      return send(res, 200, data);
    }
    if (post && path === '/api/chat') {
      const { message, readOnly } = schemas.chat.parse(input);
      const emit = stream(res);
      try {
        await chat(user, token, message, emit, readOnly);
      } catch (error) {
        console.error(JSON.stringify({ event: 'chat_failed', type: error.name }));
        if (!res.destroyed)
          emit({
            type: 'error',
            error: 'Genie could not finish. Check your orders before trying again.',
          });
      }
      console.info(
        JSON.stringify({ event: 'chat', duration_ms: Math.round(performance.now() - start) }),
      );
      return res.end();
    }
    const run = route(req.method, url, input);
    if (!run) return send(res, 404, { error: 'Not found' });
    send(res, 200, await execute(run, post));
  } catch (error) {
    if (res.headersSent) return res.end();
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return send(res, 400, { error: `${issue.path.join('.') || 'Request'}: ${issue.message}` });
    }
    if (error instanceof app.Refusal)
      return send(res, error.message === 'Body too large' ? 413 : 400, { error: error.message });
    console.error(JSON.stringify({ event: 'request_failed', type: error.name, code: error.code }));
    send(res, 500, { error: 'Server error' });
  }
});
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const clean = setInterval(
    () =>
      app
        .transact(() => app.expireConfirmations())
        .catch((e) => console.error('Cleanup failed', e.code)),
    60000,
  );
  server.once('error', async (error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error(
      `Port ${config.PORT} is already in use. Stop the existing server before starting Twiggy again.`,
    );
    process.exitCode = 1;
    clearInterval(clean);
    await pool?.end();
  });
  server.listen(config.PORT, () => console.info(JSON.stringify({ event: 'ready', port: config.PORT })));
  function shutdown() {
    clearInterval(clean);
    server.close(async () => {
      await app.transact(() => {});
      await pool?.end();
    });
    for (const res of subscriptions.keys()) res.end();
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 15000).unref();
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
