/* rb/edit.js: change cells of the open table (read on the first change). Copyright (c) 2026 LFC Foundry. MIT License.
   One file for both sides: RbEdit.run is the coordinator's step (rb/worker.js), RbEdit.part the helpers' part (rb/owner.js). It uses their own state by name.
   Only memory changes: the picked file and the stored copy stay as they were read. Every changed column gets a new array, never a change inside the old one, because other steps remember things about it. */
(() => { 'use strict';
const NUM = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/, PLAIN = /^-?(0|[1-9]\d*)(\.\d+)?$/, digits = (t) => t.replace(/^-?0*\.?0*/, '').replace('.', '').length;
const DAYS = (y, m) => new Date(Date.UTC(2000, m, 0)).getUTCDate() - (m === 2 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 1 : 0);
/* a typed date in any of the three forms the reader knows: { ms, time (a time was typed), frac } or null */
function readDate(t) {
  let y, mo, d, h = 0, mi = 0, s = 0, f = '', time = false, m = /^(\d{4})-(\d\d?)-(\d\d?)(?:[ T](\d\d?):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z)?)?$/.exec(t);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; if (m[4] !== undefined) { time = true; h = +m[4]; mi = +m[5]; s = +(m[6] || 0); f = m[7] || ''; } }
  else if ((m = /^(\d\d?)\/(\d\d?)\/(\d{4})(?: (\d\d?):(\d\d)(?::(\d\d))?)?$/.exec(t))) { mo = +m[1]; d = +m[2]; y = +m[3]; if (m[4] !== undefined) { time = true; h = +m[4]; mi = +m[5]; s = +(m[6] || 0); } }
  else return null;
  if (mo < 1 || mo > 12 || d < 1 || d > DAYS(y, mo) || h > 23 || mi > 59 || s > 59) return null; if (/[1-9]/.test(f.slice(3))) return null;
  const x = new Date(0); x.setUTCFullYear(y, mo - 1, d); x.setUTCHours(h, mi, s, +(f + '000').slice(0, 3)); return { ms: x.getTime(), time }; }
/* the text a cell will hold, for the column's kind; to: the column must first become this kind (every other cell keeps its text). Throws a plain sentence when the column cannot hold it. */
function fit(p, name, v) {
  let t = v == null ? '' : String(v); if (t.toWellFormed) t = t.toWellFormed(); const no = (why) => { throw Object.assign(new Error(why + ' Nothing was changed.'), { refused: true }); };
  if (p.derived) no('"' + name + '" is worked out from another column. Change the cell it comes from.');
  const num = p.kind === 'whole' || p.kind === 'number' || (p.numText && !p.blank);
  if (num) {
    t = t.trim(); if (t === '') return { t: '' }; if (!NUM.test(t)) no('"' + name + '" holds numbers, and "' + (t.length > 40 ? t.slice(0, 40) + '...' : t) + '" is not a number.');
    const x = +t; let s = String(x === 0 ? 0 : x); if (!PLAIN.test(s) || digits(s) > 15 || (PLAIN.test(t) && +t === x && digits(t.replace(/(\.\d*?)0+$/, '$1')) > 15)) { if (!PLAIN.test(t)) no('That number is too long for "' + name + '".'); s = t; if (!p.numText) return { t, to: { kind: 'text', fmt: 0, numText: 1 } }; }
    if (p.numText) return { t: PLAIN.test(t) ? t : s };   /* kept as typed: this column keeps every number's own text */
    if (p.kind === 'whole') return !s.includes('.') && Math.abs(x) <= 2147483647 ? { t: s } : { t: s, to: { kind: 'number', fmt: 0 } };
    if (!p.fmt) return { t: s }; const dp = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
    if (dp <= p.fmt && digits(x.toFixed(p.fmt)) <= 15) return { t: x.toFixed(p.fmt) }; return { t: s, to: { kind: 'text', fmt: 0, numText: 1 } };   /* 2.345 in a column of 2-decimal prices: the others keep their two decimals */
  }
  if (p.kind === 'date') { t = t.trim(); if (t === '') return { t: '' }; const d = readDate(t); if (!d) no('"' + name + '" holds dates, and "' + (t.length > 40 ? t.slice(0, 40) + '...' : t) + '" is not a date it can read.');
    const s = RbParse.dateText(d.ms, p.fmt), back = readDate(s); if (!back || back.ms !== d.ms) no((p.fmt & 15) === 1 || ((p.fmt & 15) === 3 && !(p.fmt & 64)) ? '"' + name + '" holds dates without a time of day.' : '"' + name + '" does not keep times that exact.'); return { t: s, ms: d.ms }; }
  if (p.blank) return t === '' ? { t } : NUM.test(t) && PLAIN.test(t) ? { t, to: { kind: p.kind, fmt: 0, numText: 1 } } : { t, to: { kind: p.kind, fmt: 0 } };   /* nothing was filled in here yet: the first cell decides */
  return { t }; }

