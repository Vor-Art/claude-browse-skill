#!/usr/bin/env bash
# Quick end-to-end check of browse (~80 s, 40 checks). Needs the debug Chrome and network (httpbin.org, google.com).
set -u
D=$(cd "$(dirname "$0")" && pwd); T=--tab=selftest; fails=0; TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
T_LAST=$(date +%s%N)
ok() { local r; if eval "$2" >/dev/null 2>&1; then r="ok  "; else r=FAIL; fails=$((fails+1)); fi
  local now=$(date +%s%N); printf '%s %-32s %5.1f s\n' "$r" "$1" "$(( (now - T_LAST) / 10000000 ))e-2"; T_LAST=$now; }
id() { browse snap $T | grep -oP "\[\K\d+(?= $1)" | head -1; }

browse open "file://$D/fixture.html" $T >/dev/null
ok "snapshot shows form"        "browse snap $T | grep -q 'input \"Name'"
ok "label text not duplicated"  "browse snap $T | grep -q 'checkbox \"Agree\" ☐\]' && ! browse snap $T | grep -q '☐\] Agree'"
browse drag "$(id 'slider "Price')" 140 $T >/dev/null
ok "drag slider"                "browse snap $T | grep -qE 'slider \"Price\" =\"(4[5-9]|5[0-5])\"'"
browse drag "$(id 'draggable "card')" --to-text="drop zone" $T >/dev/null
ok "drag and drop"              "browse text $T | grep -q 'dropped card-1'"
N=$(id 'input "Name'); browse type "$N" Ann $T >/dev/null
ok "type + snap --diff"         "browse snap --diff $T | grep -q '^+ .*=\"Ann\"'"
browse click "$(id 'button "Go"')" $T >/dev/null
ok "click"                      "browse text $T | grep -q 'done Ann'"
browse select "$(id 'select')" Two $T >/dev/null
ok "select"                     "browse snap $T | grep -q 'select.*=\"Two\"'"
F=$(id 'input "Customer')
ok "cross-origin iframe read"   "[ -n '$F' ]"
browse type "$F" "Frame Bob" $T >/dev/null
ok "type inside iframe"         "browse snap $T | grep -q 'Frame Bob'"
browse click "$(id 'button "fetchbtn"')" $T >/dev/null; browse wait fetched $T >/dev/null
ok "network log + body"         "browse body \$(browse net probe=browse $T | grep -oP '^#\K\d+' | tail -1) $T | grep -q probe"
browse click "$(id 'link "dl"')" $T > $TMP/dl.out 2>&1
ok "download by click"          "grep -q 'downloaded: .*browse-selftest' $TMP/dl.out"
rm -f ~/Downloads/browse-selftest*.txt
ok "download command"           "browse download https://httpbin.org/robots.txt --out=$TMP/robots.txt $T && grep -q Disallow $TMP/robots.txt"
browse click "$(id 'link "blanklink"')" $T >/dev/null
ok "target=_blank stays in tab" "browse url $T | grep -q page2.html"
browse back $T >/dev/null
browse click "$(id 'button "popup"')" $T >/dev/null
ok "popup followed"             "browse url $T | grep -q 'page2.html?popup'"
browse open https://example.com --tab=selftest2 >/dev/null & browse open https://example.org $T >/dev/null & wait
ok "two tabs in parallel"       "browse url --tab=selftest2 | grep -q example.com && browse url $T | grep -q example.org"
win() { browse tabs | awk -v n="$1" '$1==n && $2=="window" {print $3}'; }
ok "tabs share one window"      "[ -n \"\$(win selftest)\" ] && [ \"\$(win selftest)\" = \"\$(win selftest2)\" ]"
ok "read"                       "browse read $T | grep -qi 'documentation'"
ok "search"                     "[ \$(browse search 'chrome devtools protocol' $T | grep -c '^[0-9]*\. ') -ge 3 ]"

