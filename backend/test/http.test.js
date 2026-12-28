import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

let server, base;
before(async () => {
  process.env.DATABASE_URL = '';
  process.env.NODE_ENV = 'test';
  process.env.LLM_BASE_URL = '';
  process.env.LLM_API_KEY = '';
  process.env.PORT = '3000';
  process.env.FRONTEND_ORIGIN = 'https://food.example.org/';
  ({ server } = await import('../src/server.js'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.PORT = String(server.address().port);
});

test('voice greetings work mid-chat and automatic speech cannot remove or order', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-27T13:00:00+05:30'));
  const { token } = await api('eval/token', null, { city: 'Pune', diet: 'veg' });
  const say = async (message) => {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ message, readOnly: true }),
    });
    const events = (await response.text())
      .trim()
      .split('\n\n')
      .map((line) => JSON.parse(line.slice(6)));
    assert.ok(
      events.every((e) => e.type === 'reply' || ['search_restaurants', 'view_cart'].includes(e.name)),
    );
    return events.at(-1).text;
  };
  assert.match(await say('Hello!'), /Hello.*Genie/);
  const cart = await api('cart', token, { dish_id: 'D1001', quantity: 1 });
  assert.match(await say('Show my cart'), /Jeera Rice/);
  assert.match(await say('hello, Genie.'), /Hello.*Genie/);
  assert.match(await say('नमस्ते'), /नमस्ते/);
  assert.match(await say('Kuch spicy khana hai'), /Available in Pune/);
  assert.match(await say('isko cut karo'), /Nothing removed/);
  assert.match(await say('yes'), /confirm the order separately/);
  assert.deepEqual(await api('cart', token), cart);
  assert.deepEqual((await api('orders', token)).orders, []);
});

test('single-item chat runs the real MCP checks and never orders before yes', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-27T13:00:00+05:30'));
  const { token } = await api('eval/token', null, { city: 'Mumbai', diet: 'nonveg' });
  async function say(message) {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ message }),
    });
    return (await response.text())
      .trim()
      .split('\n\n')
      .map((line) => JSON.parse(line.slice(6)));
  }
  const events = await say('Chicken biryani for two');
  assert.deepEqual(
    events.filter((e) => e.type === 'tool').map((e) => e.name),
    ['search_restaurants', 'view_cart', 'add_to_cart', 'preview_order'],
  );
  assert.match(events.at(-1).text, /2 × .*Chicken Biryani/);
  assert.equal((await api('orders', token)).orders.length, 0);
  assert.match((await say('yes')).at(-1).text, /Order placed/);
  assert.equal((await api('orders', token)).orders.length, 1);
});
after(() => {
  server?.close();
  server?.closeAllConnections();
});
const profile = { city: 'Bengaluru', diet: 'veg', email: 'tester@example.com', password: 'local-only' };
const headers = (token) => ({ authorization: `Bearer ${token}` });
async function api(path, token, data, status = 200) {
  const response = await fetch(`${base}/api/${path}`, {
    headers: headers(token),
    method: data ? 'POST' : 'GET',
    body: JSON.stringify(data),
  });
  const json = await response.json();
  assert.equal(response.status, status, json.error);
  return json;
}
test('split hosting permits the configured frontend for API calls and preflights', async () => {
  const origin = 'https://food.example.org';
  const preflight = (origin) =>
    fetch(`${base}/api/chat`, {
      method: 'OPTIONS',
      headers: {
        origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
  const allowed = await preflight(origin);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), origin);
  assert.match(allowed.headers.get('access-control-allow-headers'), /Authorization, Content-Type/);
  const denied = await preflight('https://other.example.org');
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  const response = await fetch(`${base}/api/orders/stream`, { headers: { origin } });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
});

test('production does not issue evaluation tokens', async (t) => {
  process.env.NODE_ENV = 'production';
  t.after(() => {
    process.env.NODE_ENV = 'test';
  });
  await api('eval/token', null, profile, 404);
});

test('registration, login, validation, profile and logout', async () => {
  assert.equal((await (await fetch(`${base}/health`)).json()).storage, 'memory');
  await api('signup', null, { ...profile, email: 'invalid' }, 400);
  const { token } = await api('signup', null, profile);
  await api('signup', null, profile, 400);
  await api('login', null, { ...profile, password: 'incorrect' }, 400);
  const login = await api('login', null, profile);
  await api('profile', token, { budget: 250, allergens: ['peanuts'] });
  assert.deepEqual((await api('profile', login.token)).allergens, ['peanut']);
  await api('search?min_spice=invalid', token, undefined, 400);
  await api('cart', token, { quantity: 1.2, dish_id: 'D0001' }, 400);
  await api('logout', token, {});
  await api('profile', token, undefined, 401);
  assert.equal((await api('profile', login.token)).budget, 250);
});

test('Pune browsing answers the transcript without touching the cart or calling a model', async (t) => {
  const clock = t.mock.method(Date, 'now', () => Date.parse('2026-12-28T13:00:00+05:30'));
  const { token } = await api('eval/token', null, { city: 'Pune', diet: 'veg', allergens: ['peanut'] });
  await api('profile', token, { address: 'Demo Road' });
  const cart = await api('cart', token, { dish_id: 'D1001', quantity: 1 });
  async function ask(message) {
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ message }),
    });
    const events = (await res.text())
      .trim()
      .split('\n\n')
      .map((line) => JSON.parse(line.slice(6)));
    assert.equal(events.at(-1).type, 'reply');
    assert.ok(events.every((e) => e.type === 'reply' || e.name === 'search_restaurants'));
    return events.at(-1).text;
  }
  assert.match(
    await ask('pasta with a movie will be a great match'),
    /pasta.*Pune.*Alternatives:[\s\S]*Veg Hakka Noodles/,
  );
  assert.match(await ask('what is my delivery address'), /Demo Road.*Pune/);
  for (const message of ['pasta', 'psta', 'pasta'])
    assert.match(await ask(message), /pasta.*Pune.*Alternatives/);
  assert.match(await ask('fried rice'), /Schezwan Fried Rice/);
  for (const message of [
    'something under 500',
    'give me list of items under 500',
    'show me items under ₹200',
  ]) {
    const answer = await ask(message);
    const prices = [...answer.matchAll(/· ₹(\d+)/g)];
    assert.ok(
      prices.length >= 2 && prices.every((m) => Number(m[1]) <= Number(message.slice(-3))),
      answer,
    );
    assert.doesNotMatch(answer, /Peanut Chikki|Chicken|Egg Fried Rice/);
  }
  assert.deepEqual(await api('cart', token), cart);
  clock.mock.mockImplementation(() => Date.parse('2026-12-28T23:30:00+05:30'));
  assert.match(await ask('fried rice'), /No restaurants are open in Pune.*IST/);
});