/* ---- the coordinator ---- m: { cells: [[row number in the file from 1, column name, text or null], ...] } */
let N = 0, GEN = -1;
async function run(m) {
  const t0 = performance.now(); if (!plan || !headers || !owners.length) throw new Error('No table is open'); const gen = importGen, tot = totalRows(), last = new Map();
  if (m.rows) return { rows: await rowsAt(m.rows, m.cols), ms: Math.round((performance.now() - t0) * 10) / 10 };   /* only asked: the rows with these numbers, as they are now, whatever the view shows */
  for (const [row, name, v] of m.cells) { const c = headers.indexOf(name), r = row - 1; if (c < 0) throw new Error('No such column'); if (!(Number.isInteger(r) && r >= 0 && r < tot)) throw new Error('No such row'); last.set(r + '|' + c, [r, c, v]); }
  const cells = [...last.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]), to = new Map(), S = new Int32Array(cells.length), R = new Int32Array(cells.length), C = new Int32Array(cells.length), T = new Array(cells.length);
  const kind = (c) => to.get(c) || plan[c];
  for (const x of cells) { const f = fit(kind(x[1]), headers[x[1]], x[2]); if (f.to) to.set(x[1], f.to); }   /* first every column's kind, then every cell in that kind */
  let sh = 0, base = 0; cells.forEach(([r, c, v], i) => { const f = fit(kind(c), headers[c], v); if (f.to) throw new Error('This cell could not be changed.'); while (r >= base + shardRows[sh]) base += shardRows[sh++]; S[i] = sh; R[i] = r - base; C[i] = c; T[i] = f.t; if (f.t === '' && colEmpty) colEmpty[c] = 1; if (f.ms < 0 && isoTs(kind(c)) && !(tsNeg && tsNeg.has(c))) { (tsNeg ||= new Set()).add(c); const cols = [...tsNeg]; owners.forEach((w) => w.postMessage({ t: 'tsNeg', cols })); } });
  const der = [], dirty = new Set(C); plan.forEach((p, c) => { if (p.derived && p.src !== undefined && dirty.has(headers.indexOf(p.src))) { der.push([c, p.src, p.fn]); dirty.add(c); } });
  if (!m.kept) { const st = rbFlush(); if (st) await st; else if (storeP && !storeDone) await Promise.race([storeP, new Promise((r) => setTimeout(r, 120000))]).catch(() => {}); }   /* the copy being stored is the file as it was read: it is finished first */
  if (gen !== importGen) throw new Error('Another file was opened before this step ran.');
  const ps = await askAll({ op: 'edit', S, R, C, T, to: [...to], der }); N++; GEN = importGen; OPF = null; OPC = null; TOPS = null; LISTPRE.clear(); for (const [c, p] of to) plan[c] = p;
  for (const c of dirty) await afterMerge(c); if (to.size) columns = headers.map((h, c) => ({ name: h, type: colType(c), kind: plan[c].kind }));
  const was = new Array(cells.length); for (const p of ps) p.at.forEach((i, j) => { was[i] = p.was[j]; });
  let view = null; if (lastQ && (lastQ.sort || Object.values(lastQ.filters || {}).some((v) => v !== ''))) { await doQuery(Object.assign({}, lastQ, { id: null, quietQ: true })); view = viewCountNow(); }
  return { kept: storeDone && storeDone.name || '', cells: cells.map(([r, c], i) => [r + 1, headers[c], T[i], was[i]]), columns: to.size ? headers.map((h, c) => ({ name: h, type: oldType(c), nullable: colNullable(c), kind: plan[c].kind })) : null, added: der.map((d) => headers[d[0]]), view, ms: Math.round((performance.now() - t0) * 10) / 10 }; }
