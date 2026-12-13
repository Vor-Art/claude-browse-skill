# travelata.ru (tour aggregator; checked 2026-12-12)
- Search URL (hash params, skip the form):
  https://travelata.ru/search#?fromCity=<id>&toCountry=68&dateFrom=15.02.2027&dateTo=15.02.2027&nightFrom=7&nightTo=7&adults=2&hotelClass=all&meal=all&priceFrom=6000&priceTo=21000000&sort=priceUp
  toCountry=68 UAE; fromCity: pick the city in the form once and read the id from the URL. Results load for ~15 s: `browse wait --idle`.
- Hotel cards: `link "<hotel>"` followed by `clickable "от <price> руб. …"` in snap.
