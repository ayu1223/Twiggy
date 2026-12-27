import test from 'node:test';
import assert from 'node:assert/strict';
import * as app from '../src/core.js';

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T13:00:00+05:30') });
  const u = app.createUser({ city: 'Bengaluru', diet: 'veg' });
  const set = (quantity, options) => app.addToCart(u, { dish_id: 'D0001', quantity, ...options });
  set(1);
  return { u, set };
}
test('restoring a previous cart cannot revive an old confirmation', (t) => {
  const { u, set } = fixture(t);
  const p = app.preview(u);
  set(2);
  set(1);
  assert.throws(() => app.place(u, p), /Cart changed/);
  assert.equal(set(0).restaurant_id, null);
  assert.throws(() => app.preview(u), /empty/);
});
test('failed previews do not change exclusions; expiry is exact', (t) => {
  const { u } = fixture(t);
  const p = app.preview(u);
  assert.throws(() => app.preview(u, { max_total: 1, exclude_allergens: ['egg'] }), /above/);
  assert.deepEqual(app.db.carts[u.id].excl, []);
  t.mock.timers.tick(600000);
  assert.throws(() => app.place(u, p), /expired/);
  app.expireConfirmations();
  assert.equal(app.db.confirms[p.confirmation_id], undefined);
});
test('changing restaurants requires replacement and high totals require confirmation', (t) => {
  const { u, set } = fixture(t);
  const other = app.search(u).restaurants.find((r) => r.id !== 'R001').dishes[0];
  const replace = (replace_cart) => app.addToCart(u, { dish_id: other.id, quantity: 1, replace_cart });
  assert.throws(() => replace(false), /another restaurant/);
  assert.equal(replace(true).items.length, 1);
  set(20, { replace_cart: true });
  const p = app.preview(u);
  assert.throws(() => app.place(u, p), /2,000/);
  const o = app.place(u, { ...p, confirm_high_value: true });
  assert.equal(app.cancel(u, o.order_id).status, 'CANCELLED');
  assert.throws(() => app.cancel(u, o.order_id), /no longer/);
});
test('concurrent placement commits once; delivered orders cannot be cancelled', async (t) => {
  const { u } = fixture(t);
  const p = app.preview(u);
  const place = () => app.transact(() => app.place(u, p));
  const [a, b] = await Promise.allSettled([place(), place()]);
  assert.equal(a.status, 'fulfilled');
  assert.equal(b.status, 'rejected');
  t.mock.timers.tick(a.value.eta_min * 60000);
  assert.equal(app.track(u, a.value.order_id).status, 'DELIVERED');
  assert.throws(() => app.cancel(u, a.value.order_id), /no longer/);
});
test('overnight IST hours exclude the closing minute', () => {
  const open = (time) =>
    app.isOpen({ is_open: true, open_hours: '21:00-03:00' }, Date.parse(`2026-12-26T${time}:00+05:30`));
  assert.equal(open('21:00'), true);
  assert.equal(open('02:59'), true);
  assert.equal(open('03:00'), false);
});
for (const diet of ['veg', 'nonveg', 'jain', 'eggetarian'])
  test(`${diet} menu and search respect exclusions and never return descriptions`, (t) => {
    fixture(t);
    const u = app.createUser({ city: 'Bengaluru', diet, allergens: ['nuts', 'soy'] });
    const results = app.search(u).restaurants;
    assert.ok(results.length);
    for (const r of results) {
      const menu = app.menu(u, r.id);
      assert.ok(!('description' in r) && !('description' in menu.restaurant));
      for (const item of [...r.dishes, ...menu.dishes]) {
        const d = app.dishes.find((d) => d.id === item.id);
        assert.ok(!d.allergens.some((a) => u.allergens.includes(a)));
        if (diet === 'jain') assert.ok(d.jain_friendly);
        if (['veg', 'jain'].includes(diet)) assert.equal(d.veg_type, 'veg');
        if (diet === 'eggetarian') assert.notEqual(d.veg_type, 'nonveg');
      }
    }
  });
