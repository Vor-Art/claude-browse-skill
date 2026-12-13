(() => {
if (window.__browse && window.__browse.v === 6) return;
const ROLES = new Set(['button','link','checkbox','radio','tab','menuitem','menuitemcheckbox','menuitemradio',
  'option','combobox','switch','textbox','searchbox','slider','spinbutton','treeitem']);
const INTER_SEL = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[onclick],[role=checkbox],[role=option],[role=tab],[role=menuitem]';
const clip = (s, n = 80) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// display:contents elements have no box, so checkVisibility() says false for them (Shopify forms):
// their children decide for themselves
const vis = (el) => !el.checkVisibility || el.checkVisibility({ visibilityProperty: true }) || getComputedStyle(el).display === 'contents';
const hasBox = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const B = window.__browse = { v: 6, next: 1, busy: 1, idleAt: 0, userEd: new WeakSet() };
// edits by the user: trusted input/change events while browse is idle (browse marks itself busy during its commands;
// changes made by page scripts fire no such events)
const onUserEdit = (e) => {
  if (!e.isTrusted || B.busy || Date.now() < B.idleAt) return;
  const t = e.composedPath ? e.composedPath()[0] : e.target;
  if (t && t.nodeType === 1) B.userEd.add(t);
};
document.addEventListener('input', onUserEdit, true);
document.addEventListener('change', onUserEdit, true);
B.setBusy = function (on) { B.busy = on ? 1 : 0; if (!on) B.idleAt = Date.now() + 400; return 1; };

function isInter(el, st) {
  const t = el.tagName;
  if (t === 'A') return el.hasAttribute('href') || el.hasAttribute('onclick');
  if (t === 'BUTTON' || t === 'SELECT' || t === 'TEXTAREA' || t === 'SUMMARY') return true;
  if (t === 'INPUT') return el.type !== 'hidden';
  if (t === 'LABEL' && el.control && /^(checkbox|radio|file)$/.test(el.control.type) && !hasBox(el.control)) return true;
  const role = el.getAttribute('role');
  if (role && ROLES.has(role)) return true;
  if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) return true;
  if (el.hasAttribute('onclick')) return true;
  if (el.getAttribute('draggable') === 'true') return true;
  if (st.cursor === 'pointer') {
    const p = el.parentElement;
    if (!p || getComputedStyle(p).cursor !== 'pointer') return true;
  }
  if (t === 'BODY' || t === 'HTML') return false;
  if (!((el.hasAttribute('tabindex') && el.tabIndex >= 0) || handlerOf(el))) return false;
  // a click handler or tabindex on a small leaf (not a container that delegates events for its children)
  if (el.querySelector(INTER_SEL)) return false;
  const r = el.getBoundingClientRect();
  if (r.width * r.height > innerWidth * innerHeight / 4) return false;
  return (el.innerText || '').trim().length <= 120;
}
// click handlers: addEventListener calls recorded by browse's document-start script, onclick properties,
// React (__reactProps$…) and Vue 3 (_vei) handler props
function handlerOf(el) {
  const L = window[Symbol.for('browse.listeners')];
  if (L && L.has(el)) return true;
  if (typeof el.onclick === 'function' || typeof el.onmousedown === 'function') return true;
  for (const k of Object.keys(el)) {
    if (k.startsWith('__reactProps$')) { const p = el[k]; if (p && (p.onClick || p.onMouseDown || p.onPointerDown || p.onMouseUp)) return true; }
    else if (k === '_vei') { const v = el[k]; if (v && (v.onClick || v.onMousedown || v.onPointerdown)) return true; }
  }
  return false;
}
function ref(el) { if (!el.dataset.bref) el.dataset.bref = String(B.next++); return el.dataset.bref; }
function lbl(el) {
  let s = el.getAttribute('aria-label');
  if (!s) { const lb = el.getAttribute('aria-labelledby');
    if (lb) s = lb.split(/\s+/).map((i) => { const e = el.ownerDocument.getElementById(i); return e ? (e.innerText || e.textContent) : ''; }).join(' '); }
  if (!s && el.labels && el.labels.length) s = [...el.labels].map((l) => l.innerText).join(' ');
  if (!s && !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) s = el.innerText ?? el.textContent;
  if (!s) s = el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('alt') || el.getAttribute('name');
  if (!s && el.querySelector) { const im = el.querySelector('img[alt],[title]'); if (im) s = im.alt || im.title; }
  return clip(s, 80);
}
function desc(el, kindOnly) {
  const t = el.tagName, role = el.getAttribute('role');
  let kind, extra = '', l;
  if (t === 'LABEL' && el.control) { const c = el.control; return 'label→' + c.type + ' "' + clip(el.innerText, 80) + '"' + (c.checked ? ' ✓' : ' ☐'); }
  if (t === 'A') kind = 'link';
  else if (t === 'BUTTON' || t === 'SUMMARY') kind = 'button';
  else if (t === 'INPUT') {
    const ty = el.type;
    if (ty === 'checkbox' || ty === 'radio') { kind = ty; extra = el.checked ? ' ✓' : ' ☐'; }
    else if (/^(submit|button|reset|image)$/.test(ty)) { kind = 'button'; l = clip(el.value || lbl(el)); }
    else if (ty === 'file') { kind = 'file'; extra = el.files && el.files.length ? ' =' + [...el.files].map((f) => f.name).join(',') : ''; }
    else { kind = 'input' + (ty !== 'text' ? ':' + ty : '');
      extra = el.value ? ' =' + JSON.stringify(clip(el.value, 60)) : (el.placeholder ? ' (placeholder ' + JSON.stringify(clip(el.placeholder, 40)) + ')' : ' =""'); }
  } else if (t === 'SELECT') {
    kind = 'select'; const o = [...el.options];
    extra = ' =' + JSON.stringify(clip(el.selectedOptions[0]?.text || '', 40)) + ' {' + o.slice(0, 12).map((x) => clip(x.text, 25)).join('|') + (o.length > 12 ? '|…+' + (o.length - 12) : '') + '}';
  } else if (t === 'TEXTAREA') { kind = 'textarea'; extra = ' =' + JSON.stringify(clip(el.value, 60)); }
  else if (el.isContentEditable) { kind = 'editable'; extra = ' =' + JSON.stringify(clip(el.innerText, 60)); }
  else kind = role || (el.getAttribute('draggable') === 'true' ? 'draggable' : 'clickable');
  if (/^(checkbox|switch|radio|option|tab|menuitemcheckbox|menuitemradio)$/.test(role || '')) {
    const c = el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected') ?? el.getAttribute('aria-pressed');
    if (c != null) extra += c === 'true' ? ' ✓' : ' ☐';
  }
  const vn = el.getAttribute('aria-valuetext') || el.getAttribute('aria-valuenow');
  if (vn && !/^(INPUT|SELECT|TEXTAREA)$/.test(t)) extra += ' =' + JSON.stringify(clip(vn, 40));
  if (t === 'INPUT' && el.type === 'range') extra += ' [' + el.min + '…' + el.max + ']';
  const exp = el.getAttribute('aria-expanded'); if (exp) extra += exp === 'true' ? ' (expanded)' : ' (collapsed)';
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') extra += ' (disabled)';
  if (kindOnly) return kind + extra;
  if (l === undefined) l = lbl(el);
  return kind + (l ? ' "' + l + '"' : '') + extra;
}
B.desc = desc;
B.val = function (id) {
  const el = B.get(id);
  if (el.tagName === 'LABEL' && el.control) return el.control.checked ? '✓' : '☐';
  if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) return el.checked ? '✓' : '☐';
  if (/^(INPUT|TEXTAREA)$/.test(el.tagName)) return el.value;
  if (el.tagName === 'SELECT') return el.selectedOptions[0]?.text || '';
  if (el.isContentEditable) return el.innerText;
  return null;
};
B.mine = {};
const userEdited = (el) => B.userEd.has(el) || !!(el.tagName === 'LABEL' && el.control && B.userEd.has(el.control));
const markUser = (el, id) => {
  if (!userEdited(el)) return '';
  return id in B.mine ? ' (changed by user; browse had set ' + JSON.stringify(clip(B.mine[id], 40)) + ')' : ' (edited by user)';
};
const unmark = (el) => { B.userEd.delete(el); if (el.tagName === 'LABEL' && el.control) B.userEd.delete(el.control); };
const deepActive = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };
const editable = (e) => !!e && (e.isContentEditable || e.tagName === 'TEXTAREA' ||
  (e.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|file|image|range|color|hidden)$/.test(e.type)));

