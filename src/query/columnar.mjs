// Same filter and sort as query.mjs (runQuery), but over whole columns instead of row objects:
// cols = { columnName: array of cell values, one entry per row }, n = row count.
// Returns the same {indices, errors}. Used when only the filtered or sorted columns were decoded from the dataset
// (LfcPack.unpackColumns), which skips making a row object per row and decoding the other columns.
import { parseFilter, matches, sortKeyFor, formatScaled } from './query.mjs';
import { topSortTyped, BLOCK, primeSummary } from './topn.mjs';   // typed top-N with block skipping: see the credits in that file
export function primeTopN(a) { primeSummary(a); }

// A > >= < <= filter on a typed number column compares the stored numbers in a tight loop (the same answers as matches(): NaN, an empty cell, never passes)
const SC = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9];
function numOp(col, f) { return !!f && f.kind === 'num' && ArrayBuffer.isView(col) && (f.op === 'gt' || f.op === 'gte' || f.op === 'lt' || f.op === 'lte'); }
function numFirst(col, f, dec, n) {
  const v = f.value, s = dec ? SC[dec] : 1, op = f.op, out = new Uint32Array(n); let m = 0;
  if (op === 'gte') { for (let i = 0; i < n; i++) if (col[i] / s >= v) out[m++] = i; } else if (op === 'gt') { for (let i = 0; i < n; i++) if (col[i] / s > v) out[m++] = i; }
  else if (op === 'lte') { for (let i = 0; i < n; i++) if (col[i] / s <= v) out[m++] = i; } else { for (let i = 0; i < n; i++) if (col[i] / s < v) out[m++] = i; }
  return out.slice(0, m);
}
function numKeep(col, f, dec, idx) {
  const v = f.value, s = dec ? SC[dec] : 1, op = f.op, L = idx.length; let m = 0;
  if (op === 'gte') { for (let k = 0; k < L; k++) { const i = idx[k]; if (col[i] / s >= v) idx[m++] = i; } } else if (op === 'gt') { for (let k = 0; k < L; k++) { const i = idx[k]; if (col[i] / s > v) idx[m++] = i; } }
  else if (op === 'lte') { for (let k = 0; k < L; k++) { const i = idx[k]; if (col[i] / s <= v) idx[m++] = i; } } else { for (let k = 0; k < L; k++) { const i = idx[k]; if (col[i] / s < v) idx[m++] = i; } }
  return m;
}
// The filter loops below run 3-4 times slower on their first big call (a 15M-row Wikimedia filter: 174 ms cold, 47 ms warm in Chromium): the engine has not
// compiled them yet. The import calls this once on small arrays of the same kinds, so the first real filter starts on compiled code. Answers are thrown away.
export function primeFilters() {
  const n = 65536, ids = new Uint16Array(n), col = new Float64Array(n), ok1 = new Uint8Array(8), ok2 = new Uint8Array(8); ok1[1] = 1; ok2[1] = ok2[2] = 1;
  for (let i = 0; i < n; i++) { ids[i] = (i * 7) & 7; col[i] = i & 255; }
  const ge = { kind: 'num', op: 'gte', value: 100 }, lt = { kind: 'num', op: 'lt', value: 100 };
  for (let k = 0; k < 4; k++) { codesFirst(ids, ok1, n); codesFirst(ids, ok2, n); codesNumFirst(ids, ok1, col, ge, 0, n); codesNumFirst(ids, ok2, col, lt, 0, n); const a = numFirst(col, ge, 0, n); numKeep(col, lt, 0, a); numFirst(col, lt, 0, n); }
}
// The deferred full order of a number sort, worked out on a helper thread (worker.js sortHelper) while this thread answers the next step: the same
// radixSortNumbers on the same rows, so the same order. base null = every row in file order.
// j.src holds one value per row of j.base (the kept rows, in their order), or one per file row when j.base is null. Positions are sorted, then turned back
// into row numbers: ties keep their order in j.base either way, so the order is the same as radixSortNumbers(j.base, column, ...).
export function fullSortJob(j, n) { const idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; const o = radixSortNumbers(idx, j.src, sortKeyFor(j.type, j.decimals), j.sign), b = j.base; if (b) for (let k = 0; k < n; k++) o[k] = b[o[k]]; return o; }
export function primeSort() {
  const n = 131072, src = new Float64Array(n), idx = new Uint32Array(n >> 1), key = sortKeyFor('number'); let s = 12345;
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; src[i] = ((s >>> 8) % 3000) / 100; }   // repeated prices, as real columns have
  for (let i = 0; i < idx.length; i++) idx[i] = i * 2;
  for (let k = 0; k < 5; k++) radixSortNumbers(idx, src, key, k & 1 ? 1 : -1);
}
// the rows whose dictionary id passes (ok[id] is 1) and whose number passes a > >= < <= filter (NaN never passes, as in numKeep). The same 1,024-row sample
// as codesFirst picks an exact-size array (few rows pass) or one full-size pass
function codesNumFirst(ids, ok, col, f, dec, n) {
  const v = f.value, s = dec ? SC[dec] : 1, op = f.op, lo = op === 'gt' || op === 'gte' ? v : -Infinity, hi = op === 'lt' || op === 'lte' ? v : Infinity, loX = op === 'gt', hiX = op === 'lt';
  const pass = (i) => { if (!ok[ids[i]]) return false; const x = col[i] / s; return (loX ? x > lo : x >= lo) && (hiX ? x < hi : x <= hi); };
  let hit = 0; const st = Math.max(1, Math.floor(n / 1024)); for (let i = 0; i < n; i += st) if (pass(i)) hit++;
  let m = 0;
  if (hit * st * 10 < n) {
    for (let i = 0; i < n; i++) if (ok[ids[i]]) { const x = col[i] / s; if ((loX ? x > lo : x >= lo) && (hiX ? x < hi : x <= hi)) m++; }
    const out = new Uint32Array(m); m = 0;
    for (let i = 0; i < n; i++) if (ok[ids[i]]) { const x = col[i] / s; if ((loX ? x > lo : x >= lo) && (hiX ? x < hi : x <= hi)) out[m++] = i; }
    return out;
  }
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) if (ok[ids[i]]) { const x = col[i] / s; if ((loX ? x > lo : x >= lo) && (hiX ? x < hi : x <= hi)) out[m++] = i; }
  return out.slice(0, m);
}
// the rows whose dictionary id passes (ok[id] is 1). Out here in a small function V8 optimizes on its own (inside runColumnQuery the
// same loops ran several times slower); one passing id (a filter like =en) is compared directly
function codesFirst(ids, ok, n) {
  let one = -1, cnt = 0; for (let q = 0; q < ok.length; q++) if (ok[q]) { cnt++; one = q; }
  let m = 0, hit = 0; const st = Math.max(1, Math.floor(n / 1024));
  for (let i = 0; i < n; i += st) if (ok[ids[i]]) hit++;
  if (hit * st * 10 < n) {   // under ~10% of rows pass (a rare value): count first and fill an exact-size array (a full-size one cost more than the second pass in WebKitGTK)
    if (cnt === 1) { for (let i = 0; i < n; i++) if (ids[i] === one) m++; } else { for (let i = 0; i < n; i++) m += ok[ids[i]]; }
    const out = new Uint32Array(m); m = 0;
    if (cnt === 1) { for (let i = 0; i < n; i++) if (ids[i] === one) out[m++] = i; } else { for (let i = 0; i < n; i++) if (ok[ids[i]]) out[m++] = i; }
    return out;
  }
  const out = new Uint32Array(n);   // one pass: only the pages that receive row numbers are ever touched, then the kept part is copied out
  if (cnt === 1) { for (let i = 0; i < n; i++) if (ids[i] === one) out[m++] = i; } else { for (let i = 0; i < n; i++) if (ok[ids[i]]) out[m++] = i; }
  return out.slice(0, m);
}
// which distinct values of a dictionary column pass a filter (1 or 0 per id)
function codeTable(c, filter, decimals) { const ok = new Uint8Array(c.dict.length); for (let q = 0; q < ok.length; q++) ok[q] = matches(filter, c.dict[q], decimals) ? 1 : 0; return { ids: c.ids, ok }; }
export function runColumnQuery(cols, n, columns, { filters = {}, sort = null, top = 0 } = {}, opts = {}) {
  const errors = Object.create(null), active = [];
  for (const c of columns) {
    const text = filters[c.name]; if (!text) continue;
    const { filter, error } = parseFilter(text, c.type);
    if (error) errors[c.name] = error; else if (filter) active.push([cols[c.name], filter, c.decimals, opts.codes && opts.codes[c.name] ? codeTable(opts.codes[c.name], filter, c.decimals) : null]);
  }
  if (top && sort && sort.col && cols[sort.col] && !active.length && ArrayBuffer.isView(cols[sort.col]) && cols[sort.col].length === n) {   // whole typed column, no filter: the answer needs no row-number array (7M numbers to allocate and fill)
    const col = columns.find((c) => c.name === sort.col), numeric = col && (col.type === 'integer' || col.type === 'number' || col.type === 'date');
    if (numeric) { const first = topSortTyped(cols[sort.col], top, sort.dir === 'desc' ? -1 : 1, opts.block || BLOCK); if (first) return { first, count: n, errors, full: () => runColumnQuery(cols, n, columns, { filters, sort }, opts).indices, job: col.type === 'date' ? null : { base: null, src: cols[sort.col], type: col.type, decimals: col.decimals, sign: sort.dir === 'desc' ? -1 : 1 } }; }
  }
  let idx;
  if (opts.base) idx = opts.base.slice();   // the rows an earlier call with the same filters kept (file order): only the sort is left to do
  else if (!active.length) { idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; }
  else {
    // the first filter scans every row; later filters scan only the survivors. A column given as dictionary ids (opts.codes) is tested once per distinct value, then by id: no text per row.
    active.sort((a, b) => (b[3] ? 1 : 0) - (a[3] ? 1 : 0));
    const [col0, f0, d0, c0] = active[0];
    let a1 = 1;
    if (opts.fuse && c0 && active.length > 1 && !active[1][3] && numOp(active[1][0], active[1][1])) { idx = codesNumFirst(c0.ids, c0.ok, active[1][0], active[1][1], active[1][2], n); a1 = 2; }   // opts.fuse (the app sets it outside Firefox): a dictionary filter plus a number filter in one pass, so the rows of a common value (Wikimedia =en, 2.4M) are never listed
    else if (c0) idx = codesFirst(c0.ids, c0.ok, n);
    else if (numOp(col0, f0)) idx = numFirst(col0, f0, d0, n);
    else { const first = []; for (let i = 0; i < n; i++) if (matches(f0, col0[i], d0)) first.push(i); idx = Uint32Array.from(first); }
    for (let a = a1; a < active.length && idx.length; a++) { const [col, f, dd, cd] = active[a]; let m = 0; if (cd) { const ids = cd.ids, ok = cd.ok; for (let k = 0; k < idx.length; k++) if (ok[ids[idx[k]]]) idx[m++] = idx[k]; } else if (numOp(col, f)) m = numKeep(col, f, dd, idx); else for (let k = 0; k < idx.length; k++) if (matches(f, col[idx[k]], dd)) idx[m++] = idx[k]; idx = idx.subarray(0, m); }
  }
  if (sort && sort.col && cols[sort.col]) {
    const col = columns.find((c) => c.name === sort.col), key = sortKeyFor(col ? col.type : 'string', col && col.decimals), sign = sort.dir === 'desc' ? -1 : 1;
    const text = !col || !(col.type === 'integer' || col.type === 'number' || col.type === 'date');
    // a column that stores decimals as numbers but sorts as text (a text cell turned up in it): the text to sort is the formatted one
    const src = text && col && col.decimals ? cols[sort.col].map((v) => (typeof v === 'number' ? formatScaled(v, col.decimals) : v)) : cols[sort.col];
    if (top && !text && !active.length && src.length === n && ArrayBuffer.isView(src)) {   // a whole typed column, no filter: no text, no parsing, whole blocks skipped
      const first = topSortTyped(src, top, sign, opts.block || BLOCK);
      if (first) return { first, count: n, errors, full: () => runColumnQuery(cols, n, columns, { filters, sort }, opts).indices, job: col.type === 'date' ? null : { base: null, src, type: col.type, decimals: col.decimals, sign } };
    }
    if (top) { const first = topSortIndices(idx, src, key, sign, text, top); if (first) { const fidx = idx; return { first, count: fidx.length, errors, full: () => runColumnQuery(cols, n, columns, { filters, sort }, Object.assign({}, opts, { base: fidx })).indices, job: !text && ArrayBuffer.isView(src) && col.type !== 'date' ? { base: fidx, src, type: col.type, decimals: col.decimals, sign } : null }; } }
    // rank 0 normal, 1 not a number, 2 empty: empties sort last, then unparsable values, ties keep file order
    if (!text) { idx = radixSortNumbers(idx, src, key, sign); return { indices: idx, errors }; }
    const rank = new Uint8Array(n), num = text ? null : new Float64Array(n), str = text ? new Array(n) : null;
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k], v = src[i];
      if (v == null || v === '') { rank[i] = 2; continue; }
      if (text) str[i] = String(v); else { const x = key(v); if (x !== x) rank[i] = 1; else num[i] = x; }
    }
    const arr = Array.from(idx);
    arr.sort(text
      ? (a, b) => { const ra = rank[a], rb = rank[b]; if (ra || rb) return ra === rb ? a - b : ra > rb ? 1 : -1; const x = str[a], y = str[b]; return x < y ? -sign : x > y ? sign : a - b; }
      : (a, b) => { const ra = rank[a], rb = rank[b]; if (ra || rb) return ra === rb ? a - b : ra > rb ? 1 : -1; const x = num[a], y = num[b]; return x < y ? -sign : x > y ? sign : a - b; });
    idx = Uint32Array.from(arr);
  }
  return { indices: idx, errors };
}

