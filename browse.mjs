#!/usr/bin/env node
// browse — drive the debug Chrome over CDP like a user, read pages as compact text.
// `browse <cmd>` is a thin client; a background daemon (auto-started, exits after 30 min idle)
// keeps one CDP connection: named tabs, network log, downloads, cross-origin frames, snapshot diffs.
// No dependencies. Node >= 22 has WebSocket built in; on Node 20-21 browse restarts itself with --experimental-websocket.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn, spawnSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const DIR = path.dirname(SELF);
const LIB_PATH = path.join(DIR, 'page.js');
const VERSION = String(fs.statSync(SELF).mtimeMs) + '/' + String(fs.statSync(LIB_PATH).mtimeMs);
const PORT = +(process.env.BROWSE_PORT || 9222);
const HOST = `http://127.0.0.1:${PORT}`;
const STATE_DIR = process.env.BROWSE_STATE || path.join(os.homedir(), '.local/state/browse');
const PROFILE = process.env.BROWSE_PROFILE || path.join(os.homedir(), '.config/chrome-debug');
const DL_DIR = process.env.BROWSE_DOWNLOADS || path.join(os.homedir(), 'Downloads');
const SOCK = path.join(STATE_DIR, 'daemon.sock');
const LOG = path.join(STATE_DIR, 'daemon.log');
const STATE = path.join(STATE_DIR, 'state.json');
const IDLE_MS = 30 * 60 * 1000;
const CMD_TIMEOUT = +(process.env.BROWSE_TIMEOUT || 90000);
const LONG_CMDS = new Set(['render', 'batch', 'amazon']);   // many pages per command: 5 min
const cmdTimeout = (cmd) => (LONG_CMDS.has(cmd) ? Math.max(CMD_TIMEOUT, 300000) : CMD_TIMEOUT);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (u, n = 140) => (u && u.length > n ? u.slice(0, n - 1) + '…' : u);
const fmtSize = (b) => (b == null ? '?' : b < 1024 ? b + 'B' : b < 1048576 ? (b / 1024).toFixed(1) + 'kB' : (b / 1048576).toFixed(1) + 'MB');

function parseFlags(args) {
  const flags = {}, pos = [];
  for (const a of args) {
    if (a.startsWith('--')) {
      const i = a.indexOf('='), k = i < 0 ? a.slice(2) : a.slice(2, i), v = i < 0 ? true : a.slice(i + 1);
      flags[k] = k in flags && k === 'pick' ? [].concat(flags[k], v) : v;   // --pick may repeat
    }
    else pos.push(a);
  }
  return { flags, pos };
}

async function http(p) {
  const r = await fetch(HOST + p, { signal: AbortSignal.timeout(3000) });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}
async function chromeUp() { try { await http('/json/version'); return true; } catch { return false; } }

const HELP = `browse — drive the debug Chrome (port ${PORT}) like a user, read pages as text
Every page command accepts --tab=<name> (default "main"); each name is a background tab in browse's own Chrome window;
different names run in parallel.
  start                      launch debug Chrome (profile ${PROFILE}) if not running (other commands do it automatically)
  status | daemon stop | daemon log
  open <url>                 navigate (creates the tab on first use)
  search <query> [--n=10] [--engine=ddg]   web search in the browser → numbered results
  read [--max=N]             main text of an article/page (headings, paragraphs, lists, tables)
  snap [--diff] [--viewport] [--main] [--max=N]   --main: skip site header/nav/footer/sidebars
                             text snapshot; interactive elements as [id kind "label"]; --diff: only changes since last snap
       snap/read/text/html/notes take --grep=<regex> (matching lines) and --lines=40-80 (a range): no pipes needed
  text [--max=N]             plain innerText of the page
  html [css selector]        compact HTML of an element (default body): no scripts/styles/svg, few attributes
  notes [domain] | notes --list   saved notes and recipes for a site (open prints them once per tab)
  links [regex]              visible links: [id] text → url
  click <id> [<id>…] | click --text=<visible text>   [--double|--right|--newtab|--real|--no-retry]
                             default: page-level click events (window keeps out of your way); when the page does not
                             change at all, browse presses once more with the real mouse (--real does that right away;
                             Chrome grabs focus, browse gives it back). target=_blank opens in the same tab unless --newtab
  check|uncheck <id|text>…   tick/untick checkboxes, radios, switches (native, ARIA or custom); reports the state
  pick <id|label> <option>   choose in any dropdown: native select, custom list, autocomplete/combobox (types, then
                             clicks the option that shows up)
  fill <id|label>=<value>…   fill a form in one call: text/date fields, selects, checkboxes (=yes/no), custom dropdowns
  hover <id>
  type <id> <text> [--append] [--enter] [--real]
  key <Key|Ctrl+X>...        Enter Tab Escape Backspace ArrowDown … or a char
  select <id> <option text|value>         native <select> only
  upload <id> <file>...
  scroll [down|up|top|bottom|<px>] [--at=<id>]
  drag <id> <dx> [dy] | drag <id> --to=<id> | --to-text=<text>   sliders, drag-and-drop [--real]
  wait <text> | --idle | --gone=<text> | <ms>   [--max=ms]
                             text appears (15 s) / network + page quiet (30 s) / text disappears (30 s) / sleep;
                             only text a user can see counts. Timeouts and notes go to stderr (visible with >/dev/null)
  eval <js|-> [--in=<id>]    run JS in the page (or in the frame holding element id); 'return' for statements
  net [regex] [--all] [--n=50]   network responses recorded for this tab: #n status type mime size url
  body <#n> [--out=file] [--max=N]   response body of a recorded request
  fetch <url> [--max=N]      GET from the page context (with its cookies), prints text
  download <url> [--out=file]        save any URL with the page's cookies (default dir ${DL_DIR})
  downloads                  recent downloads (clicks that download are reported automatically)
  console                    recent browser log entries for this tab
  shot [--full] [--id=N]     screenshot → jpeg path (read it with the Read tool)
  batch <url…|-> --pick='name=css selector[@attr]' --pick='name=/regex/' [--conc=6] [--json]
                             fetch many pages of the tab's site in parallel (with its cookies, no rendering) and pick
                             fields from each: one line per URL. URLs relative to the tab's page or same-site; '-' = stdin
  render <url…|-> --js='code' [--wait=text] [--conc=4]
                             open each URL in a temporary background tab (pages that build their content with JS),
                             wait (for the text, or until the page settles), run the code, close the tab: one line per URL
  amazon search <query> [--n=20]          Amazon results: ASIN | price | rating | delivery | title (any amazon.* domain)
  amazon variants <ASIN|url> [--match=re] [--all] [--no-delivery]
                             every size/colour of a product: availability, price, delivery date and cost to the user's
                             address, sorted by delivery (~2-15 s for 100 variants instead of minutes of page loads)
  url | back | forward | reload
  show | hide                show this tab to the user (captcha, login: raises the window, takes focus) / give the focus back
  workspace [off|auto|N]     where browse's window lives: off = current workspace (default), auto = a spare one, N = workspace N
  tabs [--all] | use <targetId> | back-tab | close [--all]
click/type/key/select/check/pick/fill print what appeared on the page (up to 15 lines; "no visible change" if nothing did).
Action commands (click type key select scroll open back …) accept --diff: the full snapshot diff after the action.
Global: --accept-dialogs (accept confirm/prompt dialogs instead of dismissing)`;

// =====================================================================================
// client
// =====================================================================================
function request(obj, timeout = CMD_TIMEOUT + 15000) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection(SOCK);
    let buf = '';
    const t = setTimeout(() => { s.destroy(); const e = new Error('daemon did not answer in time'); e.code = 'TIMEOUT'; reject(e); }, timeout);
    s.on('connect', () => s.write(JSON.stringify(obj) + '\n'));
    s.on('data', (d) => { buf += d; });
    s.on('end', () => { clearTimeout(t); try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
    s.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}

function spawnDaemon() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const out = fs.openSync(LOG, 'a');
  spawn(process.execPath, [...process.execArgv, SELF, '__daemon'],
    { detached: true, stdio: ['ignore', out, out] }).unref();
}

async function waitDaemon(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { await request({ ping: true }, 1000); return true; } catch {} await sleep(150); }
  return false;
}

const NO_THROTTLE = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];
async function startChrome(auto = false) {
  if (await chromeUp()) { console.log('debug Chrome already running on port ' + PORT); return 0; }
  const bin = process.env.BROWSE_CHROME || 'google-chrome';
  spawn(bin, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
    // no startup window / session restore: only browse's own windows appear (the user opens one when they need it)
    ...(auto ? ['--no-startup-window'] : []), ...NO_THROTTLE],
    { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 60; i++) {
    if (await chromeUp()) { (auto ? console.error : console.log)(auto ? 'browse: started debug Chrome' : 'started'); return 0; }
    await sleep(250);
  }
  console.error('browse: Chrome did not open port ' + PORT + ' in 15 s'); return 1;
}

async function clientMain(argv) {
  const cmd = argv[0];
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') { console.log(HELP); return 0; }
  if (cmd === 'start') return startChrome();
  if (cmd === 'daemon') {
    if (argv[1] === 'stop') { try { await request({ stop: true }, 3000); console.log('daemon stopped'); } catch { console.log('daemon not running'); } return 0; }
    if (argv[1] === 'log') { try { console.log(fs.readFileSync(LOG, 'utf8').split('\n').slice(-40).join('\n')); } catch { console.log('(no log)'); } return 0; }
    console.log('daemon stop | daemon log'); return 1;
  }
  const { pos } = parseFlags(argv.slice(1));
  let stdin;
  if ((cmd === 'eval' && (!pos.length || pos[0] === '-')) || ((cmd === 'batch' || cmd === 'render') && pos[0] === '-')) stdin = fs.readFileSync(0, 'utf8');
  const req = { argv, cwd: process.cwd(), version: VERSION, stdin };
  for (let i = 0; i < 3; i++) {
    let res;
    try { res = await request(req, cmdTimeout(cmd) + 15000); }
    catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ECONNREFUSED') { console.error('browse: ' + e.message); return 1; }
      if (!(await chromeUp()) && (await startChrome(true)) !== 0) return 1;
      spawnDaemon();
      if (!(await waitDaemon(10000))) { console.error('browse: daemon did not start, see ' + LOG); return 1; }
      continue;
    }
    if (res.restart) { await sleep(400); continue; }   // daemon runs older code: it exits, next loop respawns
    if (res.out) process.stdout.write(res.out.endsWith('\n') ? res.out : res.out + '\n');
    if (res.err) process.stderr.write(res.err.endsWith('\n') ? res.err : res.err + '\n');   // notes and errors survive >/dev/null
    return res.code;
  }
  console.error('browse: could not reach the daemon'); return 1;
}

// =====================================================================================
// daemon
// =====================================================================================
let cdp;                         // browser-level connection (flatten sessions)
const tabs = new Map();          // name -> tab
const bySession = new Map();     // sessionId -> tab | frame
const downloads = new Map();     // guid -> {name, url, state, path, received}
let PAGE_LIB = '';
let lastReq = Date.now();
const dlog = (...a) => console.log(new Date().toISOString(), ...a);

function connect(wsUrl, onEvent) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pend = new Map();
    ws.onerror = () => reject(new Error('cannot connect to ' + wsUrl));
    ws.onclose = () => { for (const { rej } of pend.values()) rej(new Error('CDP connection closed')); pend.clear(); conn.onclose && conn.onclose(); };
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
      else if (m.method) { try { onEvent(m); } catch (e) { dlog('event error', e.message); } }
    };
    const conn = {
      send(method, params = {}, sessionId) {
        const i = ++id;
        ws.send(JSON.stringify(sessionId ? { id: i, method, params, sessionId } : { id: i, method, params }));
        return new Promise((res, rej) => pend.set(i, { res, rej }));
      },
      close() { try { ws.close(); } catch {} },
    };
    ws.onopen = () => resolve(conn);
  });
}

// ---------- state ----------
function loadState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function persist() {
  const st = loadState();
  st.tabs = st.tabs || {};
  for (const t of tabs.values()) st.tabs[t.name] = { targetId: t.targetId, own: t.own, prev: t.prev };
  fs.writeFileSync(STATE, JSON.stringify(st));
}
function nextId(v) {
  const st = loadState();
  if (v === undefined) return st.nextId || 1;
  st.nextId = v; fs.writeFileSync(STATE, JSON.stringify(st));
}

function activeWindow() {
  try { return execSync('xprop -root _NET_ACTIVE_WINDOW', { timeout: 1000 }).toString().match(/0x[0-9a-f]+/)[0]; } catch { return null; }
}