async function rowsAt(ns, cols) {
  const tot = totalRows(), at = ns.map((n, i) => [n - 1, i]).filter((x) => x[0] >= 0 && x[0] < tot).sort((a, b) => a[0] - b[0]), out = new Array(ns.length).fill(null), per = owners.map(() => ({ S: [], R: [], I: [] })); let sh = 0, base = 0;
  for (const [r, i] of at) { while (r >= base + shardRows[sh]) base += shardRows[sh++]; const p = per[shardOwner[sh]]; p.S.push(sh); p.R.push(r - base); p.I.push(i); }
  await Promise.all(per.map(async (p, o) => { if (!p.S.length) return; const a = await ask(o, { op: 'rows', S: Int32Array.from(p.S), R: Int32Array.from(p.R), cols: cols || undefined }); p.I.forEach((i, j) => { out[i] = a.rows[j]; }); })); return out; }
const changed = () => N > 0 && GEN === importGen;

/* ---- a helper ---- */
const enc = new TextEncoder();
async function part(m) {
  const { S, R, C, T } = m, by = new Map(), at = [], was = [];
  for (const [c, to] of m.to) { for (const sh of shards.values()) { shardEp(); if (sh.cold) { for (let k = sh.plan.length; k < sh.cols.length; k++) { const v = sh.cols[k], q = sh.id + ':' + k, e = LRU.get(q); if (e) { LRU.delete(q); lruBytes -= e.b; } Object.defineProperty(sh.cols, k, { value: v, writable: true, configurable: true, enumerable: true }); } uncold(sh); } retype(sh, c, to);
      if (MEMB < Infinity) { await maybeCold(); for (const x of shards.values()) if (x.cold) for (let k = x.plan.length; k < x.cols.length; k++) if (!x.cold.z[k]) { coldNew(x, null, k); x.q = null; } } }   /* added columns are packed again too: maybeCold knows only the file's own */ plan[c] = to; mergedAway(c); }
  for (let i = 0; i < S.length; i++) if (shards.has(S[i])) { let s = by.get(S[i]); if (!s) by.set(S[i], (s = new Map())); let l = s.get(C[i]); if (!l) s.set(C[i], (l = [])); l.push(i); }
  for (const [id, cs] of by) { shardEp(); const sh = shards.get(id); for (const [c, l] of cs) { for (const i of l) { at.push(i); was.push(RbParse.cellText(sh, sh.plan, c, R[i])); } put(sh, c, cells(sh, c, l.map((i) => [R[i], T[i]]))); } }
  if (by.size) for (const [c, src, fn] of m.der) again([...by.keys()].map((id) => shards.get(id)), c, src, fn);
  for (const c of new Set([...C, ...m.der.map((d) => d[0])])) mergedAway(c); TOPC.clear(); UQT = null; PIC = null; return { at, was }; }
/* the column in another kind, every cell's text unchanged */
function retype(sh, c, to) {
  const p = sh.plan[c]; if (p.kind !== to.kind && !RbParse.widenInPlace(sh, sh.plan, c, to)) RbParse.textFromCells(sh, sh.plan, c);
  sh.plan[c] = to; sh.kind[c] = QKIND[to.kind]; sh.q = null; sh.pc = null; packed.delete(sh.id); packErr.delete(sh.id); KD.delete(sh.id); }
