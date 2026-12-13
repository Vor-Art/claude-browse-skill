# aviasales.ru (flights; checked 2026-12-12)
- Search URL: https://www.aviasales.ru/search/MOW1502DXB22022 = MOW→DXB on 15.02, back 22.02, 2 adults
  (IATA + DDMM + IATA + [DDMM return] + passengers). One way: /search/DXB1702MCT1.
- Results stream in for ~10-15 s: `browse wait --idle`. Cards show "<price> ₽" and "<price> ₽ с багажом", times and IATA codes;
  parsing body innerText with a regex over price → times → airports worked better than selectors (class names are hashed).
