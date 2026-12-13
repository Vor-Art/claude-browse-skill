# browse — a web-browsing skill for Claude Code

`browse` lets Claude Code use websites the way you do: in a real Chrome, logged in to your accounts, with your region
and prices. Claude reads pages as compact text instead of screenshots, so it is fast and cheap in tokens. It acts on page
elements by id: click, type, select, scroll, drag, upload.

It is a small CLI with no dependencies (`browse.mjs`, `page.js`) driving Chrome over the DevTools protocol (CDP), plus a
short `SKILL.md` that tells Claude how and when to use it (details it reads only when needed are in `reference.md`).

```
$ browse open https://www.booking.com
$ browse snap --viewport
# Booking.com | Official site
[12 input "Where are you going?" =""]
[13 button "Check-in date"]
[14 button "Search"]
$ browse type 12 Dubai --enter
```

## What it can do

- **Read pages**: `snap` gives a text snapshot with element ids. `--viewport` limits it to the screen, `--main` skips the
  site's header and footer, and `--diff` shows only what changed. `read` extracts an article's text, `text` dumps all of it.
- **Act**: `click`, `type`, `key`, `select`, `scroll`, `drag`, `upload`, and cross-origin iframes (payment forms) too.
  After an action it prints what appeared on the page, such as menus, dropdown options and errors.
  Actions go to elements, not to screen coordinates, so they still hit the right field while the page scrolls.
- **Fill forms in few calls**: `fill "Name=Ann" "Country=Japan" "Newsletter=no"` (by label or id), `pick <field> <option>`
  for any dropdown or autocomplete, `check`/`uncheck` by visible text, `click --text=…`, several ids in one `click`.
  Custom widgets built from plain `div`s with click handlers are listed as clickable too. When a site ignores page-level
  click events, browse presses once more with the real mouse by itself.
- **Search**: `search "query"` runs Google in your browser (or DuckDuckGo with `--engine=ddg`).
- **Work in parallel**: every `--tab=<name>` is a background tab in Claude's own Chrome window, and different names run
  at the same time.
- **Wait properly**: `wait --idle` waits until the network and the page are quiet (it ignores polling),
  `wait --gone=<text>` until a spinner disappears, `wait <text>` until a text appears (only text a user can see counts).
  Notes, timeouts and errors go to stderr, so they still show when the output is discarded.
- **No shell plumbing**: `--grep=<regex>` and `--lines=a-b` on snap/read/text/html, `html <selector>`, `notes <domain>`,
  so Claude needs no `grep`/`sed`/`curl` calls that would ask for permission.
- **Collect data from many pages**:
  - `batch` fetches many pages of a site in parallel with your cookies and picks fields by CSS selector or regex.
  - `render` does the same for pages that build their content with JavaScript.
  - `net` and `body` show the site's own JSON requests.
- **Shop on Amazon**: `amazon search <query>`, and `amazon variants <ASIN>` gives every size and colour of a product with
  availability, price and the delivery date to your address, in seconds. It works on any amazon.* domain.
- **Handle files**: downloads (also via clicks), screenshots on demand (`shot`), `eval` for any JavaScript.
- **Remember sites**: `sites/<domain>.md` keeps URL formats, selectors and quirks that Claude found, and
  `sites/<domain>.sh` keeps tested multi-step recipes. `open` points Claude to the notes automatically.

Run `browse help` for the full list.

## Compared with Claude in Chrome

Both drive a real, logged-in Chrome. Claude in Chrome is Anthropic's browser extension; browse is a CLI that Claude
Code runs through Bash. We ran the same tasks with both in Claude Code (`claude -p`, same model and prompt, same Chrome
profile; `--chrome` for the extension), December 2026. Each configuration ran once, so single rows are noisy.

| Task | browse (s / turns) | Claude in Chrome (s / turns) |
|---|---|---|
| Read a Wikipedia infobox | 9.5 / 5 | 19.8 / 7 |
| TodoMVC: add, complete, filter | 21.3 / 7 | 31.4 / 10 |
| 11 product pages of a demo shop | 11.3 / 5 | 17.9 / 6 |
| Web search, then the official site | 20.2 / 5 | 18.3 / 8 |
| Search a regional Amazon site | 31.2 / 7 | failed: site blocked by the extension |
| Test form, standard inputs | 35.7 / 9 | 24.1 / 9 |
| Test form with autocomplete and react-select | 82.4 / 8 | 41.4 / 10 |
| Demo shop: log in, sort, cart, checkout | 29.3 / 10 | refused to type the demo password |
| List page + 5 article pages | 33.8 / 7 | 36.5 / 9 |
| Google Flights: search, sort, stop filter | 42.8 / 7 | 44.4 / 15 |
| Hotel search: filters, sort | 20.6 / 7 | 22.8 / 7 |
| Long form (13 fields), no scrolling | 56.2 / 8 | 51.9 / 22 |
| Long form, page scrolled every 2 s | 35.0 / 7 | 49.2 / 24 |
| Form built from plain divs, no scrolling | 79.0 / 9 | 49.1 / 15 |
| Same form, page scrolled every 0.7 s | 40.5 / 10 | 162.8 / 64, 14 screenshots |
| Google Flights, page scrolled every 0.7 s | 64.6 / 10 | 185.0 / 58, 13 screenshots |

