import { z } from 'zod';

const text = z.string().trim().min(1);
const positive = z.number().finite().positive();
const allergens = z.array(text).optional();
const credentials = z.object({ email: z.string().trim().email(), password: z.string().min(8) });
const preferences = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens,
  budget: positive.optional(),
});
const registration = preferences.extend({ city: text });
const order = z.object({ order_id: text });

export const schemas = {
  signup: registration.merge(credentials).extend({ address: z.string().optional() }),
  login: credentials,
  eval: registration,
  profile: registration
    .partial()
    .extend({ address: z.string().optional(), clear_cart: z.boolean().optional() }),
  chat: z.object({ message: text.max(1000), readOnly: z.boolean().optional() }),
  search: z.object({
    query: z.string().optional(),
    cuisine: z.string().optional(),
    veg: z.boolean().optional(),
    max_price: positive.optional(),
    min_rating: z.number().finite().min(0).max(5).optional(),
    min_spice: z.number().int().min(0).max(5).optional(),
    max_eta_min: positive.optional(),
    exclude_allergens: allergens,
  }),
  menu: z.object({ restaurant_id: text }),
  cart: z.object({
    dish_id: text,
    quantity: z.number().int().min(0).max(20),
    replace_cart: z.boolean().optional(),
    exclude_allergens: allergens,
  }),
  preview: z.object({ max_total: positive.optional(), exclude_allergens: allergens }),
  place: z.object({ confirmation_id: text, confirm_high_value: z.boolean().optional() }),
  track: order,
  cancel: order,
};
