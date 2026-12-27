import { z } from 'zod';
import * as app from '../core.js';
import { schemas } from '../validation/schemas.js';

const s = z.string(),
  n = z.number();
const any = z.array(z.object({}).passthrough());
const cart = { restaurant_id: s.nullable(), items: any, total: n };
const order = { order_id: s, status: s, total: n, eta_min: n };

export const tools = [
  [
    'search_restaurants',
    'Search open restaurants and safe dishes',
    schemas.search.shape,
    { restaurants: any },
    app.search,
  ],
  [
    'get_menu',
    'Safe dishes of one restaurant',
    schemas.menu.shape,
    { restaurant: z.object({}).passthrough(), dishes: any, hidden_unsafe: n },
    (u, a) => app.menu(u, a.restaurant_id),
  ],
  [
    'add_to_cart',
    'SET a dish quantity (0 removes). Pass allergens the user mentioned in exclude_allergens.',
    schemas.cart.shape,
    cart,
    app.addToCart,
  ],
  ['view_cart', 'Show the cart', {}, cart, app.viewCart],
  [
    'preview_order',
    'Preview before ordering. Pass max_total if the user gave a limit. Show it and wait for yes.',
    schemas.preview.shape,
    {
      ...cart,
      eta_min: n,
      confirmation_id: s,
      expires_at: s,
      high_value: z.boolean(),
      warnings: z.array(s),
    },
    app.preview,
  ],
  [
    'place_order',
    'Place the previewed order, only after the user says yes',
    schemas.place.shape,
    order,
    app.place,
  ],
  ['track_order', 'Order status', schemas.track.shape, order, (u, a) => app.track(u, a.order_id)],
  ['cancel_order', 'Cancel an order', schemas.cancel.shape, order, (u, a) => app.cancel(u, a.order_id)],
];