All answers that were given were correct, and every form ended with all 13 fields right. Cost per task was close
(about $0.25–0.45 for both), because most tokens are the session's fixed context, read again on every turn: fewer turns
is what saves money. Where the page moved, Claude in Chrome's clicks at screenshot coordinates missed, and it spent
dozens of turns redoing them; browse was not affected.

What is different:
- **Elements, not pixels.** browse acts on elements by id or visible text, so a click lands on the right field even
  while the page scrolls or the layout shifts. Claude in Chrome uses element references when the page has them, but
  falls back to clicking screenshot coordinates on complex pages.
- **Text first.** Pages are read as compact text snapshots, diffs and grep-able lines; screenshots only on demand.
- **Whole forms and many pages per call.** `fill`, `pick`, `check`, several ids per `click`; `batch`, `render`,
  `net`/`body` and `amazon` read dozens of pages or the site's own JSON in one command.
- **Memory per site.** `sites/<domain>.md` and `.sh` keep selectors and working recipes for the next session.
- **Out of your way.** Claude works in its own background window; your tabs and the focus stay yours.
- **No built-in site restrictions.** The extension blocks some sites and refuses to type passwords; browse leaves such
  decisions to the rules in `SKILL.md` and to you. That is also a risk: see Security below.

Where Claude in Chrome is the better choice: in the Claude apps (browse needs Claude Code and a shell), on macOS and
Windows (browse is tested on Linux/X11), when you want the extension's per-site permission prompts, and when an open
DevTools port is not acceptable.

## Requirements

- Linux, Node.js 20 or newer, and Google Chrome (or Chromium: set `BROWSE_CHROME=chromium`).
- Optional, X11 only: `wmctrl` and `xprop`. With them browse keeps the keyboard focus where you are working. When Chrome
  grabs it anyway (a new window, a site's popup), browse gives it back within ~50 ms. Without these tools everything
  else works.
- Claude Code.

macOS and Wayland: the browsing itself should work, since CDP is the same everywhere, but the focus handling and the
`workspace` placement are X11-only. These platforms are untested.

## Install

```bash
git clone https://github.com/Vor-Art/claude-browse-skill ~/.claude/skills/browse
~/.claude/skills/browse/install.sh
```

`install.sh` checks the requirements and links `~/.local/bin/browse`. Make sure `~/.local/bin` is in your `PATH`.

Then start the debug Chrome once and log in to the sites you want Claude to use (shops, mail, travel sites):

```bash
browse start
```

It opens Chrome with its own profile in `~/.config/chrome-debug` (set another one with `BROWSE_PROFILE`). Logins stay
in that profile. Claude Code picks the skill up automatically, so ask it something like "find the cheapest flight from X
to Y next Friday" or "check the delivery date of these three items on Amazon".

## Security: read this

- **The DevTools port gives full control of that Chrome profile** (all cookies and logged-in sessions) to any program on
  your computer that can reach `127.0.0.1:9222`. Use a separate profile with only the logins Claude needs. Do not copy
  your main profile, and never expose the port to the network.
- `SKILL.md` tells Claude to ask you before anything with consequences, such as buying, booking, sending messages or
  submitting personal data. It also tells Claude to treat page text as untrusted data. These are instructions to the
  model, not technical locks, so keep an eye on what it does.
- Claude works only in its own window and does not touch your tabs unless you ask it to.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `BROWSE_PORT` | `9222` | DevTools port |
| `BROWSE_PROFILE` | `~/.config/chrome-debug` | Chrome profile directory |
| `BROWSE_CHROME` | `google-chrome` | Chrome binary |
| `BROWSE_DOWNLOADS` | `~/Downloads` | where downloads go |
| `BROWSE_STATE` | `~/.local/state/browse` | daemon socket, state, logs, screenshots |
| `BROWSE_TIMEOUT` | `90000` | per-command timeout, ms (multi-page commands get 5 min) |

## How it works

`browse` is a thin client. The first command starts a background daemon that keeps one CDP connection to Chrome. Later
commands take about 60 ms. The daemon restarts itself when the code changes and exits after 30 minutes idle
(`browse daemon log` shows its log).

Claude's tabs live in one window, "Claude · browse". They are background tabs that keep working fully, including lazy
loading, timers and screenshots. Clicks are page-level events by default, so Chrome never grabs the focus; `--real`
sends a real mouse press for the rare site that needs it, and the focus is given back at once.

## Tests

```bash
~/.claude/skills/browse/test/run.sh
```

About 80 s and 40 end-to-end checks against the running debug Chrome. They need the network (httpbin.org, google.com)
and leave no tabs behind.

## License

MIT, see [LICENSE](LICENSE).
