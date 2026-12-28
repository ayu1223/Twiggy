import fs from 'node:fs';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db, change } from './state.js';
export { db, transact, setStore } from './state.js';
const scrypt = promisify(crypto.scrypt);
const load = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
export const restaurants = load('restaurants'),
  dishes = load('dishes');
const R = new Map(restaurants.map((r) => [r.id, r])),
  D = new Map(dishes.map((d) => [d.id, d]));
function group(rows, key) {
  const index = Object.create(null);
  for (const row of rows) (index[row[key]] ??= []).push(row);
  return index;
}
const cities = group(restaurants, 'city');
const menus = group(dishes, 'restaurant_id');
const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];
const DIETS = {
  veg: (d) => d.veg_type === 'veg',
  jain: (d) => d.veg_type === 'veg' && d.jain_friendly,
  eggetarian: (d) => d.veg_type !== 'nonveg',
  nonveg: () => true,
};
export class Refusal extends Error {}
const no = (m) => {
  throw new Refusal(m);
};
const id = () => crypto.randomUUID();
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Unknown allergen names are rejected, never silently ignored.
export const allergens = (list = []) => [
  ...new Set(
    list.flatMap((a) => {
      const k = String(a).trim().toLowerCase().replace(/[ -]/g, '_').replace(/s$/, '');
      if (k === 'nut') return ['peanut', 'tree_nut'];
      return ALLERGENS.includes(k) ? [k] : no(`Unknown allergen "${a}". Use: ${ALLERGENS.join(', ')}`);
    }),
  ),
];

export async function credentials(password) {
  const salt = id();
  return { salt, pw: (await scrypt(password, salt, 32)).toString('hex') };
}
function deliveryArea(city) {
  const local = cities[city] ?? [];
  if (!local.length) no('Unknown city');
  const avg = (k) => local.reduce((s, r) => s + r[k], 0) / local.length;
  return { city, lat: avg('lat'), lng: avg('lng') };
}
export function createUser({ diet, allergens: a = [], city, budget = 500, address, email }, loginData) {
  if (!Object.hasOwn(DIETS, diet)) no('diet must be veg, jain, eggetarian or nonveg');
  if (!(budget > 0)) no('budget must be positive');
  if (email && Object.values(db.users).some((u) => u.email === email)) no('Email already registered');
  const user = {
    id: id(),
    email,
    diet,
    ...deliveryArea(city),
    budget,
    allergens: allergens(a),
    address,
  };
  if (loginData) Object.assign(user, loginData);
  change('users', user.id, user);
  return user;
}
export function issueToken(user) {
  const t = crypto.randomBytes(24).toString('hex');
  change('tokens', hash(t), user.id);
  return t;
}
export const userFor = (t) => (t ? db.users[db.tokens[hash(t)]] : undefined);
export function logout(token) {
  change('tokens', hash(token));
  return { ok: true };
}
export async function authenticate(email, password = '') {
  const u = Object.values(db.users).find((x) => x.email === email);
  if (!u?.pw || !crypto.timingSafeEqual(Buffer.from(u.pw, 'hex'), await scrypt(password, u.salt, 32)))
    no('Wrong email or password');
  return u;
}

