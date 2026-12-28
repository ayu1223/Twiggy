const allergens = {
  peanut: /peanut|groundnut|m(?:oo|u)ng(?:ph?|f)ali|मूंगफली|मूँगफली/,
  dairy: /dairy|milk|lactose|doodh|dudh|दूध|डेयरी/,
  gluten: /gluten|wheat|गेहूं|गेहूँ|ग्लूटेन/,
  soy: /\bsoy|सोया/,
  egg: /\begg|\band[ae]\b|अंड|अण्ड/,
  shellfish: /shellfish|prawn|shrimp|झींग/,
  nut: /\bnuts?\b|tree.?nut|cashew|almond|kaju|badam|काजू|बादाम|मेव/,
};

export function constraints(input, s) {
  const text = input
    .toLowerCase()
    .replace(/[०-९]/g, (d) => d.charCodeAt(0) - 2406)
    .replace(/(\d),(?=\d{3}\b)/g, '$1');
  for (const clause of text.split(/[.;।]|\bbut\b|लेकिन/)) {
    if (
      /\b(no|without|avoid|exclude|mat|bina|nahi+n?|nhi|nai|mt)\b|free|allerg|intoleran|नहीं|नही|बिना|मत|एलर्जी/.test(
        clause,
      )
    ) {
      for (const [key, re] of Object.entries(allergens)) if (re.test(clause)) s.excl.add(key);
    }
  }
  // Keep limits through refinements (including "get two" and "I want it cheaper").
  if (/\b(start over|new order|reset limits)\b|नया ऑर्डर/.test(text)) s.max = s.eta = s.spicy = undefined;
  if (/\b(no budget|remove (the )?budget|no price limit)\b/.test(text)) s.max = undefined;
  if (/\b(no time limit|no rush|remove (the )?time limit)\b/.test(text)) s.eta = undefined;
  if (/spicy|spice|teekh|tikh|तीख|स्पाइसी/.test(text)) {
    s.spicy =
      !/(?:not (?:too )?|no |less |kam |कम )(?:spic|teekh|tikh|तीख)|(?:spicy|teekh[ai]|tikh[ai]|तीखा|तीखी)\s*(?:nahi|nhi|नहीं|mat|मत)/.test(
        text,
      );
  }

  const minutes = /\b(\d{1,3})\s*(?:mins?\b|minutes?\b|मिनट)/g;
  const price = text.replace(minutes, (_, n) => {
    s.eta = Number(n);
    return '#';
  });
  const before =
    /(?:\b(?:under|below|within|up to|upto|less than|at most|no more than|not more than|max(?:imum)?|budget(?: of)?|limit|andar|tak)\b|बजट|अधिकतम)\s*(?:is|of|hai|है|:|=)?\s*(?:₹|rs\.?|inr)?\s*(\d{1,6})\b/;
  const after =
    /\b(\d{1,6})\s*(?:₹|rs\.?|inr|rupees?|rupaye|rupay|रुपये|रुपए)?\s*(?:(?:ke|se|के|से)\s*)?(?:andar|kam|neeche|niche|tak|budget|max|or less|zyada nahi|अंदर|कम|तक|नीचे|ज्यादा नहीं)/;
  const amount = price.match(before) ?? price.match(after);
  if (amount) s.max = Number(amount[1]);
}