function kids(n) {
  if (n.shadowRoot) return n.shadowRoot.childNodes;
  if (n.tagName === 'SLOT') { const a = n.assignedNodes({ flatten: true }); return a.length ? a : n.childNodes; }
  return n.childNodes;
}

B.snap = function (o) {
  B.next = Math.max(B.next, o.start || 1);
  B.mine = o.mine || {};
  const out = []; let cur = '';
  const vh = innerHeight;
  const flush = () => { const s = cur.replace(/\s+/g, ' ').trim(); if (/^(-|#+)$/.test(s)) return; if (s && s !== out[out.length - 1]) out.push(s); cur = ''; };
  // quiet: inside a <label> whose control is listed on its own — the control's description already carries the label text
  // page chrome: site navigation, footers, sidebars, top-level headers (skipped with --main)
  function isChrome(el) {
    const t = el.tagName, role = el.getAttribute('role');
    if (t === 'NAV' || t === 'FOOTER' || t === 'ASIDE') return !el.closest('main,[role=main]') || t === 'NAV';
    if (role === 'navigation' || role === 'contentinfo' || role === 'complementary' || role === 'banner') return true;
    if (t === 'HEADER') return !el.parentElement || !el.parentElement.closest('article,main,[role=main],section');
    return false;
  }
  function walk(n, top, quiet) {
    if (n.nodeType === 3) { if (!quiet) cur += n.data; return; }
    if (n.nodeType === 11) { for (const c of n.childNodes) walk(c, top, quiet); return; }
    if (n.nodeType !== 1) return;
    const el = n, t = el.tagName;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|LINK|META)$/.test(t)) return;
    if (!vis(el)) return;
    if (o.viewport && top) { const r = el.getBoundingClientRect(); if ((r.width || r.height) && (r.bottom < 0 || r.top > vh)) return; }
    if (o.main && isChrome(el)) return;
    const st = getComputedStyle(el), d = st.display;
    const cell = d === 'table-cell';
    const block = !cell && !d.startsWith('inline') && d !== 'contents';
    if (t === 'IFRAME' || t === 'FRAME') {
      flush(); let doc = null; try { doc = el.contentDocument; } catch (e) {}
      if (doc && doc.body) { out.push('[frame]'); walk(doc.body, false, false); flush(); out.push('[/frame]'); }
      else if (hasBox(el)) out.push('[frame cross-origin: ' + (el.src || 'about:blank') + ']');
      return;
    }
    if (block) flush();
    const h = /^H([1-6])$/.exec(t);
    if (h) { flush(); cur = '#'.repeat(+h[1]) + ' '; }
    else if (t === 'LI') { flush(); cur = '- '; }
    if (t === 'LABEL' && el.control && el.control !== el && hasBox(el.control) && vis(el.control)) {
      for (const c of kids(el)) walk(c, top, true);
      if (block) flush();
      return;
    }
    if (isInter(el, st) && hasBox(el)) {
      const id = ref(el);
      const txt = /^(INPUT|SELECT|TEXTAREA)$/.test(t) ? '' : (el.innerText || '').trim();
      const nested = el.querySelector && el.querySelector(INTER_SEL);
      if (/^(INPUT|SELECT|TEXTAREA|LABEL)$/.test(t) || (!nested && txt.length <= 120)) {
        cur += ' [' + id + ' ' + desc(el) + markUser(el, id) + '] ';
        if (block) flush();
        return;
      }
      flush(); out.push('[' + id + ' ' + desc(el, true) + ':]');
    }
    if (t === 'svg' || t === 'IMG' || t === 'VIDEO' || t === 'CANVAS') return;
    if (t === 'BR') { flush(); return; }
    for (const c of kids(el)) walk(c, top, quiet);
    if (cell) cur += ' | ';
    if (block || h) flush();
  }
  if (document.body || document.documentElement) walk(document.body || document.documentElement, true, false); flush();
  return { lines: out, next: B.next, title: document.title, url: location.href, ct: document.contentType,
    y: Math.round(scrollY), h: document.documentElement.scrollHeight, vh };
};

B.find = function (id) {
  const sel = '[data-bref="' + id + '"]';
  function search(root, ox, oy) {
    const e = root.querySelector(sel); if (e) return { el: e, ox, oy };
    for (const h of root.querySelectorAll('*')) {
      if (h.shadowRoot) { const r = search(h.shadowRoot, ox, oy); if (r) return r; }
      if (h.tagName === 'IFRAME') {
        let d = null; try { d = h.contentDocument; } catch (e) {}
        if (d) { const b = h.getBoundingClientRect(); const r = search(d, ox + b.left + h.clientLeft, oy + b.top + h.clientTop); if (r) return r; }
      }
    }
    return null;
  }
  return search(document, 0, 0);
};
B.get = function (id) { const r = B.find(id); if (!r) throw new Error('id ' + id + ' not found (page changed?) — run browse snap'); return r.el; };

B.point = function (id) {
  const r = B.find(id);
  if (!r) return { err: 'id ' + id + ' not found (page changed?) — run browse snap' };
  let el = r.el;
  if (!hasBox(el) && el.labels && el.labels[0]) el = el.labels[0];
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const b = el.getBoundingClientRect();
  if (!(b.width > 0 && b.height > 0)) return { err: 'id ' + id + ' has no visible box' };
  const x = r.ox + b.left + b.width / 2, y = r.oy + b.top + b.height / 2;
  let covered = null;
  if (r.ox === 0 && r.oy === 0 && el.getRootNode() === document) {
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    if (top && top !== el && !el.contains(top) && !top.contains(el))
      covered = top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') + ' "' + clip(top.innerText, 40) + '"';
  }
  return { x, y, desc: desc(r.el), covered };
};

B.unblank = function (id) {
  const el = B.get(id);
  const a = el.closest && el.closest('a[target]');
  if (a && a.target !== '_self') { a.target = '_self'; return 'link'; }
  const f = el.form || (el.closest && el.closest('form'));
  if (f && f.target && f.target !== '_self' && /^(BUTTON|INPUT)$/.test(el.tagName)) { f.target = '_self'; return 'form'; }
  return null;
};
B.hit = function (id, x, y) {
  const r = B.find(id); if (!r) return false;
  if (r.ox !== 0 || r.oy !== 0 || r.el.getRootNode() !== document) return true;
  let el = r.el; if (!hasBox(el) && el.labels && el.labels[0]) el = el.labels[0];
  const t = document.elementFromPoint(x, y);
  return !!t && (t === el || el.contains(t) || t.contains(el));
};
B.armClick = function (id) {
  const el = B.get(id); B.clicked = false;
  const tgt = (!hasBox(el) && el.labels && el.labels[0]) ? el.labels[0] : el;
  const h = (e) => { const p = e.composedPath ? e.composedPath() : [e.target]; if (p.includes(el) || p.includes(tgt)) B.clicked = true; };
  el.ownerDocument.addEventListener('click', h, true);
  el.ownerDocument.addEventListener('mouseup', h, true);
  setTimeout(() => { el.ownerDocument.removeEventListener('click', h, true); el.ownerDocument.removeEventListener('mouseup', h, true); }, 5000);
  return true;
};

// click without a real mouse press (a press makes Chrome activate its window on Linux)
B.synthClick = function (id, dbl) {
  const el = B.get(id);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const t = (!hasBox(el) && el.labels && el.labels[0]) ? el.labels[0] : el;
  const b = t.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
  const top = t.getRootNode() === document ? document.elementFromPoint(x, y) : null;
  const tg = top && t.contains(top) ? top : t;
  const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0, buttons: 1,
    pointerId: 1, pointerType: 'mouse', isPrimary: true, detail: 1 };
  const P = (type) => tg.dispatchEvent(new PointerEvent(type, o));
  const M = (type) => tg.dispatchEvent(new MouseEvent(type, o));
  P('pointerover'); M('mouseover'); P('pointermove'); M('mousemove');
  P('pointerdown');
  if (M('mousedown')) {
    const f = tg.closest('input,textarea,select,button,a[href],[tabindex],[contenteditable=""],[contenteditable=true],summary,label');
    if (f && f.tagName !== 'LABEL') f.focus({ preventScroll: true });
    else if (f && f.control) f.control.focus({ preventScroll: true });
  }
  o.buttons = 0;
  P('pointerup'); M('mouseup');
  if (typeof tg.click === 'function') tg.click(); else M('click');
  if (dbl) { o.detail = 2; M('dblclick'); }
  return desc(el);
};