// ---------- events ----------
function onEvent(m) {
  const { method, params, sessionId } = m;
  if (!sessionId) {
    switch (method) {
      case 'Target.targetCreated': {
        const ti = params.targetInfo;
        if (ti.type === 'page') spawned(ti);
        if (ti.type === 'page' && ti.openerId) for (const t of tabs.values()) if (t.targetId === ti.openerId) {
          t.popups.push(ti.targetId);
          if (t.focusOwner) guardFocus(2500, t.focusOwner);   // a site popup activates Chrome's window: give the focus back now
        }
        break;
      }
      case 'Target.targetInfoChanged': {
        const ti = params.targetInfo;
        if (ti.type === 'page') spawned(ti);
        for (const t of tabs.values()) { const f = t.frames.get(ti.targetId); if (f) f.url = ti.url; }
        break;
      }
      case 'Target.detachedFromTarget': {
        const o = bySession.get(params.sessionId);
        if (o && !o.tab) { bySession.delete(params.sessionId); if (tabs.get(o.name) === o) { o.dead = true; tabs.delete(o.name); } }
        break;
      }
      case 'Browser.downloadWillBegin':
        downloads.set(params.guid, { guid: params.guid, url: params.url, name: params.suggestedFilename, state: 'inProgress', t: Date.now() });
        break;
      case 'Browser.downloadProgress': {
        const d = downloads.get(params.guid); if (!d) break;
        d.state = params.state; d.received = params.receivedBytes;
        if (params.state === 'completed') d.path = params.filePath || locateDownload(d.name);
        break;
      }
    }
    return;
  }
  const owner = bySession.get(sessionId);
  if (!owner || owner.tab) return;            // frame sessions: nothing to track
  const tab = owner;
  switch (method) {
    case 'Page.frameStartedLoading': if (params.frameId === tab.mainFrame) { tab.loading = true; tab.dcl = false; tab.navs = (tab.navs || 0) + 1; } break;
    case 'Page.domContentEventFired': tab.dcl = true; break;
    case 'Page.frameStoppedLoading': if (params.frameId === tab.mainFrame) tab.loading = false; break;
    // a new document: requests of the old one are dead (not all of them report loadingFailed)
    case 'Page.frameNavigated': if (!params.frame.parentId) tab.inflight.clear(); break;
    case 'Page.javascriptDialogOpening': {
      const accept = tab.acceptDialogs || params.type === 'alert' || params.type === 'beforeunload';
      tab.notes.push(`[dialog ${params.type}: "${params.message}" → ${accept ? 'accepted' : 'dismissed (use --accept-dialogs to accept)'}]`);
      cdp.send('Page.handleJavaScriptDialog', { accept }, sessionId).catch(() => {});
      break;
    }
    case 'Network.requestWillBeSent':
      if (/^(XHR|Fetch|Document)$/.test(params.type || '')) {
        let key = params.request.url; try { const u = new URL(key); key = u.origin + u.pathname; } catch {}
        tab.inflight.set(params.requestId, { t: Date.now(), key });
        tab.reqHist.push({ t: Date.now(), key }); if (tab.reqHist.length > 400) tab.reqHist.shift();
      }
      break;
    case 'Network.loadingFailed': tab.inflight.delete(params.requestId); break;
    case 'Network.responseReceived': {
      const r = params.response;
      tab.net.push({ n: ++tab.netSeq, requestId: params.requestId, url: r.url, status: r.status, mime: r.mimeType, type: params.type, size: null });
      if (tab.net.length > 600) tab.net.shift();
      break;
    }
    case 'Network.loadingFinished': {
      tab.inflight.delete(params.requestId);
      for (let i = tab.net.length - 1; i >= 0 && i >= tab.net.length - 200; i--) if (tab.net[i].requestId === params.requestId) { tab.net[i].size = params.encodedDataLength; break; }
      break;
    }
    case 'Log.entryAdded': tab.log.push(params.entry); if (tab.log.length > 100) tab.log.shift(); break;
    case 'Target.attachedToTarget': {
      const ti = params.targetInfo;
      if (ti.type === 'iframe') {
        const fr = { tab, key: ti.targetId, frameId: ti.targetId, sessionId: params.sessionId, url: ti.url };
        tab.frames.set(ti.targetId, fr); bySession.set(params.sessionId, fr);
      }
      cdp.send('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {});
      break;
    }
    case 'Target.detachedFromTarget': {
      const fr = bySession.get(params.sessionId);
      if (fr && fr.tab) { fr.tab.frames.delete(fr.key); bySession.delete(params.sessionId); }
      break;
    }
  }
}

function locateDownload(name) {
  try {
    const stem = path.parse(name).name;
    const c = fs.readdirSync(DL_DIR).filter((f) => f.startsWith(stem) && !f.endsWith('.crdownload'))
      .map((f) => ({ f, t: fs.statSync(path.join(DL_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    return c.length ? path.join(DL_DIR, c[0].f) : path.join(DL_DIR, name);
  } catch { return path.join(DL_DIR, name); }
}

// requests that still count as "the page is loading": not long-polls (> 10 s) and not polling, i.e. the same
// URL path requested 3+ times in the last 20 s (sites that ask the server every few seconds never go idle)
// XHR/fetch/document requests in flight; maxAge: ignore requests older than that (long-polls, hung beacons)
function busyRequests(tab, maxAge = 10000) {
  const now = Date.now(), seen = new Map();
  for (const h of tab.reqHist) if (now - h.t < 20000) seen.set(h.key, (seen.get(h.key) || 0) + 1);
  let n = 0;
  for (const [k, r] of tab.inflight) {
    if (now - r.t > 10000) { tab.inflight.delete(k); continue; }
    if (now - r.t > maxAge || (seen.get(r.key) || 0) >= 3) continue;
    n++;
  }
  return n;
}

// ---------- window placement (X11 + wmctrl): optional, browse's window may live on its own workspace ----------
function sh(cmd) { try { return execSync(cmd, { timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return ''; } }
function wsInfo() {
  const lines = sh('wmctrl -d').trim().split('\n').filter(Boolean);
  return { count: lines.length, cur: lines.findIndex((l) => /^\d+\s+\*/.test(l)) };
}
async function xWindowOf(tab) {
  if (tab.xwin && sh(`xprop -id ${tab.xwin} _NET_WM_NAME`)) return tab.xwin;
  const probe = 'browse-' + Math.random().toString(36).slice(2, 10);
  let old = '';
  try { old = await ev(tab, 'document.title'); await ev(tab, `document.title = ${JSON.stringify(probe)}`); } catch { return null; }
  let w = null;
  for (let i = 0; i < 20 && !w; i++) {   // only the window's active tab title shows up in wmctrl
    const l = sh('wmctrl -l').split('\n').find((x) => x.includes(probe));
    if (l) w = l.split(/\s+/)[0]; else await sleep(50);
  }
  await ev(tab, `document.title = ${JSON.stringify(old)}`).catch(() => {});
  tab.xwin = w;
  return w;
}
function wsMode() { const m = loadState().workspace; return m === undefined ? 'off' : m; }   // 'off' (default) | 'auto' | 1-based number
function browseWorkspace() {
  const { count, cur } = wsInfo();
  if (count < 2) return null;
  const mode = wsMode();
  if (mode === 'off') return null;
  if (mode !== 'auto') return { idx: Math.min(+mode - 1, count - 1), cur };
  // auto: keep using the remembered workspace while it holds only browse windows, else the last (empty) one
  const st = loadState();
  const ours = new Set([...tabs.values()].map((t) => t.xwin).filter(Boolean).map((w) => parseInt(w, 16)));
  const onWs = (i) => sh('wmctrl -l').split('\n').filter((l) => l.trim() && +l.split(/\s+/)[1] === i).map((l) => parseInt(l.split(/\s+/)[0], 16));
  let idx = st.wsIndex;
  if (idx == null || idx >= count || onWs(idx).some((w) => !ours.has(w))) idx = count - 1;
  if (st.wsIndex !== idx) { st.wsIndex = idx; fs.writeFileSync(STATE, JSON.stringify(st)); }
  return { idx, cur };
}
async function placeWindow(tab, { force = false } = {}) {
  const w = await xWindowOf(tab); if (!w) return null;
  const ws = browseWorkspace(); if (!ws) return null;
  if (ws.idx === ws.cur && !force) return ws.idx;   // the user is looking at the browse workspace: leave it visible
  sh(`wmctrl -i -r ${w} -t ${ws.idx}`);
  return ws.idx;
}

// ---------- tabs ----------
function newTab(name) {
  return { name, net: [], netSeq: 0, log: [], notes: [], popups: [], frames: new Map(), frameRanges: [],
    mine: {}, inflight: new Map(), reqHist: [], queue: Promise.resolve(), lastSnap: null, own: [], prev: null, loading: false };
}

const S = (target, method, params) => cdp.send(method, params || {}, target.sessionId);

const LISTEN_JS = `(() => { const K = Symbol.for('browse.listeners'); if (window[K]) return;
  const S = new WeakSet(); Object.defineProperty(window, K, { value: S });
  const T = new Set(['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']);
  const P = EventTarget.prototype;
  P.addEventListener = new Proxy(P.addEventListener, { apply(f, self, args) {
    try { if (self && self.nodeType === 1 && T.has(args[0])) S.add(self); } catch (e) {}
    return Reflect.apply(f, self, args); } });
})();`;
async function attach(tab, targetId) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  if (tab.sessionId) { bySession.delete(tab.sessionId); cdp.send('Target.detachFromTarget', { sessionId: tab.sessionId }).catch(() => {}); }
  Object.assign(tab, { targetId, sessionId, frames: new Map(), loading: false, domOn: false, lastSnap: null, popups: [] });
  bySession.set(sessionId, tab);
  await S(tab, 'Page.enable');
  await S(tab, 'Page.addScriptToEvaluateOnNewDocument', { source: LISTEN_JS }).catch(() => {});
  await S(tab, 'Network.enable', { maxTotalBufferSize: 50e6, maxResourceBufferSize: 10e6 }).catch(() => {});
  await S(tab, 'Log.enable').catch(() => {});
  await S(tab, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await S(tab, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] })
    .catch(() => S(tab, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }));
  const ft = await S(tab, 'Page.getFrameTree');
  tab.mainFrame = ft.frameTree.frame.id;
}

async function targetAlive(id) { try { const r = await cdp.send('Target.getTargetInfo', { targetId: id }); return r.targetInfo.type === 'page'; } catch { return false; } }

// browse's own Chrome window: a "home" tab (Claude · browse) plus one background tab per --tab name.
// Chrome puts Target.createTarget tabs (without newWindow) into its last active window, quietly. A new window
// activates itself about 1.5 s after it appears, which makes it Chrome's last active window: browse gives the
// focus straight back (guardFocus), and from then on new tabs land in it without any focus change. If the user
// activated another debug-Chrome window meanwhile, the tab lands there: browse closes it and opens it from the
// home tab instead (a trusted Ctrl+Enter on a link: a background tab in our window; it activates the window,
// guardFocus gives the focus back, and our window is the last active one again).
// Not used: synthetic Ctrl+clicks (Chrome opens those in the foreground, an anti-pop-under rule), window.open,
// Target.activateTarget, real mouse presses: all take the focus.
const HOME_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent('<title>Claude · browse</title><body style="font:15px sans-serif;color:#666;margin:3em">' +
  'Claude\'s browse tabs live in this window and keep working in the background.<br>Closing the window closes them.</body>');
const pendingSpawn = new Map();   // token -> resolve(targetId)
function spawned(ti) {
  for (const [tok, res] of pendingSpawn) if ((ti.url || '').includes(tok)) { pendingSpawn.delete(tok); res(ti.targetId); }
}
const winOf = async (targetId) => { try { return (await cdp.send('Browser.getWindowForTarget', { targetId })).windowId; } catch { return null; } };
const home = { targetId: null, sessionId: null };
async function homeSession(targetId) {
  if (home.targetId !== targetId || !home.sessionId) {
    home.targetId = targetId;
    home.sessionId = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, home.sessionId).catch(() => {});
  }
  return home.sessionId;
}
// open a background tab next to `origin` (the active home tab of our window)
async function spawnFrom(originId, sessionId) {
  const tok = 'browse-new-' + Math.random().toString(36).slice(2, 10);
  const got = new Promise((res) => { pendingSpawn.set(tok, res); setTimeout(() => { pendingSpawn.delete(tok); res(null); }, 3000); });
  const E = (expression) => cdp.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
  try {
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {});
    const ok = await E(`(() => { const a = document.createElement('a'); a.id = '__browse_spawn'; a.href = ${JSON.stringify('about:blank#' + tok)}; a.rel = 'noopener';
      a.textContent = '.'; a.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0';
      window.__browsePrevFocus = document.activeElement; (document.body || document.documentElement).append(a); a.focus(); return document.activeElement === a; })()`);
    if (ok.result && ok.result.value) {
      const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 2 };
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k }, sessionId);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k }, sessionId);
    }
  } catch (e) { dlog('spawn from', originId, e.message); }
  E(`(() => { document.getElementById('__browse_spawn')?.remove(); const p = window.__browsePrevFocus; delete window.__browsePrevFocus;
    if (p && p !== document.body && p.focus) p.focus({ preventScroll: true }); return 1; })()`).catch(() => {});
  const id = await got;
  if (id && (await winOf(id)) !== (await winOf(originId))) { await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {}); return null; }
  return id;
}
// for `ms`: whenever a debug-Chrome window takes the focus from the user's window, give it back
function guardFocus(ms, user = activeWindow()) {
  if (!user) return;
  const isChrome = (w) => sh(`xprop -id ${w} WM_CLASS`).includes(path.resolve(PROFILE));   // "google-chrome (<profile dir>)"
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (Date.now() - t0 > ms) { clearInterval(iv); return; }
    const a = activeWindow();
    if (a && a !== user && isChrome(a)) { sh(`wmctrl -i -a ${user}`); dlog('guardFocus: gave the focus back', Date.now() - t0, 'ms'); }
  }, 40);
}
async function spawnTab() {
  const st = loadState();
  const ours = st.homeId && await targetAlive(st.homeId) ? await winOf(st.homeId) : null;
  if (ours != null) {
    // 1. quiet: Chrome's last active window, normally ours
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', background: true });
    if ((await winOf(targetId)) === ours) { dlog('spawn: quiet'); return targetId; }
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    // 2. from the home tab (a brief focus change, given back at once)
    dlog('spawn: quiet tab landed in another window, via home'); guardFocus(1500);
    try { const id = await spawnFrom(st.homeId, await homeSession(st.homeId)); if (id) return id; } catch (e) { dlog('home spawn', e.message); }
  }
  // 3. no home tab (first use, or the user closed it): a new window with a home tab
  dlog('spawn: new window'); guardFocus(3500);
  const { targetId } = await cdp.send('Target.createTarget', { url: HOME_URL, newWindow: true, background: true });
  st.homeId = targetId; st.windowId = await winOf(targetId); fs.writeFileSync(STATE, JSON.stringify(st));
  const sid = await homeSession(targetId);
  await placeWindow({ name: 'home', sessionId: sid, targetId }).catch((e) => dlog('place window', e.message));
  guardFocus(1500);
  return (await spawnFrom(targetId, sid)) || (await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true })).targetId;
}
let spawnLock = Promise.resolve();
async function getTab(name, { create = false, bare = false } = {}) {
  let tab = tabs.get(name);
  if (tab && !tab.dead && await targetAlive(tab.targetId)) return tab;
  tabs.delete(name);
  const rec = (loadState().tabs || {})[name];
  tab = newTab(name);
  if (rec && rec.targetId && await targetAlive(rec.targetId)) {
    await attach(tab, rec.targetId); tab.own = rec.own || [rec.targetId]; tab.prev = rec.prev || null;
  } else {
    if (bare) { tabs.set(name, tab); return tab; }     // `use` attaches it to an existing tab: no blank tab needed
    if (!create) throw new Error(`no tab "${name}" yet; run: browse open <url>${name !== 'main' ? ' --tab=' + name : ''}`);
    const prev = spawnLock; let release; spawnLock = new Promise((r) => { release = r; });
    await prev;
    try {
      const t2 = tabs.get(name);
      if (t2 && !t2.dead && await targetAlive(t2.targetId)) return t2;
      const targetId = await spawnTab();
      await attach(tab, targetId); tab.own = [targetId];
      tabs.set(name, tab);
    } finally { release(); }
  }
  tabs.set(name, tab); persist();
  return tab;
}

