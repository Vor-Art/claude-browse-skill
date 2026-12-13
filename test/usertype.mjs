// selftest helper: acts like the user typing into a field (trusted CDP input, outside browse)
// usage: node --experimental-websocket usertype.mjs <targetId> <css selector> <text>
const [targetId, sel, text] = process.argv.slice(2);
const v = await (await fetch('http://127.0.0.1:9222/json/version')).json();
const ws = new WebSocket(v.webSocketDebuggerUrl); let id = 0; const pend = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, (d) => (d.error ? rej(new Error(d.error.message)) : res(d.result))); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Runtime.evaluate', { expression: `{ const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.setSelectionRange(e.value.length, e.value.length); }` }, sessionId);
await send('Input.insertText', { text }, sessionId);
await send('Target.detachFromTarget', { sessionId });
ws.close(); process.exit(0);
