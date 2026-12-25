// rb/json.js: JSON lines and JSON arrays of objects read by the rebuild (Dec 23). Copyright (c) 2026 LFC Foundry. MIT License.
// Classic script (importScripts): sets self.RbJson. open(file, pmodP) -> a source for doImport ({ name, size: null, est, stream, json }) or null.
// rb/jsoncsv.wasm turns the rows into CSV text as the bytes stream in, so the rebuild's own reader and helpers take them as they take a CSV.
// Anything that reader cannot hold the same way as the current engine (an array value, nesting two levels deep, a key first seen after the
// sampled parts) stops the stream with err.jsonFallback, and the caller hands the file to the current engine.
(function () {
'use strict';
const ERRS = { 1: 'deep', 2: 'array', 4: 'late key', 8: 'key twice', 16: 'syntax', 32: 'columns', 64: 'cut short', 128: 'memory' };
let modP = null;
const isJson = (f) => /\.(json|ndjson|jsonl)(\.gz)?$/i.test((f && f.name) || '');
const fallback = (bits) => Object.assign(new Error('jsonfallback'), { jsonFallback: true, why: Object.keys(ERRS).filter((k) => bits & k).map((k) => ERRS[k]).join(', ') });
const PIECE = 4 << 20, LEARN = 1 << 20, WIN = 256 << 10;
function csvName(k) { return /[",\n\r]/.test(k) || /^\s|\s$/.test(k) ? '"' + k.replace(/"/g, '""') + '"' : k; }
async function open(file) {
  modP ||= fetch(new URL('jsoncsv.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b));
  const gz = /\.gz$/i.test(file.name || ''), name = String(file.name).replace(/\.gz$/i, '');
  let next;   // next() -> Uint8Array or null at the end
  if (gz) { const s = await RbUnpack.open(file); if (!s) return null; const rd = s.stream.getReader(); let buf = [], n = 0, done = false;
    next = async () => { while (!done && n < PIECE) { const { done: d, value } = await rd.read(); if (d) { done = true; break; } buf.push(value); n += value.length; } if (!n) return null; const o = new Uint8Array(n); let k = 0; for (const b of buf) { o.set(b, k); k += b.length; } buf = []; n = 0; return o; }; }
  else { let off = 0; next = async () => { if (off >= file.size) return null; const b = new Uint8Array(await file.slice(off, Math.min(file.size, off + PIECE)).arrayBuffer()); off += b.length; return b; }; }
  const X = new WebAssembly.Instance(await modP, {}).exports;
  const first = await next(); if (!first) return null;
  let i = 0; while (i < first.length && (first[i] === 32 || first[i] === 10 || first[i] === 13 || first[i] === 9 || first[i] === 0xEF || first[i] === 0xBB || first[i] === 0xBF)) i++;
  const arr = first[i] === 91 ? 1 : 0; if (!arr && first[i] !== 123) return null;   // not rows of objects: the current engine explains it
  // keys: the first 1 MB, then (a plain file) four windows spread over the rest
  const put = (b) => { const p = X.in_ptr(b.length); if (!p) throw fallback(128); new Uint8Array(X.memory.buffer, p, b.length).set(b); };
  X.reset(1, arr); const L = first.subarray(0, Math.min(first.length, LEARN)); put(L); let e = X.run(L.length, L.length === first.length && first.length < PIECE ? 1 : 0, 0); if (e & ~(64)) throw fallback(e);
  if (!gz && file.size > LEARN * 2) for (const at of [0.25, 0.5, 0.75, 1]) { const s = Math.max(LEARN, Math.floor(file.size * at) - WIN); X.reset(1, arr); const w = new Uint8Array(await file.slice(s, s + WIN).arrayBuffer()); put(w); e = X.learn_at(w.length); if (e & (1 | 2 | 32 | 128)) throw fallback(e); }
  const nc = X.ncols(); if (!nc) return null; if (nc === 1) throw fallback(32);   /* one column: an empty value would be an empty line, which readers skip; the current engine keeps such rows (keepBlankRows) */
  const kb = new Uint8Array(X.memory.buffer, X.key_ptr(), X.key_off(nc)), dc = new TextDecoder(), heads = [], text = [];
  for (let c = 0; c < nc; c++) { let k = dc.decode(kb.subarray(X.key_off(c), X.key_off(c + 1))); try { k = JSON.parse('"' + k + '"'); } catch { /* kept as written */ } heads.push(k); const t = X.tmask(c); if (t & (1 | 32)) text.push(c); }   // a column with JSON strings (or whole numbers past 2^53) never becomes a number column, as in the current engine
  X.reset(0, arr);
  if (!gz && !/jsonserial/.test(self.location.hash)) { const par = await parallel(file, X, nc, arr, first, heads, text); if (par) return par; }
  const enc = new TextEncoder(); let pend = first, fin = false, sent = 0;
  const stream = new ReadableStream({
    start(ctl) { ctl.enqueue(enc.encode(heads.map(csvName).join(',') + '\n')); },
    async pull(ctl) {
      if (fin) { ctl.close(); return; }
      const b = pend || await next(); pend = null; const nx = b ? await next() : null; pend = nx; fin = !nx;   /* one piece ahead, so the last one is known */
      if (b) put(b); const er = X.run(b ? b.length : 0, fin ? 1 : 0, 1); if (er) { ctl.error(fallback(er)); return; }
      const n = X.out_len(); if (n) ctl.enqueue(new Uint8Array(X.memory.buffer, X.out_ptr(), n).slice()); sent += n; if (fin) ctl.close();
    }
  }, { highWaterMark: 0 });
  const est = gz ? null : Math.ceil(file.size * 0.6);
  return { name, size: null, est, stream, json: { text, rows: () => X.rows() } };
}
// Plain files of rows that each start a line ("{" right after a line break, as in JSON lines and most exported arrays): pieces cut at those
// line starts are turned into CSV by helpers at the same time (rb/jsonw.js) and handed on in file order. Returns null when the rows do not start lines.
async function parallel(file, X, nc, arr, first, heads, text) {
  const W = Math.max(1, Math.min(4, ((self.navigator || {}).hardwareConcurrency || 4) - 1)); if (W < 2 || file.size < (8 << 20)) return null;
  const rowAt = (u, i) => { let j = i + 1; while (j < u.length && (u[j] === 32 || u[j] === 9 || u[j] === 13)) j++; return j < u.length && u[j] === 123; };   /* a line that starts a row: spaces or tabs, then "{" (DuckDB writes its arrays with a tab first) */
  const L = Math.min(first.length, LEARN); let starts = 0; for (let i = first.indexOf(10); i >= 0 && i < L - 1; i = first.indexOf(10, i + 1)) if (rowAt(first, i)) starts++;
  { const X2 = X; X2.reset(1, arr); const p = X2.in_ptr(L); new Uint8Array(X2.memory.buffer, p, L).set(first.subarray(0, L)); X2.run(L, 0, 0); const r = X2.rows(); X2.reset(0, arr); if (r < 2 || starts < r - 1) return null; }   /* every row in the first 1 MB starts a line */
  const PS = Math.max(4 << 20, Math.min(16 << 20, Math.ceil(file.size / (W * 4)))), cuts = [0];
  for (let b = PS; b < file.size; b += PS) { const w = new Uint8Array(await file.slice(b, Math.min(file.size, b + 65536)).arrayBuffer()); let k = -1; for (let i = w.indexOf(10); i >= 0 && i < w.length - 1; i = w.indexOf(10, i + 1)) if (rowAt(w, i)) { k = b + i + 1; break; } if (k > cuts[cuts.length - 1]) cuts.push(k); }
  cuts.push(file.size); const P = cuts.length - 1;
  const kb = new Uint8Array(X.memory.buffer, X.key_ptr(), X.key_off(nc)), keys = []; for (let c = 0; c < nc; c++) keys.push(kb.slice(X.key_off(c), X.key_off(c + 1)));
  const mod = await modP, ws = [], got = new Map(), wait = new Map(); let dead = null, rows = 0;
  const kill = () => { for (const w of ws) w.terminate(); ws.length = 0; };
  const wake = (id) => { const f = wait.get(id); if (f) { wait.delete(id); f(); } };
  for (let i = 0; i < Math.min(W, P); i++) { const w = new Worker(new URL('jsonw.js', self.location.href)); w.postMessage({ t: 'init', mod, keys, arr }); ws.push(w);
    w.onmessage = (e) => { const m = e.data; if (m.t === 'err') { dead ||= Object.assign(fallback(m.bits), { why: fallback(m.bits).why + ' piece ' + m.id + '/' + P + ' at ' + m.at + ' ' + JSON.stringify(m.head) + (m.msg || '') }); kill(); for (const f of wait.values()) f(); wait.clear(); return; } let q = got.get(m.id); if (!q) got.set(m.id, q = []); q.push(m); wake(m.id); };
    w.onerror = () => { dead ||= fallback(128); kill(); for (const f of wait.values()) f(); wait.clear(); }; }
  for (let k = 0; k < P; k++) ws[k % ws.length].postMessage({ t: 'piece', id: k, file, s: cuts[k], e: cuts[k + 1], last: k === P - 1 });
  const enc = new TextEncoder(); let cur = 0;
  const stream = new ReadableStream({
    start(ctl) { ctl.enqueue(enc.encode(heads.map(csvName).join(',') + '\n')); },
    async pull(ctl) {
      for (;;) {
        if (dead) { ctl.error(dead); return; } if (cur >= P) { kill(); ctl.close(); return; }
        const q = got.get(cur); if (!q || !q.length) { await new Promise((r) => wait.set(cur, r)); continue; }
        const m = q.shift(); rows += m.done ? m.rows : 0; if (m.done) { got.delete(cur); cur++; } if (m.bytes.length) { ctl.enqueue(m.bytes); return; }
      }
    },
    cancel() { kill(); }
  }, { highWaterMark: 0 });
  return { name: String(file.name), size: null, est: Math.ceil(file.size * 0.6), stream, json: { text, rows: () => rows } };
}
self.RbJson = { open, isJson };
})();
