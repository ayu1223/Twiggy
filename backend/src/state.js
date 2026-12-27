export let db = { users: {}, tokens: {}, carts: {}, confirms: {}, orders: {} };
let write,
  pending,
  queue = Promise.resolve();
export function setStore(state, save) {
  db = state;
  write = save;
}
function publish([table, key, row]) {
  if (row === undefined) delete db[table][key];
  else db[table][key] = row;
}
export function change(table, key, row) {
  const entry = [table, key, row];
  if (pending) pending.push(entry);
  else if (!write) publish(entry);
  else throw new Error('Persistent changes require a transaction');
}
// Commands are synchronous. Reads continue to see committed rows while Postgres writes.
export function transact(command) {
  const result = queue.then(async () => {
    const changes = [];
    pending = changes;
    let value;
    try {
      value = command();
      if (value?.then) throw new TypeError('Async command');
    } finally {
      pending = undefined;
    }
    if (changes.length && write) await write(changes);
    changes.forEach(publish);
    return value;
  });
  queue = result.catch(() => {});
  return result;
}