// Number and date sort without a comparison function: each value becomes 64 sortable bits (two 32-bit halves), then four stable passes of 16 bits
// order the row numbers (a pass whose digit is the same for every row is skipped). Same order as the comparison sort: empties last, then values
// that are not numbers, ties in file order, and -0 equal to 0, ascending or descending.
const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer), HI = (() => { F64[0] = 1; return U32[1] === 0x3ff00000 ? 1 : 0; })(), LO = 1 - HI;
export function radixSortNumbers(idx, src, key, sign) {
  const len = idx.length;
  const desc = sign < 0;
  {   // Cheap first look: stops at the first value that is neither in order nor in strictly reverse order, so a random column costs almost nothing here;
    // an ordered column (an id column) needs no sorting, and a strictly reversed one (the same column high to low) is just turned around.
    let prev = 0, up = true, down = true, n = 0, first = true; const out = new Uint32Array(len), bad = [], empty = [];
    for (let k = 0; k < len; k++) {
      const i = idx[k], v = src[i]; if (v == null || v === '') { empty.push(i); continue; }
      const x = sign * key(v); if (x !== x) { bad.push(i); continue; }
      if (!first) { if (x < prev) up = false; if (x >= prev) down = false; if (!up && !down) break; }
      first = false; prev = x; out[n++] = i;
    }
    if (up || down) {
      if (!up) { for (let a = 0, b = n - 1; a < b; a++, b--) { const t = out[a]; out[a] = out[b]; out[b] = t; } }
      out.set(bad, n); out.set(empty, n + bad.length); return out;
    }
  }
  const hi = new Uint32Array(len), lo = new Uint32Array(len), id = new Uint32Array(len); let n = 0, sorted = true, ph = 0, pl = 0;
  const bad = [], empty = [];
  // the three digit counts of the high word are made in the same pass
  const c0 = new Uint32Array(2048), c1 = new Uint32Array(2048), c2 = new Uint32Array(1024);
  for (let k = 0; k < len; k++) {
    const i = idx[k], v = src[i];
    if (v == null || v === '') { empty.push(i); continue; }
    let x = key(v); if (x !== x) { bad.push(i); continue; }
    if (x === 0) x = 0;
    F64[0] = x; let h = U32[HI], l = U32[LO];
    if (h & 0x80000000) { h = ~h >>> 0; l = ~l >>> 0; } else h = (h | 0x80000000) >>> 0;
    if (desc) { h = ~h >>> 0; l = ~l >>> 0; }
    if (sorted && n && (h < ph || (h === ph && l < pl))) sorted = false;
    ph = h; pl = l; hi[n] = h; lo[n] = l; id[n] = i; n++;
    c0[h & 2047]++; c1[(h >>> 11) & 2047]++; c2[h >>> 22]++;
  }
  const out = new Uint32Array(len);
  if (sorted) { out.set(id.subarray(0, n), 0); out.set(bad, n); out.set(empty, n + bad.length); return out; }   // already in order (an id column, say): ties keep file order, so nothing to move
  // Stable sort by the high word: three passes of 11, 11 and 10 bits (2,048 counters stay in cache, where 65,536 did not), moving the high word and
  // each row's place in hi/lo/id; a pass whose digit is the same for every row is skipped. Then rows with the same high word and different low words
  // (values within about one part in a million of each other) are put in low-word order, stably: the same order as a stable sort on all 64 bits.
  let H = hi, P = new Uint32Array(n); for (let k = 0; k < n; k++) P[k] = k;
  let H2 = new Uint32Array(n), P2 = new Uint32Array(n);
  const cs = [c0, c1, c2], sh = [0, 11, 22], mk = [2047, 2047, 1023];
  for (let pass = 0; pass < 3; pass++) {
    const count = cs[pass], s = sh[pass], m = mk[pass];
    if (count[(H[0] >>> s) & m] === n) continue;   // every row has this digit: nothing to move
    let sum = 0; for (let d = 0; d <= m; d++) { const c = count[d]; count[d] = sum; sum += c; }
    for (let k = 0; k < n; k++) { const h = H[k], to = count[(h >>> s) & m]++; H2[to] = h; P2[to] = P[k]; }
    let t = H; H = H2; H2 = t; t = P; P = P2; P2 = t;
  }
  for (let a = 0; a < n;) {   // runs of one high word: almost always one value, so their low words agree and nothing moves
    const h = H[a], l0 = lo[P[a]]; let b = a + 1, same = true;
    while (b < n && H[b] === h) { if (lo[P[b]] !== l0) same = false; b++; }
    if (!same) { const run = Array.from(P.subarray(a, b)); run.sort((x, y) => (lo[x] < lo[y] ? -1 : lo[x] > lo[y] ? 1 : x - y)); P.set(run, a); }
    a = b;
  }
  for (let k = 0; k < n; k++) out[k] = id[P[k]];
  out.set(bad, n); out.set(empty, n + bad.length); return out;
}

