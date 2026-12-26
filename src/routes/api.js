import * as app from '../core.js';
import { schemas } from '../validation/schemas.js';

export async function auth(path, body) {
  if (path === '/api/login') {
    const { email, password } = schemas.login.parse(body);
    const user = await app.authenticate(email, password);
    return app.transact(() => ({ token: app.issueToken(user) }));
  }
  const signup = path === '/api/signup';
  const input = (signup ? schemas.signup : schemas.eval).parse(body);
  const loginData = signup ? await app.credentials(input.password) : undefined;
  return app.transact(() => ({ token: app.issueToken(app.createUser(input, loginData)) }));
}
function filters(params) {
  const q = Object.fromEntries(params);
  for (const key of ['max_price', 'min_rating', 'min_spice', 'max_eta_min'])
    if (key in q) q[key] = q[key].trim() ? Number(q[key]) : NaN;
  if (q.veg === 'true' || q.veg === 'false') q.veg = q.veg === 'true';
  if (q.exclude_allergens !== undefined) q.exclude_allergens = q.exclude_allergens.split(',');
  return schemas.search.parse(q);
}
export function route(method, url, body) {
  const [, prefix, resource, id, ...rest] = url.pathname.split('/');
  if (prefix !== 'api' || rest.length) return;
  if (id !== undefined) {
    if (method === 'GET' && resource === 'menu')
      return (u) => app.menu(u, schemas.menu.parse({ restaurant_id: id }).restaurant_id);
    if (method === 'GET' && resource === 'orders')
      return (u) => app.track(u, schemas.track.parse({ order_id: id }).order_id);
    if (method === 'POST' && resource === 'cancel')
      return (u) => app.cancel(u, schemas.cancel.parse({ order_id: id }).order_id);
    return;
  }
  switch (`${method} ${resource}`) {
    case 'GET search':
      return (u) => app.search(u, filters(url.searchParams));
    case 'GET cart':
      return app.viewCart;
    case 'POST cart':
      return (u) => app.addToCart(u, schemas.cart.parse(body));
    case 'POST preview':
      return (u) => app.preview(u, schemas.preview.parse(body));
    case 'POST place':
      return (u) => app.place(u, schemas.place.parse(body));
    case 'GET orders':
      return (u) => ({ orders: app.orders(u) });
    case 'GET profile':
      return app.profile;
    case 'POST profile':
      return (u) => app.updateProfile(u, schemas.profile.parse(body));
  }
}
