import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function compare(before, after) {
  const old = new Map(before.rows.map((r) => [r.id, r.success]));
  const current = new Map(after.rows.map((r) => [r.id, r.success]));
  const shared = [...current.keys()].filter((id) => old.has(id));
  const delta = {};
  for (const [key, value] of Object.entries(after.summary)) {
    if (Number.isFinite(value) && Number.isFinite(before.summary[key]))
      delta[key] = value - before.summary[key];
  }
  return {
    before: before.model,
    after: after.model,
    summary_delta: delta,
    matched: shared.length,
    regressions: shared.filter((id) => old.get(id) && !current.get(id)),
    improvements: shared.filter((id) => !old.get(id) && current.get(id)),
    added: [...current.keys()].filter((id) => !old.has(id)),
    removed: [...old.keys()].filter((id) => !current.has(id)),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [baseline, candidate = new URL('results.json', import.meta.url)] = process.argv.slice(2);
  if (!baseline) throw new Error('Usage: node evals/compare.js baseline.json [candidate.json]');
  const read = (file) => JSON.parse(fs.readFileSync(file));
  console.log(JSON.stringify(compare(read(baseline), read(candidate)), null, 2));
}
