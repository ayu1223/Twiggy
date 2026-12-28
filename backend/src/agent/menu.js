import { dishes, isOpen, restaurants } from '../core.js';

const terms = new Set(['pasta', 'pizza', 'noodles', 'biryani', 'dosa']);
for (const dish of dishes) {
  const words = dish.name.split(' (')[0].toLowerCase().split(' ');
  while (words.length >= 2) {
    terms.add(words.join(' '));
    words.shift();
  }
}

// Only route complete browsing phrases. Never turn a typo into a purchase.
export function menuQuery(message) {
  let text = message
    .toLowerCase()
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ');
  const list = /^(?:please )?(?:show(?: me)?|list|give me|find(?: me)?|suggest|recommend)\b/.test(text);
  text = text
    .replace(/^(?:please )?(?:show(?: me)?|give me|find(?: me)?|suggest|recommend) /, '')
    .replace(/^(?:a )?list (?:of )?/, '')
    .replace(/(?:^| )(?:under|below|within|up to|less than) (?:₹|rs\.? |inr )?\s*\d+(?: rupees)?$/, '')
    .trim();
  if (text === 'something' && !/\d/.test(message)) return;
  if (
    /^(?:something|items?|options?|dishes|meals?|food|menu|list|available items|food items)?$/.test(
      text,
    ) &&
    (list || /\d/.test(message))
  )
    return '';
  text = text.replace(
    / (?:with|for) (?:a |the )?(?:movie|film|movie night)(?: (?:will|would) be a (?:great|good|perfect) match)?$/,
    '',
  );
  if (text === 'psta') return 'pasta';
  if (terms.has(text)) return text;
}

export function menuList(results, limit = 6) {
  const seen = new Set();
  const options = [];
  for (const { name, dishes } of results) {
    for (const dish of dishes) {
      if (!seen.has(dish.name)) {
        seen.add(dish.name);
        options.push(
          `${options.length + 1}. ${dish.name} at ${name} · ₹${dish.price} · ${dish.eta_min} min`,
        );
        break;
      }
    }
    if (options.length === limit) break;
  }
  return options.join('\n');
}

export async function browseMenu(query, user, session, call) {
  const { max, eta, spicy, excl } = session;
  if (max === 0 || eta === 0) return 'Please choose a positive price and delivery time.';
  const filters = {
    exclude_allergens: [...excl],
    max_price: max,
    max_eta_min: eta,
    min_spice: spicy ? 4 : undefined,
  };
  const search = async (term) => {
    const result = await call('search_restaurants', { ...filters, query: term || undefined });
    if (result.isError || !result.structuredContent?.restaurants) return null;
    return result.structuredContent.restaurants.map((r) => ({
      ...r,
      dishes: r.dishes.filter((d) => d.name.toLowerCase().includes(term)),
    }));
  };
  const matches = await search(query);
  if (!matches) return 'I could not check the menu. Please retry.';
  const budget = max ? ` up to ₹${max} per item` : '';
  const items = menuList(matches);
  if (items) return `Available in ${user.city}${budget}:\n${items}`;
  const local = restaurants.filter((r) => r.city === user.city);
  const ids = new Set(local.map((r) => r.id));
  const missing =
    query && !dishes.some((d) => ids.has(d.restaurant_id) && d.name.toLowerCase().includes(query));
  const reason = missing ? `I couldn't find ${query} on the ${user.city} menus. ` : '';
  if (!local.some((r) => isOpen(r))) {
    const hours = [...new Set(local.filter((r) => r.is_open).map((r) => r.open_hours))];
    return `${reason}No restaurants are open in ${user.city} right now.${hours.length ? ` Local hours: ${hours.join(', ')} IST.` : ''}`;
  }
  const explanation =
    reason ||
    `No open ${user.city} restaurants match ${query || 'your request'}${budget} with your current filters. `;
  if (!query) return explanation.trim();
  const alternative = query === 'pasta' ? 'noodles' : '';
  let options = menuList((await search(alternative)) ?? [], 3);
  if (!options && alternative) options = menuList((await search('')) ?? [], 3);
  return options ? `${explanation}Alternatives${budget}:\n${options}` : explanation.trim();
}
