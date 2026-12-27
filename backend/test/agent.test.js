import assert from 'node:assert/strict';
import { test, beforeEach, afterEach } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { chat, clearSession, constraints } from '../src/agent.js';
import { simpleRequest } from '../src/agent/request.js';

const user = { id: 'offline', budget: 100 };
test('catalog requests preserve limits and defer ambiguous or multi-item instructions', () => {
  function parse(message) {
    const state = { excl: new Set() };
    constraints(message, state);
    return simpleRequest(message, { diet: 'jain' }, state);
  }
  assert.equal(parse('get me a light Jain lunch').filters.cuisine, 'Healthy');
  assert.deepEqual(parse('two masala dosas under 600 within 35 minutes, no peanuts'), {
    quantity: 2,
    filters: { query: 'masala dosa', max_price: 300, max_eta_min: 35, exclude_allergens: ['peanut'] },
  });
  for (const unclear of [
    'Masala dosa?',
    'Do not order masala dosa',
    'two masala dosas and tea',
    'masala dosa without onions',
    '0 masala dosas',
    '21 masala dosas',
  ])
    assert.equal(parse(unclear), undefined);
});
const preview = {
  confirmation_id: 'p',
  total: 250,
  eta_min: 25,
  items: [{ name: 'Rice', price: 250, quantity: 1 }],
  warnings: [],
};
const response = (message) =>
  Response.json({ choices: [{ message: { role: 'assistant', ...message } }] });
const text = (content) => response({ content });
const tools = (...names) =>
  response({
    tool_calls: names.map((name, i) => ({
      id: `t${i}`,
      type: 'function',
      function: { name, arguments: '{}' },
    })),
  });
const turn = (message, emit = (event) => events.push(event)) => chat(user, 'test', message, emit);
const sse = (...frames) =>
  new Response(
    new ReadableStream({
      async start(controller) {
        for (const frame of frames) {
          if (typeof frame === 'function') {
            await frame();
            continue;
          }
          const data = JSON.stringify({ choices: [{ delta: frame }] });
          const bytes = new TextEncoder().encode(`data: ${data}\r\n\r\n`);
          controller.enqueue(bytes.slice(0, 12));
          controller.enqueue(bytes.slice(12));
        }
        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );

let requests, calls, events, queue, current, env;
beforeEach((t) => {
  env = process.env;
  process.env = { ...env, LLM_MODEL: 'main', LLM_FALLBACK_MODEL: 'backup', LLM_API_KEY: 'fake' };
  requests = [];
  calls = [];
  events = [];
  queue = [];
  current = preview;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body));
    return queue.shift();
  });
  t.mock.method(Client.prototype, 'connect', async () => {});
  t.mock.method(Client.prototype, 'close', async () => {});
  t.mock.method(Client.prototype, 'listTools', async () => ({
    tools: ['search_restaurants', 'add_to_cart', 'preview_order', 'place_order'].map((name) => ({
      name,
      inputSchema: {},
    })),
  }));
  t.mock.method(Client.prototype, 'callTool', async (call) => {
    calls.push(call);
    return {
      content: [{ text: 'ok' }],
      structuredContent: call.name === 'place_order' ? { order_id: 'abc', eta_min: 25 } : current,
    };
  });
});
afterEach(() => {
  clearSession(user.id);
  process.env = env;
});

test('a movie-night craving searches without editing the cart, then allows an explicit selection', async () => {
  const search = response({
    tool_calls: [
      {
        id: 's',
        type: 'function',
        function: { name: 'search_restaurants', arguments: JSON.stringify({ query: 'chicken' }) },
      },
    ],
  });
  const recommendation = 'Chicken Kathi Roll is easy to eat during the movie. Which would you prefer?';
  queue.push(search, tools('add_to_cart', 'preview_order'), text(recommendation));
  await turn('i think something of chicken would be great match with a movie');
  for (const request of requests)
    assert.deepEqual(
      request.tools.map((tool) => tool.function.name),
      ['search_restaurants'],
    );
  assert.deepEqual(
    calls.map((call) => call.name),
    ['search_restaurants'],
  );
  assert.equal(calls[0].arguments.query, 'chicken');
  assert.equal(events.at(-1).text, recommendation);
  queue.push(tools('search_restaurants', 'add_to_cart', 'preview_order'));
  await turn('add the first one');
  assert.equal(requests.at(-1).messages.at(-2).content, recommendation);
  assert.deepEqual(
    calls.map((call) => call.name),
    ['search_restaurants', 'search_restaurants', 'add_to_cart', 'preview_order'],
  );
  assert.match(events.at(-1).text, /Reply "yes"/);
});