# --- page fixes (fixture 2)
browse open "file://$D/v2.html" $T >/dev/null
ok "display:contents form seen" "browse snap $T | grep -q 'input \"Contents email'"
browse type "$(id 'input "Autofilled')" Ann $T >/dev/null; browse click "$(id 'button "autofill"')" $T >/dev/null
ok "page script edit ≠ user"    "browse snap $T | grep -q 'Autofilled\" =\"set by page\"\]' "
browse type "$(id 'input "Keyed')" abc $T >/dev/null; browse key Backspace $T >/dev/null
ok "own key presses ≠ user"     "browse snap $T | grep -q 'Keyed\" =\"ab\"\]'"
browse type "$(id 'input "UserField')" Ann $T >/dev/null; sleep 0.6
TID=$(browse tabs | awk '$1=="selftest" && $2=="window" {print $4}')
WSF=$(node -e 'process.exit(typeof WebSocket === "undefined" ? 1 : 0)' 2>/dev/null || echo --experimental-websocket)   # Node 20-21
node $WSF --no-warnings "$D/usertype.mjs" "$TID" '#u' ' Lee'
ok "real user edit flagged"     "browse snap $T | grep -q 'UserField\" =\"Ann Lee\" (changed by user; browse had set \"Ann\")'"
browse type "$(id 'input "From city')" Berlin $T > $TMP/sw.out 2>&1
ok "type follows swapped field" "grep -q 'moved the focus' $TMP/sw.out && [ \"\$(browse eval 'return fromq.value' $T)\" = Berlin ]"
ok "eval: if (x) return y"      "[ \"\$(browse eval 'if (1) return 5' $T)\" = 5 ]"
browse click "$(id 'button "menu"')" $T > $TMP/menu.out 2>&1
ok "click shows what appeared"  "grep -q '^+ .*Menu item A' $TMP/menu.out"
ok "click: no visible change"   "browse click \$(browse snap $T | grep -oP '\[\K\d+(?= button \"noop)' | head -1) $T | grep -q 'no visible change'"
node "$D/slowserver.mjs" > $TMP/port & SRV=$!
for i in $(seq 30); do [ -s $TMP/port ] && break; sleep 0.1; done; PORT=$(cat $TMP/port)
browse open "http://127.0.0.1:$PORT/page2.html" --tab=selftest2 >/dev/null
browse batch /fixture.html /page2.html /missing.html --pick='t=title' --pick='p=/second (page)/' --tab=selftest2 > $TMP/batch.out 2>&1
ok "batch fetch + pick"         "grep -q 'fixture.html  t=browse fixture' $TMP/batch.out && grep -q 'page2.html  t=page two | p=page' $TMP/batch.out && grep -q 'missing.html  HTTP 404' $TMP/batch.out"
browse render "http://127.0.0.1:$PORT/jsrender.html?a" "http://127.0.0.1:$PORT/jsrender.html?b" --wait="late content" --js='return document.getElementById("late").textContent' > $TMP/render.out 2>&1
ok "render: JS-built pages"     "grep -q 'jsrender.html?a  late content ?a' $TMP/render.out && grep -q 'jsrender.html?b  late content ?b' $TMP/render.out && ! browse tabs | grep -q '^render-'"
browse open "http://127.0.0.1:$PORT/poll.html" --tab=selftest2 >/dev/null
ok "wait --idle ignores polling" "browse wait --idle --max=15000 --tab=selftest2 | grep -qE '^idle after [0-9]\.' && browse text --tab=selftest2 | grep -q 'poll page ready'"
browse eval "slow($PORT, 2000); return 1" $T >/dev/null
ok "wait --gone"                "browse wait --gone=Searching $T | grep -q '^gone after' && browse text $T | grep -q 'results loaded'"
browse eval "slow($PORT, 2500); return 1" $T >/dev/null
ok "wait --idle"                "browse wait --idle $T | grep -q '^idle after' && browse text $T | grep -q 'results loaded'"
kill $SRV 2>/dev/null
# --- div-only widgets, form commands, visible-text waits, output filters (divform.html)
browse open "file://$D/divform.html" $T >/dev/null
ok "div widgets in snap"        "browse snap $T | grep -q 'clickable \"W2 Manipulation\"'"
ok "wait ignores hidden text"   "browse wait --gone='Loading results' --max=3000 $T | grep -q '^gone after 0' && browse wait --gone=Searching --max=3000 $T | grep -q '^gone after 0'"
browse fill "Full name=Ann" "Country=United Arab Emirates" $T >/dev/null 2>&1
browse check W2 "W3 SLAM" $T >/dev/null 2>&1; browse uncheck W3 $T >/dev/null 2>&1
browse click --text=+ $T >/dev/null 2>&1; browse click --text=Register $T >/dev/null 2>&1
ok "fill/pick/check/click --text" "browse eval 'return result.textContent' $T | grep -qF '{\"name\":\"Ann\",\"country\":\"United Arab Emirates\",\"qty\":\"2\",\"ws\":[\"W2\"]}'"
browse click --text="Trusted only" $T > $TMP/tr.out 2> $TMP/tr.err
ok "ignored click → real press" "grep -q 'real mouse press' $TMP/tr.err && browse text $T | grep -q 'trusted: yes'"
ok "html + --grep, snap --lines" "browse html body --grep=data-k $T | grep -q 'data-k' && [ \$(browse snap --lines=1-2 $T | grep -c 'clickable') -le 2 ]"
ok "notes"                      "browse notes booking.com | grep -q 'site notes'"
browse open "file://$D/v2.html" $T >/dev/null
# --- background tab keeps working (the window's active tab is browse's home tab)
browse scroll bottom $T >/dev/null
ok "lazy load in background tab" "browse text $T | grep -q 'lazy loaded'"
ok "screenshot of background tab" "timeout 5 browse shot $T | grep -q 'shot-.*jpg'"
# --- a new tab does not take the focus (X11 only; run late: a just-created window activates itself after ~1.5 s)
focus_kept() {
  command -v xprop >/dev/null && [ -n "${DISPLAY:-}" ] || return 0
  ( while :; do xprop -root _NET_ACTIVE_WINDOW | awk '{print $NF}'; sleep 0.02; done ) > $TMP/focus & local p=$!
  browse open "file://$D/page2.html" --tab=selftest3 >/dev/null; sleep 0.7; kill $p
  for w in $(sort -u $TMP/focus); do xprop -id "$w" WM_CLASS 2>/dev/null | grep -q chrome-debug && return 1; done; return 0
}
ok "new tab keeps the focus"    "focus_kept && [ \"\$(win selftest3)\" = \"\$(win selftest)\" ]"
browse close $T >/dev/null; browse close --tab=selftest2 >/dev/null; browse close --tab=selftest3 >/dev/null
echo "failures: $fails"; exit $fails
