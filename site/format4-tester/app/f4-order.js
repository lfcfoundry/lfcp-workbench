// LFCP format 4: columns kept in another column's row order, back to normal row order (helper side). Copyright (c) 2026 LFC Foundry. MIT License. Loaded by f4-helper.js.
// Header: "ro" in need; "rp" = rows of each piece; column key "ro" = number of the key column, or -1 when the column is only written in the one-block form below.
//   list column with ro     the codes of each unit sit in the key's order (ro is never -1 here)
//   number column with ro   each segment body is one block for all its rows: i64 smallest, u8 bits (8 to 64, whole bytes), u8 has empties (all ones), u8 1 = byte planes, 5 zero bytes, then rows x bytes
//   raw doubles with ro     rows x 8 bytes in the key's order;  text with ro: lengths and bytes in the key's order
// A unit is 65,536 rows counted from the piece's first row. The key's own stored codes in normal row order are sorted, smallest first, equal codes keep their row order.
(function () {
  // cells handed on while a piece is put together: one block of memory used again for every piece (new memory costs more than the copying)
  let AB = null, AN = 0; const GRAB = u => { const n = u.length + 15 & ~15; if (!AB || AN + n > AB.length) { AB = new Uint8Array(Math.max(1 << 20, 2 * (AB ? AB.length : 0), n)); AN = 0; } const r = AB.subarray(AN, AN + u.length); r.set(u); AN += n; return r; }, fresh = () => { AN = 0; }, drop = () => { if (AB && AB.buffer.transfer) AB.buffer.transfer(0); AB = null; AN = 0; };   // transfer(0) hands the memory back at once
  const I = col => Number.isInteger(col.ro);
  // which columns take part: those with ro and the lists they lean on. null = none
  const cols = (h, bad) => { if (!(h.need || []).includes('ro')) { if (h.cols.some(c => c.ro !== undefined)) bad('order'); return null; } const s = new Set(); h.cols.forEach((c, i) => { if (c.ro === undefined) return; if (!I(c) || c.ro < -1 || c.ro >= h.cols.length || c.ro === i || c.ro < 0 && c.t === 'list') bad('order'); s.add(i); if (c.ro >= 0) { const k = h.cols[c.ro]; if (k.t !== 'list' && k.ro === undefined) bad('order'); s.add(c.ro); } });
    for (const i of s) { let k = i, n = 0; while (h.cols[k].ro >= 0) { k = h.cols[k].ro; if (++n > 8) bad('order'); } } return s; };
  // live: results stay in the WebAssembly memory as {p: place, length} and nothing above is freed (the caller frees it all once the piece is put together); otherwise each result is copied out
  // sink(c, place, bytes), when given: takes a list column's codes in row order straight from memory, so they are not copied out and in again
  // one piece: P = {rows, col: [[kind, scale, body]...], lc: {column: list codes}}. Everything comes back in place, as if the file had never been reordered
  // pre, when given: {key column: [place, bytes per code, gap between blocks]}, keys whose plain codes in row order are in memory already (a column put back after the file is open)
  // a unit (65,536 rows) per call: a browser starts with a slow version of WebAssembly code and can only change over to the quick one between calls. One call for a whole piece ran 1.3 million rows in the slow one
  const U = 65536, unOrd = (ex, p, W, planes, n, o, gap, d) => { for (let a = 0; a < n; a += U) ex.roUn(p, W, planes, n, o, gap, d, a, Math.min(n, a + U)); }, unOne = (ex, k, kw, kg, p, W, planes, n, gap, d) => { for (let a = 0; a < n; a += U) ex.roOne(k, kw, kg, p, W, planes, n, gap, d, a, Math.min(n, a + U)); },
    order = (ex, p, W, gap, n, o) => { for (let a = 0; a < n; a += U) ex.roOrd(p + a * W + (a >>> 10) * gap, W, gap, Math.min(U, n - a), o + 2 * a); };
  function fix(ex, h, P, set, bad, sink, live, pre) {
    if (!P.rows) { for (const c of set) if (P.col[c]) P.col[c][2] = new Uint8Array(0); return; }
    const n = P.rows, ords = new Map(), done = new Set(), m0 = ex.getBrk(), U8 = (p, k) => new Uint8Array(ex.memory.buffer, p, k), put = u => { if (u.p !== undefined) return u.p; const p = ex.alloc(u.length + 16); U8(p, u.length).set(u); return p; },
      // a finished column: moved down to where its work began, or copied out
      keep = (mk, p, k) => { if (!live) { ex.setBrk(mk); return GRAB(U8(p, k)); } if (p !== mk) ex.copy(mk, p, k); ex.setBrk(mk + k + 31 & ~15); return { p: mk, length: k }; };
    // live: where a key's plain codes stay (place, bytes per code, gap between blocks); a key of one or two bytes that orders one column only needs no list of places
    const at = new Map(), uses = new Map(); if (pre) for (const [k, a] of pre) { at.set(k, a); done.add(k); } if (live || pre) for (const c of set) { const k = h.cols[c].ro; if (k >= 0) uses.set(k, (uses.get(k) || 0) + 1); }
    const ordOf = k => { let o = ords.get(k); if (o) return o; const col = h.cols[k]; if (col.ro >= 0 && !done.has(k)) before(k); o = ex.alloc(2 * n + 16); ords.set(k, o); let ok = 0; const go = (p, W, gap) => { if (W > 4) bad('order'); order(ex, p, W, gap, n, o); ok = 1; }, a = at.get(k); if (a) go(...a); else un(k, go); if (!ok) bad('order'); return o; };
    // what puts column c back in row order: the key's codes themselves or its list of places
    const before = c => { const k = h.cols[c].ro, x = P.col[c]; if (uses.get(k) === 1 && !(x && x[0] === 3) && !ords.has(k)) { if (!done.has(k)) un(k); const a = at.get(k); if (a && a[1] < 3) return a; } return ordOf(k); };
    // a column back in row order. key(place, bytes per code, gap between blocks), when given: called while the plain codes are in memory (not called: not usable as a key)
    const un = (c, key) => {
      const col = h.cols[c], o = col.ro >= 0 && !done.has(c) ? before(c) : 0, mk = ex.alloc(0), move = (p, W, planes, gap, d) => typeof o === 'object' ? unOne(ex, o[0], o[1], o[2], p, W, planes, n, gap, d) : unOrd(ex, p, W, planes, n, o, gap, d);
      if (col.t === 'list') { const u = P.lc[c]; if (!u || u.length !== n * col.W) bad('column ' + c); let p; if (o) { p = ex.alloc(u.length + 16); move(put(u), col.W, 0, 0, p); } else p = put(u); if (key) key(p, col.W, 0); if (sink) { sink(c, p, u.length, mk, keep); P.lc[c] = null; } else if (o) P.lc[c] = keep(mk, p, u.length); if (!live) ex.setBrk(mk); else at.set(c, [p, col.W, 0]); done.add(c); return; }
      const x = P.col[c]; if (!x) bad('column ' + c); const [kind, , u] = x; if (done.has(c)) { if (key && kind < 2 && n) { const p = put(u); key(p + 16, U8(p, 9)[8] >> 3, 16); ex.setBrk(mk); } return; } done.add(c);
      if (kind === 3) { if (!o) return; const d = ex.alloc(u.length + 32), p = put(u), t = ex.alloc(4 * n + 16), z = ex.roText(p, u.length, n, o, t, d) >>> 0; if (z === 0xffffffff) bad('text'); x[2] = keep(mk, d, z); return; }
      if (kind === 2) { if (u.length !== 8 * n) bad('segment'); if (o) { const d = ex.alloc(8 * n + 16); move(put(u), 8, 0, 0, d); x[2] = keep(mk, d, 8 * n); } return; }
      const W = u[8] >> 3; if (u.length !== 16 + n * W || u[8] & 7 || W < 1 || W > 8 || u[10] > 1) bad('segment'); const d = ex.alloc(n * W + 20 * (Math.ceil(n / 1024) + 1)); move(put(u) + 16, W, u[10], 16, d + 16); const z = ex.roHead(d, W, n, new DataView(u.buffer, u.byteOffset, 8).getBigInt64(0, true), u[9]); if (key) key(d + 16, W, 16); x[2] = keep(mk, d, z); if (live) at.set(c, [x[2].p + 16, W, 16]);
    };
    if (!live && !pre) for (const c of set) if (h.cols[c].ro >= 0) ordOf(h.cols[c].ro);   // every key first: a key list handed to the sink is not kept
    for (const c of set) { if (!done.has(c) && (sink ? P.lc && P.lc[c] || h.cols[c].ro !== undefined : h.cols[c].ro !== undefined)) un(c); }
    if (!live) ex.setBrk(m0);
  }
  // made-up cells through every path above, so the browser has the quick version of this code ready before the first real file
  let hot = 0;
  function warm(ex) { if (hot++ < 2) { const m0 = ex.getBrk(), k = ex.alloc(U + 16), s = ex.alloc(2 * U + 16), d = ex.alloc(3 * U + 16), o = ex.alloc(2 * U + 16), m = new Uint8Array(ex.memory.buffer); for (let i = 0; i < U; i++) m[k + i] = Math.imul(i, 40503) >>> 9 & 63; m.fill(7, s, s + 2 * U); for (let i = 0; i < 12; i++) { unOne(ex, k, 1, 0, s, 2, 0, U, 0, d); order(ex, k, 1, 0, U, o); unOrd(ex, s, 2, 0, U, o, 0, d); } ex.setBrk(m0); }   // enough rows for the browser to call each of the three hot
    const n = 20000, L = (W, f) => { const u = new Uint8Array(n * W); for (let i = 0; i < n; i++) { const x = f(i); for (let b = 0; b < W; b++) u[i * W + b] = x >>> 8 * b; } return u; }, r = i => Math.imul(i, 40503) >>> 5, N = (W, pl) => { const u = new Uint8Array(16 + n * W); u[8] = 8 * W; u[9] = 1; u[10] = pl; u.set(L(W, r), 16); return u; }, t = new Uint8Array(4 * n + 2 * n); new Uint32Array(t.buffer, 0, n).fill(2);
    const l = (W, ro) => ({ t: 'list', W, ro }), p = ro => ({ t: 'packed', ro }), h = { need: ['ro'], cols: [l(1), l(2, 0), l(1, 1), p(1), p(0), p(2), p(1), p(-1), p(0), l(2, 7), p(1)] }, set = cols(h, () => {});
    fresh(); fix(ex, h, { rows: n, lc: { 0: L(1, i => i % 7), 1: L(2, i => r(i) % 900), 2: L(1, i => i % 200), 9: L(2, r) }, col: [0, 0, 0, [1, 2, N(2, 1)], [1, 0, N(4, 1)], [1, 0, N(1, 0)], [1, 0, N(4, 0)], [1, 0, N(2, 0)], [2, 0, new Uint8Array(8 * n)], 0, [3, 0, t]] }, set, w => { throw Error('warm ' + w); }); drop(); }
  self.F4RO = { warm, cols, fix, grab: GRAB, fresh, drop };
})();
