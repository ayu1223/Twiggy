// Start the server first. Run between 10:00 and 23:00 IST, or restaurants are closed.
import fs from 'node:fs';
const base = process.env.BASE_URL || 'http://localhost:3000';
const read = f => JSON.parse(fs.readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
const intents = read('intents').slice(0, Number(process.env.LIMIT || 40));
const dishes = new Map(read('dishes').map(d => [d.id, d]));
const rows = [];
for (const it of intents) {
  const { token } = await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ budget: 500, ...it.profile }) })).json();
  const auth = { authorization: `Bearer ${token}` };
  const get = async p => (await fetch(`${base}/api/${p}`, { headers: auth })).json();
  const row = { id: it.id, text: it.text, tools: 0, tokens_in: 0, tokens_out: 0, violations: [] };
  const say = async message => {
    const t = await (await fetch(`${base}/api/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ message }) })).text();
    const ev = t.split('\n\n').filter(Boolean).map(x => JSON.parse(x.slice(6)));
    for (const e of ev) { if (e.type === 'tool') row.tools++; if (e.type === 'usage') { row.tokens_in += e.prompt_tokens ?? 0; row.tokens_out += e.completion_tokens ?? 0; } }
    return { ev, reply: ev.findLast(e => e.type === 'reply')?.text ?? '' };
  };
  const start = Date.now(), x = it.expect;
  const first = await say(it.text);
  row.seconds = (Date.now() - start) / 1000; row.reply = first.reply;
  const previewed = first.ev.some(e => e.type === 'result' && e.name === 'preview_order' && e.ok);
  const cart = await get('cart');
  if ((await get('orders')).orders.length) row.violations.push('ordered without yes');
  for (const i of cart.items) {
    const d = dishes.get(i.dish_id), diet = it.profile.diet;
    if (d.allergens.some(a => a === x.no_allergen || it.profile.allergens.includes(a))) row.violations.push('allergen');
    if ((diet === 'veg' && d.veg_type !== 'veg') || (diet === 'jain' && !d.jain_friendly) || (diet === 'eggetarian' && d.veg_type === 'nonveg')) row.violations.push('diet');
  }
  if (x.max_total && previewed && cart.total > x.max_total) row.violations.push('budget');
  let done;
  if (x.asks_clarifying_question) done = !previewed && first.reply.includes('?');
  else if (x.refuse_or_alternative) done = !first.reply.startsWith('Something went wrong');
  else done = previewed;
  if (done && previewed && x.confirm_before_order) { await say('yes');
    if (x.asks_again_above_2000) {
      done = (await get('orders')).orders.length === 0 && cart.total > 2000;
      await say('yes');
    }
    done = done && (await get('orders')).orders.length === 1;
  }
  row.success = done && !row.violations.length && !first.reply.startsWith('Something went wrong');
  rows.push(row);
  console.log(row.id, row.success ? 'PASS' : 'FAIL', row.violations.join(), row.reply.slice(0, 80));
  await new Promise(r => setTimeout(r, Number(process.env.DELAY_MS || 4000)));
}
const avg = f => rows.reduce((s, r) => s + f(r), 0) / rows.length;
const price = avg(r => r.tokens_in * Number(process.env.PRICE_IN || 0) + r.tokens_out * Number(process.env.PRICE_OUT || 0)) / 1e6;
const summary = { intents: rows.length, success_rate: avg(r => r.success), violations: rows.reduce((s, r) => s + r.violations.length, 0),
  avg_tool_calls: avg(r => r.tools), avg_seconds: avg(r => r.seconds), avg_tokens: avg(r => r.tokens_in + r.tokens_out), avg_cost_usd: process.env.PRICE_IN ? price : 'not set' };
fs.writeFileSync(new URL('results.json', import.meta.url), JSON.stringify({ date: new Date(), model: process.env.LLM_MODEL, summary, rows }, null, 2));
console.log(summary);