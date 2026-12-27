import { dishes, restaurants } from '../core.js';

const names = new Set(dishes.map((d) => d.name.split(' (')[0].toLowerCase()));
const cuisines = new Map(restaurants.map((r) => [r.cuisine.toLowerCase(), r.cuisine]));
const counts = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function browsing(input) {
  if (
    /^(?:please |can you |could you )?(?:order|add|buy|get me|bring me|place|cancel|track|remove)\b/i.test(
      input.trim(),
    )
  )
    return false;
  return /\b(recommend\w*|suggest\w*|ideas?|options?|pair\w*|goes? with|match with|would be|sounds? good|craving|in the mood|feel like|thinking (of|about)|movies?|film|netflix|game night|date night|study session|watching|what should|what would|how about|kya khau|kya khaun)\b/i.test(
    input,
  );
}

// Only handle a complete, single-item request. Unparsed preferences, questions,
// substitutions and conversation refinements belong to the model.
export function simpleRequest(input, user, session) {
  let text = input
    .toLowerCase()
    .trim()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ');
  if (text.includes('?')) return;
  text = text
    .replace(/^(?:please )?(?:order|get me|i want|i would like|i'd like) /, '')
    .replace(/ please$/, '');
  const filters = { exclude_allergens: [...session.excl] };
  if (session.eta !== undefined) {
    if (!session.eta) return;
    filters.max_eta_min = session.eta;
    text = text.replace(/ (?:that arrives |delivered )?(?:within|in) \d+ (?:mins?|minutes?)(?=,|$)/, '');
  }
  if (session.max !== undefined) {
    if (!session.max) return;
    text = text.replace(/ (?:under|below|within|up to) (?:₹|rs\.? ?)?\d+(?=,|$)/, '');
  }
  for (const a of session.excl) {
    const allergen = a.replace('_', ' ');
    text = text.replace(
      new RegExp(`,? (?:i am allergic to |without |no )${allergen}s?\\b|,? ${allergen}[- ]free\\b`),
      '',
    );
  }
  if (/,? (?:i am |i'm )?(?:veg|vegetarian)$/.test(text)) {
    filters.veg = true;
    text = text.replace(/,? (?:i am |i'm )?(?:veg|vegetarian)$/, '');
  }
  text = text.replace(/^(?:a|an|some) /, '');
  const count =
    text.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten) (.+)$/) ??
    text.match(/^(.+) for (\d+|one|two|three|four|five|six|seven|eight|nine|ten)$/);
  let quantity = 1;
  if (count) {
    const trailing = count[0].includes(' for ');
    const amount = count[trailing ? 2 : 1];
    quantity = Number(amount) || counts.indexOf(amount);
    if (quantity < 1 || quantity > 20) return;
    text = count[trailing ? 1 : 2].replace(/s$/, '');
  }
  if (session.max !== undefined) filters.max_price = session.max / quantity;
  if (/^(?:something )?spicy\b/.test(text)) {
    filters.min_spice = 4;
    text = text.replace(/^(?:something )?spicy\s*/, '');
  }
  const light = /\blight\b/.test(text);
  if (light) text = text.replace(/\blight /, '');
  if (/^(veg|vegetarian) /.test(text)) filters.veg = true;
  if (names.has(text) || ([...names].some((name) => name.endsWith(` ${text}`)) && text.includes(' '))) {
    if (light) return;
    filters.query = text;
  } else {
    text = text.replace(/^(veg|vegetarian) /, '');
    if (user.diet === 'jain') text = text.replace(/^jain /, '');
    const cuisine = text.replace(/ (food|meal|lunch|dinner)$/, '');
    if (light && /^(food|meal|lunch|dinner|breakfast)$/.test(text)) filters.cuisine = 'Healthy';
    else if (light) return;
    else if (cuisines.has(cuisine) || cuisines.has(`${cuisine}s`))
      filters.cuisine = cuisines.get(cuisine) ?? cuisines.get(`${cuisine}s`);
    else if (
      !/^(food|meal|lunch|dinner|breakfast)?$/.test(text) ||
      !(filters.veg || filters.min_spice || (user.diet === 'jain' && /\bjain\b/i.test(input)))
    )
      return;
  }
  return { filters, quantity };
}
