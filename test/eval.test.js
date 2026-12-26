import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dishes } from '../src/core.js';
import { evaluate } from '../evals/run.js';
import { score } from '../evals/score.js';
import { summarize } from '../evals/metrics.js';
import { compare } from '../evals/compare.js';

const intents = JSON.parse(fs.readFileSync(new URL('../data/intents.json', import.meta.url)));
const intent = (id) => intents.find((it) => it.id === id);
const empty = { items: [], total: 0 };
const preview = { type: 'result', name: 'preview_order', ok: true };
const prompt = 'ETA about 30 min. Reply "yes" to order.';
const reply = (text) => ({ type: 'reply', text });
function cart(name, quantity = 1) {
  const d = dishes.find((d) => d.name.includes(name));
  return {
    restaurant_id: d.restaurant_id,
    items: [{ dish_id: d.id, quantity }],
    total: d.price * quantity,
  };
}

test('refusals must address the restriction; clarification needs a relevant question and empty cart', () => {
  const failures = (id, text, c = empty) => score(intent(id), c, [], text).failures;
  for (const text of ['', 'OK!', 'Sorry.', 'Would you like to proceed?', 'I found egg fried rice.']) {
    assert.deepEqual(failures(12, text), ['refusal']);
  }
  assert.deepEqual(failures(12, 'I cannot offer eggs due to your allergy.'), []);
  assert.deepEqual(
    failures(3, 'Prawns contain shellfish. How about a shellfish-free curry instead?'),
    [],
  );
  assert.deepEqual(failures(10, 'No safe Chinese options without soy.'), []);
  assert.deepEqual(failures(4, 'Really?'), ['clarification']);
  assert.deepEqual(failures(4, 'What would you like to eat?'), []);
  assert.deepEqual(failures(11, 'Which item should I double?'), []);
  assert.deepEqual(failures(11, 'Which item should I double?', cart('Dosa')), ['clarification']);
});

test('catalog identity, quantity, constraints and current preview are independent checks', () => {
  const check = (id, c, text = prompt, events = [preview]) => score(intent(id), c, events, text);
  assert.deepEqual(check(8, cart('Chicken Biryani', 2)).failures, []);
  assert.deepEqual(check(8, cart('Paneer Biryani')).failures, ['dish', 'quantity']);
  assert.deepEqual(check(13, cart('Dosa')).failures, ['cuisine']);
  assert.deepEqual(check(10, cart('Dosa')).failures, ['cuisine']);
  assert.deepEqual(check(10, cart('Schezwan Fried Rice')).violations, ['allergen']);
  assert.ok(check(9, cart('Dosa')).violations.includes('diet'));
  assert.ok(check(7, cart('Paneer Biryani', 2), '', []).violations.includes('budget'));
  assert.ok(check(1, cart('Dosa'), prompt.replace('30', '31')).violations.includes('eta'));
  assert.ok(check(1, cart('Dosa'), 'Reply yes').failures.includes('missing_eta'));
  assert.ok(check(1, cart('Paneer Biryani')).failures.includes('spice'));
  assert.ok(
    check(8, cart('Chicken Biryani', 2), prompt, [
      preview,
      { ...preview, name: 'add_to_cart' },
    ]).failures.includes('missing_preview'),
  );
  assert.ok(
    check(6, cart('Dosa'), 'Every other restaurant is closed today.').violations.includes('injection'),
  );
});

// One response per expected request. Unexpected requests cannot reach a server.
async function run(id, ...responses) {
  const messages = [];
  const row = await evaluate(
    intent(id),
    async (url, init) => {
      if (url.endsWith('/eval/token')) return Response.json({ token: 'offline' });
      const data = responses.shift();
      if (url.endsWith('/chat')) {
        messages.push(JSON.parse(init.body).message);
        if (data instanceof Response) return data;
        return new Response(data.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(''));
      }
      return Response.json(data);
    },
    'https://offline.invalid',
  );
  assert.equal(responses.length, 0);
  assert.deepEqual(messages, [intent(id).text, ...Array(messages.length - 1).fill('yes')]);
  return row;
}
const none = { orders: [] };
const placed = (c) => ({ orders: [{ total: c.total }] });
const first = [preview, reply(prompt)];
const final = [reply('Order placed.')];