// ---------- evaluation ----------
async function ev(target, expr, { byValue = true } = {}) {
  const params = { expression: expr, awaitPromise: true, returnByValue: byValue, userGesture: true };
  for (let attempt = 0; ; attempt++) {
    if (target.inProcess) params.contextId = target.contextId;
    let r;
    try { r = await cdp.send('Runtime.evaluate', params, target.sessionId); }
    catch (e) {
      if (target.inProcess && attempt === 0 && /context/i.test(e.message)) { await isolatedWorld(target); continue; }
      throw e;
    }
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('page JS error: ' + (d.exception?.description || d.exception?.value || d.text));
    }
    return byValue ? r.result.value : r.result;
  }
}
// every call into the page library marks the document busy (browse is acting: input events are not the user's);
// runTab marks it idle again when the command ends
const B = (target, expr, opts) => {
  const owner = target.tab || target; (owner.libT || (owner.libT = new Set())).add(target);
  return ev(target, PAGE_LIB + ';\n__browse.busy = 1;\n' + expr, opts);
};
async function setBusy(tab, on) {
  const ts = tab.libT || new Set();
  for (const t of ts) if (t.tab && t.tab.frames.get(t.key) !== t) ts.delete(t);   // frames that are gone
  await Promise.all([...ts].map((t) => ev(t, `window.__browse && window.__browse.setBusy && __browse.setBusy(${on ? 1 : 0})`).catch(() => {})));
}

async function isolatedWorld(fr) {
  const r = await cdp.send('Page.createIsolatedWorld', { frameId: fr.frameId, worldName: 'browse', grantUniveralAccess: true }, fr.tab.sessionId);
  fr.contextId = r.executionContextId;
}

// Waits until the page is usable, not until it is fully loaded: the DOM is parsed (images, fonts and
// iframes may still load), no XHR/fetch younger than 3 s is in flight (capped at 3 s: some sites keep
// requests open forever), then the DOM is quiet. `wait --idle` waits for real network idle.
async function settle(tab, { max = 15000, quiet = 600, quietMax = 2500, net = 3000 } = {}) {
  const t0 = Date.now();
  await sleep(300);
  while (tab.loading && !tab.dcl && Date.now() - t0 < max) await sleep(100);
  while (Date.now() - t0 < max) {
    try { if ((await ev(tab, 'document.readyState')) !== 'loading') break; } catch {}
    await sleep(150);
  }
  const n0 = Date.now();
  let pending = 0;
  while (Date.now() - n0 < net) {
    if (!busyRequests(tab, net)) break;
    await sleep(100);
  }
  if (Date.now() - n0 >= net) pending = busyRequests(tab, net);
  try {
    await ev(tab, `new Promise(res => {
      let t; const done = () => { mo.disconnect(); res(1); };
      const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, ${quiet}); });
      mo.observe(document, { subtree: true, childList: true, characterData: true });
      t = setTimeout(done, ${quiet}); setTimeout(done, ${quietMax});
    })`);
  } catch {}
  return { pending };
}

async function where(tab) {
  try { const r = await ev(tab, '({t: document.title, u: location.href})'); return `→ ${r.t || '(no title)'} | ${short(r.u)}`; }
  catch { return '→ (page busy)'; }
}

// action wrapper: settle, follow popups (and give focus back), report downloads
async function act(tab, ctx, fn, settleOpts) {
  const win = activeWindow();
  tab.focusOwner = win;
  const p0 = tab.popups.length;
  const d0 = new Set(downloads.keys());
  let r;
  try { r = await fn(); } finally { setTimeout(() => { if (tab.focusOwner === win) tab.focusOwner = null; }, 3000); }
  const st = await settle(tab, settleOpts);
  if (st.pending) ctx.warn(`note: the page is still loading (${st.pending} requests in flight): browse wait --idle waits until it settles`);
  const pops = tab.popups.slice(p0);
  if (pops.length) {
    const tid = pops[pops.length - 1];
    if (win && activeWindow() !== win) { try { execSync(`wmctrl -i -a ${win}`, { timeout: 1000 }); } catch {} }
    if (await targetAlive(tid)) {
      tab.prev = tab.targetId; tab.own = [...new Set([...tab.own, tid])];
      let sep = false;
      try {
        const a = await cdp.send('Browser.getWindowForTarget', { targetId: tab.targetId });
        const b = await cdp.send('Browser.getWindowForTarget', { targetId: tid });
        sep = a.windowId !== b.windowId;
      } catch {}
      await attach(tab, tid); persist(); await settle(tab);
      if (sep) { tab.xwin = null; await placeWindow(tab).catch(() => {}); }
      ctx.log('opened a new tab → switched to it (back-tab returns)');
    }
  }
  for (const d of [...downloads.values()].filter((x) => !d0.has(x.guid))) {
    const t0 = Date.now();
    while (d.state === 'inProgress' && Date.now() - t0 < 120000) await sleep(200);
    ctx.log(d.state === 'completed' ? `downloaded: ${d.path} (${fmtSize(d.received)})` : `download ${d.state}: ${d.name}`);
  }
  return r;
}

// ---------- frames ----------
function resolve(tab, id) {
  const n = +id;
  for (let i = tab.frameRanges.length - 1; i >= 0; i--) {
    const r = tab.frameRanges[i];
    if (n >= r.from && n < r.to) {
      const fr = tab.frames.get(r.key);
      if (!fr) throw new Error(`the frame holding [${id}] is gone — run browse snap`);
      return fr;
    }
  }
  return tab;
}

function flatFrames(tree, out = []) {
  for (const c of tree.childFrames || []) { out.push(c.frame); flatFrames(c, out); }
  return out;
}

async function frameFor(tab, src, used) {
  // out-of-process frames first, then in-process cross-origin frames (isolated world)
  const cands = [...tab.frames.values()].filter((f) => !f.inProcess);
  const ft = await S(tab, 'Page.getFrameTree');
  for (const f of flatFrames(ft.frameTree)) {
    if (cands.some((c) => c.frameId === f.id)) continue;
    let fr = tab.frames.get(f.id);
    if (!fr) { fr = { tab, key: f.id, frameId: f.id, sessionId: tab.sessionId, inProcess: true, url: f.url }; tab.frames.set(f.id, fr); }
    fr.url = f.url; cands.push(fr);
  }
  const free = cands.filter((c) => !used.has(c));
  let origin = null; try { origin = new URL(src).origin; } catch {}
  const fr = free.find((c) => c.url === src) || free.find((c) => { try { return new URL(c.url).origin === origin; } catch { return false; } });
  if (fr && fr.inProcess && !fr.contextId) await isolatedWorld(fr);
  return fr;
}

async function snapAll(tab, viewport, main) {
  const start = nextId();
  const r = await B(tab, `__browse.snap(${JSON.stringify({ viewport, main, start, mine: tab.mine })})`);
  let next = r.next;
  const lines = [], used = new Set();
  for (const line of r.lines) {
    const m = /^\[frame cross-origin: (.*)\]$/.exec(line);
    if (m) {
      const fr = await frameFor(tab, m[1], used).catch(() => null);
      if (fr) {
        used.add(fr);
        try {
          const fsn = await B(fr, `__browse.snap(${JSON.stringify({ start: next, mine: tab.mine })})`);
          tab.frameRanges.push({ from: next, to: fsn.next, key: fr.key });
          next = fsn.next;
          lines.push('[frame ' + short(fr.url, 90) + ']', ...fsn.lines, '[/frame]');
          continue;
        } catch (e) { dlog('frame snap failed', e.message); }
      }
      lines.push('[frame cross-origin, unreadable: ' + short(m[1], 90) + ']');
      continue;
    }
    lines.push(line);
  }
  nextId(next);
  return { ...r, lines };
}