// drag without a real mouse press: pointer/mouse events, plus HTML5 drag-and-drop when the source is draggable
B.drag = function (id, dx, dy, toId, toText) {
  const el = B.get(id);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const b = el.getBoundingClientRect(), x0 = b.left + b.width / 2, y0 = b.top + b.height / 2;
  let x1 = x0 + dx, y1 = y0 + dy;
  let dst = toId ? B.get(toId) : null;
  if (!dst && toText) {   // smallest visible element whose text contains toText
    let best = null, bl = Infinity;
    for (const e of document.body.querySelectorAll('*')) {
      if (e === el || e.contains(el) || !hasBox(e) || !vis(e)) continue;
      const tx = e.innerText || ''; if (!tx.includes(toText)) continue;
      if (tx.length < bl) { best = e; bl = tx.length; }
    }
    if (!best) throw new Error('no element with text "' + toText + '"');
    dst = best;
  }
  if (dst) { const c = dst.getBoundingClientRect(); x1 = c.left + c.width / 2; y1 = c.top + c.height / 2; }
  const o = (x, y, btn) => ({ bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y,
    view: window, button: 0, buttons: btn, pointerId: 1, pointerType: 'mouse', isPrimary: true });
  const at = (x, y) => document.elementFromPoint(x, y) || el;
  const src = el.closest('[draggable=true]');
  const dt = src ? new DataTransfer() : null;
  const D = (t, type, x, y, btn) => t.dispatchEvent(new DragEvent(type, { ...o(x, y, btn), dataTransfer: dt }));
  el.dispatchEvent(new PointerEvent('pointerover', o(x0, y0, 0)));
  el.dispatchEvent(new PointerEvent('pointerdown', o(x0, y0, 1)));
  el.dispatchEvent(new MouseEvent('mousedown', o(x0, y0, 1)));
  if (src) D(src, 'dragstart', x0, y0, 1);
  const N = 12;
  for (let i = 1; i <= N; i++) {
    const x = x0 + (x1 - x0) * i / N, y = y0 + (y1 - y0) * i / N;
    el.dispatchEvent(new PointerEvent('pointermove', o(x, y, 1)));
    el.dispatchEvent(new MouseEvent('mousemove', o(x, y, 1)));
    if (src) { const t = at(x, y); D(t, 'dragenter', x, y, 1); D(t, 'dragover', x, y, 1); }
  }
  if (src) { D(at(x1, y1), 'drop', x1, y1, 0); D(src, 'dragend', x1, y1, 0); }
  el.dispatchEvent(new PointerEvent('pointerup', o(x1, y1, 0)));
  el.dispatchEvent(new MouseEvent('mouseup', o(x1, y1, 0)));
  return desc(el);
};