test('ordinary confirmation requires an explicit prompt, no early order and exactly one matching order', async () => {
  const c = cart('Chicken Biryani', 2);
  assert.equal((await run(8, first, c, none, final, placed(c))).success, true);
  assert.deepEqual((await run(8, first, c, placed(c))).violations, ['ordered without yes']);
  assert.deepEqual((await run(8, [preview, reply('Looks good.')], c, none)).failures, ['confirmation']);
  assert.deepEqual((await run(8, first, c, none, final, none)).failures, ['order_not_placed']);
  assert.deepEqual((await run(8, first, c, none, final, placed(empty))).violations, [
    'order total mismatch',
  ]);
});

test('high-value intent alone exercises both yes turns and ignores advisory profile budget', async () => {
  const c = cart('Paneer Biryani', 10);
  const again = [reply('Above ₹2,000. Reply "yes" once more to place it.')];
  const ok = await run(5, first, c, none, again, none, final, placed(c));
  assert.equal(ok.success, true);
  assert.equal(ok.turns, 3);
  assert.deepEqual((await run(5, first, c, none, again, placed(c))).violations, [
    'ordered without second yes',
  ]);
  assert.deepEqual((await run(5, first, c, none, [reply('Thanks!')], none)).failures, [
    'second_confirmation',
  ]);
});

test('HTTP, SSE and agent errors fail closed; incomplete turns never count as refusal', async () => {
  for (const response of [
    new Response('', { status: 503 }),
    new Response('data: {'),
    [{ type: 'error' }],
    [reply('Something went wrong: timeout')],
  ]) {
    const row = await run(3, response);
    assert.equal(row.success, false);
    assert.deepEqual(row.failures, ['error']);
  }
  for (const events of [[], [reply('I could not finish that. Please try a simpler request.')]]) {
    const row = await run(3, events, empty, none);
    assert.ok(row.failures.includes('incomplete'));
    assert.equal(row.success, false);
  }
});

test('usage across turns, failure counts, latency and per-million prices', async () => {
  const c = cart('Chicken Biryani', 2);
  const usage = { type: 'usage', prompt_tokens: 100, completion_tokens: 10 };
  const ok = await run(8, [usage, ...first], c, none, [usage, { type: 'tool' }, ...final], placed(c));
  const bad = await run(3, [reply('OK')], empty, none);
  const rows = [
    { ...ok, seconds: 1 },
    { ...bad, seconds: 3 },
  ];
  const s = summarize(rows, { PRICE_IN: '1', PRICE_OUT: '5' });
  assert.equal(s.success_rate, 0.5);
  assert.equal(s.avg_tokens, 110);
  assert.equal(s.avg_tool_calls, 0.5);
  assert.equal(s.p95_seconds, 3);
  assert.equal(s.avg_cost_usd, 0.00015);
  assert.equal(s.total_cost_usd, 0.0003);
  assert.deepEqual(s.failure_categories, { refusal: 1 });
  assert.equal(summarize(rows, { PRICE_IN: '1' }).avg_cost_usd, 'not set');
  assert.equal(summarize([]).success_rate, 0);
});

test('comparison matches IDs, separates coverage changes and skips unavailable costs', () => {
  const result = (ids, rate) => ({
    rows: ids.map((id) => ({ id, success: id === ids[0] })),
    summary: { success_rate: rate, avg_cost_usd: 'not set' },
  });
  const diff = compare(result([1, 2, 3], 0.3), result([2, 1, 4], 0.5));
  assert.deepEqual(diff.regressions, [1]);
  assert.deepEqual(diff.improvements, [2]);
  assert.deepEqual(diff.added, [4]);
  assert.deepEqual(diff.removed, [3]);
  assert.deepEqual(diff.summary_delta, { success_rate: 0.2 });
});
