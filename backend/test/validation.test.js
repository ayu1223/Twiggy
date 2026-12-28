import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { schemas } from '../src/validation/schemas.js';
import { tools } from '../src/mcp/tools.js';

const credentials = { email: 'user@example.com', password: 'pass word' };
const preferences = { diet: 'veg', budget: 500, allergens: ['peanuts', 'dairy'] };
const form = { ...credentials, ...preferences, city: 'Pune', address: '' };

test('the UI form only supplies fields allowed for each operation', () => {
  assert.deepEqual(schemas.signup.parse({ ...form, id: 'ignored' }), form);
  assert.deepEqual(schemas.login.parse({ ...form, budget: 0 }), credentials);
  assert.deepEqual(schemas.profile.parse({ ...form, email: '', password: '' }), {
    ...preferences,
    city: 'Pune',
    address: '',
  });
  assert.deepEqual(schemas.eval.parse(form), { ...preferences, city: 'Pune' });
  assert.deepEqual(schemas.profile.parse({ allergens: [] }), { allergens: [] });
  assert.equal(schemas.signup.safeParse({ ...form, password: 'short' }).success, false);
  assert.equal(schemas.login.safeParse({ ...credentials, email: 'invalid' }).success, false);
  assert.equal(schemas.eval.safeParse({ city: 'Pune' }).success, false);
});

test('profile fields validate on creation and partial updates', () => {
  for (const schema of [schemas.signup, schemas.eval, schemas.profile]) {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) schema.parse({ ...form, diet });
    for (const invalid of [
      { diet: '' },
      { diet: 'constructor' },
      { allergens: 'nuts' },
      { allergens: [1] },
    ]) {
      assert.equal(schema.safeParse({ ...form, ...invalid }).success, false);
    }
  }
});

test('limits must be finite positive numbers and search expects converted inputs', () => {
  for (const value of [0, -1, NaN, Infinity, '500']) {
    assert.equal(schemas.profile.safeParse({ budget: value }).success, false);
    assert.equal(schemas.preview.safeParse({ max_total: value }).success, false);
    for (const key of ['max_price', 'max_eta_min'])
      assert.equal(schemas.search.safeParse({ [key]: value }).success, false);
  }
  const filters = {
    veg: false,
    max_price: 300,
    min_rating: 4.5,
    min_spice: 0,
    max_eta_min: 30,
    exclude_allergens: ['soy'],
  };
  assert.deepEqual(schemas.search.parse(filters), filters);
  for (const invalid of [
    { veg: 'false' },
    { exclude_allergens: 'soy' },
    { min_rating: Infinity },
    { min_spice: -1 },
  ]) {
    assert.equal(schemas.search.safeParse(invalid).success, false);
  }
});

test('cart allows removal and rejects invalid quantities and string flags', () => {
  for (const quantity of [0, 20]) schemas.cart.parse({ dish_id: 'd1', quantity });
  for (const quantity of [-1, 1.5, 21, '2']) {
    assert.equal(schemas.cart.safeParse({ dish_id: 'd1', quantity }).success, false);
  }
  assert.equal(
    schemas.place.safeParse({ confirmation_id: 'c1', confirm_high_value: 'false' }).success,
    false,
  );
});

test('chat and resource identifiers require nonblank strings', () => {
  for (const [key, field] of [
    ['chat', 'message'],
    ['menu', 'restaurant_id'],
    ['track', 'order_id'],
    ['cancel', 'order_id'],
    ['place', 'confirmation_id'],
  ]) {
    schemas[key].parse({ [field]: 'value' });
    assert.equal(schemas[key].safeParse({ [field]: ' ' }).success, false);
    assert.equal(schemas[key].safeParse({}).success, false);
  }
  assert.equal(schemas.chat.safeParse({ message: 'x'.repeat(1001) }).success, false);
});

test('MCP tuples expose the shared input shapes and preserve all eight tools', () => {
  const inputs = {
    search_restaurants: schemas.search,
    get_menu: schemas.menu,
    add_to_cart: schemas.cart,
    view_cart: z.object({}),
    preview_order: schemas.preview,
    place_order: schemas.place,
    track_order: schemas.track,
    cancel_order: schemas.cancel,
  };
  assert.deepEqual(
    tools.map(([name]) => name),
    Object.keys(inputs),
  );
  for (const [name, description, input, output, run] of tools) {
    assert.ok(description);
    assert.deepEqual(input, inputs[name].shape);
    assert.ok(Object.keys(output).length);
    assert.equal(typeof run, 'function');
  }
});