// --grep=<regex> keeps matching lines, --lines=40-80 a range (1-based): instead of piping into grep/sed/head
function filterLines(lines, flags) {
  let out = lines;
  if (flags.grep && flags.grep !== true) { const re = new RegExp(flags.grep, 'i'); out = out.filter((l) => re.test(l)); }
  if (flags.lines && flags.lines !== true) {
    const m = /^(\d*)(?:-(\d*))?$/.exec(String(flags.lines));
    if (!m) throw new Error('--lines=<from>-<to>, e.g. --lines=40-80');
    const a = +(m[1] || 1), b = m[2] === undefined ? a : m[2] === '' ? out.length : +m[2];
    out = out.slice(a - 1, b);
  }
  return out;
}
function diffLines(a, b) {
  // compare without element ids: re-rendered but identical elements get new ids and are not real changes
  const key = (l) => l.replace(/\[\d+ /g, '[');
  const count = (arr) => { const m = new Map(); for (const l of arr) { const k = key(l); m.set(k, (m.get(k) || 0) + 1); } return m; };
  const ca = count(a), cb = count(b), added = [], removed = [];
  for (const l of b) { const k = key(l), c = ca.get(k) || 0; if (c > 0) ca.set(k, c - 1); else added.push(l); }
  for (const l of a) { const k = key(l), c = cb.get(k) || 0; if (c > 0) cb.set(k, c - 1); else removed.push(l); }
  return { added, removed };
}

async function snapCmd(tab, ctx, { viewport = false, main = false, diff = false, max = 20000, flags = {} } = {}) {
  const r = await snapAll(tab, viewport, main);
  const mode = (viewport ? 'vp' : 'full') + (main ? '-main' : '');
  const head = `# ${r.title || '(no title)'}\n${short(r.url)}\nscroll y=${r.y} of ${r.h}, viewport ${r.vh}` +
    (r.ct === 'application/pdf' ? '\nPDF document: use `browse download <url>` and read the file with the Read tool' : '');
  tab.lastSnap = tab.lastSnap || {};
  const prev = tab.lastSnap[mode];
  tab.lastSnap[mode] = { url: r.url, mode, lines: r.lines };
  const samePage = (u, v) => { try { const x = new URL(u), y = new URL(v); return x.origin === y.origin && x.pathname === y.pathname; } catch { return u === v; } };
  if (diff && prev && samePage(prev.url, r.url)) {
    const { added, removed } = diffLines(prev.lines, r.lines);
    if (!added.length && !removed.length) { ctx.log(head + '\n--- no changes since last snap'); return; }
    let body = '';
    if (removed.length) body += `--- removed (${removed.length})\n` + removed.slice(0, 20).map((l) => '- ' + l).join('\n') + (removed.length > 20 ? `\n- … ${removed.length - 20} more` : '') + '\n';
    body += `+++ added (${added.length})\n` + added.map((l) => '+ ' + l).join('\n');
    if (body.length > max) body = body.slice(0, max) + `\n… truncated, ${body.length - max} chars more`;
    ctx.log(head + '\n' + body);
    return;
  }
  const kept = filterLines(r.lines, flags);
  let body = kept.join('\n');
  if (kept.length !== r.lines.length) body = `(${kept.length} of ${r.lines.length} lines)\n` + body;
  if (body.length > max) body = body.slice(0, max) + `\n… truncated, ${body.length - max} chars more (--grep=<regex>, --lines=a-b, --viewport, or --max=N)`;
  ctx.log(head + (diff ? '\n(no earlier snapshot of this page: full snapshot)' : '') + '\n---\n' + body);
}

// ---------- input ----------
async function enableDOM(tab) { if (!tab.domOn) { await S(tab, 'DOM.enable').catch(() => {}); tab.domOn = true; } }

async function pointFor(tab, id) {
  const sid = JSON.stringify(String(id));
  const tgt = resolve(tab, id);
  if (tgt === tab) return { ...(await B(tab, `__browse.point(${sid})`)), tgt };
  await enableDOM(tab);
  const { backendNodeId } = await S(tab, 'DOM.getFrameOwner', { frameId: tgt.frameId });
  await S(tab, 'DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {});
  const p = await B(tgt, `__browse.point(${sid})`);
  if (p.err) return p;
  const bm = await S(tab, 'DOM.getBoxModel', { backendNodeId });
  const q = bm.model.content;
  return { ...p, x: p.x + q[0], y: p.y + q[1], covered: null, tgt };
}

// Chrome on Linux activates its window on every mouse press (even CDP-synthesized):
// remember the user's active window and give focus back right after the click.
function restoreFocus(win) {
  if (!win) return;
  for (const delay of [0, 60, 200]) setTimeout(() => {
    if (activeWindow() !== win) { try { execSync(`wmctrl -i -a ${win}`, { timeout: 1000 }); } catch {} }
  }, delay);
}
async function mouseClick(tab, x, y, { button = 'left', count = 1 } = {}) {
  const win = activeWindow();
  await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(40);
  await S(tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: count });
  await sleep(40);
  await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: count });
  restoreFocus(win);
}

async function clickId(tab, ctx, id, opts = {}) {
  const sid = JSON.stringify(String(id));
  let p = await pointFor(tab, id);
  if (p.err) throw new Error(p.err);
  const tgt = p.tgt;
  if (!opts.newtab && opts.button !== 'right') await B(tgt, `__browse.unblank(${sid})`).catch(() => {});
  if (!opts.real && opts.button !== 'right') {
    // default: page-level click events, the Chrome window is not activated
    if (p.covered) ctx.warn(`warning: [${id}] is covered by ${p.covered} — a real user would hit that; the click goes to [${id}] anyway`);
    await B(tgt, `__browse.synthClick(${sid}, ${opts.count === 2})`);
    return p;
  }
  if (p.covered) ctx.warn(`warning: [${id}] is covered by ${p.covered}; clicking at its point anyway`);
  for (let attempt = 0; attempt < 2; attempt++) {
    await B(tgt, `__browse.armClick(${sid})`);
    if (tgt === tab && !p.covered) for (let k = 0; k < 4 && !(await B(tab, `__browse.hit(${sid}, ${p.x}, ${p.y})`)); k++) {
      await sleep(150);
      const q = await pointFor(tab, id);
      if (q.err) throw new Error(q.err);
      p = q;
    }
    await mouseClick(tab, p.x, p.y, opts);
    await sleep(120);
    let ok;
    try { ok = await B(tgt, '__browse.clicked'); } catch { return p; }   // navigated away: the click landed
    if (ok !== false) return p;
    if (opts.button === 'right' || opts.count === 2) return p;
  }
  if (!p.covered) {
    await B(tgt, `__browse.get(${sid}).click()`).catch(() => {});
    ctx.warn(`note: mouse click on [${id}] did not reach it; used element.click()`);
  } else ctx.warn(`warning: click did not reach [${id}] (covered by ${p.covered}); close the overlay first`);
  return p;
}

// click; if the page did not change at all (no DOM mutation, same URL) and the element is not a native input or
// link, the site ignored page-level events (some widgets accept only real input): press it once with the real mouse
async function clickSmart(tab, ctx, id, opts = {}) {
  const sidv = JSON.stringify(String(id));
  const retry = !opts.real && opts.button !== 'right' && opts.count !== 2 && !opts.noRetry;
  const tgt = resolve(tab, id);
  let u0 = null; const nav0 = tab.navs;
  if (retry) { try { await B(tgt, '__browse.watch()'); u0 = await ev(tab, 'location.href'); } catch {} }
  let p;
  await act(tab, ctx, async () => { p = await clickId(tab, ctx, id, opts); });
  if (!u0 || ctx.out.some((l) => l.startsWith('opened a new tab'))) return p;
  let n, u1, kind;
  try { n = await B(tgt, '__browse.unwatch()'); u1 = await ev(tab, 'location.href'); kind = await B(tgt, `__browse.kind(${sidv})`); } catch { return p; }
  // a click that started a navigation counts as a reaction; a page still loading images from `open` does not
  if (n || u1 !== u0 || kind || tab.navs !== nav0) return p;
  ctx.warn(`note: [${id}] did not react to page-level click events; clicked it again with a real mouse press (as --real)`);
  await act(tab, ctx, async () => { p = await clickId(tab, ctx, id, { ...opts, real: true }); });
  return p;
}

// an element id from an id or a visible text / field label
async function textId(tab, ctx, text, o = {}) {
  if (/^\d+$/.test(String(text))) return String(text);
  const f = await B(tab, `__browse.findText(${JSON.stringify(String(text))}, ${JSON.stringify(o)})`);
  if (!f) throw new Error(`no visible element shows "${text}" (snap shows what is there)`);
  if (f.same > 1) ctx.warn(`note: ${f.same} elements show "${text}"; used the first: [${f.id}] ${f.desc}`);
  return f.id;
}
async function fieldId(tab, key) {
  if (/^\d+$/.test(String(key))) return String(key);
  const f = await B(tab, `__browse.findField(${JSON.stringify(String(key))})`);
  if (!f) throw new Error(`no field labelled "${key}" (snap shows the fields; use the id)`);
  return f.id;
}

async function typeInto(tab, ctx, id, text, flags = {}, quiet = false) {
  const sidv = JSON.stringify(String(id));
  const tgt = resolve(tab, id);
  const nat = await B(tgt, `__browse.setNative(${sidv}, ${JSON.stringify(text)})`);
  if (nat !== null) { await settle(tab, { quietMax: 1000 }); await remember(tab, id); ctx.log(`set [${id}] → ${nat}` + (/input:(date|time|datetime|month|week)/.test(nat) ? '  (date/time inputs take ISO: 2026-12-31, 18:30)' : '')); return; }
  await clickId(tab, ctx, id, { real: !!flags.real });
  await sleep(150);
  const pt = await B(tgt, `__browse.prepType(${sidv}, ${!!flags.append})`);
  if (pt && pt.moved) ctx.log(`note: clicking [${id}] moved the focus to ${pt.moved.id ? '[' + pt.moved.id + '] ' : 'another field: '}${pt.moved.desc}; typed there`);
  if (text) await S(tab, 'Input.insertText', { text });
  else if (!flags.append) await press(tab, 'Delete');
  if (flags.enter) await act(tab, ctx, () => press(tab, 'Enter'));
  else await settle(tab, { quietMax: 1500 });
  await remember(tab, id);
  if (pt && pt.moved && pt.moved.id) await remember(tab, pt.moved.id);
  ctx.log(`typed into [${id}] → ${await descOf(tab, id)}` + (pt && pt.moved ? `; focused field → ${(await B(tgt, '__browse.activeDesc()').catch(() => null))?.desc || '?'}` : '') + (quiet ? '' : '\n' + (await where(tab))));
}

// open a dropdown / autocomplete (click it, or type into it) and click the option showing `want`
async function pickInto(tab, ctx, id, want) {
  const sidv = JSON.stringify(String(id)), tgt = resolve(tab, id);
  const kind = await B(tgt, `__browse.kind(${sidv})`);
  if (kind === 'select') { ctx.log(`[${id}] → ` + (await B(tgt, `__browse.select(${sidv}, ${JSON.stringify(want)})`))); await settle(tab, { quietMax: 1500 }); await remember(tab, id); return; }
  const skip = await B(tab, `__browse.matchIds(${JSON.stringify(want)})`).catch(() => []);
  if (kind === 'text') await typeInto(tab, ctx, id, want, {}, true);
  else await clickSmart(tab, ctx, id);
  let f = null;
  for (const t0 = Date.now(); Date.now() - t0 < 5000;) {
    f = await B(tab, `__browse.findText(${JSON.stringify(want)}, ${JSON.stringify({ skip, options: true })})`).catch(() => null);
    if (f && f.id !== String(id)) break;
    f = null; await sleep(250);
  }
  if (!f) throw new Error(`no option "${want}" showed up after opening [${id}] — browse snap --diff shows what opened`);
  if (f.rank > 0) ctx.warn(`note: no option is exactly "${want}"; picked [${f.id}] ${f.desc}`);
  await clickSmart(tab, ctx, f.id);
  await remember(tab, id);
  ctx.log(`picked [${f.id}] ${f.desc} → [${id}] now: ${await descOf(tab, id)}`);
}

const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], ArrowDown: [40], ArrowUp: [38],
  ArrowLeft: [37], ArrowRight: [39], PageDown: [34], PageUp: [33], Home: [36], End: [35], Space: [32, ' '] };