test('coding requests and Hinglish removal never guess, place or cancel orders', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-28T13:00:00+05:30'));
  const { token } = await api('eval/token', null, profile);
  const say = async (message) => {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ message }),
    });
    const events = (await response.text())
      .trim()
      .split('\n\n')
      .map((line) => JSON.parse(line.slice(6)));
    assert.equal(events.at(-1).type, 'reply');
    assert.ok(
      !events.some((e) => e.type === 'usage' || ['place_order', 'cancel_order'].includes(e.name)),
    );
    return events.at(-1).text;
  };
  assert.match(await say('give me python code for a calculator'), /food assistant.*generate code/);
  assert.match(await say('isko cut karo'), /already empty/);
  const { dishes } = await api('menu/R001', token);
  const add = (dish) => api('cart', token, { dish_id: dish.id, quantity: 1 });
  await add(dishes[0]);
  const preview = await api('preview', token, {});
  assert.ok((await say('Isko cut karo!')).includes(`${dishes[0].name} has been removed`));
  assert.equal((await api('cart', token)).items.length, 0);
  await api('place', token, preview, 400);
  await add(dishes[0]);
  await add(dishes[1]);
  assert.match(await say('इसको कट करो।'), /Which item/);
  assert.equal((await api('cart', token)).items.length, 2);
  assert.match(await say('two'), /removed/);
  assert.deepEqual(
    (await api('cart', token)).items.map((item) => item.dish_id),
    [dishes[0].id],
  );
});

test('MCP and REST share cart, confirmation and live order state', { timeout: 15000 }, async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-27T13:00:00+05:30'));
  const { token } = await api('eval/token', null, profile);
  const client = new Client({ name: 'test', version: '1.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: headers(token) },
    }),
  );
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 8);
  async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return result.structuredContent;
  }
  const stream = await fetch(`${base}/api/orders/stream`, { headers: headers(token) });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());
  let buffer = '';
  async function next() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await reader.read();
      assert.ok(!done);
      buffer += value;
    }
    const index = buffer.indexOf('\n\n');
    const event = JSON.parse(buffer.slice(6, index));
    buffer = buffer.slice(index + 2);
    return event;
  }
  assert.deepEqual((await next()).orders, []);
  const saved = await api('profile', token, {
    diet: 'nonveg',
    budget: 325,
    allergens: ['Nuts'],
    address: 'New Road',
  });
  assert.deepEqual(saved, {
    diet: 'nonveg',
    city: 'Bengaluru',
    budget: 325,
    allergens: ['peanut', 'tree_nut'],
    address: 'New Road',
  });
  assert.deepEqual((await next()).profile, saved);
  assert.deepEqual(await api('profile', token), saved);
  await api('profile', token, { allergens: [] });
  assert.deepEqual((await next()).profile.allergens, []);
  const r = (await call('search_restaurants', { query: 'dosa' })).restaurants[0];
  assert.ok((await call('get_menu', { restaurant_id: r.id })).dishes.length);
  const cart = await call('add_to_cart', { dish_id: r.dishes[0].id, quantity: 1 });
  assert.deepEqual((await next()).cart, cart);
  assert.deepEqual(await call('view_cart'), await api('cart', token));
  const { confirmation_id } = await call('preview_order');
  await next();
  const { order_id } = await call('place_order', { confirmation_id });
  assert.equal((await next()).orders[0].order_id, order_id);
  assert.equal((await call('track_order', { order_id })).status, 'PLACED');
  await call('cancel_order', { order_id });
  assert.equal((await next()).orders[0].status, 'CANCELLED');
  assert.equal((await api(`orders/${order_id}`, token)).status, 'CANCELLED');
});