// after the click: type where the focus really is. Some widgets swap the clicked field for another one
// (a popup input that keeps the old value): typing into the clicked one would land text next to the old value.
B.prepType = function (id, append) {
  const el = B.get(id);
  const a = deepActive();
  let t = el, moved = null;
  if (editable(a) && a !== el && !(el.tagName === 'LABEL' && el.control === a)) {
    t = a;
    if (!el.contains(a)) moved = { id: a.dataset.bref || null, desc: desc(a) };
  } else el.focus();
  unmark(el); unmark(t);
  if (t.isContentEditable) {
    const s = getSelection(), rg = document.createRange(); rg.selectNodeContents(t);
    if (append) rg.collapse(false); s.removeAllRanges(); s.addRange(rg);
  } else if ('value' in t && typeof t.setSelectionRange === 'function') {
    try { append ? t.setSelectionRange(t.value.length, t.value.length) : t.select(); } catch (e) { if (!append) t.select && t.select(); }
  }
  return { moved };
};
B.activeDesc = function () { const a = deepActive(); return a && a !== document.body ? { id: a.dataset.bref || null, desc: desc(a) } : null; };

B.setNative = function (id, v) {
  const el = B.get(id);
  if (el.tagName !== 'INPUT' || !/^(date|time|datetime-local|month|week|color|range)$/.test(el.type)) return null;
  unmark(el);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return desc(el);
};

