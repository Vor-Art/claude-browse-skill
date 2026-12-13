# booking.com (checked 2026-12-10)
- Search URL: https://www.booking.com/searchresults.html?ss=<city>&checkin=YYYY-MM-DD&checkout=YYYY-MM-DD&group_adults=2&no_rooms=1&order=price
  (order=price → cheapest first; may redirect once through a challenge with chal_t=…, then loads normally)
- Cards: [data-testid=property-card]; inside: [data-testid=title], [data-testid=price-and-discounted-price], [data-testid=review-score]
- Hotel title links open a new tab (browse switches automatically).
- Prices are in the account's currency; "+ налоги и сборы" line holds taxes.
