#!/bin/bash
# sletat.ru helpers (checked 2026-12-13). Run: bash ~/.claude/skills/browse/sites/sletat.ru.sh <function> <args…>
# The tab must show a search result list (URL format in sletat.ru.md); sl_ready waits until the search is finished.

# sl_ready TAB -> waits for the search to finish (the indicator is "Ищeм…" with a LATIN e) and the list to settle
sl_ready() {
  browse wait --gone="Ищeм" --max=60000 --tab=$1 >/dev/null 2>&1; browse wait --gone="Ищем" --max=20000 --tab=$1 >/dev/null 2>&1
  browse wait "Показать туры" --max=20000 --tab=$1 >/dev/null 2>&1
}

# sl_offers TAB "Hotel name" -> up to 3 cheapest DIRECT-flight offers: hotel | list price | meal | operator
sl_offers() {
  local T=$1 H=$2 F L ID; F=$(mktemp)
  browse snap --main --tab=$T > $F
  L=$(grep -n -F "link \"$H\"]" $F | head -1 | cut -d: -f1); [ -z "$L" ] && { echo "$H: not on this page (pages: link \"2\"…)"; rm $F; return; }
  ID=$(sed -n "$L,$((L+25))p" $F | grep -m1 -oP '\[\K\d+(?= button "Показать туры)')
  browse click $ID --tab=$T >/dev/null 2>&1; browse wait "История цены" --max=20000 --tab=$T >/dev/null 2>&1
  browse snap --main --tab=$T > $F; L=$(grep -n 'Скрыть туры' $F | head -1 | cut -d: -f1)
  sed -n "$L,$((L+400))p" $F | awk -v H="$H" '
    /presentation "/ {d="no"; m=""}  /"Прямые"/ {d="yes"}
    /clickable "(BB|HB|FB|RO|AI)/ {match($0,/"[^"]*"/); m=substr($0,RSTART+1,2)}
    /^[A-Za-zА-Яа-я]/ && !/:/ {op=$0}
    /История цены/ {match($0,/"[0-9 ]+/); if (d=="yes") print H " | " substr($0,RSTART+1,RLENGTH-1) " | " m " | " op}
    /Показать туры|link "/ && NR>3 {exit}' | head -3
  ID=$(grep -m1 -oP '\[\K\d+(?= button "Скрыть туры)' $F); [ -n "$ID" ] && browse click $ID --tab=$T >/dev/null 2>&1
  rm $F
}

# sl_total TAB "Hotel name" -> opens the cheapest direct offer with breakfast (BB): stars+name | list price | total to pay |
#   New Year dinner | flights | baggage | offer URL (the URL is one operator offer: it expires when prices reload)
sl_total() {
  local T=$1 H=$2 F L ID P LP; F=$(mktemp)
  browse snap --main --tab=$T > $F
  L=$(grep -n -F "link \"$H\"]" $F | head -1 | cut -d: -f1); [ -z "$L" ] && { echo "$H: not on this page"; rm $F; return; }
  ID=$(sed -n "$L,$((L+25))p" $F | grep -m1 -oP '\[\K\d+(?= button "Показать туры)')
  browse click $ID --tab=$T >/dev/null 2>&1; browse wait "История цены" --max=20000 --tab=$T >/dev/null 2>&1
  browse snap --main --tab=$T > $F; L=$(grep -n 'Скрыть туры' $F | head -1 | cut -d: -f1)
  P=$(sed -n "$L,$((L+400))p" $F | awk '/presentation "/{d=0;m=""} /"Прямые"/{d=1} /clickable "(BB|HB|FB|RO)/{m=$0} /История цены/{ if(d && m ~ /BB/){match($0,/\[[0-9]+/); print substr($0,RSTART+1,RLENGTH-1); exit} }')
  [ -z "$P" ] && { echo "$H: no direct BB offer"; rm $F; return; }
  LP=$(grep -oP "\[$P clickable \"\K[0-9 ]+" $F)
  browse click $P --tab=$T >/dev/null 2>&1; browse wait "Итого к оплате" --max=30000 --tab=$T >/dev/null 2>&1
  browse snap --main --tab=$T > $F
  local TITLE TOT DIN FL BG URL
  TITLE=$(head -1 $F | sed 's/^# //; s/ | .*//'); TOT=$(grep -A1 "Итого к оплате" $F | tail -1)
  DIN=$(grep -m1 -oE 'Включён новогодний ужин|Возможна доплата за праздничный ужин' $F)
  URL=$(browse url --tab=$T); FL=$(echo "$URL" | grep -oP 'flight=[^&]*' | sed 's/.*-to-//'); BG=$(grep -m1 -oP 'button "\K[0-9+]+кг' $F)
  echo "$TITLE | list ${LP% } | total $TOT | ${DIN:-dinner: not stated} | $FL | bag $BG | $URL"
  browse back-tab --tab=$T >/dev/null 2>&1
  ID=$(browse snap --main --tab=$T | grep -m1 -oP '\[\K\d+(?= button "Скрыть туры)'); [ -n "$ID" ] && browse click $ID --tab=$T >/dev/null 2>&1
  rm $F
}

"$@"
