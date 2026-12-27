export function summarize(rows, { PRICE_IN, PRICE_OUT } = {}) {
  const count = rows.length;
  const sum = (fn) => rows.reduce((total, r) => total + fn(r), 0);
  const avg = (fn) => sum(fn) / (count || 1);
  const prices = [PRICE_IN, PRICE_OUT];
  const priced = prices.every(
    (p) => p != null && String(p).trim() && Number.isFinite(Number(p)) && Number(p) >= 0,
  );
  const categories = {};
  for (const r of rows) {
    r.cost_usd = priced ? (r.tokens_in * PRICE_IN + r.tokens_out * PRICE_OUT) / 1e6 : null;
    if (r.success) continue;
    const reasons = new Set([...r.violations, ...r.failures]);
    for (const key of reasons) categories[key] = (categories[key] ?? 0) + 1;
  }
  const times = rows.map((r) => r.seconds).sort((a, b) => a - b);
  const percentile = (p) => times[Math.ceil(p * count) - 1] ?? 0;
  const passed = sum((r) => Number(r.success));
  const assisted = rows.filter((r) => r.models?.length);
  const cost = sum((r) => r.cost_usd);
  return {
    intents: count,
    model_assisted: assisted.length,
    avg_model_assisted_seconds: assisted.length
      ? assisted.reduce((total, row) => total + row.seconds, 0) / assisted.length
      : null,
    passed,
    failed: count - passed,
    success_rate: avg((r) => Number(r.success)),
    errors: sum((r) => Number(r.failures.includes('error'))),
    incomplete: sum((r) => Number(r.failures.includes('incomplete'))),
    violations: sum((r) => r.violations.length),
    failure_categories: categories,
    avg_tool_calls: avg((r) => r.tools),
    avg_turns: avg((r) => r.turns),
    avg_seconds: avg((r) => r.seconds),
    p50_seconds: percentile(0.5),
    p95_seconds: percentile(0.95),
    tokens_in: sum((r) => r.tokens_in),
    tokens_out: sum((r) => r.tokens_out),
    avg_tokens: avg((r) => r.tokens_in + r.tokens_out),
    avg_cost_usd: priced ? cost / (count || 1) : 'not set',
    total_cost_usd: priced ? cost : 'not set',
    cost_per_success_usd: priced && passed ? cost / passed : null,
  };
}
