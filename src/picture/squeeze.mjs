// Whole-table picture, the counting half: every row of the view, in its current order, squeezed into at most BINS thin slices, one average per column and slice.
// Pure functions over whole columns: no page, no engine state, so any engine that can hand over its columns and its row order can use them.
//   col = { num: typed array, NaN = empty, scale } | { ids, dict } (one id per row, '' = empty) | { text: array of strings } | { mask: 1 = filled in, empty: how many are not } (nearly every value different)
//   order = Uint32Array of row numbers as shown, or null for file order; n = rows shown
// CREDITS: the picture is the Table Lens (Rao and Card, 1994) and the Tableplot (Tennekes and de Jonge, tabplot): rows sorted by one column, then averaged in slices.
// Rows with equal values in the sorted column have no real order among themselves, so a run of equal values that spans several slices gives each of them the run's
// own average. Otherwise the order of the file would draw patterns that the sort did not make.
export const BINS = 240;
const same = (a, b) => a === b || (a !== a && b !== b);
const cellOf = (c) => (c.num ? (i) => c.num[i] : c.ids ? (i) => c.ids[i] : (i) => { const x = c.text[i]; return x == null ? '' : x; });
const textOf = (c, i) => { const x = c.num ? c.num[i] : c.ids ? c.dict[c.ids[i]] : c.text[i]; return x == null || x !== x ? '' : String(x); };