/* column c of one shard with some cells changed: l = [[row, text]] */
function cells(sh, c, l) {
  const p = sh.plan[c], x = sh.cols[c], n = sh.n;
  if (p.kind === 'number' || p.kind === 'date') { const y = Float64Array.from(x); for (const [r, t] of l) y[r] = t === '' ? NaN : p.kind === 'date' ? readDate(t).ms : +t; return y; }
  if (p.kind === 'whole') { const v = Int32Array.from(x.v), nb = new Uint8Array((n + 7) >> 3); if (x.nullBits) nb.set(x.nullBits.subarray(0, nb.length)); for (const [r, t] of l) { if (t === '') { nb[r >> 3] |= 1 << (r & 7); v[r] = 0; } else { nb[r >> 3] &= ~(1 << (r & 7)); v[r] = +t; } } return { v, nullBits: nb.some((b) => b) ? nb : null }; }
  if (p.kind === 'dict') { const B = x.dict.bytes, off = x.dict.off, L = off.length - 1, codes = Uint32Array.from(x.codes), lab = [], ids = new Map(), key = (b) => lat.decode(b), fresh = [];
    for (let k = 0; k < L; k++) { const b = B.subarray(off[k], off[k + 1]); lab.push(b); ids.set(key(b), k); }
    for (const [r, t] of l) { const b = enc.encode(t), q = key(b); let k = ids.get(q); if (k === undefined) { ids.set(q, (k = lab.length)); lab.push(b); } codes[r] = k; }
    const use = new Uint8Array(lab.length); for (let r = 0; r < n; r++) use[codes[r]] = 1;   /* a label no row uses any more goes: it would show as an empty group */
    const map = new Uint32Array(lab.length); let nb = 0; lab.forEach((b, k) => { if (use[k]) { map[k] = fresh.length; fresh.push(b); nb += b.length; } });
    const bytes = new Uint8Array(nb), o = new Int32Array(fresh.length + 1); let a = 0; fresh.forEach((b, i) => { bytes.set(b, a); a += b.length; o[i + 1] = a; }); const cd = fresh.length <= 65536 ? new Uint16Array(n) : new Uint32Array(n); for (let r = 0; r < n; r++) cd[r] = map[codes[r]]; return { codes: cd, dict: { bytes, off: o } }; }
  const now = new Map(l.map(([r, t]) => [r, enc.encode(t)])), st = x.start || x.off.subarray(0, n), en = x.end || x.off.subarray(1); let len = 0; for (let r = 0; r < n; r++) len += en[r] - st[r]; for (const [r, b] of now) len += b.length - (en[r] - st[r]);
  /* rows between two changes are copied in one go */ const bytes = new Uint8Array(len), off = new Int32Array(n + 1); let a = 0; const flat = !!x.off;
  for (let r = 0; r < n;) { const b = now.get(r); if (b) { bytes.set(b, a); a += b.length; off[++r] = a; continue; } let e = r + 1; while (e < n && !now.has(e)) e++;
    if (flat) { const s0 = x.off[r], d = a - s0; bytes.set(x.bytes.subarray(s0, x.off[e]), a); for (let q = r; q < e; q++) off[q + 1] = x.off[q + 1] + d; a = off[e]; }
    else for (let q = r; q < e; q++) { bytes.set(x.bytes.subarray(st[q], en[q]), a); a += en[q] - st[q]; off[q + 1] = a; } r = e; }
  return { bytes, off, start: off.subarray(0, n), end: off.subarray(1) }; }
/* like putCol (owner.js), which knows text and labels only */
function put(sh, c, x) {
  if (!sh.cold || x.codes || x.bytes) return putCol(sh, c, x); const z = x.v ? packInt(x.v) : packF64(x), size = (q) => abytes(q.u || q.raw) + abytes(q.nb) + abytes(q.tb) + abytes(q.len), old = sh.cold.z[c];
  const cold = sh.cold; sh.cold = null; sh.q = null; try { putCol(sh, c, x); } finally { sh.cold = cold; } cold.z[c] = z; cold.keep[c] = x.v ? { nullBits: x.nullBits } : undefined; cold.bytes += size(z) - size(old);
  for (const k of [sh.id + ':' + c, 'q' + sh.id + ':' + c]) { const e = LRU.get(k); if (e) { LRU.delete(k); lruBytes -= e.b; } } sh.q = null; lazyCol(sh.cols, c, sh.id + ':' + c, () => coldCol(sh, c), sh.id); }
/* an added column of the changed shards, worked out again the way it was made */
function again(list, c, src, fn) {
  const vals = qshards.values, H = headers.length, P = plan.length, U = tsLen.length; qshards.values = function* () { for (const sh of list) yield qview(sh); };
  try { deriveCol(src, fn, '\u0000again'); } finally { qshards.values = vals; headers.length = H; plan.length = P; tsLen.length = U; tsUnit.length = U; }
  for (const sh of list) { const k = sh.cols.length - 1, v = sh.cols[k], q = sh.q; sh.cols.pop(); sh.kind.pop(); if (q) { q.cols.length = k; q.kind.length = k; }
    if (sh.cold) { const z = sh.cold.z.pop(); sh.cold.keep.pop(); sh.cold.bytes -= abytes(z.u || z.raw) + abytes(z.nb) + abytes(z.tb) + abytes(z.len); const e = LRU.get(sh.id + ':' + k); if (e) { LRU.delete(sh.id + ':' + k); lruBytes -= e.b; } }
    put(sh, c, v); } }
self.RbEdit = { run, part, changed, fit, readDate };
})();