export function isOpen(r, now = Date.now()) {
  const t = new Date(now + 330 * 60000).toISOString().slice(11, 16); // IST
  const [a, b] = r.open_hours.split('-');
  return r.is_open && (a <= b ? t >= a && t < b : t >= a || t < b);
}
function km(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const eta = (u, r, prep) => Math.ceil(prep + km(u, r) * 3); // assumes 20 km/h
function why(u, d, excl = []) {
  const bad = d.allergens.filter((a) => u.allergens.includes(a) || excl.includes(a));
  if (bad.length) return `contains ${bad.join(', ')}`;
  if (!DIETS[u.diet](d)) return `not allowed on a ${u.diet} diet`;
}
// Restaurant descriptions are never returned: they can carry prompt injections.
const view = (r) => ({ id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, open: isOpen(r) });
const pick = (d) => ({
  id: d.id,
  name: d.name,
  price: d.price,
  veg_type: d.veg_type,
  spice_level: d.spice_level,
  allergens: d.allergens,
  rating: d.rating,
});
const local = (u, rid) => {
  const r = R.get(rid);
  return r?.city === u.city ? r : no('Restaurant not found in your city');
};

export function search(u, q = {}) {
  const excl = allergens(q.exclude_allergens),
    text = q.query?.trim().toLowerCase();
  const words = text?.split(/\s+/) ?? [];
  function score(name) {
    if (!text) return 0;
    if (name === text) return 3;
    if (name.includes(text)) return 2;
    return words.every((word) => name.includes(word)) ? 1 : 0;
  }
  const out = cities[u.city]
    .filter(
      (r) =>
        isOpen(r) &&
        (!q.cuisine || r.cuisine.toLowerCase() === q.cuisine.toLowerCase()) &&
        (!q.min_rating || r.rating >= q.min_rating),
    )
    .map((r) => {
      const travel = km(u, r) * 3;
      const restaurantMatch = score(r.name.toLowerCase());
      const rank = (d) => (text ? score(d.name.toLowerCase()) : 0);
      const m = menus[r.id]
        .filter(
          (d) =>
            !why(u, d, excl) &&
            (!q.veg || d.veg_type === 'veg') &&
            (!q.max_price || d.price <= q.max_price) &&
            (!q.min_spice || d.spice_level >= q.min_spice) &&
            (!q.max_eta_min || Math.ceil(travel + d.prep_minutes) <= q.max_eta_min) &&
            (!text || restaurantMatch || rank(d)),
        )
        .sort((a, b) => rank(b) - rank(a) || b.rating - a.rating)
        .slice(0, 4);
      return {
        ...view(r),
        dishes: m.map((d) => ({ ...pick(d), eta_min: Math.ceil(travel + d.prep_minutes) })),
      };
    })
    .filter((r) => r.dishes.length)
    .sort(
      (a, b) =>
        score(b.dishes[0].name.toLowerCase()) - score(a.dishes[0].name.toLowerCase()) ||
        b.rating - a.rating,
    )
    .slice(0, 8);
  return { restaurants: out };
}
export function menu(u, rid) {
  const r = local(u, rid),
    all = menus[rid],
    safe = all.filter((d) => !why(u, d));
  return { restaurant: view(r), dishes: safe.map(pick), hidden_unsafe: all.length - safe.length };
}

export const viewCart = (u) => cartSummary(db.carts[u.id]);
function cartSummary(c) {
  const items = (c?.items ?? []).map((i) => ({
    dish_id: i.d,
    name: D.get(i.d).name,
    quantity: i.q,
    price: D.get(i.d).price,
  }));
  return {
    restaurant_id: c?.rid ?? null,
    items,
    total: items.reduce((s, i) => s + i.price * i.quantity, 0),
  };
}
function invalidate(u) {
  for (const [key, c] of Object.entries(db.confirms)) if (c.user === u.id) change('confirms', key);
}
export function expireConfirmations(now = Date.now()) {
  for (const [key, c] of Object.entries(db.confirms)) if (c.expires <= now) change('confirms', key);
}
export function addToCart(u, { dish_id, quantity, replace_cart, exclude_allergens }) {
  const d = D.get(dish_id) ?? no('Dish not found');
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 20) no('quantity must be 0 to 20');
  let c = db.carts[u.id];
  const excl = [...new Set([...(c?.excl ?? []), ...allergens(exclude_allergens)])];
  if (quantity > 0) {
    const r = local(u, d.restaurant_id);
    if (!isOpen(r)) no('Restaurant is closed');
    const reason = why(u, d, excl);
    if (reason) no(`${d.name} ${reason}`);
    if (c?.items.length && c.rid !== r.id && !replace_cart)
      no('Cart has another restaurant. Ask the user, then set replace_cart.');
  }
  if (!quantity && !c?.items.some((i) => i.d === dish_id)) return viewCart(u);
  c = {
    rid: d.restaurant_id,
    items: c?.rid === d.restaurant_id ? c.items.filter((i) => i.d !== dish_id) : [],
    excl,
  };
  if (quantity) c.items.push({ d: dish_id, q: quantity });
  invalidate(u);
  change('carts', u.id, c.items.length ? c : undefined);
  return cartSummary(c.items.length ? c : null);
}

