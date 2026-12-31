/* rb/f4cols.js: the open table's columns, as they are held, for a format 4 file (read at the first Save). Copyright (c) 2026 LFC Foundry. MIT License.
   Runs in the helpers (rb/owner.js) and uses their state by name. No CSV text is written, so nothing is guessed again: a column keeps the kind the Workbench shows.
   One answer per block of rows, only the rows the filter keeps: { id, n, cols: [{ k, ... }] }
     k 0: whole numbers, a = Int32Array (empty = -2147483648)     k 1: date and time, a = Int32Array seconds, f = zeros after the seconds
     k 2: numbers, a = Float64Array (empty = NaN), f = fixed decimals (0 = shortest)
     k 3: labels, a = Int32Array codes, off + bytes = the labels    k 4: text, off + bytes = one text per row
   no: this table has a column that only the CSV way keeps exactly. */
self.RbF4 = (() => { 'use strict';
const NUL = -2147483648, enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const good = (b, a, e) => { for (let i = a; i < e; i++) if (b[i] > 127) { try { dec.decode(b.subarray(a, e)); return true; } catch (_) { return false; } } return true; };
function words(L) { const p = L.map((t) => enc.encode(t)), off = new Int32Array(p.length + 1); p.forEach((u, i) => { off[i + 1] = off[i] + u.length; }); const bytes = new Uint8Array(off[p.length]); p.forEach((u, i) => bytes.set(u, off[i])); return { off, bytes }; }
function labels(n, at) { const M = new Map(), L = [], a = new Int32Array(n); for (let i = 0; i < n; i++) { const t = at(i); let k = M.get(t); if (k === undefined) { k = L.length; M.set(t, k); L.push(t); } a[i] = k; } return Object.assign({ k: 3, a }, words(L)); }
function col(sh, c, R, n) { const x = sh.cols[c], p = c < sh.plan.length ? sh.plan[c] : null;
  if (!p) { if (x.bytes) return labels(n, (i) => derivedText(sh, c, R ? R[i] : i)); const a = new Float64Array(n); if (R) for (let i = 0; i < n; i++) a[i] = x[R[i]]; else a.set(x.subarray ? x.subarray(0, n) : x); return { k: 2, a, f: 0 }; }
  if (p.numText && !p.blank) return null;
  if (p.kind === 'whole') { const v = x.v, nb = x.nullBits, a = new Int32Array(n); if (!R && v instanceof Int32Array) a.set(v.subarray(0, n)); else for (let i = 0; i < n; i++) a[i] = v[R ? R[i] : i];
    for (let i = 0; i < n; i++) if (a[i] === NUL) return null; if (!(v instanceof Int32Array)) for (let i = 0; i < n; i++) if (a[i] !== v[R ? R[i] : i]) return null;
    if (nb) for (let i = 0; i < n; i++) { const r = R ? R[i] : i; if ((nb[r >> 3] >> (r & 7)) & 1) a[i] = NUL; } return { k: 0, a }; }
  if (p.kind === 'number') { const a = new Float64Array(n); if (!R) a.set(x.subarray(0, n)); else for (let i = 0; i < n; i++) a[i] = x[R[i]]; return { k: 2, a, f: p.fmt | 0 }; }
  if (p.kind === 'date') { const f = p.fmt | 0, fw = (f >> 8) & 15; let ok = (f & 15) === 2 && !(f & 16) && (f & 32) && !(f & 4096); const a = new Int32Array(n);
    if (ok) for (let i = 0; i < n; i++) { const v = x[R ? R[i] : i]; if (v !== v) { a[i] = NUL; continue; } const s = v / 1000; if (s !== Math.floor(s) || s < -2145916800 || s > 2145916799) { ok = false; break; } a[i] = s; }   /* years 1902 to 2037, whole seconds: format 4's own date kind */
    if (ok) return { k: 1, a, f: fw }; const M = new Map(), L = [];   /* any other way to write a date: the text itself, worked out once per date */
    for (let i = 0; i < n; i++) { const v = x[R ? R[i] : i]; let k = M.get(v); if (k === undefined) { k = L.length; M.set(v, k); L.push(v !== v ? '' : RbParse.dateText(v, f)); } a[i] = k; } return Object.assign({ k: 3, a }, words(L)); }
  if (p.kind === 'dict') { const o = x.dict.off, m = o.length - 1, a = new Int32Array(n), cd = x.codes, off = new Int32Array(m + 1); if (!R) a.set(cd.subarray(0, n)); else for (let i = 0; i < n; i++) a[i] = cd[R[i]];
    const b0 = o[0], bytes = x.dict.bytes.slice(b0, o[m]); for (let i = 0; i <= m; i++) off[i] = o[i] - b0; if (!good(bytes, 0, bytes.length)) return null; return { k: 3, a, off, bytes }; }
  if (p.kind === 'text') { const o = x.off, off = new Int32Array(n + 1); let bytes; if (!R) { const b0 = o[0]; bytes = x.bytes.slice(b0, o[n]); for (let i = 0; i <= n; i++) off[i] = o[i] - b0; }
    else { let z = 0; for (let i = 0; i < n; i++) { off[i] = z; z += o[R[i] + 1] - o[R[i]]; } off[n] = z; bytes = new Uint8Array(z); for (let i = 0; i < n; i++) bytes.set(x.bytes.subarray(o[R[i]], o[R[i] + 1]), off[i]); }
    if (!good(bytes, 0, bytes.length)) return null; return { k: 4, off, bytes }; }
  return null; }
function part(m) { const out = [], tr = [];
  for (const id of m.S) { const sh = shards.get(id), R = m.all ? null : rowsOf(sh), n = R ? R.length : sh.n, cols = [];
    for (let c = 0; c < headers.length; c++) { const x = col(sh, c, R, n); if (!x) return { part: { no: c }, tr: [] }; cols.push(x); for (const k of ['a', 'off', 'bytes']) if (x[k]) tr.push(x[k].buffer); }
    out.push({ id, n, cols }); }
  return { part: { blocks: out }, tr }; }
return { part }; })();
