// rb/jsonw.js: a helper that turns one piece of a JSON lines file (or a one-row-per-line JSON array) into CSV rows (rb/json.js). Copyright (c) 2026 LFC Foundry. MIT License.
'use strict';
if ((/Android/.test((self.navigator || {}).userAgent || '') || /[#,&]wmax/.test(location.hash)) && !/nowmax/.test(location.hash)) importScripts(new URL('memcap.js', self.location.href).href);   // Android: small memory maximums, see memcap.js
let X = null, arr = 0;
const put = (b) => { const p = X.in_ptr(b.length); new Uint8Array(X.memory.buffer, p, b.length).set(b); };
self.onmessage = async (e) => {
  const m = e.data;
  if (m.t === 'init') { X = new WebAssembly.Instance(m.mod, {}).exports; arr = m.arr; X.reset(1, arr); for (const k of m.keys) { put(k); X.add_key(k.length); } X.set_learning(0); return; }
  if (m.t === 'piece') { chain = chain.then(() => piece(m)); }
};
let chain = Promise.resolve();   /* one piece at a time: the reader keeps its state between the awaited reads */
async function piece(m) {
  {
    X.reset(0, arr); if (arr && m.s > 0) X.set_inside(); const STEP = 4 << 20;
    try {
      for (let off = m.s; off < m.e; off += STEP) {
        const end = Math.min(m.e, off + STEP), b = new Uint8Array(await m.file.slice(off, end).arrayBuffer()); put(b);
        const er = X.run(b.length, end >= m.e ? (m.last ? 1 : 2) : 0, 1); if (er) { self.postMessage({ t: 'err', id: m.id, bits: er, at: off - m.s, head: new TextDecoder().decode(b.subarray(0, 80)) }); return; }
        const n = X.out_len(), o = new Uint8Array(X.memory.buffer, X.out_ptr(), n).slice(); self.postMessage({ t: 'out', id: m.id, bytes: o, done: end >= m.e, rows: X.rows() }, [o.buffer]);
      }
    } catch (err) { self.postMessage({ t: 'err', id: m.id, bits: 128, msg: String(err && err.message || err) }); }
  }
};