B.select = function (id, want) {
  const el = B.get(id);
  if (el.tagName !== 'SELECT') throw new Error('id ' + id + ' is not a <select>; click it and pick the option instead');
  const w = want.toLowerCase();
  const o = [...el.options];
  const opt = o.find((x) => x.value === want) || o.find((x) => x.text.trim().toLowerCase() === w) || o.find((x) => x.text.toLowerCase().includes(w));
  if (!opt) throw new Error('no option matching "' + want + '"; options: ' + o.map((x) => x.text.trim()).join(' | '));
  unmark(el);
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, opt.value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return desc(el);
};

B.read = function () {
  if (document.contentType === 'application/pdf') return { pdf: true, url: location.href };
  const SEL = 'h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,tr,dt,dd,figcaption';
  const score = new Map();
  for (const p of document.querySelectorAll('p,pre,li,blockquote')) {
    const L = (p.innerText || '').trim().length; if (L < 25) continue;
    let a = p.parentElement, w = 1;
    for (let i = 0; i < 3 && a; i++, a = a.parentElement, w /= 2) score.set(a, (score.get(a) || 0) + L * w);
  }
  let root = document.body, bs = 0;
  for (const [el, s] of score) if (s > bs && vis(el)) { bs = s; root = el; }
  const art = root.closest && root.closest('article,main,[role=main]');
  if (art && art.innerText.length < root.innerText.length * 3) root = art;
  const out = [];
  for (const el of root.querySelectorAll(SEL)) {
    if (!vis(el)) continue;
    const anc = el.parentElement && el.parentElement.closest(SEL);
    if (anc && root.contains(anc)) continue;
    const t = el.tagName;
    if (t === 'TR') { const c = [...el.children].map((x) => clip(x.innerText, 80)).filter(Boolean); if (c.length) out.push(c.join(' | ')); continue; }
    const tx = (t === 'PRE' ? el.innerText : (el.innerText || '').replace(/\s+/g, ' ')).trim();
    if (!tx) continue;
    const h = /^H([1-6])$/.exec(t);
    out.push(h ? '#'.repeat(+h[1]) + ' ' + tx : t === 'LI' ? '- ' + tx : t === 'PRE' ? '```\n' + tx + '\n```' : t === 'BLOCKQUOTE' ? '> ' + tx : tx);
  }
  let text = out.join('\n');
  if (text.length < 300) text = (document.body.innerText || '').trim();
  return { title: document.title, url: location.href, text };
};

