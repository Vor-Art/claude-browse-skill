# amazon.ae

- Product: `https://www.amazon.ae/dp/<ASIN>?th=1&psc=1` opens that exact variant (always link variants this way, parent ASIN shows a default color/price).
- Search: `https://www.amazon.ae/s?k=<q>&page=N`; results `[data-component-type="s-search-result"]` (data-asin, `.a-price .a-offscreen`, h2 titles, `[data-cy="delivery-recipe"]`). Card delivery is for the default variant only.
- Variants: script text containing `"dimensionValuesDisplayData"` → JSON `{ASIN: [color, size] or [size, color]}`:
  `s.match(/"dimensionValuesDisplayData"\s*:\s*(\{.*?\})\s*,\s*"/s)`
- Buybox text: `#desktop_buybox, #buybox` innerText → price `AED\s?[\d,]+\.\d\d`, delivery "FREE delivery Tuesday, 15 December" / "17 - 19 December" / "AED x delivery from US ..."; "Currently unavailable"/"out of stock" = no offer. Cut at "Deliver to <name>".
- Reviews: `/product-reviews/<ASIN>/?filterByStar=critical` works on .ae (signed in); `[data-hook=review]`, `[data-hook=review-body]`, `[data-hook=format-strip]` (size/color). amazon.com review pages need sign-in; amazon.com dp pages show US price + "Shipping & Import Charges to UAE".
- Orders: `/gp/css/order-history` → "Return or replace items" → `/spr/returns/cart?...` (reason select, then refund method page). Exchange for another size is offered only if that variant is in stock.
- Third-party "FREE delivery 14-16" offers drift later day by day; Amazon-fulfilled ones are next-day.

## Commands (2026-12-13): use these first
`browse amazon search <query>` (ASIN | price | rating | delivery per result) and
`browse amazon variants <ASIN> [--match='^(L|XL) '] [--all] [--no-delivery]` (every size/colour: availability, price, delivery
date and cost to the account's address, sorted by delivery). Work on amazon.com etc. too (--domain=amazon.com, or from a tab there).
How they work, for when Amazon changes something (all from ONE open product tab, ≤ 6 requests in flight, stop on "validateCaptcha"):
- Availability + price of all variants: the twister request the page itself makes,
  `performance.getEntriesByType('resource')` → URL with `twisterDimensionSlotsDefault`; set `asinList=<5 child ASINs>`, fetch,
  split the text on '&&&', JSON.parse each part: p.ASIN, p.Value.content.twisterSlotJson → {isAvailable, price}.
- Delivery date + cost per variant: All Offers, a plain GET:
  `/gp/product/ajax/aodAjaxMain/?asin=<ASIN>&pc=dp&experienceId=aodAjaxMain` → first [data-csa-c-delivery-time] under
  #aod-pinned-offer: data-csa-c-delivery-time, data-csa-c-delivery-price, data-csa-c-delivery-origin-country.
  (The page itself gets the date via a POST to dcp.amazon.* with csrf/slate tokens: do not use that.)
- Fetched /dp/ HTML has price and #availability but not the delivery date.
