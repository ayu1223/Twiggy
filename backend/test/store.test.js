import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import * as app from '../src/core.js';
import { connect } from '../src/store.js';

test('a rejected write is invisible and does not poison subsequent writes', async () => {
  const profile = { city: 'Pune', diet: 'veg' };
  let failed = true;
  app.setStore(app.db, async (changes) => {
    assert.equal(changes.length, 2);
    if (failed) throw Error('write failed');
  });
  const create = () => app.transact(() => app.issueToken(app.createUser(profile)));
  await assert.rejects(create(), /write failed/);
  assert.deepEqual(app.db.users, {});
  assert.deepEqual(app.db.tokens, {});
  failed = false;
  assert.equal(app.userFor(await create()).city, 'Pune');
});

test(
  'Postgres rollback, restart, order and logout persistence',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL);
    const schema = `genie_test_${process.pid}`;
    const admin = new pg.Client({ connectionString: url.href });
    await admin.connect();
    await admin.query(`create schema ${schema}`);
    let pool;
    t.after(async () => {
      await pool?.end();
      await admin.query(`drop schema ${schema} cascade`);
      await admin.end();
    });
    url.searchParams.set('options', `-c search_path=${schema}`);
    pool = await connect(url.href, app);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T13:00:00+05:30') });
    const token = await app.transact(() =>
      app.issueToken(app.createUser({ city: 'Bengaluru', diet: 'veg' })),
    );
    const user = () => app.userFor(token);
    const originalLat = user().lat;
    await app.transact(() => app.updateProfile(user(), { city: 'Pune' }));
    assert.notEqual(user().lat, originalLat);
    await app.transact(() => app.addToCart(user(), { dish_id: 'D1001', quantity: 1 }));
    const originalPreview = await app.transact(() => app.preview(user()));
    await assert.rejects(
      app.transact(() => app.updateProfile(user(), { city: 'Bengaluru' })),
      /clearing/,
    );
    assert.equal(user().city, 'Pune');
    assert.equal(app.viewCart(user()).items.length, 1);
    await app.transact(() => app.updateProfile(user(), { city: 'Bengaluru', clear_cart: true }));
    assert.equal(user().lat, originalLat);
    assert.equal(app.viewCart(user()).items.length, 0);
    assert.throws(() => app.place(user(), originalPreview), /Invalid confirmation/);
    await app.transact(() => app.addToCart(user(), { dish_id: 'D0001', quantity: 1 }));
    const p = await app.transact(() => app.preview(user()));
    const restart = async () => {
      await pool.end();
      pool = await connect(url.href, app);
    };
    await restart();
    await pool.query('alter table order_items add constraint simulate_failure check (quantity < 0)');
    const place = () => app.transact(() => app.place(user(), p));
    await assert.rejects(place(), /simulate_failure/);
    assert.equal(app.orders(user()).length, 0);
    assert.equal((await pool.query('select * from orders')).rowCount, 0);
    await pool.query('alter table order_items drop constraint simulate_failure');
    const placed = await place();
    const saved = await app.transact(() =>
      app.updateProfile(user(), {
        diet: 'jain',
        budget: 320,
        address: 'New Road',
        allergens: ['Nuts'],
      }),
    );
    await restart();
    assert.deepEqual(app.profile(user()), saved);
    assert.equal(app.orders(user())[0].order_id, placed.order_id);
    assert.equal(app.viewCart(user()).total, 0);
    await app.transact(() => app.logout(token));
    await restart();
    assert.equal(user(), undefined);
  },
);