// ---- text, state and form helpers (wait/click --text/check/pick/fill/html) ----
// is the text shown to a user? innerText also holds text in 1-px "visually hidden" helpers and collapsed progress bars
function shown(el) {
  if (!el || !vis(el)) return false;
  if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect(), fs = parseFloat(getComputedStyle(el).fontSize) || 12;
  return r.width >= 2 && r.height >= Math.min(8, fs * 0.6);
}
const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
B.hasText = function (txt) {
  const w = norm(txt);
  if (!norm(document.body ? document.body.innerText : '').includes(w)) return false;
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let any = false;
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!norm(n.data).includes(w)) continue;
    any = true;
    if (shown(n.parentElement)) return true;
  }
  return !any;   // the text is split over several nodes: trust innerText
};
const INTER_OR_LABEL = INTER_SEL + ',label,[role=switch],[role=radio],[role=combobox],[role=menuitemcheckbox],[role=menuitemradio],summary';
// elements showing `text`: exact > starts with > contains (case and spacing ignored), then visible on screen, then page order.
// Climbs to an interactive ancestor (label, button, option…) whose text is not much longer.
function textMatches(text, skip) {
  const w = norm(text); if (!w) return [];
  const out = [], seen = new Set();
  const add = (el, own, node) => {
    if (!el || seen.has(el)) return;
    let e = el;
    const a = el.closest(INTER_OR_LABEL);
    if (a && norm(a.innerText || a.getAttribute('aria-label')).length <= Math.max(w.length * 2, w.length + 30)) e = a;
    if (seen.has(e)) return; seen.add(el); seen.add(e);
    if (!shown(e) && !shown(el)) return;
    if (skip && skip.has(e.dataset.bref)) return;
    const tx = own != null ? own : norm(e.innerText || e.getAttribute('aria-label') || e.value);
    const rank = tx === w ? 0 : tx.startsWith(w) ? 1 : tx.includes(w) ? 2 : 3;
    const r = e.getBoundingClientRect();
    out.push({ el: e, node: node || e, rank, onScreen: r.bottom > 0 && r.top < innerHeight ? 0 : 1, len: tx.length });
  };
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!norm(n.data).includes(w)) continue;
    const p = n.parentElement; if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TITLE)$/.test(p.tagName)) continue;
    add(p, null, n);
  }
  for (const e of document.querySelectorAll('[aria-label],input[type=button],input[type=submit]')) {
    const v = norm(e.getAttribute('aria-label') || e.value); if (v.includes(w)) add(e, v);
  }
  out.sort((a, b) => a.rank - b.rank || a.onScreen - b.onScreen || a.len - b.len);
  return out;
}
B.findText = function (text, o) {
  o = o || {};
  const m = textMatches(text, o.skip ? new Set(o.skip) : null);
  if (o.options) {   // list entries: prefer options/list items over other text
    const opt = (x) => x.el.closest('[role=option],[role=menuitem],[role=listbox] *,[role=menu] *,li,[class*=option],[class*=item]') ? 0 : 1;
    m.sort((a, b) => a.rank - b.rank || opt(a) - opt(b) || a.onScreen - b.onScreen || a.len - b.len);
  }
  if (!m.length) return null;
  const best = m[0], same = m.filter((x) => x.rank === best.rank).length;
  return { id: ref(best.el), desc: desc(best.el), rank: best.rank, same };
};
B.matchIds = function (text) { return textMatches(text).map((x) => ref(x.el)); };
// a form field by its label: labelled controls first, then the first control after a text that matches
B.findField = function (label) {
  const w = norm(label), cands = [];
  for (const e of document.querySelectorAll('input:not([type=hidden]),select,textarea,[role=combobox],[role=textbox],[role=listbox],[contenteditable=true],[contenteditable=""]')) {
    if (!shown(e) && !(e.labels && e.labels[0] && shown(e.labels[0]))) continue;
    const l = norm(lbl(e) + ' ' + (e.getAttribute('placeholder') || '') + ' ' + (e.getAttribute('name') || ''));
    const rank = norm(lbl(e)) === w ? 0 : l.startsWith(w) ? 1 : l.includes(w) ? 2 : 3;
    if (rank < 3) cands.push({ e, rank });
  }
  cands.sort((a, b) => a.rank - b.rank);
  if (cands.length) return { id: ref(cands[0].e), desc: desc(cands[0].e) };
  const m = textMatches(label);
  for (const x of m) {
    // the text itself, or the first interactive element after the text inside its container (up to 3 levels up)
    if (isInter(x.el, getComputedStyle(x.el)) && x.el.tagName !== 'LABEL') return { id: ref(x.el), desc: desc(x.el) };
    const after = (e) => (x.node.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) && !e.contains(x.node);
    let box = x.node.parentElement;
    for (let k = 0; k < 4 && box && box !== document.body; k++, box = box.parentElement) {
      const f = [...box.querySelectorAll('*')].find((e) => after(e) && shown(e) && isInter(e, getComputedStyle(e)));
      if (f) return { id: ref(f), desc: desc(f) };
    }
  }
  return null;
};
// checked state: native, ARIA, or a class name the widget toggles; null = not visible to browse
B.state = function (id) {
  let el = B.get(id);
  if (el.tagName === 'LABEL' && el.control) el = el.control;
  if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) return el.checked;
  const inner = el.querySelector && el.querySelector('input[type=checkbox],input[type=radio]');
  if (inner) return inner.checked;
  for (const a of ['aria-checked', 'aria-selected', 'aria-pressed']) { const v = el.getAttribute(a); if (v != null) return v === 'true'; }
  const c = ' ' + (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) + ' ';
  if (/[\s_-](on|checked|selected|active|is-checked|is-selected|is-active)\s/i.test(c)) return true;
  return null;
};
// what kind of control: 'select' native select, 'text' typable field, 'toggle' native checkbox/radio, 'native' other input or link, null other
B.kind = function (id) {
  let el = B.get(id);
  if (el.tagName === 'LABEL' && el.control) el = el.control;
  if (el.tagName === 'SELECT') return 'select';
  if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) return 'toggle';
  if (editable(el)) return 'text';
  if (el.tagName === 'INPUT' || (el.tagName === 'A' && el.hasAttribute('href'))) return 'native';
  return null;
};
// compact HTML of an element: no scripts/styles/svg, few attributes
B.html = function (sel) {
  const root = sel ? document.querySelector(sel) : document.body;
  if (!root) throw new Error('no element matches ' + sel);
  const keep = /^(id|class|name|type|role|href|value|placeholder|for|title|alt|aria-[a-z]+|data-[a-z0-9-]+|tabindex|checked|selected|disabled)$/;
  const c = root.cloneNode(true);
  for (const e of c.querySelectorAll('script,style,noscript,template,svg,link,meta')) e.remove();
  for (const e of [c, ...c.querySelectorAll('*')]) for (const a of [...e.attributes]) {
    if (!keep.test(a.name)) e.removeAttribute(a.name);
    else if (a.value.length > 120) e.setAttribute(a.name, a.value.slice(0, 117) + '…');
  }
  return c.outerHTML.replace(/\s+/g, ' ').replace(/> </g, '>\n<');
};

