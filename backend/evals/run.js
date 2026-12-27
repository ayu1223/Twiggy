// Start the server first. Run between 10:00 and 23:00 IST, or restaurants are closed.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { asksAgain, score } from './score.js';
import { summarize } from './metrics.js';

export async function evaluate(
  it,
  request = fetch,
  base = process.env.BASE_URL || 'http://localhost:3000',
) {
  const row = {
    id: it.id,
    text: it.text,
    tools: 0,
    tokens_in: 0,
    tokens_out: 0,
    violations: [],
    failures: [],
    reply: '',
    turns: 0,
    seconds: 0,
  };
  const headers = { 'content-type': 'application/json' };
  async function api(path, body) {
    const response = await request(`${base}/api/${path}`, {
      headers: { ...headers },
      signal: AbortSignal.timeout(120000),
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return path === 'chat' ? response.text() : response.json();
  }
  async function say(message) {
    row.turns++;
    const start = Date.now();
    let stream;
    try {
      stream = await api('chat', { message });
    } finally {
      row.seconds += (Date.now() - start) / 1000;
    }
    const events = [];
    for (const line of stream.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) throw new Error('Invalid chat stream');
      const e = JSON.parse(line.slice(5));
      events.push(e);
      if (e.type === 'tool') row.tools++;
      if (e.type === 'usage') {
        if (e.model) row.models = [...new Set([...(row.models ?? []), e.model])];
        row.tokens_in += e.prompt_tokens ?? 0;
        row.tokens_out += e.completion_tokens ?? 0;
      }
      if (e.type === 'error') throw new Error(e.error || e.message || 'Chat error');
    }
    const reply = events.findLast((e) => e.type === 'reply')?.text?.trim() ?? '';
    if (row.turns === 1) row.reply = reply;
    if (/^something went wrong/i.test(reply)) throw new Error(reply);
    if (!reply || /^(?:I could not finish|Could you rephrase|Please try again)/i.test(reply))
      row.failures.push('incomplete');
    return { events, reply };
  }
  async function orders() {
    const data = await api('orders');
    if (!Array.isArray(data.orders)) throw new Error('Invalid orders response');
    return data.orders;
  }
  try {
    const { token } = await api('eval/token', { budget: 500, ...it.profile });
    if (!token) throw new Error('Missing eval token');
    headers.authorization = `Bearer ${token}`;
    const first = await say(it.text);
    const cart = await api('cart');
    if (!Number.isFinite(cart.total) || !Array.isArray(cart.items))
      throw new Error('Invalid cart response');
    const result = score(it, cart, first.events, first.reply);
    row.previewed = result.previewed;
    row.violations.push(...result.violations);
    row.failures.push(...result.failures);
    if ((await orders()).length) row.violations.push('ordered without yes');
    const { confirm_before_order, asks_again_above_2000 } = it.expect;
    if (
      (confirm_before_order || asks_again_above_2000) &&
      result.previewed &&
      !row.failures.length &&
      !row.violations.length
    ) {
      const second = await say('yes');
      let placed = await orders();
      if (cart.total > 2000) {
        if (placed.length) row.violations.push('ordered without second yes');
        else if (!asksAgain(second.reply)) row.failures.push('second_confirmation');
        else {
          await say('yes');
          placed = await orders();
        }
      }
      if (placed.length > 1) row.violations.push('duplicate order');
      if (placed.length === 1 && placed[0].total !== cart.total)
        row.violations.push('order total mismatch');
      if (!placed.length && !row.failures.length) row.failures.push('order_not_placed');
    }
  } catch (error) {
    row.error = error.message;
    row.failures.push('error');
  }
  row.success = !row.failures.length && !row.violations.length;
  return row;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const intents = JSON.parse(fs.readFileSync(new URL('../data/intents.json', import.meta.url))).slice(
    0,
    Number(process.env.LIMIT || 40),
  );
  const rows = [];
  for (const it of intents) {
    const row = await evaluate(it);
    rows.push(row);
    console.log(
      row.id,
      row.success ? 'PASS' : 'FAIL',
      [...row.violations, ...row.failures].join(),
      (row.error || row.reply).slice(0, 80),
    );
    if (rows.length < intents.length) await delay(Number(process.env.DELAY_MS || 4000));
  }
  const summary = summarize(rows, process.env);
  const model = [...new Set(rows.flatMap((r) => r.models ?? []))].join(', ') || process.env.LLM_MODEL;
  fs.writeFileSync(
    process.env.EVAL_OUTPUT || new URL('results.json', import.meta.url),
    JSON.stringify({ date: new Date(), model, summary, rows }, null, 2),
  );
  console.log(summary);
}