function check(u, maxTotal, c = db.carts[u.id]) {
  if (!c?.items?.length) no('Cart is empty');
  const r = local(u, c.rid);
  if (!isOpen(r)) no('Restaurant is closed');
  for (const i of c.items) {
    const reason = why(u, D.get(i.d), c.excl);
    if (reason) no(`${D.get(i.d).name} ${reason}`);
  }
  const cart = cartSummary(c);
  if (maxTotal && cart.total > maxTotal) no(`Total ₹${cart.total} is above the ₹${maxTotal} limit`);
  return { ...cart, eta_min: eta(u, r, Math.max(...c.items.map((i) => D.get(i.d).prep_minutes))) };
}
export function preview(u, { max_total, exclude_allergens } = {}) {
  const old = db.carts[u.id];
  const c = { ...old, excl: [...new Set([...(old?.excl ?? []), ...allergens(exclude_allergens)])] };
  const s = check(u, max_total, c),
    cid = id(),
    expires = Date.now() + 600000;
  invalidate(u);
  if (c.excl.length !== old.excl.length) change('carts', u.id, c);
  change('confirms', cid, { user: u.id, hash: hash(JSON.stringify(c)), expires, max_total });
  return {
    ...s,
    confirmation_id: cid,
    expires_at: new Date(expires).toISOString(),
    high_value: s.total > 2000,
    warnings: s.total > u.budget ? [`Above your default budget of ₹${u.budget}`] : [],
  };
}
// Synchronous from check to delete, so one confirmation cannot create two orders in this process.
export function place(u, { confirmation_id, confirm_high_value }) {
  const c = db.confirms[confirmation_id];
  if (!c || c.user !== u.id)
    no('Invalid confirmation id. Cart changed or preview unavailable. Call preview_order.');
  if (Date.now() >= c.expires) no('Confirmation expired. Preview again.');
  if (c.hash !== hash(JSON.stringify(db.carts[u.id] ?? null))) no('Cart changed. Preview again.');
  const s = check(u, c.max_total);
  if (s.total > 2000 && !confirm_high_value)
    no('Order is above ₹2,000. Ask the user again, then set confirm_high_value.');
  const o = { id: id(), user: u.id, ...s, placed: Date.now() };
  change('orders', o.id, o);
  invalidate(u);
  change('carts', u.id);
  return orderStatus(o);
}
const own = (u, oid) => (db.orders[oid]?.user === u.id ? db.orders[oid] : no('Order not found'));
export const track = (u, oid) => orderStatus(own(u, oid));
const stages = [
  [0.05, 'PLACED'],
  [0.15, 'ACCEPTED'],
  [0.6, 'PREPARING'],
  [1, 'OUT_FOR_DELIVERY'],
];
function orderStatus(o, feed) {
  const now = Date.now();
  let status = o.cancelled ? 'CANCELLED' : 'DELIVERED';
  if (!o.cancelled)
    for (const [fraction, label] of stages) {
      const end = o.placed + fraction * o.eta_min * 60000;
      if (now < end) {
        status = label;
        if (feed) feed.next = Math.min(feed.next, end);
        break;
      }
    }
  return { order_id: o.id, status, total: o.total, eta_min: o.eta_min };
}
export function cancel(u, oid) {
  if (['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].includes(track(u, oid).status))
    no('Order can no longer be cancelled');
  const o = { ...own(u, oid), cancelled: Date.now() };
  change('orders', oid, o);
  return orderStatus(o);
}
export function orderFeed(u) {
  const feed = { orders: [], next: Infinity };
  for (const order of Object.values(db.orders))
    if (order.user === u.id) feed.orders.push({ ...orderStatus(order, feed), items: order.items });
  return feed;
}
export const orders = (u) => orderFeed(u).orders;
export const profile = (u) => ({
  diet: u.diet,
  allergens: u.allergens,
  city: u.city,
  budget: u.budget,
  address: u.address ?? '',
});
export function updateProfile(u, { diet, allergens: a, budget, address, city = u.city, clear_cart }) {
  if (diet !== undefined && !Object.hasOwn(DIETS, diet)) no('Invalid diet');
  if (budget !== undefined && !(budget > 0)) no('Invalid budget');
  const updated = {
    ...u,
    ...(city !== u.city && deliveryArea(city)),
    diet: diet ?? u.diet,
    budget: budget ?? u.budget,
    address: address ?? u.address,
    allergens: a ? allergens(a) : u.allergens,
  };
  if (city !== u.city && db.carts[u.id]?.items.length) {
    if (!clear_cart)
      no('Changing delivery city requires clearing your current cart. Confirm this in Preferences.');
    change('carts', u.id);
  }
  invalidate(u);
  change('users', u.id, updated);
  return profile(updated);
}
