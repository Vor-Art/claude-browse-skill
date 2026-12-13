# level.travel (package tours; checked 2026-12-13)
Helpers (tested): `bash ~/.claude/skills/browse/sites/level.travel.sh lt_tour <tab> '<hotel URL with dates>' '<return-date label as on the page, e.g. До 22 февр>'`
→ total to pay | tour price | New Year dinner | flights | baggage | room; then `… lt_room <tab>` → room description.
Several hotels: one tab each, run with `&` and `wait`. Room sizes (rendered by JS): `browse render <hotel URLs> --wait='Стандартн'
--js='…matchAll(/(…)\s*·\s*(\d+)\s*м²/g)…'` (the hotel page lists rooms as "Делюкс · 33м²").
- Search URL (sorted by price):
  https://level.travel/search/Moscow-RU-to-Any-AE-departure-15.02.2027-for-7-nights-2-adults-0-kids-1..5-stars?sort_by=price,asc
  City-COUNTRY codes like `Moscow-RU`, `Any-AE` (any resort in the UAE). Extra filters: `&filter_line=1` (first beach line, 2 = second),
  `&filter_regions=11499` (one region; ids come from the page's region filter).
- Results keep loading for ~10 s after the page settles. `browse wait --idle` works (~6 s; the site's constant polling is
  ignored), or wait for a text: `browse wait "С перелетом"` (hotel page), `browse wait "₽"` (search).
- Hotel cards: links `a[href*="/hotels/"]`; price = nearest ancestor whose text has "₽". Extraction that worked:
  `const a=[...document.querySelectorAll('a[href*="/hotels/"]')];const seen=new Set(),out=[];for(const x of a){const h=x.href.split('?')[0];if(seen.has(h))continue;seen.add(h);let c=x;for(let i=0;i<8&&c.parentElement;i++){c=c.parentElement;if(c.innerText.includes('₽')&&c.innerText.length>80)break}out.push(h.replace('https://level.travel/hotels/','')+' | '+c.innerText.replace(/\s+/g,' ').slice(0,200))}return out.join('\n')`
- Hotel ids: `browse search "site:level.travel/hotels <hotel name>"` finds them (/hotels/<id>-<Name>).
- Hotel page with dates: https://level.travel/hotels/<id>-<Hotel_Name>?start_date=2027-02-15&nights=7&search_type=package&adults=2&from=Moscow-RU
  The card price is the tour price. The tour page (/packages/<id>) shows the total to pay: "Стоимость тура" + "Доплаты и сборы"
  + around New Year a mandatory "Праздничный ужин" (gala dinner, ~5-7k for 2). Baggage is shown on the flight ("10кг 23кг" = included).
  Offers are grouped by return date ("До <day> <month>."): button "<price> ₽ С перелетом" opens the tour (operator, flights, baggage);
  "Еще N предложений" expands the other operators. Also on yandex.level.travel (same paths).
- The site's own JSON: `browse net direct_tours` → api.level.travel/search/direct_tours?... (direct flight calendar).
