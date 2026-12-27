// Keeps the in-memory state and the Postgres tables in step. Only changed records are written.
import fs from 'node:fs';
import pg from 'pg';

const insert = (q, table, row) => {
  const keys = Object.keys(row);
  const update = keys.map((k) => `${k}=excluded.${k}`).join();
  const key =
    {
      tokens: 'hash',
      carts: 'user_id',
      cart_items: 'user_id,position',
      order_items: 'order_id,position',
    }[table] ?? 'id';
  return q.query(
    `insert into ${table} (${keys}) values (${keys.map((_, i) => `$${i + 1}`)}) on conflict (${key}) do update set ${update}`,
    Object.values(row),
  );
};
const writers = {
  users: (q, id, u) => insert(q, 'users', u),
  tokens: (q, hash, user_id) => insert(q, 'tokens', { hash, user_id }),
  carts: async (q, user_id, c) => {
    await insert(q, 'carts', { user_id, restaurant_id: c.rid, excl: c.excl });
    await q.query('delete from cart_items where user_id=$1', [user_id]);
    for (const [position, i] of c.items.entries())
      await insert(q, 'cart_items', { user_id, position, dish_id: i.d, quantity: i.q });
  },
  confirms: (q, id, c) =>
    insert(q, 'confirmations', {
      id,
      user_id: c.user,
      cart_hash: c.hash,
      expires: c.expires,
      max_total: c.max_total ?? null,
    }),
  orders: async (q, id, o) => {
    await insert(q, 'orders', {
      id,
      user_id: o.user,
      restaurant_id: o.restaurant_id,
      total: o.total,
      eta_min: o.eta_min,
      placed: o.placed,
      cancelled: o.cancelled ?? null,
    });
    for (const [position, i] of o.items.entries())
      await insert(q, 'order_items', { order_id: id, position, ...i });
  },
};
const removals = {
  tokens: 'delete from tokens where hash=$1',
  carts: 'delete from carts where user_id=$1',
  confirms: 'delete from confirmations where id=$1',
};

async function load(pool) {
  const rows = async (t) => (await pool.query(`select * from ${t}`)).rows;
  const state = { users: {}, tokens: {}, carts: {}, confirms: {}, orders: {} };
  for (const u of await rows('users'))
    state.users[u.id] = Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null));
  for (const t of await rows('tokens')) state.tokens[t.hash] = t.user_id;
  for (const c of await rows('carts'))
    state.carts[c.user_id] = { rid: c.restaurant_id, items: [], excl: c.excl };
  for (const i of await rows('cart_items order by position'))
    state.carts[i.user_id].items.push({ d: i.dish_id, q: i.quantity });
  for (const c of await rows('confirmations'))
    state.confirms[c.id] = {
      user: c.user_id,
      hash: c.cart_hash,
      expires: Number(c.expires),
      max_total: c.max_total ?? undefined,
    };
  for (const o of await rows('orders'))
    state.orders[o.id] = {
      id: o.id,
      user: o.user_id,
      restaurant_id: o.restaurant_id,
      items: [],
      total: o.total,
      eta_min: o.eta_min,
      placed: Number(o.placed),
      cancelled: o.cancelled ? Number(o.cancelled) : undefined,
    };
  for (const { order_id, position, ...item } of await rows('order_items order by position'))
    state.orders[order_id].items[position] = item;
  return state;
}

export async function connect(url, app) {
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  pool.on('error', (e) => console.error('Postgres connection error', e.code));
  try {
    await pool.query(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    const state = await load(pool);
    app.setStore(state, async (changes) => {
      const q = await pool.connect();
      try {
        await q.query('begin');
        for (const [kind, id, row] of changes) {
          if (row === undefined) await q.query(removals[kind], [id]);
          else await writers[kind](q, id, row);
        }
        await q.query('commit');
      } catch (e) {
        await q.query('rollback');
        throw e;
      } finally {
        q.release();
      }
    });
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}
