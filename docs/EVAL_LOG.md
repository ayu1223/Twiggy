## Intent 4: "something nice"
Failed: Genie previewed an order instead of asking what I wanted.
Change: the prompt now tells it to ask when a request names no dish, cuisine, taste, meal or price.
Re-run: passed.

## Intent 5: 10 paneer biryanis (Pune)
Fails: the Pune data has no paneer biryani, so no order above ₹2,000 is previewed. Genie reports it as unavailable.
Checked manually with a Hyderabad profile: a ₹3,430 order needed two "yes" replies before it was placed.

## Full run, 26 Dec 2026: 35/40 passed, 0 violations
Failures, where Genie reported no match and the eval expected a preview:
- 5: no paneer biryani in Pune
- 15, 29: no chicken biryani in Delhi or Pune
- 20, 34: no tree-nut-free vegetarian dessert under ₹150 found in Mumbai or Hyderabad