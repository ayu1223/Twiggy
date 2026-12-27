import test from 'node:test';
import assert from 'node:assert';
import * as app from '../src/core.js';
test('guardrails and confirmation', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T13:00:00+05:30') });
  const u = app.createUser({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const found = app.search(u).restaurants[0],
    dish = found.dishes[0];
  const bad = app.dishes.find(
    (d) => d.restaurant_id === found.id && (d.allergens.includes('peanut') || d.veg_type !== 'veg'),
  );
  assert.throws(() => app.addToCart(u, { dish_id: bad.id, quantity: 1 }));
  app.addToCart(u, { dish_id: dish.id, quantity: 1 });
  const first = app.preview(u);
  app.addToCart(u, { dish_id: dish.id, quantity: 2 });
  assert.throws(() => app.place(u, first), /Cart changed/);
  const p = app.preview(u);
  assert.equal(app.place(u, p).status, 'PLACED');
  assert.throws(() => app.place(u, p), /Invalid/);
  app.addToCart(u, { dish_id: dish.id, quantity: 20 });
  const big = app.preview(u);
  if (big.high_value) assert.throws(() => app.place(u, big), /2,000/);
});