// DOM mutations between watch() and unwatch(): did a click change anything at all?
// form values too: scripts often change only .value/.checked properties, which are not DOM mutations
// (focus is not compared: browse's own page-level click focuses the element)
const formSig = () => [...document.querySelectorAll('input,select,textarea')].map((e) => e.value + (e.checked ? '1' : '0')).join('\u0001');
B.watch = function () {
  if (B.mo) B.mo.disconnect();
  B.mutN = 0; B.sig0 = formSig();
  B.mo = new MutationObserver((ms) => { for (const m of ms) if (m.attributeName !== 'data-bref') B.mutN++; });
  B.mo.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  return 1;
};
B.unwatch = function () { if (B.mo) { B.mo.disconnect(); B.mo = null; } return (B.mutN || 0) + (formSig() !== B.sig0 ? 1 : 0); };

B.links = function (pat) {
  const re = pat ? new RegExp(pat, 'i') : null, out = [], seen = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    if (!vis(a) || !hasBox(a)) continue;
    const href = a.href, txt = lbl(a);
    if (re && !re.test(href) && !re.test(txt)) continue;
    const k = href + '|' + txt; if (seen.has(k)) continue; seen.add(k);
    out.push('[' + ref(a) + '] ' + (txt || '(no text)') + ' → ' + href);
  }
  return out;
};
})();