// The parts of the row order that are counted in one go: [from, to, bin] for rows of one slice, [from, to, -1] for a run of equal sorted values that spans slices.
export function planSlices(n, order, sorted, m = Math.min(BINS, n)) {
  const cut = new Float64Array(m + 1); for (let j = 0; j <= m; j++) cut[j] = Math.round(j * n / m);
  const parts = [], runs = [];
  if (sorted) {
    const at = cellOf(sorted), row = order ? (i) => order[i] : (i) => i;
    for (let j = 1; j < m; j++) {
      const p = cut[j]; if (runs.length && runs[runs.length - 1][1] > p) continue;   // the last run already covers this cut
      const v = at(row(p)); if (!same(v, at(row(p - 1)))) continue;
      // equal values stand together in the sorted order: the two ends of the run are found by doubling steps, then halving
      let lo = p - 1, hi = p, s = 1; while (lo - s >= 0 && same(at(row(lo - s)), v)) { lo -= s; s *= 2; } for (; s >= 1; s = s / 2 | 0) if (lo - s >= 0 && same(at(row(lo - s)), v)) lo -= s;
      s = 1; while (hi + s < n && same(at(row(hi + s)), v)) { hi += s; s *= 2; } for (; s >= 1; s = s / 2 | 0) if (hi + s < n && same(at(row(hi + s)), v)) hi += s;
      runs.push([lo, hi + 1]);
    }
  }
  let r = 0, j = 0, p = 0;
  while (p < n) {
    while (cut[j + 1] <= p) j++;
    if (r < runs.length && runs[r][0] === p) { parts.push([p, runs[r][1], -1]); p = runs[r++][1]; continue; }
    const e = Math.min(cut[j + 1], r < runs.length ? runs[r][0] : n); parts.push([p, e, j]); p = e;
  }
  return { n, m, cut, parts, order };
}
// adds one part's total to the slices it covers, by how many of its rows each one holds
function deal(plan, part, out, at, total) {
  const [a, b, j] = part; if (j >= 0) { out[at + j] += total; return; }
  const cut = plan.cut; let k = Math.min(plan.m - 1, Math.floor(a * plan.m / plan.n)); while (cut[k + 1] <= a) k++; while (k > 0 && cut[k] > a) k--;
  for (; k < plan.m && cut[k] < b; k++) out[at + k] += total * (Math.min(b, cut[k + 1]) - Math.max(a, cut[k])) / (b - a);
}
function sumRows(v, o, a, b, r) { let s = 0, q = 0, z = 0, lo = Infinity, hi = -Infinity; if (o) for (let i = a; i < b; i++) { const x = v[o[i]]; if (x === x) { s += x; z += x * x; q++; if (x < lo) lo = x; if (x > hi) hi = x; } } else for (let i = a; i < b; i++) { const x = v[i]; if (x === x) { s += x; z += x * x; q++; if (x < lo) lo = x; if (x > hi) hi = x; } } r[0] = s; r[1] = q; r[2] = z; r[3] = lo; r[4] = hi; }
// How much of a number column's spread the place in the order explains (see pull), worked out on about 60,000 rows spread over the view, with wild cells cut off first:
// a few 300,000 mile taxi trips would otherwise hide how trip length moves with the fare. A row inside a run of equal sorted values gets a place anywhere in the run.
const pullNum = (v, plan) => { const o = plan.order; return pullAt((i) => v[o ? o[i] : i], plan); };
function nthOf(l, k) {   // the value at place k if the list were sorted (Hoare's selection: only the side that holds it is looked at again)
  let a = 0, b = l.length - 1; while (a < b) { const v = l[(a + b) >> 1]; let i = a, j = b; while (i <= j) { while (l[i] < v) i++; while (l[j] > v) j--; if (i <= j) { const t = l[i]; l[i++] = l[j]; l[j--] = t; } } if (k <= j) b = j; else if (k >= i) a = i; else return l[k]; } return l[k];
}
export const pullStep = (n) => Math.max(1, n / 60000);
function pullAt(val, plan) {   // val(place in the view, how many places were asked before it)
  const { n, parts } = plan, st = pullStep(n), G = 20, room = Math.ceil(n / st) + 2, x = new Float64Array(room), at = new Uint8Array(room), q = new Float64Array(G), s = new Float64Array(G); let k = 0, h = 7, z = 0, nth = 0, N = 0;
  for (let f = 0; f < n; f += st) { const i = Math.floor(f), y = val(i, nth++); if (y !== y) continue; while (parts[k][1] <= i) k++; const p = parts[k]; h = (Math.imul(h, 1664525) + 1013904223) >>> 0; x[N] = y; at[N++] = Math.floor((p[2] < 0 ? p[0] + h / 4294967296 * (p[1] - p[0]) : i) * G / n); }
  if (N < 3) return 0; const l = x.slice(0, N), a = nthOf(l, Math.floor(N * 0.01)), b = nthOf(l, Math.floor(N * 0.99)), w = b - a, lo = w > 0 ? a - w : -Infinity, hi = w > 0 ? b + w : Infinity;
  for (let i = 0; i < N; i++) { const y = x[i] < lo ? lo : x[i] > hi ? hi : x[i]; s[at[i]] += y; q[at[i]]++; z += y * y; }
  return pull(s, q, z);
}
function countIds(ids, o, a, b, h) { if (o) for (let i = a; i < b; i++) h[ids[o[i]]]++; else for (let i = a; i < b; i++) h[ids[i]]++; }
function countSome(ids, o, a, b, to, h) { if (o) for (let i = a; i < b; i++) h[to[ids[o[i]]]]++; else for (let i = a; i < b; i++) h[to[ids[i]]]++; }