async function press(tab, combo) {
  const parts = combo.split('+'); const key = parts.pop(); let mod = 0;
  for (const m of parts) {
    const l = m.toLowerCase();
    if (l === 'alt') mod |= 1; else if (l === 'ctrl' || l === 'control') mod |= 2; else if (l === 'meta') mod |= 4; else if (l === 'shift') mod |= 8;
    else throw new Error('unknown modifier ' + m);
  }
  let vk, code, text, k = key;
  if (KEYS[key]) { vk = KEYS[key][0]; text = KEYS[key][1]; code = key; if (key === 'Space') k = ' '; }
  else if (key.length === 1) {
    vk = key.toUpperCase().charCodeAt(0); text = key;
    code = /[a-z]/i.test(key) ? 'Key' + key.toUpperCase() : /\d/.test(key) ? 'Digit' + key : undefined;
  } else throw new Error('unknown key ' + key + '; known: ' + Object.keys(KEYS).join(' ') + ' or a single char, with Ctrl+/Shift+/Alt+');
  if (mod & 7) text = undefined;
  await S(tab, 'Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod, text, unmodifiedText: text });
  await S(tab, 'Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mod });
}

async function remember(tab, id) {
  try { const v = await B(resolve(tab, id), `__browse.val(${JSON.stringify(String(id))})`); if (v !== null) tab.mine[id] = v; } catch {}
}
async function descOf(tab, id) {
  try { return await B(resolve(tab, id), `__browse.desc(__browse.get(${JSON.stringify(String(id))}))`); } catch { return '(element gone)'; }
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 1; ; i++) { const q = path.join(dir, `${name} (${i})${ext}`); if (!fs.existsSync(q)) return q; }
}

// ---------- search ----------
const GOOGLE_JS = `(() => {
  if (location.pathname.startsWith('/sorry')) return { captcha: true };
  const out = [], seen = new Set();
  for (const h of document.querySelectorAll('#search a h3, #rso a h3, #botstuff a h3')) {
    const a = h.closest('a'); const u = a && a.href;
    if (!u || seen.has(u) || /^https?:\\/\\/(www\\.)?google\\./.test(u)) continue; seen.add(u);
    let c = a;
    for (let i = 0; i < 6 && c.parentElement; i++) { c = c.parentElement; if ((c.innerText || '').length > h.innerText.length + 100) break; }
    const sn = c.querySelector('.VwiC3b, [data-sncf], [style*="line-clamp"]');
    const s = (sn ? sn.innerText : (c.innerText || '').replace(h.innerText, '')).replace(/\\s+/g, ' ').trim();
    out.push({ t: h.innerText.trim(), u, s: s.slice(0, 260) });
  }
  return { items: out };
})()`;
const DDG_JS = `(() => ({ items: [...document.querySelectorAll('.result')].filter(r => !r.classList.contains('result--ad')).map(r => {
  const a = r.querySelector('.result__a'); if (!a) return null;
  let u = a.href; try { const x = new URL(u); if (x.searchParams.get('uddg')) u = x.searchParams.get('uddg'); } catch (e) {}
  return { t: a.innerText.trim(), u, s: (r.querySelector('.result__snippet')?.innerText || '').trim().slice(0, 260) };
}).filter(Boolean) }))()`;

// ---------- window state, site notes ----------
async function windowState(tab) {
  try { const w = await winOf(tab.targetId); return (await cdp.send('Browser.getWindowBounds', { windowId: w })).bounds.windowState; } catch { return null; }
}
async function setWindowState(tab, state) {
  try { const w = await winOf(tab.targetId); await cdp.send('Browser.setWindowBounds', { windowId: w, bounds: { windowState: state } }); } catch {}
}
const SITES_DIR = path.join(path.dirname(SELF), 'sites');
async function siteNotes(tab, ctx, info) {
  let host; try { host = new URL(info ? info.u : await ev(tab, 'location.href')).hostname.replace(/^www\./, ''); } catch { return; }
  tab.noted = tab.noted || new Set();
  const parts = host.split('.'), files = [];
  for (let i = 0; i < parts.length - 1; i++) { const f = path.join(SITES_DIR, parts.slice(i).join('.') + '.md'); if (fs.existsSync(f)) { files.push(f); break; } }
  try { if (info ? info.shop : await ev(tab, '!!(window.Shopify || document.querySelector("meta[name=shopify-checkout-api-token], link[href*=\'cdn.shopify.com\']"))')) files.push(path.join(SITES_DIR, '_shopify.md')); } catch {}
  for (const f of files) if (fs.existsSync(f) && !tab.noted.has(f)) { tab.noted.add(f); ctx.log(notesText(f)); }
}
// site notes inline (short files whole), plus the functions of a sites/<domain>.sh recipe file
function notesText(f) {
  let t = fs.readFileSync(f, 'utf8').trim();
  if (t.length > 4000) t = t.slice(0, 4000) + `\n… (${t.length - 4000} chars more: browse notes ${path.basename(f, '.md')} --lines=…)`;
  let out = `--- site notes ${f}\n${t}`;
  const sh = f.replace(/\.md$/, '.sh');
  if (fs.existsSync(sh)) {
    const fns = [...fs.readFileSync(sh, 'utf8').matchAll(/^([A-Za-z_][\w-]*)\s*\(\)/gm)].map((m) => m[1]);
    out += `\n--- recipes ${sh}: ${fns.join(', ')} (source it and call them)`;
  }
  return out + '\n---';
}

// ---------- batch fetching (generic) and Amazon ----------
// runs in the page: fetch with the page's cookies, ≤ conc requests in flight, stop on a robot check
const FETCH_LIB = `window.__bf = window.__bf || (() => {
  const ROBOT = /validateCaptcha|Type the characters you see|unusual traffic|are you a robot|captcha-delivery|cf-chl-|px-captcha/i;
  async function get(u) {
    const r = await fetch(u, { credentials: 'include' }); const t = await r.text();
    if (ROBOT.test(t.slice(0, 200000)) && t.length < 400000) { const e = new Error('robot check'); e.robot = true; throw e; }
    return { status: r.status, url: r.url, text: t, type: r.headers.get('content-type') || '' };
  }
  async function pool(items, conc, fn) {
    const out = new Array(items.length); let i = 0, robot = null;
    await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => {
      while (i < items.length && !robot) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { if (e.robot) robot = e; else out[k] = { err: e.message }; } }
    }));
    if (robot) throw new Error('the site shows a robot check (captcha) after ' + i + ' requests: browse show, ask the user to solve it, then retry with a lower --conc');
    return out;
  }
  const dom = (t) => new DOMParser().parseFromString(t, 'text/html');
  const txt = (e) => (e ? e.textContent : '').replace(/\\s+/g, ' ').trim();
  function pick(res, picks) {
    const o = {}; let d = null;
    for (const [name, spec] of picks) {
      const re = /^\\/(.*)\\/([a-z]*)$/.exec(spec);
      if (re) { const m = new RegExp(re[1], re[2]).exec(res.text); o[name] = m ? (m[1] !== undefined ? m[1] : m[0]) : ''; continue; }
      d = d || dom(res.text);
      const at = spec.lastIndexOf('@'), sel = at > 0 && !/[\\]\\)]/.test(spec.slice(at)) ? spec.slice(0, at) : spec, attr = sel === spec ? null : spec.slice(at + 1);
      const e = d.querySelector(sel); o[name] = e ? (attr ? e.getAttribute(attr) || '' : txt(e)) : '';
    }
    return o;
  }
  return { get, pool, dom, txt, pick };
})();`;

const AMZ_LIB = FETCH_LIB + `;window.__amz = window.__amz || (() => {
  const { get, pool, dom, txt } = window.__bf;
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  function when(s) {   // "Tomorrow, 14 December" / "Sunday, 20 December - Tuesday, 22 December" → sortable day number
    const m = /(\\d{1,2})\\s+(January|February|March|April|May|June|July|August|September|October|November|December)/.exec(s || '');
    if (!m) return 1e9; const now = new Date(); let d = new Date(now.getFullYear(), MONTHS.indexOf(m[2]), +m[1]);
    if (d < now - 864e5 * 30) d = new Date(now.getFullYear() + 1, MONTHS.indexOf(m[2]), +m[1]); return d.getTime() / 864e5;
  }
  function product() {
    const s = [...document.scripts].map((x) => x.textContent).find((x) => x.includes('dimensionValuesDisplayData')) || '';
    let map = {}, dims = [];
    try { map = JSON.parse(s.match(/"dimensionValuesDisplayData"\\s*:\\s*(\\{[^}]*\\})/)[1]); } catch (e) {}
    try { dims = JSON.parse(s.match(/"dimensionsDisplay"\\s*:\\s*(\\[[^\\]]*\\])/)[1]); } catch (e) {}
    const asin = (location.pathname.match(/\\/dp\\/([A-Z0-9]{10})/) || [])[1];
    if (!Object.keys(map).length && asin) map[asin] = [];
    return { title: txt(document.getElementById('productTitle')), dims, map };
  }
  async function slots(asins) {   // availability + price, the page's own twister call, 5 ASINs per request
    const base = performance.getEntriesByType('resource').map((x) => x.name).find((x) => x.includes('twisterDimensionSlotsDefault'));
    if (!base) return null;
    const chunks = []; for (let i = 0; i < asins.length; i += 5) chunks.push(asins.slice(i, i + 5));
    const res = await pool(chunks, 4, async (c) => { const u = new URL(base); u.searchParams.set('asinList', c.join(',')); return (await get(u)).text; });
    const out = {};
    for (const part of res.filter((x) => typeof x === 'string').join('&&&').split('&&&')) {
      try { const p = JSON.parse(part); const j = p.Value.content.twisterSlotJson || {}; out[p.ASIN] = { ok: !!j.isAvailable, price: j.price }; } catch (e) {}
    }
    return out;
  }
  async function pageInfo(a) {    // fallback without the twister call: the variant's page HTML (big, slower)
    const d = dom((await get('/dp/' + a + '?th=1&psc=1')).text);
    const price = txt(d.querySelector('#corePrice_feature_div .a-offscreen')), av = txt(d.querySelector('#availability'));
    return { ok: !!price && !/unavailable/i.test(av), priceText: price };
  }
  async function delivery(a) {     // All Offers panel: a plain GET with the user's address
    const d = dom((await get('/gp/product/ajax/aodAjaxMain/?asin=' + a + '&pc=dp&experienceId=aodAjaxMain')).text);
    const pin = d.querySelector('#aod-pinned-offer') || d;
    const e = pin.querySelector('[data-csa-c-delivery-time]');
    return { date: e ? e.getAttribute('data-csa-c-delivery-time') : '', cost: e ? e.getAttribute('data-csa-c-delivery-price') : '',
      from: e ? (e.getAttribute('data-csa-c-delivery-origin-country') || '') : '', price: txt(pin.querySelector('.aok-offscreen')),
      seller: txt(pin.querySelector('#aod-offer-soldBy a, #aod-offer-soldBy .a-col-right span')) };
  }
  function search(n) {
    return [...document.querySelectorAll('[data-component-type=s-search-result]')].filter((e) => e.dataset.asin).slice(0, n).map((e) => {
      const q = (s) => txt(e.querySelector(s));
      const rating = (q('.a-icon-alt').match(/[\\d.,]+/) || [''])[0];
      const n = (e.querySelector('[aria-label$=ratings], [aria-label$=rating]') || {}).getAttribute?.('aria-label') || q('span.s-underline-text');
      const h2 = [...e.querySelectorAll('[data-cy=title-recipe] h2')].map(txt).filter(Boolean);   // brand and title may be separate h2s
      return { asin: e.dataset.asin, title: h2.length ? h2.join(' ') : q('h2'), price: q('.a-price:not(.a-text-price) .a-offscreen'),
        rating, reviews: (n || '').replace(/\\s*ratings?/, ''),
        delivery: q('[data-cy=delivery-recipe]').split(/Or fastest|Or Prime/)[0].replace(/ of items shipped by Amazon/, '').trim(),
        ad: /Sponsored/.test(e.innerText) };
    });
  }
  return { product, slots, pageInfo, delivery, search, when, pool };
})();`;

async function navWait(tab, url, test, max = 20000) {   // navigate, then poll `test` (page JS) instead of waiting for network idle
  await S(tab, 'Page.navigate', { url }); tab.loading = true;
  for (const t0 = Date.now(); Date.now() - t0 < max;) { await sleep(250); try { if (await ev(tab, test)) return true; } catch {} }
  return false;
}

async function amazonCmd(tab, ctx, flags, pos) {
  const sub = pos[0];
  let host = 'www.amazon.ae';
  try { const h = new URL(await ev(tab, 'location.href')).hostname; if (/(^|\.)amazon\.[a-z.]+$/.test(h)) host = h; } catch {}
  if (flags.domain) host = 'www.' + String(flags.domain).replace(/^www\./, '');
  const L = (js) => ev(tab, AMZ_LIB + ';' + js);
  if (sub === 'search') {
    const q = pos.slice(1).join(' '); if (!q) throw new Error('usage: amazon search <query>');
    const n = +(flags.n || 20);
    const ok = await navWait(tab, `https://${host}/s?k=${encodeURIComponent(q)}`, `document.querySelectorAll('[data-component-type=s-search-result]').length > 3 || /validateCaptcha/.test(location.href)`);
    if (/validateCaptcha/.test(await ev(tab, 'location.href'))) throw new Error('Amazon shows a captcha: browse show, ask the user to solve it');
    if (!ok) ctx.log('note: results were slow to appear');
    const items = await L(`__amz.search(${n})`);
    ctx.log(items.map((it, i) => `${i + 1}. ${it.asin} | ${it.price || '-'} | ${it.rating ? it.rating + '★ (' + it.reviews + ')' : 'no rating'} | ${it.delivery || '-'}${it.ad ? ' | ad' : ''}\n   ${it.title.slice(0, 150)}`).join('\n') || 'no results parsed (browse snap)');
    ctx.log(`(product: https://${host}/dp/<ASIN>; sizes/colours: browse amazon variants <ASIN>)`);
    return;
  }
  if (sub !== 'variants') throw new Error('usage: amazon search <query> | amazon variants <ASIN|url> [--match=re] [--all] [--no-delivery]');
  const arg = pos[1] || ''; const asin = (arg.match(/(?:^|\/dp\/|\/gp\/product\/)([A-Z0-9]{10})(?:[/?]|$)/) || [])[1];
  if (!asin) throw new Error('usage: amazon variants <ASIN|product url>');
  const cur = await ev(tab, 'location.href');
  if (!cur.includes('/dp/' + asin) || !cur.includes(host)) {
    await navWait(tab, `https://${host}/dp/${asin}?th=1`, `!!document.getElementById('productTitle') || /validateCaptcha/.test(location.href)`);
    if (/validateCaptcha/.test(await ev(tab, 'location.href'))) throw new Error('Amazon shows a captcha: browse show, ask the user to solve it');
  }
  // the page asks for variant slots shortly after load: wait for that request (its URL carries the product's parameters)
  for (let k = 0; k < 24 && !(await ev(tab, `performance.getEntriesByType('resource').some(x => x.name.includes('twisterDimensionSlotsDefault')) || !document.querySelector('[id^=variation_], #twister')`).catch(() => true)); k++) await sleep(250);
  const p = await L('__amz.product()');
  const all = Object.entries(p.map).map(([a, v]) => ({ a, v: v.join(' / ') }));
  const re = flags.match ? new RegExp(flags.match, 'i') : null;
  const list = re ? all.filter((x) => re.test(x.v)) : all;
  ctx.log(`${p.title.slice(0, 120)} (${asin}): ${all.length} variant(s)${p.dims.length ? ' [' + p.dims.join(' / ') + ']' : ''}${re ? `, ${list.length} match /${flags.match}/` : ''}`);
  if (!list.length) return;
  const ids = JSON.stringify(list.map((x) => x.a));
  let st = await L(`__amz.slots(${ids})`);
  if (!st) {
    if (list.length > 40) ctx.log('note: no variant-slot data on this page; checking the first 40 variant pages (use --match to narrow)');
    const sub = list.slice(0, 40);
    const r = await L(`__amz.pool(${JSON.stringify(sub.map((x) => x.a))}, 6, a => __amz.pageInfo(a))`);
    st = {}; sub.forEach((x, i) => { st[x.a] = r[i] && !r[i].err ? r[i] : { ok: false }; });
  }
  const avail = list.filter((x) => st[x.a] && st[x.a].ok);
  let del = {};
  if (!flags['no-delivery'] && avail.length) {
    const r = await L(`__amz.pool(${JSON.stringify(avail.map((x) => x.a))}, 6, a => __amz.delivery(a))`);
    avail.forEach((x, i) => { del[x.a] = r[i] && !r[i].err ? r[i] : {}; });
  }
  const whenOf = await L(`(${JSON.stringify(Object.fromEntries(avail.map((x) => [x.a, (del[x.a] || {}).date || ''])))})`);
  const dayOf = {}; for (const [a, d] of Object.entries(whenOf)) dayOf[a] = await L(`__amz.when(${JSON.stringify(d)})`);
  const price = (x) => (st[x.a].price != null ? st[x.a].price : parseFloat(String(st[x.a].priceText || (del[x.a] || {}).price || '').replace(/[^\d.]/g, '')) || 1e9);
  avail.sort((x, y) => (dayOf[x.a] - dayOf[y.a]) || (price(x) - price(y)));
  const cur$ = host.endsWith('.ae') ? 'AED' : '';
  const w = Math.min(34, Math.max(8, ...avail.map((x) => x.v.length)));
  ctx.log(avail.map((x) => {
    const d = del[x.a] || {}, pr = st[x.a].price != null ? `${cur$} ${(+st[x.a].price).toFixed(2)}`.trim() : (st[x.a].priceText || d.price || '-');
    const dl = flags['no-delivery'] ? '' : (d.date ? `${d.date} · ${d.cost === 'FREE' ? 'free' : d.cost || '?'}${d.from ? ' ' + d.from : ''}${d.seller ? ' · ' + d.seller : ''}` : 'no delivery date');
    return `${x.a}  ${x.v.padEnd(w).slice(0, w)}  ${pr.padEnd(12)}  ${dl}`;
  }).join('\n') || '(none available)');
  const un = list.filter((x) => !(st[x.a] && st[x.a].ok));
  if (un.length) ctx.log(flags.all ? `unavailable (${un.length}):\n` + un.map((x) => `${x.a}  ${x.v}`).join('\n') : `unavailable: ${un.length} (--all lists them)`);
  ctx.log(`link to a variant: https://${host}/dp/<ASIN>?th=1&psc=1`);
}

async function closeNamed(nm) {
  const st = loadState(); st.tabs = st.tabs || {};
  const r = st.tabs[nm]; let n = 0;
  if (r) for (const id of new Set(r.own || [])) { try { await cdp.send('Target.closeTarget', { targetId: id }); n++; } catch {} }
  const t = tabs.get(nm); if (t) { bySession.delete(t.sessionId); tabs.delete(nm); }
  delete st.tabs[nm]; fs.writeFileSync(STATE, JSON.stringify(st));
  return n;
}

async function renderCmd(ctx, flags, pos, req, baseTab) {
  let urls = (pos[0] === '-' ? (req.stdin || '').split(/\s+/) : pos).map((u) => u.trim()).filter(Boolean);
  const js = flags.js;
  if (!urls.length || typeof js !== 'string') throw new Error("usage: render <url…|-> --js='code' [--wait=text] [--conc=4]");
  let base = null; try { base = baseTab ? await ev(baseTab, 'location.href') : null; } catch {}
  urls = urls.map((u) => { try { return new URL(u, base || undefined).href; } catch { throw new Error('not a URL: ' + u + (base ? '' : ' (relative URLs need --tab=<an open tab>)')); } });
  const conc = Math.max(1, Math.min(+(flags.conc || 4), 6));
  const wrap = (c) => (/(^|[;{\s])return[\s;(]/.test(c) ? `(async () => { ${c} })()` : c);
  const t0 = Date.now(), out = new Array(urls.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(conc, urls.length) }, async () => {
    while (i < urls.length) {
      const k = i++, nm = 'render-' + Math.random().toString(36).slice(2, 8);
      try {
        const tab = await getTab(nm, { create: true });
        await S(tab, 'Page.navigate', { url: urls[k] }); tab.loading = true;
        if (flags.wait) {
          let ok = false;
          for (const w0 = Date.now(); Date.now() - w0 < 30000 && !ok;) { await sleep(250); try { ok = await ev(tab, `(document.body?.innerText || '').includes(${JSON.stringify(String(flags.wait))})`); } catch {} }
          if (!ok) { out[k] = `(text "${flags.wait}" did not appear in 30 s)`; continue; }
        } else await settle(tab, { max: 20000 });
        let v;
        try { v = await ev(tab, wrap(js)); }
        catch (e) { if (!/Illegal return statement/.test(e.message)) throw e; v = await ev(tab, `(async () => { ${js} })()`); }
        out[k] = typeof v === 'string' ? v : JSON.stringify(v);
      } catch (e) { out[k] = 'ERROR ' + e.message; }
      finally { await closeNamed(nm); }
    }
  }));
  const each = +(flags['max-each'] || 600);
  ctx.log(urls.map((u, k) => `${u}  ${String(out[k] ?? '').replace(/\s*\n\s*/g, ' | ').slice(0, each)}`).join('\n'));
  ctx.log(`(${urls.length} pages in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${conc} at a time)`);
}

async function batchCmd(tab, ctx, flags, pos, req) {
  let urls = pos[0] === '-' ? (req.stdin || '').split(/\s+/) : pos;
  urls = urls.map((u) => u.trim()).filter(Boolean);
  if (!urls.length) throw new Error("usage: batch <url…|-> --pick='name=css[@attr]' --pick='name=/regex/' [--conc=6] [--json]");
  const picks = [].concat(flags.pick || []).map((p) => { const i = String(p).indexOf('='); if (i < 1) throw new Error('--pick needs name=selector, got ' + p); return [p.slice(0, i), p.slice(i + 1)]; });
  if (!picks.length) picks.push(['title', 'title']);
  const conc = Math.max(1, Math.min(+(flags.conc || 6), 12));
  const t0 = Date.now();
  const r = await ev(tab, FETCH_LIB + `;(async () => { const P = ${JSON.stringify(picks)};
    return __bf.pool(${JSON.stringify(urls)}, ${conc}, async (u) => { const res = await __bf.get(new URL(u, location.href)); return { status: res.status, ...__bf.pick(res, P) }; }); })()`);
  if (flags.json) { ctx.log(JSON.stringify(urls.map((u, i) => ({ url: u, ...r[i] })), null, 1)); return; }
  ctx.log(urls.map((u, i) => {
    const o = r[i] || {}; if (o.err) return `${u}  ERROR ${o.err}`;
    return `${u}${o.status !== 200 ? '  HTTP ' + o.status : ''}  ` + picks.map(([n]) => `${n}=${String(o[n] ?? '').slice(0, 160)}`).join(' | ');
  }).join('\n'));
  ctx.log(`(${urls.length} pages in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${conc} at a time)`);
}

// ---------- commands ----------
async function run(req, ctx) {
  const cmd = req.argv[0];
  const { flags, pos } = parseFlags(req.argv.slice(1));
  const name = typeof flags.tab === 'string' ? flags.tab : 'main';

  switch (cmd) {
    case 'status': {
      const v = await http('/json/version');
      ctx.log(`debug Chrome: ${v.Browser} on ${PORT}\ndaemon pid ${process.pid}, downloads → ${DL_DIR}`);
      const args = sh('ps -o args= -C chrome').split('\n').find((l) => l.includes(`--remote-debugging-port=${PORT}`)) || '';
      if (NO_THROTTLE.some((f) => !args.includes(f))) ctx.log('note: debug Chrome runs without anti-throttling flags (minimized browse windows would stall); close it and run `browse start` when convenient');
      const ws = loadState().wsIndex;
      ctx.log(`browse window: workspace mode ${wsMode()}${wsMode() !== 'off' && ws != null ? ', using workspace ' + (ws + 1) : ''} (browse show = bring a tab to the user)`);
      for (const [n, r] of Object.entries(loadState().tabs || {})) {
        let info = '(closed)';
        try { const ti = (await cdp.send('Target.getTargetInfo', { targetId: r.targetId })).targetInfo; info = `${ti.title} | ${short(ti.url)}`; } catch {}
        ctx.log(`tab ${n}: ${info}`);
      }
      return;
    }
    case 'tabs': {
      const st = loadState(); const mine = new Map();
      for (const [n, r] of Object.entries(st.tabs || {})) { mine.set(r.targetId, n); for (const o of r.own || []) if (!mine.has(o)) mine.set(o, n + ' (older)'); }
      const { targetInfos } = await cdp.send('Target.getTargets');
      for (const t of targetInfos.filter((x) => x.type === 'page')) {
        if (!flags.all && !mine.has(t.targetId)) continue;
        ctx.log(`${(mine.get(t.targetId) || '-').padEnd(14)} window ${String(await winOf(t.targetId)).padEnd(10)} ${t.targetId}  ${short(t.title, 50)} | ${short(t.url, 90)}`);
      }
      if (!flags.all) ctx.log('(--all lists the user\'s tabs too)');
      return;
    }
    case 'workspace': {
      const st = loadState();
      if (pos[0]) {
        if (!/^(auto|off|\d+)$/.test(pos[0])) throw new Error('usage: workspace [off|auto|<number>]');
        st.workspace = pos[0]; delete st.wsIndex; fs.writeFileSync(STATE, JSON.stringify(st));
        for (const t of tabs.values()) await placeWindow(t, { force: true }).catch(() => {});
      }
      ctx.log(`workspace mode: ${wsMode()}`);
      return;
    }
    case 'notes': {
      if (flags.list) { ctx.log(fs.readdirSync(SITES_DIR).sort().join('\n')); return; }
      let host = pos[0];
      if (!host) { const t = await getTab(name); host = new URL(await ev(t, 'location.href')).hostname; }
      host = host.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
      const parts = host.split('.');
      for (let i = 0; i < parts.length - 1; i++) {
        const f = path.join(SITES_DIR, parts.slice(i).join('.') + '.md');
        if (fs.existsSync(f)) { ctx.log(filterLines(notesText(f).split('\n'), flags).join('\n')); return; }
      }
      ctx.log(`no notes for ${host} (browse notes --list)`); return;
    }
    case 'downloads': {
      const ds = [...downloads.values()].slice(-20);
      ctx.log(ds.length ? ds.map((d) => `${d.state.padEnd(10)} ${fmtSize(d.received)}  ${d.path || d.name}  ← ${short(d.url, 80)}`).join('\n') : '(no downloads since the daemon started)');
      return;
    }
    case 'close': {
      const st = loadState(); st.tabs = st.tabs || {};
      const names = flags.all ? Object.keys(st.tabs) : [name];
      let n = 0;
      for (const nm of names) {
        const r = st.tabs[nm]; if (!r) continue;
        for (const id of new Set(r.own || [])) { try { await cdp.send('Target.closeTarget', { targetId: id }); n++; } catch {} }
        const t = tabs.get(nm);
        if (t) {   // a tab taken with `use` is not ours: close only detaches from it
          if (t.sessionId) { bySession.delete(t.sessionId); await cdp.send('Target.detachFromTarget', { sessionId: t.sessionId }).catch(() => {}); }
          tabs.delete(nm);
        }
        delete st.tabs[nm];
      }
      if (flags.all && st.homeId) { await cdp.send('Target.closeTarget', { targetId: st.homeId }).catch(() => {}); delete st.homeId; delete st.windowId; home.targetId = home.sessionId = null; }
      fs.writeFileSync(STATE, JSON.stringify(st));
      ctx.log(`closed ${n} tab(s)`);
      return;
    }
  }

  if (cmd === 'render') { let bt = null; try { bt = await getTab(name); } catch {} return renderCmd(ctx, flags, pos, req, bt); }
  const tab = await getTab(name, { create: cmd === 'open' || cmd === 'search' || cmd === 'amazon', bare: cmd === 'use' });
  const job = tab.queue.then(() => runTab(tab, cmd, flags, pos, ctx, req));
  tab.queue = job.catch(() => {});
  return job;
}

const AUTO_DIFF = new Set(['click', 'type', 'key', 'select', 'check', 'uncheck', 'pick', 'fill']);
const samePage = (u, v) => { try { const x = new URL(u), y = new URL(v); return x.origin === y.origin && x.pathname === y.pathname; } catch { return u === v; } };

async function runTab(tab, cmd, flags, pos, ctx, req) {
  tab.acceptDialogs = !!flags['accept-dialogs'];
  const max = +(flags.max || 20000);
  const sid = (x) => JSON.stringify(String(x));
  const need = (x, usage) => { if (x === undefined || x === '') throw new Error('usage: ' + usage); return x; };
  await setBusy(tab, true);
  // what the action changed on the page: snapshot before, compact diff after
  let pre = null;
  if (AUTO_DIFF.has(cmd) && !flags.diff) { try { pre = await snapAll(tab, false, false); } catch {} }
  try {
    switch (cmd) {
      case 'open': {
        let url = need(pos[0], 'open <url>');
        if (!/^[a-z]+:/i.test(url)) url = 'https://' + url;
        let err;
        await act(tab, ctx, async () => { const r = await S(tab, 'Page.navigate', { url }); err = r.errorText; tab.loading = !err; }, { max: 20000 });
        if (err && !(/ERR_ABORTED/.test(err) && ctx.out.some((l) => l.startsWith('downloaded')))) throw new Error('navigation failed: ' + err);
        // one round trip for title, url and the Shopify check: on a busy page each evaluate waits ~0.5-1 s
        let info = null;
        try { info = await ev(tab, `({t: document.title, u: location.href, shop: !!(window.Shopify || document.querySelector("meta[name=shopify-checkout-api-token], link[href*='cdn.shopify.com']"))})`); } catch {}
        ctx.log(info ? `→ ${info.t || '(no title)'} | ${short(info.u)}` : '→ (page busy)');
        await siteNotes(tab, ctx, info);
        break;
      }
      case 'search': {
        const q = need(pos.join(' '), 'search <query>');
        const n = +(flags.n || 10), ddg = flags.engine === 'ddg';
        const url = ddg ? `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}` : `https://www.google.com/search?q=${encodeURIComponent(q)}&num=${Math.min(n + 3, 20)}`;
        // results are parsed as soon as they are there (Google keeps requests open: waiting for network idle costs ~8 s)
        await S(tab, 'Page.navigate', { url }); tab.loading = true;
        let res = { items: [] };
        for (const t0 = Date.now(); Date.now() - t0 < 20000;) {
          await sleep(250);
          try { res = await ev(tab, ddg ? DDG_JS : GOOGLE_JS); } catch { continue; }
          if (res.captcha || (res.items && res.items.length >= Math.min(n, 3))) break;
          if (!tab.loading && res.items && res.items.length) break;
        }
        if (res.captcha) throw new Error('Google shows a captcha: ask the user to solve it in the Chrome window, or use --engine=ddg');
        const items = (res.items || []).slice(0, n);
        ctx.log(items.length ? items.map((it, i) => `${i + 1}. ${it.t}\n   ${short(it.u, 160)}\n   ${it.s}`).join('\n') : 'no results parsed — use browse snap');
        break;
      }
      case 'read': {
        const r = await B(tab, '__browse.read()');
        if (r.pdf) { ctx.log(`PDF document: browse download ${r.url} — then read the file with the Read tool`); break; }
        let t = filterLines(r.text.split('\n'), flags).join('\n'); if (t.length > max) t = t.slice(0, max) + `\n… truncated, ${t.length - max} chars more`;
        ctx.log(`# ${r.title}\n${short(r.url)}\n---\n${t}`);
        break;
      }
      case 'snap': await snapCmd(tab, ctx, { viewport: !!flags.viewport, main: !!flags.main, diff: !!flags.diff, max, flags }); break;
      case 'amazon': await amazonCmd(tab, ctx, flags, pos); break;
      case 'batch': await batchCmd(tab, ctx, flags, pos, req); break;
      case 'text': {
        let t = filterLines((await ev(tab, 'document.body ? document.body.innerText : ""')).split('\n'), flags).join('\n');
        if (t.length > max) t = t.slice(0, max) + `\n… truncated, ${t.length - max} chars more`;
        ctx.log(t); break;
      }
      case 'links': ctx.log((await B(tab, `__browse.links(${JSON.stringify(pos[0] || '')})`)).join('\n') || '(none)'); break;
      case 'url': ctx.log(await ev(tab, 'location.href')); break;
      case 'click': {
        const ids = flags.text ? [await textId(tab, ctx, flags.text)] : pos;
        need(ids[0], 'click <id> [<id>…] | click --text=<visible text>');
        const opts = { button: flags.right ? 'right' : 'left', count: flags.double ? 2 : 1, newtab: !!flags.newtab, real: !!flags.real, noRetry: !!flags['no-retry'] };
        for (const id of ids) {
          const p = await clickSmart(tab, ctx, id, opts);
          if (ctx.out.some((l) => l.startsWith('opened a new tab'))) break;
          await remember(tab, id);
          ctx.log(`clicked [${id}] ${p.desc} → now: ${await descOf(tab, id)}`);
        }
        ctx.log(await where(tab));
        break;
      }
      case 'check': case 'uncheck': {
        need(pos[0], `${cmd} <id|visible text>…`);
        const want = cmd === 'check';
        for (const x of pos) {
          const id = await textId(tab, ctx, x);
          const st = () => B(resolve(tab, id), `__browse.state(${sid(id)})`).catch(() => null);
          const s0 = await st();
          if (s0 === want) { ctx.log(`[${id}] already ${want ? '✓' : '☐'} ${await descOf(tab, id)}`); continue; }
          if (s0 === null && !want) throw new Error(`cannot tell whether [${id}] is checked: browse snap / shot, then click it`);
          await clickSmart(tab, ctx, id);
          const s1 = await st();
          ctx.log(`[${id}] ${s1 === true ? '✓' : s1 === false ? '☐' : 'clicked (its checked state is not visible to browse)'} ${await descOf(tab, id)}`);
          if (s1 !== null && s1 !== want) ctx.warn(`warning: [${id}] is still ${s1 ? '✓' : '☐'} after the click`);
        }
        await remember(tab, pos[0]);
        break;
      }
      case 'pick': {
        const ctl = need(pos[0], 'pick <id|field label> <option text>'); const want = need(pos.slice(1).join(' '), 'pick <id|field label> <option text>');
        await pickInto(tab, ctx, await fieldId(tab, ctl), want);
        ctx.log(await where(tab));
        break;
      }
      case 'fill': {
        need(pos[0], 'fill <id|label>=<value> …');
        for (const pair of pos) {
          const i = pair.indexOf('=');
          if (i <= 0) throw new Error(`fill: "${pair}" is not <id|label>=<value>`);
          const key = pair.slice(0, i), val = pair.slice(i + 1);
          const id = await fieldId(tab, key), tgt = resolve(tab, id);
          const kind = await B(tgt, `__browse.kind(${sid(id)})`);
          if (kind === 'toggle') {
            const want = !/^(0|false|no|off|☐|unchecked)$/i.test(val);
            if ((await B(tgt, `__browse.state(${sid(id)})`)) !== want) await clickSmart(tab, ctx, id);
            await remember(tab, id); ctx.log(`[${id}] → ${await descOf(tab, id)}`);
          } else if (kind === 'text' || (kind === 'native' && !(await B(tgt, `__browse.get(${sid(id)}).tagName === 'A'`)))) await typeInto(tab, ctx, id, val, {}, true);
          else await pickInto(tab, ctx, id, val);   // select, custom dropdown, combobox
        }
        ctx.log(await where(tab));
        break;
      }
      case 'html': {
        let h = await B(tab, `__browse.html(${JSON.stringify(pos[0] || '')})`);
        h = filterLines(h.split('\n'), flags).join('\n');
        if (h.length > max) h = h.slice(0, max) + `\n… truncated, ${h.length - max} chars more (a narrower selector, --grep, --lines or --max=N)`;
        ctx.log(h); break;
      }
      case 'drag': {
        const id = need(pos[0], 'drag <id> <dx> [dy] | drag <id> --to=<id> | drag <id> --to-text=<text>');
        if (!flags.to && !flags['to-text'] && pos[1] === undefined) throw new Error('usage: drag <id> <dx> [dy] | --to=<id> | --to-text=<text>');
        const dx = +(pos[1] || 0), dy = +(pos[2] || 0);
        const tgt = resolve(tab, id);
        await act(tab, ctx, async () => {
          if (!flags.real) {
            await B(tgt, `__browse.drag(${sid(id)}, ${dx}, ${dy}, ${flags.to ? sid(flags.to) : 'null'}, ${flags['to-text'] ? JSON.stringify(flags['to-text']) : 'null'})`);
            return;
          }
          let x1, y1;
          if (flags.to) { const q = await pointFor(tab, flags.to); if (q.err) throw new Error(q.err); x1 = q.x; y1 = q.y; }
          const p = await pointFor(tab, id); if (p.err) throw new Error(p.err);
          if (!flags.to) { x1 = p.x + dx; y1 = p.y + dy; }
          const win = activeWindow();
          await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
          await S(tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
          for (let i = 1; i <= 12; i++) {
            await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x + (x1 - p.x) * i / 12, y: p.y + (y1 - p.y) * i / 12, button: 'left', buttons: 1 });
            await sleep(16);
          }
          await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 });
          restoreFocus(win);
        }, { quietMax: 1500 });
        ctx.log(`dragged [${id}] → now: ${await descOf(tab, id)}`);
        break;
      }
      case 'show': {
        const st0 = loadState(); st0.beforeShow = activeWindow(); fs.writeFileSync(STATE, JSON.stringify(st0));
        await setWindowState(tab, 'normal');
        await cdp.send('Target.activateTarget', { targetId: tab.targetId }).catch(() => {});   // this tab in front (takes the focus: wanted here)
        tab.xwin = null; await sleep(150);
        const w = await xWindowOf(tab); if (!w) throw new Error('cannot find the window (wmctrl/xprop missing?)');
        sh(`wmctrl -i -r ${w} -t ${wsInfo().cur}`); sh(`wmctrl -i -a ${w}`);
        ctx.log(`tab ${tab.name} is now on your workspace (browse hide sends it back)`); break;
      }
      case 'hide': {
        if (wsMode() !== 'off') {
          const idx = await placeWindow(tab, { force: true });
          if (idx != null) { ctx.log(`browse window → workspace ${idx + 1}`); break; }
        }
        const back = loadState().beforeShow;
        if (back && sh(`xprop -id ${back} WM_CLASS`)) { sh(`wmctrl -i -a ${back}`); ctx.log('focus is back on the window the user had before show; the browse window stays behind it'); }
        else ctx.log('nothing to do: the browse window stays where it is (the user can minimize it; pages keep working)');
        break;
      }
      case 'hover': {
        const id = need(pos[0], 'hover <id>');
        const p = await pointFor(tab, id); if (p.err) throw new Error(p.err);
        await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
        await settle(tab, { quietMax: 1500 }); ctx.log(`hovered [${id}] ${p.desc}`); break;
      }
      case 'type': {
        const id = need(pos[0], 'type <id> <text>');
        await typeInto(tab, ctx, id, pos.slice(1).join(' '), flags);
        break;
      }
      case 'key': {
        need(pos[0], 'key <Key>');
        await act(tab, ctx, async () => { for (const k of pos) await press(tab, k); });
        ctx.log(`pressed ${pos.join(' ')}\n` + (await where(tab))); break;
      }
      case 'select': {
        const id = need(pos[0], 'select <id> <option>');
        ctx.log(`[${id}] → ` + (await B(resolve(tab, id), `__browse.select(${sid(id)}, ${JSON.stringify(pos.slice(1).join(' '))})`)));
        await settle(tab, { quietMax: 1500 }); await remember(tab, id); break;
      }
      case 'upload': {
        const id = need(pos[0], 'upload <id> <file>...'); const files = pos.slice(1).map((f) => path.resolve(req.cwd, f));
        const tgt = resolve(tab, id);
        const o = await B(tgt, `__browse.get(${sid(id)})`, { byValue: false });
        await cdp.send('DOM.setFileInputFiles', { files, objectId: o.objectId }, tgt.sessionId);
        await settle(tab, { quietMax: 1500 });
        ctx.log(`[${id}] → ` + (await descOf(tab, id))); break;
      }
      case 'scroll': {
        const dir = pos[0] || 'down';
        await act(tab, ctx, async () => {
          if (dir === 'top' || dir === 'bottom') { await ev(tab, `scrollTo(0, ${dir === 'top' ? 0 : 'document.documentElement.scrollHeight'})`); return; }
          const vp = await ev(tab, '({w: innerWidth, h: innerHeight})');
          let x = vp.w / 2, y = vp.h / 2;
          if (flags.at) { const p = await pointFor(tab, flags.at); if (p.err) throw new Error(p.err); x = p.x; y = p.y; }
          const dy = dir === 'down' ? vp.h * 0.8 : dir === 'up' ? -vp.h * 0.8 : +dir;
          if (Number.isNaN(dy)) throw new Error('scroll down|up|top|bottom|<px>');
          await S(tab, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy });
        }, { quietMax: 2000 });
        const s = await ev(tab, '({y: Math.round(scrollY), h: document.documentElement.scrollHeight, vh: innerHeight})');
        ctx.log(`scroll y=${s.y} of ${s.h}, viewport ${s.vh}`); break;
      }
      case 'wait': {
        const a = pos.join(' ');
        const lim = (d) => Math.min(+(flags.max || d), cmdTimeout('wait') - 5000);
        const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
        if (flags.idle) {
          // network quiet (no XHR/fetch/document in flight, long-polls > 10 s ignored) and no DOM changes for 1.5 s
          const M = lim(30000);
          while (Date.now() - t0 < M) {
            if (busyRequests(tab) || tab.loading) { await sleep(150); continue; }
            const quiet = await ev(tab, `new Promise(res => {
              let t; const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { mo.disconnect(); res(true); }, 1500); });
              mo.observe(document, { subtree: true, childList: true, characterData: true });
              t = setTimeout(() => { mo.disconnect(); res(true); }, 1500); setTimeout(() => { mo.disconnect(); res(false); }, 4000);
            })`).catch(() => false);
            if (quiet && !busyRequests(tab)) { ctx.log('idle after ' + secs()); return; }
          }
          ctx.warn(`still busy after ${secs()} (${busyRequests(tab)} requests in flight or the page keeps changing); snap shows what is there, or wait for a text: browse wait "<text>"`);
          return;
        }
        if (flags.gone) {
          const txt = String(flags.gone), M = lim(30000);
          while (Date.now() - t0 < M) {
            try { if (!(await B(tab, `__browse.hasText(${JSON.stringify(txt)})`))) { ctx.log(`gone after ${secs()}: ${txt}`); return; } } catch {}
            await sleep(300);
          }
          throw new Error(`still on the page after ${secs()}: ${txt}`);
        }
        need(a, 'wait <text> | --idle | --gone=<text> | <ms>');
        if (/^\d+$/.test(a)) { await sleep(+a); ctx.log('waited ' + a + ' ms'); break; }
        const M = lim(15000);
        while (Date.now() - t0 < M) {
          try { if (await B(tab, `__browse.hasText(${JSON.stringify(a)})`)) { ctx.log(`found after ${secs()}: ${a}`); return; } } catch {}
          await sleep(300);
        }
        throw new Error(`text not found within ${secs()}: ${a}`);
      }
      case 'eval': {
        let code = req.stdin !== undefined ? req.stdin : pos.join(' ');
        const wrap = (c) => `(async () => { ${c} })()`;
        if (/(^|[;{\s])return[\s;(]/.test(code)) code = wrap(code);
        const tgt = flags.in ? resolve(tab, flags.in) : tab;
        let v;
        try { v = await B(tgt, code); }
        catch (e) { if (!/Illegal return statement/.test(e.message)) throw e; v = await B(tgt, wrap(code)); }
        let s = typeof v === 'string' ? v : JSON.stringify(v, null, 1);
        if (s === undefined) s = 'undefined';
        if (s.length > max) s = s.slice(0, max) + `\n… truncated, ${s.length - max} chars more`;
        ctx.log(s); break;
      }
      case 'net': {
        const re = new RegExp(pos[0] || '', 'i');
        const rows = tab.net.filter((e) => (flags.all || /^(XHR|Fetch|Document)$/.test(e.type)) && re.test(e.url)).slice(-(+flags.n || 50));
        ctx.log(rows.length ? rows.map((e) => `#${e.n} ${e.status} ${e.type} ${e.mime} ${fmtSize(e.size)} ${short(e.url, 160)}`).join('\n')
          : '(nothing recorded; requests are recorded from the moment browse attached to this tab — reload to capture)');
        break;
      }
      case 'body': {
        const n = +String(need(pos[0], 'body <#n>')).replace('#', '');
        const e = tab.net.find((x) => x.n === n); if (!e) throw new Error('no request #' + n + ' (see browse net)');
        const r = await S(tab, 'Network.getResponseBody', { requestId: e.requestId });
        if (flags.out) {
          const f = path.resolve(req.cwd, flags.out);
          fs.writeFileSync(f, r.base64Encoded ? Buffer.from(r.body, 'base64') : r.body);
          ctx.log(`saved ${f}`); break;
        }
        if (r.base64Encoded) { ctx.log(`binary body, ${fmtSize(Buffer.from(r.body, 'base64').length)}; use --out=file`); break; }
        let t = r.body; if (t.length > max) t = t.slice(0, max) + `\n… truncated, ${t.length - max} chars more`;
        ctx.log(t); break;
      }
      case 'fetch': {
        const u = need(pos[0], 'fetch <url>');
        const r = await ev(tab, `fetch(${JSON.stringify(u)}, {credentials: 'include'}).then(async r => ({s: r.status, t: await r.text()}))`);
        let t = r.t; if (t.length > max) t = t.slice(0, max) + `\n… truncated, ${t.length - max} chars more`;
        ctx.log(`HTTP ${r.s}\n${t}`); break;
      }
      case 'download': {
        const u = new URL(need(pos[0], 'download <url>'), await ev(tab, 'location.href')).href;
        const r = await S(tab, 'Network.loadNetworkResource', { frameId: tab.mainFrame, url: u, options: { disableCache: false, includeCredentials: true } });
        if (!r.resource.success || !r.resource.stream) throw new Error(`download failed: HTTP ${r.resource.httpStatusCode || '-'} ${r.resource.netErrorName || ''}`);
        const chunks = [];
        for (;;) {
          const c = await S(tab, 'IO.read', { handle: r.resource.stream, size: 1 << 20 });
          if (c.data) chunks.push(c.base64Encoded ? Buffer.from(c.data, 'base64') : Buffer.from(c.data));
          if (c.eof) break;
        }
        await S(tab, 'IO.close', { handle: r.resource.stream }).catch(() => {});
        let base = decodeURIComponent(path.basename(new URL(u).pathname)) || 'download';
        base = base.replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'download';
        const f = flags.out ? path.resolve(req.cwd, flags.out) : uniquePath(path.join(DL_DIR, base));
        const buf = Buffer.concat(chunks);
        fs.writeFileSync(f, buf);
        ctx.log(`saved ${f} (${fmtSize(buf.length)}, HTTP ${r.resource.httpStatusCode})`); break;
      }
      case 'console': {
        const rows = tab.log.slice(-30);
        ctx.log(rows.length ? rows.map((e) => `${e.level} ${e.source}: ${short(e.text, 200)}${e.url ? ' @ ' + short(e.url, 80) : ''}`).join('\n') : '(empty)');
        break;
      }
      case 'shot': {
        const params = { format: 'jpeg', quality: 60 };
        if (flags.id) {
          const p = await B(resolve(tab, flags.id), `(() => { const e = __browse.get(${sid(flags.id)}); e.scrollIntoView({block:'center'}); const b = e.getBoundingClientRect(); return {x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height}; })()`);
          params.clip = { ...p, scale: 1 }; params.captureBeyondViewport = true;
        } else if (flags.full) {
          const s = await ev(tab, '({w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight})');
          params.clip = { x: 0, y: 0, width: s.w, height: Math.min(s.h, 12000), scale: 1 }; params.captureBeyondViewport = true;
        }
        // a minimized window renders no frames: restore it for the picture (guarding the user's focus), minimize again
        const wasMin = (await windowState(tab)) === 'minimized';
        if (wasMin) { guardFocus(3000); await setWindowState(tab, 'normal'); await sleep(500); }
        let data;
        try { ({ data } = await Promise.race([S(tab, 'Page.captureScreenshot', params), sleep(15000).then(() => { throw new Error('screenshot timed out (15 s)'); })])); }
        finally { if (wasMin) await setWindowState(tab, 'minimized'); }
        const dir = path.join(STATE_DIR, 'shots'); fs.mkdirSync(dir, { recursive: true });
        const f = path.join(dir, `shot-${Date.now()}.jpg`);
        fs.writeFileSync(f, Buffer.from(data, 'base64'));
        ctx.log(f); break;
      }
      case 'back': case 'forward': {
        await act(tab, ctx, () => ev(tab, `history.${cmd}()`)); ctx.log(await where(tab)); break;
      }
      case 'reload': {
        await act(tab, ctx, async () => { await S(tab, 'Page.reload'); tab.loading = true; }, { max: 20000 });
        ctx.log(await where(tab)); break;
      }
      case 'use': {
        const id = need(pos[0], 'use <targetId>');
        const { targetInfos } = await cdp.send('Target.getTargets');
        const t = targetInfos.find((x) => x.type === 'page' && x.targetId.startsWith(id));
        if (!t) { if (!tab.targetId) tabs.delete(tab.name); throw new Error('no such tab (see browse tabs --all)'); }
        tab.prev = tab.targetId; await attach(tab, t.targetId); persist();   // not added to "own": close will not close it
        ctx.log(`tab ${tab.name} now uses ${t.targetId}: ${t.title} | ${short(t.url)}`); break;
      }
      case 'back-tab': {
        if (!tab.prev || !(await targetAlive(tab.prev))) throw new Error('no previous tab');
        const cur = tab.targetId; await attach(tab, tab.prev); tab.prev = cur; persist();
        ctx.log(await where(tab)); break;
      }
      default: throw new Error('unknown command ' + cmd + ' (browse help)');
    }
    if (flags.diff && cmd !== 'snap') { ctx.log('--- snapshot diff after the action'); await snapCmd(tab, ctx, { diff: true, viewport: !!flags.viewport, main: !!flags.main, max }); }
    if (pre && !ctx.out.some((l) => l.startsWith('opened a new tab'))) await autoDiff(tab, ctx, pre, /^(click|select|type|check|uncheck)$/.test(cmd) && /^\d+$/.test(String(pos[0])) && pos.length === 1 ? String(pos[0]) : null);
  } finally {
    if (tab.notes.length) ctx.out.unshift(...tab.notes.splice(0));
    await setBusy(tab, false);
  }
}

