#!/bin/bash
# level.travel helpers (checked 2026-12-13). Run: bash ~/.claude/skills/browse/sites/level.travel.sh <function> <args…>
# Several hotels in parallel: start each in its own tab with `&`, then `wait`.

# lt_tour TAB HOTEL_URL ["До <day> <month>"]   (the return-date label exactly as the page shows it)
#   HOTEL_URL = https://level.travel/hotels/<id>-<Name>?search_type=package&adults=2&from=<City>-RU&start_date=YYYY-MM-DD&nights=N
#   Opens the cheapest offer with that return date and prints: total to pay | tour price | New Year dinner | flights | baggage | room.
lt_tour() {
  local T=$1 U=$2 RET=${3:-}
  browse open "$U" --tab=$T >/dev/null 2>&1
  browse wait "С перелетом" --max=45000 --tab=$T >/dev/null 2>&1 || { echo "$T: no tours for these dates"; return; }
  local S ID; S=$(browse snap --main --tab=$T)
  if [ -n "$RET" ]; then ID=$(echo "$S" | grep -A3 -F "$RET" | grep -m1 -oP '\[\K\d+(?= button "[0-9 ]+ ₽ С перелетом)')
  else ID=$(echo "$S" | grep -m1 -oP '\[\K\d+(?= button "[0-9 ]+ ₽ С перелетом)'); fi
  [ -z "$ID" ] && { echo "$T: no offer returning \"$RET\""; return; }
  browse click $ID --tab=$T >/dev/null 2>&1          # the offer opens in a new tab (browse follows it)
  browse wait "Стоимость тура" --max=40000 --tab=$T >/dev/null 2>&1
  S=$(browse snap --main --tab=$T)
  local TOT TP DIN FL TM BG ROOM
  TOT=$(echo "$S" | awk '/Гарантия лучшей цены/{getline; print; exit}')
  TP=$(echo "$S" | grep -m1 -A1 '^Стоимость тура' | tail -1)
  DIN=$(echo "$S" | awk '/^Стоимость тура/{f=1} f&&/^Праздничный ужин/{getline; print; exit} /^## В стоимость входит/{exit}')
  ROOM=$(echo "$S" | grep -m1 -A1 '^## В стоимость входит' | tail -1)
  FL=$(echo "$S" | grep -m2 -oE '(Чартерный|Регулярный|Блочный) рейс [A-Z0-9]+ [0-9]+' | paste -sd'/')
  TM=$(echo "$S" | grep -m1 -E '^[0-9]{2}:[0-9]{2}$'); BG=$(echo "$S" | grep -m1 -oP 'button "\K[0-9]+кг( [0-9]+кг)?')
  echo "$T | total ${TOT:-?} | tour ${TP:-?} | New Year dinner ${DIN:-not listed} | $FL dep $TM | bag ${BG:-?} | $ROOM | $(browse url --tab=$T)"
}

# lt_room TAB  (after lt_tour, same tab) -> description of the room in that offer
lt_room() {
  local T=$1 R; R=$(browse snap --main --tab=$T | grep -m1 -oP '\[\K\d+(?= clickable "Фото и описание номера")')
  [ -z "$R" ] && { echo "$T: no room link"; return; }
  browse click $R --tab=$T >/dev/null 2>&1
  browse snap --tab=$T | awk '/^#### /{f=1} f' | grep -vE '^\[[0-9]+ |^- \[[0-9]+ |Изображения комнаты' | grep -v '^\s*$' \
    | awk '/^# /{exit} {print}' | tr '\n' ' ' | cut -c1-700; echo
}

"$@"