test('suggestions keep spoken limits and cannot be confirmed like a preview', async () => {
  queue.push(tools('search_restaurants'), text('Which snack would you prefer?'));
  await turn('Suggest snacks for a game night under 300, no peanuts, within 30 minutes');
  assert.deepEqual(calls[0].arguments, {
    exclude_allergens: ['peanut'],
    max_price: 300,
    max_eta_min: 30,
  });
  await turn('yes');
  assert.match(events.at(-1).text, /no current order preview/);
  assert.equal(calls.length, 1);
});

test(
  'streams before the next provider chunk, then emits the full reply',
  { timeout: 2000 },
  async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    queue.push(sse({ content: 'What would' }, () => gate, { content: ' you like to eat?' }));
    await turn('Help me decide', (event) => {
      events.push(event);
      if (event.type === 'delta') release();
    });
    assert.equal(requests[0].stream, true);
    assert.deepEqual(
      events.filter((e) => e.type === 'delta').map((e) => e.text),
      ['What would', ' you like to eat?'],
    );
    assert.deepEqual(events.at(-1), { type: 'reply', text: 'What would you like to eat?' });
  },
);

test('split unverified confirmations and invented place_order calls cannot authorize payment', async () => {
  queue.push(tools('place_order'), sse({ content: 'Order con' }, { content: 'firmed! Reply yes' }));
  await turn('rice');
  assert.equal(
    requests[0].tools.some((t) => t.function.name === 'place_order'),
    false,
  );
  assert.equal(
    events.some((e) => e.type === 'delta' || /confirmed/.test(e.text)),
    false,
  );
  await turn('yes');
  assert.equal(calls.length, 0);
  assert.equal(requests.length, 2);
});

test('fragmented tool calls, direct preview, and explicit confirmation', async () => {
  queue.push(
    sse(
      { tool_calls: [{ index: 0, id: 'p1', function: { name: 'preview_', arguments: '{' } }] },
      { tool_calls: [{ index: 0, function: { name: 'order', arguments: '}' } }] },
    ),
  );
  await turn('rice');
  assert.match(events.at(-1).text, /Rice.*\nTotal ₹250.*25 min/);
  await turn('हाँ');
  assert.deepEqual(calls.at(-1), {
    name: 'place_order',
    arguments: { confirmation_id: 'p', confirm_high_value: false },
  });
  assert.match(events.at(-1).text, /Id abc/);
  await turn('yes');
  assert.equal(calls.length, 2);
  assert.equal(requests.length, 1);
});

test('preserves provider tool metadata across streaming rounds', async () => {
  const extra_content = { google: { thought_signature: 'opaque-fixture' } };
  queue.push(
    sse({
      tool_calls: [
        { index: 0, id: 't0', extra_content, function: { name: 'search_restaurants', arguments: '{}' } },
      ],
    }),
    text('No match.'),
  );
  await turn('rice');
  assert.deepEqual(requests[1].messages.at(-2).tool_calls[0].extra_content, extra_content);
});

test('limits survive refinements and are checked even if the provider ignores them', async () => {
  queue.push(
    text('Which dish?'),
    tools('search_restaurants', 'add_to_cart', 'preview_order'),
    text('No match.'),
  );
  await turn('teekha, 200 ke andar, 20 min, peanut nahi');
  await turn('get two rice bowls');
  assert.equal(requests[1].messages.at(-2).content, 'Which dish?');
  assert.equal(calls[0].arguments.min_spice, 4);
  assert.equal(calls[0].arguments.max_eta_min, 20);
  assert.equal(calls[2].arguments.max_total, 200);
  for (const call of calls) assert.deepEqual(call.arguments.exclude_allergens, ['peanut']);
  await turn('yes');
  assert.equal(calls.length, 3);
});

test('profile edits retire stale previews and history but keep explicit chat limits', async () => {
  queue.push(tools('preview_order'), tools('search_restaurants'), text('A fresh suggestion.'));
  await turn('rice under 400 without peanuts');
  assert.match(events.at(-1).text, /Reply "yes"/);
  const updated = { ...user, diet: 'jain', budget: 300 };
  await chat(updated, 'test', 'yes', (event) => events.push(event));
  assert.match(events.at(-1).text, /no current order preview/);
  await chat(updated, 'test', 'suggest dinner', (event) => events.push(event));
  assert.match(requests[1].messages[0].content, /diet jain.*budget ₹300/);
  assert.ok(!requests[1].messages.some((m) => m.content?.includes('rice under 400')));
  assert.deepEqual(calls.at(-1).arguments, { max_price: 400, exclude_allergens: ['peanut'] });
});