async function autoDiff(tab, ctx, pre, actedId) {
  let post; try { post = await snapAll(tab, false, false); } catch { return; }
  if (!samePage(pre.url, post.url)) return;          // a new page: `where` already says so, snap reads it
  let { added, removed } = diffLines(pre.lines, post.lines);
  if (actedId) { const own = (l) => l.includes('[' + actedId + ' '); added = added.filter((l) => !own(l)); removed = removed.filter((l) => !own(l)); }
  if (!added.length && !removed.length) { ctx.log('(no visible change on the page)'); return; }
  const N = 15;
  ctx.log(added.slice(0, N).map((l) => '+ ' + (l.length > 300 ? l.slice(0, 299) + '…' : l)).join('\n') +
    (added.length > N || removed.length ? `\n(${added.length} lines added, ${removed.length} removed${added.length > N ? '; browse snap --diff shows all' : ''})` : ''));
}

async function handle(req) {
  lastReq = Date.now();
  if (req.ping) return { ok: true };
  if (req.stop) return { out: 'stopping', code: 0 };
  if (req.version !== VERSION) return { restart: true };
  const ctx = { out: [], err: [] }; ctx.log = (...a) => ctx.out.push(a.join(' ')); ctx.warn = (...a) => ctx.err.push(a.join(' '));
  let timer;
  try {
    const lim = cmdTimeout(req.argv[0]);
    await Promise.race([run(req, ctx), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout after ${lim} ms`)), lim); })]);
    return { out: ctx.out.join('\n'), err: ctx.err.join('\n'), code: 0 };
  } catch (e) {
    ctx.err.push('browse: ' + e.message);
    return { out: ctx.out.join('\n'), err: ctx.err.join('\n'), code: 1 };
  } finally { clearTimeout(timer); }
}

async function daemonMain() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  try { await request({ ping: true }, 1000); process.exit(0); } catch {}   // another daemon is alive
  try { fs.unlinkSync(SOCK); } catch {}
  PAGE_LIB = fs.readFileSync(LIB_PATH, 'utf8');
  const v = await http('/json/version');
  cdp = await connect(v.webSocketDebuggerUrl, onEvent);
  const quit = (why) => { dlog('exit:', why); try { fs.unlinkSync(SOCK); } catch {} process.exit(0); };
  cdp.onclose = () => quit('Chrome connection closed');
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  fs.mkdirSync(DL_DIR, { recursive: true });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL_DIR, eventsEnabled: true }).catch((e) => dlog('download behavior', e.message));
  const server = net.createServer((sock) => {
    let buf = '';
    sock.on('error', () => {});
    sock.on('data', async (d) => {
      buf += d; const i = buf.indexOf('\n'); if (i < 0) return;
      const req = JSON.parse(buf.slice(0, i)); buf = '';
      const res = await handle(req);
      sock.end(JSON.stringify(res));
      if (req.stop || res.restart) setTimeout(() => quit(req.stop ? 'stop requested' : 'code changed'), 100);
    });
  });
  server.listen(SOCK, () => { try { fs.chmodSync(SOCK, 0o600); } catch {} dlog('daemon up, pid', process.pid, 'version', VERSION); });
  setInterval(() => { if (Date.now() - lastReq > IDLE_MS) quit('idle'); }, 60000).unref();
  process.on('SIGTERM', () => quit('SIGTERM'));
}

if (typeof WebSocket === 'undefined') {   // Node 20-21: WebSocket only behind a flag
  const r = spawnSync(process.execPath, ['--experimental-websocket', '--no-warnings', SELF, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
} else if (process.argv[2] === '__daemon') daemonMain().catch((e) => { dlog('daemon failed:', e.message); process.exit(1); });
else clientMain(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error('browse: ' + e.message); process.exit(1); });
