// Copyright (c) 2026 LFC Foundry. MIT License.
/* One search over every column for tables the current engine holds (Excel, OpenDocument, XML, dBase, Stata, Arrow, fixed-width text and the like). Read by app/worker.js when a search is first asked for; the search itself is rb/find.js.
     RbFindOld.make(a)   a = { view(), load(names) -> { name: values }, text(value, column), select(filters) -> row numbers }
   Each column's text, as the table shows it, is made once and kept with the open table: every different text once with a number per row, or, when most differ, end to end. */
'use strict';
self.RbFindOld = { make(a) {
  const enc = new TextEncoder(), dec = new TextDecoder(), LOOK = 4096; let T = null, making = Promise.resolve();
  const H = RbFind.helper({ shards: () => [{ id: 0, n: T.n }], col: (id, c) => T.cols[c] });
  const table = () => { const v = a.view(); if (!v) throw new Error('No table is open'); if (!T || T.v !== v || T.n !== v.total) { T = { v, n: v.total, cols: [], sel: null, mask: null }; H.reset(); } return T; };
  function pack(list, n) {   /* texts -> bytes end to end */ let b = new Uint8Array(Math.max(1024, n * 8)), p = 0; const off = new Uint32Array(n + 1); for (let i = 0; i < n; i++) { const s = list(i); if (s) { if (p + s.length * 3 > b.length) { const x = new Uint8Array(b.length * 2 + s.length * 3); x.set(b.subarray(0, p)); b = x; } p += enc.encodeInto(s, b.subarray(p, p + s.length * 3)).written; } off[i + 1] = p; } return { bytes: b.slice(0, p), off }; }
  function make(v, name, vals, n, col) {
    const d = v.dictCols && !(v.derived && v.derived.has(name)) && col.type !== 'integer' && col.type !== 'number' ? v.dictCols[name] : null, show = (x) => (x == null || x !== x ? '' : a.text(x, col)), key = {};
    let codes = null, w; if (d && d.ids.length === n) { codes = d.ids; w = pack((i) => show(d.dict[i]), d.dict.length); }
    else { const m = new Map(), c = new Uint32Array(n); let r = 0; for (; r < n; r++) { const x = vals[r]; let k = m.get(x); if (k === undefined) { k = m.size; m.set(x, k); if (r >= LOOK && k > r >> 1) break; } c[r] = k; }
      if (r === n) { const L = [...m.keys()]; codes = c; w = pack((i) => show(L[i]), L.length); } else w = pack((i) => show(vals[i]), n); }
    const at = codes ? (r) => codes[r] : (r) => r; return Object.assign({ key, text: (r) => dec.decode(w.bytes.subarray(w.off[at(r)], w.off[at(r) + 1])) }, codes ? { codes: codes instanceof Uint16Array || codes instanceof Uint32Array ? codes : Uint32Array.from(codes) } : {}, w); }
  const ready = (cs) => (making = making.catch(() => {}).then(async () => { const t = table(); for (const c of cs) { if (t.cols[c]) continue; const v = t.v, col = v.columns[c], had = v.cols.has(col.name), d = v.dictCols && v.dictCols[col.name], easy = d && d.ids.length === t.n && col.type !== 'integer' && col.type !== 'number' && !(v.derived && v.derived.has(col.name));
    const x = easy ? null : (await a.load([col.name]))[col.name]; if (t !== T || a.view() !== v) throw new Error('Another table was opened'); t.cols[c] = make(v, col.name, x, t.n, col); if (!had && !easy) v.cols.delete(col.name); await new Promise((r) => setTimeout(r, 0)); } }));   /* a turn for other messages between columns */
  const all = () => table().v.columns.map((x, c) => c), any = (o) => Object.keys(o).some((k) => o[k]);
  return {
    async find(m, base) {
      const t0 = performance.now(), cs = all(); await ready(cs); const t = table(), out = { ms: 0 }, done = () => { out.ms = Math.round((performance.now() - t0) * 10) / 10; return out; }; if (m.learn) { H.learn({ cols: cs }); return done(); }
      let keep = null; if (any(base)) { const k = JSON.stringify(base) + '|' + t.v.columns.length; if (!t.sel || t.sel.k !== k) { const idx = await a.select(base), x = new Uint8Array(t.n); for (let i = 0; i < idx.length; i++) x[idx[i]] = 1; t.sel = { k, x }; } keep = () => t.sel.x; }
      const r = H.find({ q: RbFind.foldText(m.q), cols: cs, keep }); return Object.assign(out, { q: m.q, rows: r.rows, total: t.n, columns: cs.length, cols: r.cols.map(([c, n, id, row, text]) => ({ c, name: t.v.columns[c].name, rows: n, text })), ms: done().ms }); },
    async rows(f, idx) {   /* f: the filter a search left on; idx: row numbers in the order shown, null = all. The ones the search keeps, in the same order */
      const v = table().v, c = f.col == null ? -1 : v.columns.findIndex((x) => x.name === f.col), cs = c < 0 ? all() : [c]; await ready(cs); const t = table(), k = c + '|' + f.f + '|' + v.columns.length; if (!t.mask || t.mask.k !== k) { const x = new Uint8Array(t.n).fill(1); H.mask(0, cs, f.f, x); t.mask = { k, x }; }
      const x = t.mask.x, n = idx ? idx.length : t.n; let m = 0; for (let i = 0; i < n; i++) m += x[idx ? idx[i] : i]; const o = new Uint32Array(m); m = 0; for (let i = 0; i < n; i++) { const r = idx ? idx[i] : i; if (x[r]) o[m++] = r; } return o; } };
} };
