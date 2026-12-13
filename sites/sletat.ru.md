# sletat.ru (tour aggregator; checked 2026-12-13)
Helpers (tested): `bash ~/.claude/skills/browse/sites/sletat.ru.sh sl_ready <tab>` (wait for the search to finish), then
`… sl_offers <tab> '<Hotel>'` (cheapest direct-flight offers) and `… sl_total <tab> '<Hotel>'` (opens the cheapest direct BB
offer: stars, list price, total to pay, New Year dinner, flights, baggage, offer URL).
- Search URL (skip the form):
  https://sletat.ru/search/from-moscow-to-uae-for-february-nights-7..7-adults-2-kids-zero?datefrom=15%2F02%2F2027&dateto=15%2F02%2F2027&ticketsincluded=true&source_type=b2c
  (city slug as the site writes it, month name in English in the path, dates DD/MM/YYYY url-encoded).
- Results load for 15-40 s. The progress text is "Ищeм…" with a LATIN "e": `wait --gone="Ищем"` never matches it (sl_ready
  waits for both spellings). When the search reaches 100 % the list re-renders and expanded "Показать туры" blocks collapse:
  expand only after it finished.
- Sorting: click `clickable "Цена"` after the search finished (earlier clicks are lost). 20 hotels per page, pages are
  `link "2"`, `link "3"` … under the list. Cards: name, rating (x of 10), N оценок, region, "от <price>".
- "от <price>" is often a connecting flight (e.g. a night flight with a 17 h layover): compare direct offers
  ("Прямые" on the offer; sl_offers lists only those). "Сортировать по" → "Цена" sorts by price.
- The form's dropdowns render at the end of the page (portals): read them from the click output or `snap | grep`.
- Per-hotel line from innerText: hotel name, rating, "ОАЭ, <city>", "Вылет …", "от <price>", "<N> туров", "от <K> операторов".
- A tour's page: sletat.ru/flights/<operator>-<tourId>-<hotelId>?flight=…  It is one operator offer: it still opened with the
  same price ~2 h later, but it dies when the operator reloads prices. For links that last, send a search URL.
- The list price ("от …" / the offer button) can be lower than "Итого к оплате" on the tour page (+ New Year dinner etc.).