test('Hindi, Hinglish and English price/time and allergy phrases', () => {
  const s = { excl: new Set() };
  constraints('मूंगफली नहीं, दूध के बिना, ३० मिनट में ५०० रुपये से कम', s);
  assert.deepEqual([...s.excl], ['peanut', 'dairy']);
  assert.equal(s.max, 500);
  assert.equal(s.eta, 30);
  constraints('budget ₹1,200, under 45 minutes, anda mat daalna', s);
  assert.equal(s.max, 1200);
  assert.equal(s.eta, 45);
  assert.ok(s.excl.has('egg'));
  constraints('within 15 min', s);
  assert.equal(s.max, 1200);
});

test('rejects late previews, unseen previews and previews followed by cart changes', async () => {
  queue.push(
    tools('preview_order'),
    text('Too late.'),
    tools('preview_order'),
    tools('preview_order', 'add_to_cart'),
    text('Changed.'),
  );
  await turn('rice within 10 minutes');
  await turn('yes');
  await assert.rejects(
    turn('rice within 30 minutes', async (e) => {
      if (e.type === 'reply') throw new Error('disconnected');
    }),
    /disconnected/,
  );
  await turn('yes');
  await turn('rice');
  await turn('yes');
  assert.ok(!calls.some((c) => c.name === 'place_order'));
  assert.equal(requests.length, 5);
});

test('high value requires two consecutive confirmations; logout invalidates both', async () => {
  current = { ...preview, total: 2400, high_value: true, asked: true };
  queue.push(tools('preview_order'), tools('preview_order'));
  await turn('rice');
  await turn('yes');
  assert.match(events.at(-1).text, /once more/);
  clearSession(user.id);
  await turn('yes');
  assert.equal(calls.length, 1);
  await turn('rice');
  await turn('yes');
  await turn('yes');
  assert.equal(calls.at(-1).arguments.confirm_high_value, true);
});

test('switches models immediately and keeps the successful fallback for tool followups', async () => {
  queue.push(new Response('', { status: 429 }), tools('search_restaurants'), text('No match.'));
  await turn('rice');
  assert.deepEqual(
    requests.map((r) => r.model),
    ['main', 'backup', 'backup'],
  );
  assert.equal(calls.length, 1);
});

test('retries malformed and unsupported streams as non-stream requests', async () => {
  queue.push(new Response('', { status: 400 }), Response.json({ choices: [] }), text('No match.'));
  await turn('rice');
  assert.deepEqual(
    requests.map((r) => r.stream),
    [true, true, undefined],
  );
  assert.equal(events.at(-1).text, 'No match.');
});

test('does not replay an interrupted visible stream on the fallback model', async () => {
  const frame = JSON.stringify({ choices: [{ delta: { content: 'What would' } }] });
  queue.push(new Response(`data: ${frame}\n\n`, { headers: { 'content-type': 'text/event-stream' } }));
  await assert.rejects(turn('suggest something'), /Interrupted/);
  assert.deepEqual(events, [{ type: 'delta', text: 'What would' }]);
  assert.equal(requests.length, 1);
});

test('bounds provider failures, hides provider bodies, and releases the turn', async () => {
  for (let i = 0; i < 4; i++) queue.push(new Response('private provider details', { status: 503 }));
  await assert.rejects(turn('rice'), {
    message: 'The food assistant is temporarily unavailable. Please try again.',
  });
  assert.equal(requests.length, 4);
  await turn('hello');
  await turn('yes');
  assert.equal(requests.length, 4);
  assert.equal(calls.length, 0);
});

test('rejects concurrent turns and aborts stale work on logout', async () => {
  let release;
  queue.push(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const first = turn('rice');
  await assert.rejects(turn('yes'), /in progress/);
  clearSession(user.id);
  release(tools('preview_order'));
  await assert.rejects(first, /abort/i);
  assert.equal(calls.length, 0);
});

test('bounds history and expires stale sessions', async (t) => {
  for (let i = 0; i < 9; i++) {
    queue.push(text('Which dish?'));
    await turn(`rice ${i}`);
  }
  assert.equal(requests.at(-1).messages.length, 14);
  queue.push(tools('preview_order'));
  await turn('rice');
  const later = Date.now() + 31 * 60_000;
  t.mock.method(Date, 'now', () => later);
  await turn('yes');
  assert.equal(calls.length, 1);
});