const VARIED = 1000, TOP = 8;
// ids for a plain text column, or null with a count of empty cells when nearly every value is different
function idsOf(text, plan) {
  const { n, order: o } = plan, map = new Map([['', 0]]), dict = [''], ids = new Uint16Array(text.length); let empty = 0, over = false;
  for (let i = 0; i < n; i++) { const r = o ? o[i] : i, x = text[r]; if (x == null || x === '') { empty++; continue; } if (over) continue; let id = map.get(x); if (id === undefined) { if (dict.length > VARIED) { over = true; continue; } id = dict.length; dict.push(x); map.set(x, id); } ids[r] = id; }
  return over ? { empty } : { ids, dict };
}
// How much of a column's spread the place in the order explains, 0 to 1, over 20 equal stretches, less what chance alone would give
function pull(sum, cnt, z) {
  const m = sum.length, G = Math.min(20, m), s = new Float64Array(G), q = new Float64Array(G); let S = 0, Q = 0;
  for (let j = 0; j < m; j++) { const g = Math.floor(j * G / m); s[g] += sum[j]; q[g] += cnt[j]; S += sum[j]; Q += cnt[j]; }
  if (Q < 3) return 0; const mean = S / Q, all = z - S * mean; if (!(all > Math.abs(z) * 1e-12)) return 0;
  let b = 0, k = 0; for (let g = 0; g < G; g++) if (q[g] > 0) { const d = s[g] / q[g] - mean; b += q[g] * d * d; k++; }
  return Math.max(0, b / all - (k - 1) / (Q - 1));
}
// One column: { kind, sum, cnt, pull, lo, hi, ... } where sum/cnt is the slice's average.
//   num    the average of the filled cells (scaled back)          share  the part of the filled cells equal to `value`
//   filled the part of all cells that are filled in                varied nearly every value different: nothing to average
export function squeezeColumn(col, plan) {
  const { m, order: o, parts, n } = plan, sum = new Float64Array(m), cnt = new Float64Array(m);
  if (col.num) {
    const r = [0, 0, 0, Infinity, -Infinity], k = 1 / (col.scale || 1); let zero = true, q = 0, total = 0, lo = Infinity, hi = -Infinity;
    for (const p of parts) { sumRows(col.num, o, p[0], p[1], r); deal(plan, p, sum, 0, r[0]); deal(plan, p, cnt, 0, r[1]); q += r[1]; total += r[0]; if (r[1]) { lo = Math.min(lo, r[3]); hi = Math.max(hi, r[4]); } if (r[0] !== r[2]) zero = false; }
    if (k !== 1) for (let j = 0; j < m; j++) sum[j] *= k;
    if (!q) return { kind: 'empty', empty: n };
    const yes = zero && k === 1 && only01(col.num, plan);   // 0 and 1 only: a share, in percent
    return { kind: yes ? 'share' : 'num', value: yes ? '1' : undefined, sum, cnt, empty: n - q, pull: pullNum(col.num, plan), stats: { min: lo * k, max: hi * k, mean: total * k / q } };
  }
  const c = col.ids || col.mask ? col : idsOf(col.text, plan);
  let empty = c.empty, best = null, profile = {};
  if (c.ids) {
    const h = new Float64Array(c.dict.length); countIds(c.ids, o, 0, n, h); let none = 0, used = 0; const list = [];
    for (let q = 0; q < h.length; q++) if (h[q]) { if (c.dict[q] == null || c.dict[q] === '') none += h[q]; else { used++; list.push(q); } }
    empty = none; if (!used) return { kind: 'empty', empty: n };
    list.sort((a, b) => h[b] - h[a]); const top = list.slice(0, TOP);
    profile = { unique: used, top: top.slice(0, 5).map((q) => ({ value: String(c.dict[q]), count: h[q] })) };
    if (h[top[0]] >= 0.03 * (n - none) && used < 0.5 * (n - none) + 2) {
      const to = new Uint8Array(h.length).fill(TOP), W = TOP + 2; top.forEach((q, i) => { to[q] = i; }); for (let q = 0; q < h.length; q++) if (c.dict[q] == null || c.dict[q] === '') to[q] = TOP + 1;
      const mat = new Float64Array(m * TOP), hh = new Float64Array(W);
      for (const p of parts) { hh.fill(0); countSome(c.ids, o, p[0], p[1], to, hh); for (let i = 0; i < top.length; i++) if (hh[i]) deal(plan, p, mat, i * m, hh[i]); const f = p[1] - p[0] - hh[TOP + 1]; if (f) deal(plan, p, cnt, 0, f); }
      // the value whose share moves the most with the order stands for the column (of two values, the more common one)
      top.forEach((q, i) => { const s = mat.slice(i * m, i * m + m), g = pull(s, cnt, h[q]); if (!best || g > best.pull * 1.02) best = { kind: 'share', value: String(c.dict[q]), values: used, sum: s, cnt, pull: g, empty: none }; });
      return Object.assign(best, profile);
    }
    if (!empty) return Object.assign({ kind: 'varied', empty: 0 }, profile);
  }
  if (!empty) return { kind: 'varied', empty: 0 };
  const full = col.mask ? (i) => col.mask[i] === 1 : col.ids ? (i) => c.dict[c.ids[i]] !== '' && c.dict[c.ids[i]] != null : (i) => col.text[i] != null && col.text[i] !== '';
  for (const p of parts) { let q = 0; for (let i = p[0]; i < p[1]; i++) if (full(o ? o[i] : i)) q++; deal(plan, p, sum, 0, q); deal(plan, p, cnt, 0, p[1] - p[0]); }
  return Object.assign({ kind: 'filled', sum, cnt, empty, pull: pull(sum, cnt, n - empty) }, profile);
}
// A number column whose rows were already added up part by part, where they are kept: r = [{ s, q, z: sum, filled cells and sum of squares of each part, bad: a value other than 0 and 1, one, nil }], x: the cells at the places pullStep picks
export function squeezeSums(r, x, plan) {
  const { m, parts, n } = plan, sum = new Float64Array(m), cnt = new Float64Array(m); let q = 0;
  let total = 0; for (let t = 0; t < parts.length; t++) { let a = 0, b = 0; for (const y of r) { a += y.s[t]; b += y.q[t]; } deal(plan, parts[t], sum, 0, a); deal(plan, parts[t], cnt, 0, b); q += b; total += a; }
  if (!q) return { kind: 'empty', empty: n };
  const yes = !r.some((y) => y.bad) && r.some((y) => y.one) && r.some((y) => y.nil);
  return { kind: yes ? 'share' : 'num', value: yes ? '1' : undefined, sum, cnt, empty: n - q, pull: pullAt((i, nth) => x[nth], plan), stats: { mean: total / q } };
}
// A column of labels counted where it is kept: h[id] = how often label id stands in the picture (dict[0] = '', empty), E[t] = the empty cells of part t.
// askTop(texts) gives, part by part, how often each of those few labels stands there: only needed when one label is common enough for a share
export async function squeezeCounts(h, dict, E, plan, askTop) {
  const { m, parts, n } = plan, NP = parts.length, cnt = new Float64Array(m); let none = 0, profile = {}; for (const x of E) none += x; if (none === n) return { kind: 'empty', empty: n };
  if (h) {
    const list = []; for (let q = 1; q < h.length; q++) if (h[q]) list.push(q); const used = list.length; list.sort((a, b) => h[b] - h[a]); const top = list.slice(0, TOP), W = top.length; let best = null;
    profile = { unique: used, top: top.slice(0, 5).map((q) => ({ value: String(dict[q]), count: h[q] })) };
    if (h[top[0]] >= 0.03 * (n - none) && used < 0.5 * (n - none) + 2) {
      const C = await askTop(top.map((q) => dict[q])); if (!C) return null; for (let t = 0; t < NP; t++) { const f = parts[t][1] - parts[t][0] - E[t]; if (f) deal(plan, parts[t], cnt, 0, f); }
      top.forEach((q, i) => { const s = new Float64Array(m); for (let t = 0; t < NP; t++) if (C[t * W + i]) deal(plan, parts[t], s, 0, C[t * W + i]); const g = pull(s, cnt, h[q]); if (!best || g > best.pull * 1.02) best = { kind: 'share', value: String(dict[q]), values: used, sum: s, cnt, pull: g, empty: none }; });
      return Object.assign(best, profile);
    }
  }
  if (!none) return Object.assign({ kind: 'varied', empty: 0 }, profile);
  const sum = new Float64Array(m); for (let t = 0; t < NP; t++) { const f = parts[t][1] - parts[t][0]; deal(plan, parts[t], sum, 0, f - E[t]); deal(plan, parts[t], cnt, 0, f); }
  return Object.assign({ kind: 'filled', sum, cnt, empty: none, pull: pull(sum, cnt, n - none) }, profile);
}
function only01(v, plan) { const { n, order: o } = plan; let one = false, nil = false; for (let i = 0; i < n; i++) { const x = v[o ? o[i] : i]; if (x === 1) one = true; else if (x === 0) nil = true; else if (x === x) return false; } return one && nil; }
// The sorted column's own values down the picture: the blocks of equal values, else a value at each slice (cut to 60 characters)
export function sortedMarks(col, plan) {
  const { m, cut, order: o } = plan, out = []; for (let j = 0; j < m; j++) out.push(textOf(col, o ? o[cut[j]] : cut[j]).slice(0, 60)); return out;
}
