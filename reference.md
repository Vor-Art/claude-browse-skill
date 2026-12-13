# browse — reference (read when the task needs it)

## Many pages, JS pages, site data
- `browse batch <urls…|-> --pick='price=.price' --pick='sku=/"sku":"(\w+)"/' [--conc=6] [--json]` fetches pages of the
  tab's site in parallel with the user's cookies (no rendering, ~0.3 s per page): one line per URL. Server-rendered data only.
- `browse render <urls…|-> --js='return …' [--wait='<text>'] [--conc=4]`: pages that build their content with JS
  (temporary background tabs, closed afterwards).
- The site's own JSON: `browse net <regex>` lists recorded XHR/fetch responses, `browse body <#n>` prints one.
- Amazon (any amazon.* domain): `browse amazon search <query>` (ASIN | price | rating | delivery | title) and
  `browse amazon variants <ASIN> [--match='^(L|XL) ']` (every size/colour: availability, price, delivery to the user's
  address, sorted by delivery; seconds instead of minutes).

## Parallel tabs
`--tab=<name>` on any command = a separate background tab in browse's window; different names run in parallel (also from
parallel Bash calls/subagents), commands on one name are queued. Default `main`. `browse tabs` lists them;
`browse close --all` closes all of them and the window (only when no other session/subagent uses browse).

## Details
- Clicks are page-level events by default (the Chrome window never grabs focus). If the page does not change at all,
  browse presses once more with the real mouse and says so on stderr; `--real` does that right away, `--no-retry` never.
- `type` clears the field first. If clicking a field opens another one (a popup search box), browse types where the
  focus went and says so.
- Ids are unique for the session and stay valid on the same page; "id N not found" = the page changed → snap.
- `--text=`/`check`/`pick`/`fill` labels work in the top document; inside iframes use ids from snap.
- Cross-origin iframes (payment widgets, embedded forms) are inlined in snap as `[frame url] … [/frame]`; their ids work.
- target=_blank links open in the same tab (`--newtab` keeps a new tab). JS popups: browse follows the new tab; `back-tab` returns.
- Downloads: clicks that download report `downloaded: <path>`; `browse download <url> [--out=f]` saves any URL with the
  page's cookies (PDF in Chrome's viewer → download it, then Read the file). `browse downloads` lists. While the daemon
  runs, ALL downloads of the debug Chrome go to ~/Downloads without a dialog.
- Date/time inputs: ISO (`2026-12-31`, `18:30`). Custom date pickers: click the cells (`click --text="15"` may be ambiguous: use ids).
- Native range sliders: `type <id> <value>`; custom sliders: `drag <id> <dx>`; drag-and-drop: `drag <id> --to=<id>|--to-text=<text>`.
- Dialogs: alert auto-accepted; confirm/prompt dismissed unless `--accept-dialogs`.
- Lazy lists: `scroll down --diff --viewport`; inner scroll containers: `scroll down --at=<id>`.
- `eval` code is wrapped in a function when it uses `return`; `eval - <<'JS'` reads the code from stdin.
- `browse shot [--full] [--id=N]` → jpeg path (Read it): only when text is not enough (date grids, captchas, maps, layout).
- Captcha, 2FA, login prompts: `browse show` (raises the window with that tab, takes the focus), ask the user to solve it,
  then `browse hide`. `browse workspace auto|N` moves the window to a spare/numbered workspace (default `off`).
- Setup: port, profile, Chrome binary, downloads: BROWSE_PORT, BROWSE_PROFILE (`~/.config/chrome-debug`), BROWSE_CHROME,
  BROWSE_DOWNLOADS. The daemon starts on the first command (≈60 ms per later command), restarts when the code changes,
  exits after 30 min idle; `browse daemon log`.

## Site notes and recipes
`open` prints `sites/<domain>.md` once per tab (and `sites/_shopify.md` on Shopify shops); `browse notes [domain]`
prints them again. After a site took real exploration (URL formats, selectors, slow loading, an API seen in `browse net`),
write or update `~/.claude/skills/browse/sites/<domain>.md` (short: facts, URL patterns, the extraction JS that worked).
Multi-step recipes that worked go into `sites/<domain>.sh` as functions (see level.travel.sh, sletat.ru.sh).
After editing browse.mjs/page.js run `~/.claude/skills/browse/test/run.sh` (~65 s; leaves no tabs).

## The user may edit the form at the same time
`snap` marks fields the user typed into: `(changed by user; browse had set "X")`, or `(edited by user)`. Only real user
input counts. The user's value wins: do not overwrite or retype it, do not stop or ask — continue, and mention it briefly
in the reply ("noticed you changed Name to …, kept your value"); if it conflicts with the task, say so, still keep it.
