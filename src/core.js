import fs from 'node:fs';
import crypto from 'node:crypto';
const load = f => JSON.parse(fs.readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
export const restaurants = load('restaurants'), dishes = load('dishes');
const R = new Map(restaurants.map(r => [r.id, r])), D = new Map(dishes.map(d => [d.id, d]));
const ALLERGENS = ['dairy','gluten','soy','peanut','tree_nut','egg','shellfish'];
const DIETS = { veg: d => d.veg_type === 'veg', jain: d => d.veg_type === 'veg' && d.jain_friendly,
  eggetarian: d => d.veg_type !== 'nonveg', nonveg: () => true };
export let db = { users: {}, tokens: {}, carts: {}, confirms: {}, orders: {} };
let persist = () => {}, saved = async () => {};
export const setStore = (state, save, done) => { db = state; persist = save; saved = done; };
export const flush = () => saved(); // resolves once queued writes are in Postgres
export class Refusal extends Error {}
const no = m => { throw new Refusal(m); };
const id = () => crypto.randomUUID();
const hash = s => crypto.createHash('sha256').update(s).digest('hex');

// Unknown allergen names are rejected, never silently ignored.
export const allergens = (list = []) => [...new Set(list.flatMap(a => {
  const k = String(a).trim().toLowerCase().replace(/[ -]/g, '_').replace(/s$/, '');
  if (k === 'nut') return ['peanut', 'tree_nut'];
  return ALLERGENS.includes(k) ? [k] : no(`Unknown allergen "${a}". Use: ${ALLERGENS.join(', ')}`);
}))];

export function createUser({ diet, allergens: a = [], city, budget = 500, address, email, password }) {
  if (!DIETS[diet]) no('diet must be veg, jain, eggetarian or nonveg');
  const local = restaurants.filter(r => r.city === city);
  if (!local.length) no('Unknown city');
  if (!(budget > 0)) no('budget must be positive');
  if (email && Object.values(db.users).some(u => u.email === email)) no('Email already registered');
  const avg = k => local.reduce((s, r) => s + r[k], 0) / local.length;
  const user = { id: id(), email, diet, city, budget, allergens: allergens(a), address, lat: avg('lat'), lng: avg('lng') };
  if (password) { user.salt = id(); user.pw = crypto.scryptSync(password, user.salt, 32).toString('hex'); }
  db.users[user.id] = user; persist();
  return user;
}
export function issueToken(user) {
  const t = crypto.randomBytes(24).toString('hex');
  db.tokens[hash(t)] = user.id; persist();
  return t;
}
export const userFor = t => t ? db.users[db.tokens[hash(t)]] : undefined;
export function login(email, password = '') {
  const u = Object.values(db.users).find(x => x.email === email);
  if (!u?.pw || !crypto.timingSafeEqual(Buffer.from(u.pw, 'hex'), crypto.scryptSync(password, u.salt, 32))) no('Wrong email or password');
  return issueToken(u);
}

export function isOpen(r, now = Date.now()) {
  const t = new Date(now + 330 * 60000).toISOString().slice(11, 16); // IST
  const [a, b] = r.open_hours.split('-');
  return r.is_open && (a <= b ? t >= a && t < b : t >= a || t < b);
}
function km(a, b) {
  const rad = x => x * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const eta = (u, r, prep) => Math.ceil(prep + km(u, r) * 3); // assumes 20 km/h
function why(u, d, excl = []) {
  const bad = d.allergens.filter(a => u.allergens.includes(a) || excl.includes(a));
  if (bad.length) return `contains ${bad.join(', ')}`;
  if (!DIETS[u.diet](d)) return `not allowed on a ${u.diet} diet`;
}
// Restaurant descriptions are never returned: they can carry prompt injections.
const view = r => ({ id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, open: isOpen(r) });
const pick = d => ({ id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens, rating: d.rating });
const local = (u, rid) => { const r = R.get(rid); return r?.city === u.city ? r : no('Restaurant not found in your city'); };

export function search(u, q = {}) {
  const excl = allergens(q.exclude_allergens), text = q.query?.toLowerCase();
  const out = restaurants.filter(r => r.city === u.city && isOpen(r)
    && (!q.cuisine || r.cuisine.toLowerCase() === q.cuisine.toLowerCase())
    && (!q.min_rating || r.rating >= q.min_rating)).map(r => {
    const m = dishes.filter(d => d.restaurant_id === r.id && !why(u, d, excl)
      && (!q.veg || d.veg_type === 'veg')
      && (!q.max_price || d.price <= q.max_price)
      && (!q.min_spice || d.spice_level >= q.min_spice)
      && (!q.max_eta_min || eta(u, r, d.prep_minutes) <= q.max_eta_min)
      && (!text || d.name.toLowerCase().includes(text) || r.name.toLowerCase().includes(text)))
      .sort((a, b) => b.rating - a.rating).slice(0, 4);
    return { ...view(r), dishes: m.map(d => ({ ...pick(d), eta_min: eta(u, r, d.prep_minutes) })) };
  }).filter(r => r.dishes.length).sort((a, b) => b.rating - a.rating).slice(0, 8);
  return { restaurants: out };
}
export function menu(u, rid) {
  const r = local(u, rid), all = dishes.filter(d => d.restaurant_id === rid), safe = all.filter(d => !why(u, d));
  return { restaurant: view(r), dishes: safe.map(pick), hidden_unsafe: all.length - safe.length };
}

export function viewCart(u) {
  const c = db.carts[u.id];
  const items = (c?.items ?? []).map(i => ({ dish_id: i.d, name: D.get(i.d).name, quantity: i.q, price: D.get(i.d).price }));
  return { restaurant_id: c?.rid ?? null, items, total: items.reduce((s, i) => s + i.price * i.quantity, 0) };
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
    if (c?.items.length && c.rid !== r.id && !replace_cart) no('Cart has another restaurant. Ask the user, then set replace_cart.');
  }
  if (!c || (quantity > 0 && c.rid !== d.restaurant_id)) c = { rid: d.restaurant_id, items: [] };
  c.excl = excl;
  c.items = c.items.filter(i => i.d !== dish_id);
  if (quantity) c.items.push({ d: dish_id, q: quantity });
  db.carts[u.id] = c; persist();
  return viewCart(u);
}

function check(u, maxTotal) {
  const c = db.carts[u.id];
  if (!c?.items.length) no('Cart is empty');
  const r = local(u, c.rid);
  if (!isOpen(r)) no('Restaurant is closed');
  for (const i of c.items) { const reason = why(u, D.get(i.d), c.excl); if (reason) no(`${D.get(i.d).name} ${reason}`); }
  const cart = viewCart(u);
  if (maxTotal && cart.total > maxTotal) no(`Total ₹${cart.total} is above the ₹${maxTotal} limit`);
  return { ...cart, eta_min: eta(u, r, Math.max(...c.items.map(i => D.get(i.d).prep_minutes))) };
}
export function preview(u, { max_total, exclude_allergens } = {}) {
  const c = db.carts[u.id];
  if (c) c.excl = [...new Set([...c.excl, ...allergens(exclude_allergens)])];
  const s = check(u, max_total), cid = id(), expires = Date.now() + 600000;
  db.confirms[cid] = { user: u.id, hash: hash(JSON.stringify(db.carts[u.id])), expires, max_total };
  persist();
  return { ...s, confirmation_id: cid, expires_at: new Date(expires).toISOString(), high_value: s.total > 2000,
    warnings: s.total > u.budget ? [`Above your default budget of ₹${u.budget}`] : [] };
}
// Synchronous from check to delete, so one confirmation cannot create two orders in this process.
export function place(u, { confirmation_id, confirm_high_value }) {
  const c = db.confirms[confirmation_id];
  if (!c || c.user !== u.id) no('Invalid confirmation id. Call preview_order.');
  if (Date.now() > c.expires) no('Confirmation expired. Preview again.');
  if (c.hash !== hash(JSON.stringify(db.carts[u.id] ?? null))) no('Cart changed. Preview again.');
  const s = check(u, c.max_total);
  if (s.total > 2000 && !confirm_high_value) no('Order is above ₹2,000. Ask the user again, then set confirm_high_value.');
  const o = { id: id(), user: u.id, ...s, placed: Date.now() };
  db.orders[o.id] = o;
  delete db.confirms[confirmation_id]; delete db.carts[u.id]; persist();
  return track(u, o.id);
}
const own = (u, oid) => db.orders[oid]?.user === u.id ? db.orders[oid] : no('Order not found');
export function track(u, oid) {
  const o = own(u, oid), p = ((o.cancelled ?? Date.now()) - o.placed) / (o.eta_min * 60000);
  const status = o.cancelled ? 'CANCELLED' : p >= 1 ? 'DELIVERED' : p >= .6 ? 'OUT_FOR_DELIVERY' : p >= .15 ? 'PREPARING' : p >= .05 ? 'ACCEPTED' : 'PLACED';
  return { order_id: o.id, status, total: o.total, eta_min: o.eta_min };
}
export function cancel(u, oid) {
  if (['OUT_FOR_DELIVERY','DELIVERED','CANCELLED'].includes(track(u, oid).status)) no('Order can no longer be cancelled');
  own(u, oid).cancelled = Date.now(); persist();
  return track(u, oid);
}
export const orders = u => Object.values(db.orders).filter(o => o.user === u.id).map(o => track(u, o.id));
export const profile = u => ({ diet: u.diet, allergens: u.allergens, city: u.city, budget: u.budget, address: u.address ?? '' });
export function updateProfile(u, { diet, allergens: a, budget, address }) {
  if (diet && !DIETS[diet]) no('Invalid diet');
  if (budget !== undefined && !(budget > 0)) no('Invalid budget');
  Object.assign(u, { diet: diet ?? u.diet, budget: budget ?? u.budget, address: address ?? u.address, allergens: a ? allergens(a) : u.allergens });
  persist(); return profile(u);
}