// First page first: the best `k` rows of a sort in one scan, same order and tie rule as the full sort above (empties last, then values that are not
// numbers, then the sort order, ties in file order). A max-heap of the k best so far; a row that cannot beat the worst kept row costs one comparison.
// Returns the k row numbers in display order. The full order (runColumnQuery) is still needed to scroll past row k.
export function topSortIndices(idx, src, key, sign, text, k) {
  const len = idx.length; if (k >= len) return null;
  if (!text && len <= 65536) return null;   // a small filtered set of numbers: the full sort (radix) is quicker than the first-page heap, whose cold code took 19 ms for 3,769 rows (Chromium, H4)
  if (!text) {   // a column already in order (an id column) or strictly reversed: the full sort turns it around at once, and a heap would churn on every row
    let prev = 0, up = true, down = true, first = true;
    for (let t = 0; t < len; t++) { const v = src[idx[t]]; if (v == null || v === '') continue; const x = key(v); if (x !== x) continue; if (!first) { if (x < prev) up = false; if (x >= prev) down = false; if (!up && !down) break; } first = false; prev = x; }
    if (up || down) return null;
  }
  const hrank = new Uint8Array(k), hnum = new Float64Array(k), hstr = text ? new Array(k) : null, hidx = new Uint32Array(k);
  let size = 0;
  // c < 0: row a goes before row b (rank, value, then file order)
  const cmp = (ra, xa, sa, ia, rb, xb, sb, ib) => {
    if (ra !== rb) return ra - rb;
    if (ra === 0) { if (text) { if (sa < sb) return -sign; if (sa > sb) return sign; } else { if (xa < xb) return -sign; if (xa > xb) return sign; } }
    return ia - ib;
  };
  const worse = (p, q) => cmp(hrank[p], hnum[p], hstr && hstr[p], hidx[p], hrank[q], hnum[q], hstr && hstr[q], hidx[q]) > 0;   // p sorts after q
  const swap = (p, q) => { let t = hrank[p]; hrank[p] = hrank[q]; hrank[q] = t; t = hnum[p]; hnum[p] = hnum[q]; hnum[q] = t; t = hidx[p]; hidx[p] = hidx[q]; hidx[q] = t; if (hstr) { const s = hstr[p]; hstr[p] = hstr[q]; hstr[q] = s; } };
  const up = (p) => { while (p > 0) { const q = (p - 1) >> 1; if (!worse(p, q)) break; swap(p, q); p = q; } };
  const down = (p) => { for (;;) { let m = p; const l = 2 * p + 1, r = l + 1; if (l < size && worse(l, m)) m = l; if (r < size && worse(r, m)) m = r; if (m === p) break; swap(p, m); p = m; } };
  // Fast rejection: once k rows are kept, a normal value that cannot beat the worst kept normal value is skipped with one comparison (no heap work).
  // Later rows lose ties, so equal is a rejection too. thr is the worst kept value in sort direction (numbers: sign * value; text: the string).
  let thrOn = false, thrNum = 0, thrStr = '';
  const setThr = () => { if (hrank[0] === 0) { thrOn = true; thrNum = sign * hnum[0]; thrStr = hstr ? hstr[0] : ''; } else thrOn = false; };
  for (let t = 0; t < len; t++) {
    const i = idx[t];
    const v = src[i];
    if (thrOn && v != null && v !== '') {
      if (text) { const s0 = String(v); if (sign > 0 ? s0 >= thrStr : s0 <= thrStr) continue; }
      else { const x0 = key(v); if (x0 === x0 && sign * x0 >= thrNum) continue; }
    }
    let r = 0, x = 0, s = null;
    if (v == null || v === '') r = 2; else if (text) s = String(v); else { x = key(v); if (x !== x) r = 1; }
    if (size < k) { hrank[size] = r; hnum[size] = x; if (hstr) hstr[size] = s; hidx[size] = i; up(size++); if (size === k) setThr(); continue; }
    if (cmp(r, x, s, i, hrank[0], hnum[0], hstr && hstr[0], hidx[0]) < 0) { hrank[0] = r; hnum[0] = x; if (hstr) hstr[0] = s; hidx[0] = i; down(0); setThr(); }
  }
  const order = Array.from({ length: size }, (_, p) => p).sort((p, q) => cmp(hrank[p], hnum[p], hstr && hstr[p], hidx[p], hrank[q], hnum[q], hstr && hstr[q], hidx[q]));
  const out = new Uint32Array(size); for (let a = 0; a < size; a++) out[a] = hidx[order[a]];
  return out;
}
