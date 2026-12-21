// LFCP Workbench rebuild: shard owner. Parses its byte ranges into shards it keeps, packs them at idle, answers queries on its own rows.
'use strict';
/* Started by the page (rb/host.js, Firefox): the first message carries the port to the loading worker; from then on messages come and go over it. */
(function () { let port = null; const pm = self.postMessage.bind(self); self.postMessage = function (m, t) { return port ? port.postMessage(m, t) : pm(m, t); }; self.addEventListener('message', (e) => { if (!port && e.data && e.data.t === '__rbport') { e.stopImmediatePropagation(); port = e.ports[0]; port.onmessage = (ev) => self.dispatchEvent(new MessageEvent('message', { data: ev.data, ports: Array.from(ev.ports) })); } }); })();
importScripts('../vendor/lfcp/' + (/t18/.test(location.hash) ? '1.8.0d' : (/savetier/.test(location.hash) ? '1.7.2t' : /lib172/.test(location.hash) ? '1.7.2' : /lib181/.test(location.hash) ? '1.8.1' : '1.8.3') + (/zprof/.test(location.hash) ? 'p' : '')) + '/lfc-pack-format1.js', 'save.js', 'parse.js', 'unpack.js', 'pq.js'); const BOOTMS = performance.now();   /* how long this helper took to load its scripts (timing lines only) */
/* One memory for three of the helper's WebAssembly parts (CSV reader, two-column count, filter, export number writer): Chromium allows about 124 memories per tab, shared by every helper.
   Each part keeps its fixed data and stack in its own spot below SHMTOP; above it is scratch that each part uses only inside one call (#noshm1 = one memory each). Chromium-family only (#forceshm elsewhere): Firefox and WebKitGTK have no such limit, and WebKitGTK taxi reopen measured slower with it (Dec 17). */
const SHM1 = !/noshm1/.test(location.hash) && (/Chrome\/|Chromium\//.test((self.navigator || {}).userAgent || '') || /forceshm/.test(location.hash)) && typeof WebAssembly === 'object' ? (self.__SHM1 = new WebAssembly.Memory({ initial: 33, maximum: 65536 })) : null, SHMTOP = 759120;
const shmWrap = (x) => Object.assign({}, x, { base: () => SHMTOP });
const fWant = new Map(), NOPRIO = /noprio/.test(self.location.hash);   // piece id -> waiting requests from a user step (Save)
const shards = new Map(); let plan = null, headers = null, delim = 44, packQ = [], packing = null, busy = 0, cur = -1;
const packed = new Map(); const packWait = new Map(); const packErr = new Map();   /* a piece whose pack failed: its error goes to whoever asks for it (no wait for ever) */
let TSNEG = null, tsGen = 0;   /* date-time columns with a value before 1970 anywhere in the table (the coordinator says which): saved as dates in text, the same for every block */
const NaN_ = NaN;
async function reparse(sh) { let b = RAW.get(sh.id); if (!b) { const rd = await readRange(FILE, sh.range[0], sh.range[1], sh.range[0] === DATA0, sh.range[2], sh.range[3]); b = rd.buf.subarray(rd.s, rd.e); } parseShard(sh.id, b, plan, sh.range); }   /* range[2], range[3]: quote states at the cuts, when the coordinator gave them */
let P = null, enc = 'utf-8', FILE = null, DATA0 = 0, ST = null, ZP = null; const RAW = new Map();   // the read-in reader (rb/parse.js + rbparse.wasm, read-in thread), the file and its first data byte
const QKIND = { number: 'num', whole: 'whole', date: 'ts', dict: 'dict', text: 'text' };
// One range's bytes (whole lines) into a shard this owner keeps: all columns in ONE ArrayBuffer (no copies after this).
// sh.kind[c]: 'num' Float64Array | 'whole' { v: Int32Array, nullBits } | 'ts' Float64Array epoch ms | 'dict' { codes, dict: { bytes, off } } | 'text' { bytes, off, start, end }
function parseShard(id, bytes, curPlan, range) {
  let r = P.parseRange(bytes, curPlan, String.fromCharCode(delim), enc);
  if (r.shard.badUtf8 && enc === 'utf-8') { enc = 'windows-1252'; r = P.parseRange(bytes, curPlan, String.fromCharCode(delim), enc); }   // not UTF-8 after all: this owner reads Windows-1252 from here on; the coordinator tells the others (replan)
  const s = r.shard, n = s.n;
  for (let c = 0; c < s.cols.length; c++) if (r.plan[c].kind === 'text') { const x = s.cols[c]; x.start = x.off.subarray(0, n); x.end = x.off.subarray(1); }
  const sh = { id, r0: 0, n, cols: s.cols, kind: r.plan.map((p) => QKIND[p.kind]), plan: r.plan, meta: r.meta, buf: s.buf, range, widened: r.widened, q: null, enc, hasHigh: s.hasHigh, bad: (s.padded || 0) + (s.truncated || 0) };   /* bad: rows filled or cut to the header's width */
  shards.set(id, sh); return sh;
}
// Parquet row group -> shard (same kinds as a parsed CSV range). Unsupported column kinds throw 'pqfallback' and the coordinator hands the file to the current engine.
const PQFB = () => Object.assign(new Error('pqfallback'), { pqFallback: true });
function pqShard(id, g, r, pcols) {
  const n = g.rows, cols = [], pl = [], meta = [], X = RbPq.PQ;
  for (let c = 0; c < pcols.length; c++) {
    const col = pcols[c], ch = g.chunks[c];
    if (col.nested || col.kind === 'other' || col.kind === 'decimal' || col.tz) throw PQFB();
    let v; try { v = X.decodeChunk(col, ch, r.u.subarray(ch.start - r.a, ch.start - r.a + ch.comp), RbPq.infl); } catch (e) { if (e && e.code === 'INT64_RANGE') throw PQFB(); throw e; }
    if (v.length !== undefined && v.length !== n && !(v.codes || v.bytes)) throw PQFB();
    if (v instanceof Float64Array) {
      let nulls = 0, mn = Infinity, mx = -Infinity;
      if (col.kind === 'timestamp' || col.kind === 'date') {   // epoch ms, shown as YYYY-MM-DD[ HH:MM:SS[.fff]] (UTC, as the current engine writes them)
        const per = col.kind === 'date' ? 1 / 864e5 : col.unit === 'us' ? 1e3 : col.unit === 'ns' ? 1e6 : 1; let frac = false;
        for (let i = 0; i < n; i++) { const x = v[i]; if (x !== x) { nulls++; continue; } if (per > 1 && x % per !== 0) throw PQFB(); const ms = col.kind === 'date' ? x * 864e5 : per === 1 ? x : x / per; v[i] = ms; if (ms % 1000 !== 0) frac = true; if (ms < mn) mn = ms; if (ms > mx) mx = ms; }
        pl.push({ kind: 'date', fmt: col.kind === 'date' ? 1 : 2 | 32 | (frac ? 3 << 8 : 0) }); cols.push(v);
      } else if (col.kind === 'int') {   // whole numbers in 32 bits keep the CSV reader's whole kind (half the memory); wider ones stay Float64
        let fits = true; for (let i = 0; i < n; i++) { const x = v[i]; if (x !== x) { nulls++; continue; } if (x < mn) mn = x; if (x > mx) mx = x; } fits = mn >= -2147483648 && mx <= 2147483647;
        if (fits) { const w = new Int32Array(n); let nb = null; for (let i = 0; i < n; i++) { const x = v[i]; if (x !== x) { (nb ||= new Uint8Array((n + 7) >> 3))[i >> 3] |= 1 << (i & 7); } else w[i] = x; } pl.push({ kind: 'whole', fmt: 0 }); cols.push({ v: w, nullBits: nb }); }
        else { pl.push({ kind: 'number', fmt: 0 }); cols.push(v); }
      } else { for (let i = 0; i < n; i++) { const x = v[i]; if (x !== x) { nulls++; continue; } if (x < mn) mn = x; if (x > mx) mx = x; } pl.push({ kind: 'number', fmt: 0 }); cols.push(v); }
      meta.push({ nulls, min: mn, max: mx });
    } else if (v.codes) {   // dictionary chunk: labels packed end to end (off), codes as they come
      const lb = v.lb, L = lb.n, off = new Int32Array(L + 1); let len = 0; for (let k = 0; k < L; k++) { len += lb.end[k] - lb.start[k]; off[k + 1] = len; }
      const bytes = new Uint8Array(len); for (let k = 0; k < L; k++) bytes.set(lb.bytes.subarray(lb.start[k], lb.end[k]), off[k]);
      pl.push({ kind: 'dict', fmt: 0 }); cols.push({ codes: new Uint32Array(v.codes.buffer, v.codes.byteOffset, n), dict: { bytes, off } }); meta.push({ nulls: -1, distinct: L });
    } else if (v.bytes) {   // plain text: cells end to end (one copy), off[r]..off[r+1]
      const off = new Int32Array(n + 1); let len = 0, nulls = 0; for (let i = 0; i < n; i++) { const L = v.end[i] - v.start[i]; if (!L) nulls++; len += L; off[i + 1] = len; }
      const bytes = new Uint8Array(len); for (let i = 0; i < n; i++) bytes.set(v.bytes.subarray(v.start[i], v.end[i]), off[i]);
      const x = { bytes, off }; x.start = off.subarray(0, n); x.end = off.subarray(1); pl.push({ kind: 'text', fmt: 0 }); cols.push(x); meta.push({ nulls });
    } else throw PQFB();
  }
  const sh = { id, r0: 0, n, cols, kind: pl.map((p) => QKIND[p.kind]), plan: pl, meta, buf: null, range: null, widened: [], q: null, enc: 'utf-8', hasHigh: false, pq: true };
  shards.set(id, sh); return sh;
}
// A saved LFCP file opened by the rebuild: one flat block becomes one shard, its columns (LfcPack R.columns, text as bytes) turned straight into the shard kinds.
// cols: the catalog's columns ({ name, type, decimals | fmt }). decimals: the current engine kept the column as whole numbers scaled by 10^decimals; fmt: the rebuild's own count of decimals to show.
const enc8 = new TextEncoder();
function slashMs(B, a, e) {   // (Dec 12) the month/day/year form of dateMs read straight from the bytes (same grammar: M/D/YYYY, then optional " H:MM" and ":SS"); NaN = not this form
  let i = a, c = 0, n = 0, M = 0, D = 0, Y = 0, h = 0, mi = 0, s = 0;
  while (i < e && n < 2 && (c = B[i] - 48) >= 0 && c <= 9) { M = M * 10 + c; i++; n++; } if (!n || i >= e || B[i] !== 47) return NaN; i++; n = 0;
  while (i < e && n < 2 && (c = B[i] - 48) >= 0 && c <= 9) { D = D * 10 + c; i++; n++; } if (!n || i >= e || B[i] !== 47) return NaN; i++; n = 0;
  while (i < e && n < 4 && (c = B[i] - 48) >= 0 && c <= 9) { Y = Y * 10 + c; i++; n++; } if (n !== 4) return NaN; if (i === e) return Date.UTC(Y, M - 1, D);
  if (B[i] !== 32) return NaN; i++; n = 0;
  while (i < e && n < 2 && (c = B[i] - 48) >= 0 && c <= 9) { h = h * 10 + c; i++; n++; } if (!n || i >= e || B[i] !== 58) return NaN; i++; n = 0;
  while (i < e && n < 2 && (c = B[i] - 48) >= 0 && c <= 9) { mi = mi * 10 + c; i++; n++; } if (n !== 2) return NaN; if (i === e) return Date.UTC(Y, M - 1, D, h, mi);
  if (B[i] !== 58) return NaN; i++; n = 0;
  while (i < e && n < 2 && (c = B[i] - 48) >= 0 && c <= 9) { s = s * 10 + c; i++; n++; } if (n !== 2 || i !== e) return NaN; return Date.UTC(Y, M - 1, D, h, mi, s);
}
function dateMs(s) {
  let m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?(?:\.(\d{1,9}))?)?(Z)?$/.exec(s);
  if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), m[7] ? +(m[7] + '00').slice(0, 3) : 0);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d\d)(?::(\d\d))?)?$/.exec(s);
  return m ? Date.UTC(+m[3], m[1] - 1, +m[2], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) : NaN;
}
// ISO dates straight from the bytes (YYYY-MM-DD, or with HH:MM:SS after a space or T, optional fraction and Z): digits and ranges checked, so the shown text is exactly the stored text; any other form returns NaN (then the slow, checked way)
const DIM = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function isoMs(B, a, e, fmt) {
  const L = e - a, t = fmt & 15, fw = (fmt >> 8) & 15, z = (fmt >> 12) & 1; if (t === 1 ? L !== 10 : !(t === 2 && (fmt & 32) && L === 19 + (fw ? fw + 1 : 0) + z)) return NaN;
  const d = (i) => { const c = B[a + i] - 48; return c >= 0 && c <= 9 ? c : -1e9; };
  if (B[a + 4] !== 45 || B[a + 7] !== 45) return NaN;
  const Y = d(0) * 1000 + d(1) * 100 + d(2) * 10 + d(3), M = d(5) * 10 + d(6), D = d(8) * 10 + d(9);
  if (!(Y >= 0 && M >= 1 && M <= 12 && D >= 1 && D <= (M === 2 && (Y % 4 === 0 && (Y % 100 !== 0 || Y % 400 === 0)) ? 29 : DIM[M - 1]))) return NaN;
  const y = Y - (M <= 2 ? 1 : 0), era = Math.floor(y / 400), yoe = y - era * 400, doy = Math.floor((153 * (M + (M > 2 ? -3 : 9)) + 2) / 5) + D - 1, days = era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
  if (t === 1) return days * 864e5;
  if (B[a + 10] !== ((fmt & 16) ? 84 : 32) || B[a + 13] !== 58 || B[a + 16] !== 58) return NaN;
  const h = d(11) * 10 + d(12), mi = d(14) * 10 + d(15), sc = d(17) * 10 + d(18);
  let ms = 0; if (fw) { if (B[a + 19] !== 46) return NaN; for (let k = 0; k < fw; k++) { const c = d(20 + k); if (c < 0 || (k >= 3 && c !== 0)) return NaN; if (k < 3) ms += c * (k === 0 ? 100 : k === 1 ? 10 : 1); } }   /* digits past the thousandths are always 0 when printed (milliseconds kept) */
  if (z && B[e - 1] !== 90) return NaN;
  return h >= 0 && h < 24 && mi >= 0 && mi < 60 && sc >= 0 && sc < 60 ? days * 864e5 + ((h * 60 + mi) * 60 + sc) * 1000 + ms : NaN;
}
function packLabels(lb, L) { const off = new Int32Array(L + 1); let len = 0; for (let k = 0; k < L; k++) { len += lb.end[k] - lb.start[k]; off[k + 1] = len; } const bytes = new Uint8Array(len); for (let k = 0; k < L; k++) bytes.set(lb.bytes.subarray(lb.start[k], lb.end[k]), off[k]); return { bytes, off }; }
function lfcShard(id, b, cols, want) {   // want: a fixed plan (lazy open); each column is made in that form or PQFB is thrown
  const { out, pl, meta } = lfcCols(b, cols, want), n = b.n;
  const sh = { id, r0: 0, n, cols: out, kind: pl.map((p) => QKIND[p.kind]), plan: pl, meta, buf: null, range: null, widened: [], q: null, enc: 'utf-8', hasHigh: false, pq: true };
  shards.set(id, sh); return sh;
}
function lfcCols(b, cols, want) {
  const n = b.n, out = [], pl = [], meta = [], dec = new TextDecoder();
  for (let ci = 0; ci < cols.length; ci++) {
    const col = cols[ci], W = want ? want[ci] : null;
    let v = b.cols[col.name]; const scale = col.decimals ? 10 ** col.decimals : 1, show = col.decimals || col.fmt || 0;
    if (v == null) v = new Array(n).fill(null);
    if (Array.isArray(v) && (v.some((x) => typeof x === 'string') || (W && W.kind !== 'whole' && W.kind !== 'number' && v.every((x) => x == null)))) v = { strs: v };   // text without the bytes form: made into bytes below
    if (ArrayBuffer.isView(v) || Array.isArray(v)) {   // numbers (an Array has empty cells as null)
      if (W && W.kind !== 'whole' && W.kind !== 'number') throw PQFB();
      const f = new Float64Array(n); let nulls = 0, mn = Infinity, mx = -Infinity, whole = col.type !== 'number' || !show;
      for (let i = 0; i < n; i++) { let x = v[i]; if (x == null || x !== x) { f[i] = NaN; nulls++; continue; } x = scale > 1 ? x / scale : +x; f[i] = x; if (x < mn) mn = x; if (x > mx) mx = x; if (whole && !Number.isInteger(x)) whole = false; }
      if (col.type === 'date') throw PQFB();   // a date kept as numbers: the current engine reads it
      const fits = col.type === 'integer' && whole && mn >= -2147483648 && mx <= 2147483647;
      if (W ? W.kind === 'whole' : fits) { if (!fits) throw PQFB(); const w = new Int32Array(n); let nb = null; for (let i = 0; i < n; i++) { const x = f[i]; if (x !== x) (nb ||= new Uint8Array((n + 7) >> 3))[i >> 3] |= 1 << (i & 7); else w[i] = x; } pl.push({ kind: 'whole', fmt: 0 }); out.push({ v: w, nullBits: nb }); }
      else { pl.push({ kind: 'number', fmt: W ? W.fmt : show }); out.push(f); }
      meta.push({ nulls, min: mn, max: mx }); continue;
    }
    let labels, ids;   // text: as labels and ids (dict, or each distinct text once), or cells end to end
    if (v.ids && v.labels) { labels = packLabels(v.labels, v.labels.start.length); ids = v.ids instanceof Uint32Array ? v.ids : Uint32Array.from(v.ids); }
    if (W && W.kind === 'whole' || W && W.kind === 'number') throw PQFB();
    if (col.type === 'date' && (!W || W.kind === 'date')) {   // dates are kept as text in the file: read each distinct text once and check it prints back the same, else the current engine reads the file
      const src = labels ? { B: labels.bytes, a: (k) => labels.off[k], e: (k) => labels.off[k + 1], n: labels.off.length - 1 } : v.strs ? null : { B: v.bytes, a: (i) => v.start[i], e: (i) => v.end[i], n };
      const txt = src ? null : v.strs.map((x) => (x == null ? '' : x)), str = (k) => (src ? dec.decode(src.B.subarray(src.a(k), src.e(k))) : txt[k]), cnt = src ? src.n : n;
      let fmt; if (W) fmt = W.fmt; else { let first = ''; for (let k = 0; k < cnt && !first; k++) first = str(k); fmt = first ? RbParse.guessDate([first]) : 1; if ((fmt & 15) === 3) { const all = []; for (let k = 0; k < cnt; k++) { const t = str(k); if (t) all.push(t); } fmt = RbParse.guessDate(all); } }   /* month/day/year: zero padding is judged on every value */ if (!fmt) throw PQFB();
      const val = new Float64Array(cnt);   // each label (or cell) once: the quick ISO reader, else the checked way (parse, then print it back and compare)
      const memo = /nodatememo/.test(location.hash) ? null : new Map(), B = src && src.B;   /* (Dec 12) cells the quick ISO reader cannot read (e-com "12/1/2010 8:26"): a cell equal to the one before takes its value, and each distinct text is parsed and checked once (e-com: 780 of ~1,000 ms of a helper's reopen reading). #nodatememo = old way */
      for (let k = 0; k < cnt; k++) { if (src && src.e(k) === src.a(k)) { val[k] = NaN; continue; } if (memo && src && k > 0) { const a = src.a(k), e = src.e(k), a1 = src.a(k - 1), L = e - a; if (src.e(k - 1) - a1 === L) { let j = 0; while (j < L && B[a + j] === B[a1 + j]) j++; if (j === L) { val[k] = val[k - 1]; continue; } } } let x = src ? isoMs(src.B, src.a(k), src.e(k), fmt) : NaN; if (x !== x && memo && src && (fmt & 15) === 3) { const a = src.a(k), e = src.e(k), y = slashMs(B, a, e); if (y === y) { const t = RbParse.dateText(y, fmt); let j = 0; if (t.length === e - a) while (j < t.length && t.charCodeAt(j) === B[a + j]) j++; if (j === e - a) x = y; } } if (x !== x) { const t = str(k); if (t === '') { val[k] = NaN; continue; } const y = memo ? memo.get(t) : undefined; if (y !== undefined) x = y; else { x = dateMs(t); if (!(x === x && RbParse.dateText(x, fmt) === t)) throw PQFB(); if (memo) memo.set(t, x); } } val[k] = x; }
      const f = labels ? new Float64Array(n) : val; let nulls = 0, mn = Infinity, mx = -Infinity;
      for (let i = 0; i < n; i++) { const x = labels ? (f[i] = val[ids[i]]) : f[i]; if (x !== x) nulls++; else { if (x < mn) mn = x; if (x > mx) mx = x; } }
      pl.push({ kind: 'date', fmt }); out.push(f); meta.push({ nulls, min: mn, max: mx }); continue;
    }
    if (W && W.kind === 'date') throw PQFB();
    if (labels && (!W || W.kind === 'dict')) { pl.push({ kind: 'dict', fmt: 0 }); out.push({ codes: ids, dict: labels }); meta.push({ nulls: -1, distinct: labels.off.length - 1 }); continue; }
    if (!labels && W && W.kind === 'dict') {   // this block kept the column as plain text: labels made here (first-seen order, as the file's dict would be)
      if (v.bytes && !v.strs && !/nofastdict/.test(location.hash)) { const d = RbParse.bytesDict(v.bytes, v.start, v.end, n, n + 1); pl.push({ kind: 'dict', fmt: 0 }); out.push({ codes: d.codes, dict: d.dict }); meta.push({ nulls: -1, distinct: d.k }); continue; }   /* from the bytes, no string per row (#nofastdict = old way) */
      const P = new Map(), codes = new Uint32Array(n), parts = [], offs = [0]; let L = 0;
      for (let i = 0; i < n; i++) { const t = v.strs ? (v.strs[i] == null ? '' : String(v.strs[i])) : dec.decode(v.bytes.subarray(v.start[i], v.end[i])); let k = P.get(t); if (k === undefined) { k = parts.length; P.set(t, k); const u = enc8.encode(t); parts.push(u); L += u.length; offs.push(L); } codes[i] = k; }
      const bytes = new Uint8Array(L); for (let k = 0; k < parts.length; k++) bytes.set(parts[k], offs[k]);
      pl.push({ kind: 'dict', fmt: 0 }); out.push({ codes, dict: { bytes, off: Int32Array.from(offs) } }); meta.push({ nulls: -1, distinct: parts.length }); continue;
    }
    const off = new Int32Array(n + 1); let bytes, nulls = 0;
    if (labels) { let len = 0; const lo = labels.off; for (let i = 0; i < n; i++) { const L = lo[ids[i] + 1] - lo[ids[i]]; if (!L) nulls++; len += L; off[i + 1] = len; } bytes = new Uint8Array(len); for (let i = 0; i < n; i++) bytes.set(labels.bytes.subarray(lo[ids[i]], lo[ids[i] + 1]), off[i]); }
    else if (v.strs) { const parts = v.strs.map((x) => (x == null ? '' : String(x))); bytes = enc8.encode(parts.join('')); let at = 0; for (let i = 0; i < n; i++) { if (!parts[i]) nulls++; at += enc8.encode(parts[i]).length; off[i + 1] = at; } }
    else { let len = 0; for (let i = 0; i < n; i++) { const L = v.end[i] - v.start[i]; if (!L) nulls++; len += L; off[i + 1] = len; } bytes = new Uint8Array(len); for (let i = 0; i < n; i++) bytes.set(v.bytes.subarray(v.start[i], v.end[i]), off[i]); }
    const x = { bytes, off }; x.start = off.subarray(0, n); x.end = off.subarray(1); pl.push({ kind: 'text', fmt: 0 }); out.push(x); meta.push({ nulls });
  }
  return { out, pl, meta };
}
/* Lazy open of a saved file (#lazyopen): a shard holds only its row count and the fixed plan; each column is read from the file (one block, only the keys asked) the first time a step needs it.
   The plan comes from block 0 (text kept as labels or as cells, date form) and the footer's number ranges over all blocks (whole numbers only when every block fits 32 bits), so every owner
   makes the same plan without asking the others. */
let LZPRE = null; let LZR = null, LZC = null, LZdrop = null, lzPlanRes = null, lzPlanEarly = null;
let JOB = false, HALT = false; const WSTOP = () => (JOB || HALT) && !/nowstop/.test(location.hash);   /* HALT: a user step came in while this spare practised (#nohalt = keep practising) */
async function warmRead(blocks) {   /* a spare owner runs the saved-file read a few times on small made-up blocks, so the first real open does not pay for first-run code (Chromium taxi block 0: 27 ms cold, 5-10 ms warm) */
  rsWarm();   /* spares too: they take over after a reopen */
  await LfcPack.init(); const tx = (n, f) => { const parts = [], st = new Int32Array(n), en = new Int32Array(n); let L = 0; for (let i = 0; i < n; i++) { const t = f(i); parts.push(t); st[i] = L; L += t.length; en[i] = L; } return { bytes: enc8.encode(parts.join('')), start: st, end: en }; };
  const meta = [{ name: 'a', type: 'integer' }, { name: 'b', type: 'number', decimals: 0, fmt: 2 }, { name: 'c', type: 'string' }, { name: 'd', type: 'date' }, { name: 'e', type: 'string' }, { name: 'f', type: 'number', decimals: 0, fmt: 0 }, { name: 'g', type: 'date' }, { name: 'h', type: 'integer' }, { name: 'i', type: 'number', decimals: 0, fmt: 0 }, { name: 'j', type: 'string' }];
  const WB = !/nowblk/.test(location.hash) && blocks && blocks.length === 7 ? blocks : null, out = [];   /* (Dec 17) a later spare reads the first spare's packed practice blocks and packs its own at the end, after the read practice (in WebKitGTK the packs (~0.4 s, cold first pack 0.2 s) pushed the last spare's practice onto a reopen 2.5 s after Save and the reopen read with cold code). #nowblk = old way */
  const mkCols = (k, n) => { const cols = { a: Int32Array.from({ length: n }, (_, i) => (i * 7919) % 263), i: Float64Array.from({ length: n }, (_, i) => (i % 17 === 0 ? NaN : i * 3)), j: tx(n, (i) => 'item ' + ((i * 7) % 3900)), b: Float64Array.from({ length: n }, (_, i) => ((i * 31) % 9000) / 100), c: tx(n, (i) => 'k' + (i % 13)), d: tx(n, (i) => '2024-0' + (1 + (i % 9)) + '-1' + (i % 10) + ' 10:' + String(10 + (i % 50)) + ':' + String(10 + ((i * 7) % 50)) + '.000000'), e: tx(n, (i) => 'free text ' + i * k), f: Float64Array.from({ length: n }, (_, i) => (i % 17 ? i * 1.5 : NaN)), g: tx(n, (i) => '12/' + String(10 + (i % 18)) + '/2010 08:' + String(10 + (i % 50))), h: Int32Array.from({ length: n }, (_, i) => 536365 + (i >> 4)) }; return cols; };
  for (let k = 0; k < 7; k++) { const n = k < 4 ? 3000 + k * 1000 : 16384; await new Promise((r) => setTimeout(r, 0)); if (WSTOP()) return;   /* a real job (a reopen) came in: the practice steps aside so the helper answers it at once (WebKitGTK reopen 2.5 s after Save waited behind it); #nowstop = old way */   /* the last rounds are block-sized, with empty numbers and mid-sized label sets as in real files (WebKitGTK: a cold first block read 23 ms, warm 6) */
    const pk = WB ? WB[k] : await LfcPack.packBlock(mkCols(k, n), POPTS); if (!WB) out.push(pk); const R = await LfcPack.open(pk); const b = await R.columns(0, { text: 'bytes' }); const r = lfcCols(b, meta, null); lfcCols(await R.columns(0, { keys: ['b', 'c'], text: 'bytes' }), [meta[1], meta[2]], [r.pl[1], { kind: 'text', fmt: 0 }]); }
  if (!WB && out.length === 7) self.postMessage({ t: 'wblocks', blocks: out });
  if (!/nosortwarm/.test(location.hash)) for (let k = 0; k < 4; k++) { await new Promise((r) => setTimeout(r, 0)); if (WSTOP()) return; const n = 65536, key = Float64Array.from({ length: n }, (_, i) => (i % 13 === 0 ? NaN : ((i * 7919) % 100003) / 100)); radixIdx(key, k & 1 ? -1 : 1); }   /* the first sort after an open ran its radix loops cold in WebKitGTK */
  if (!/nogrow/.test(location.hash)) preGrow0(16 << 20);
  if (WB) for (let k = 0; k < 7; k++) { await new Promise((r) => setTimeout(r, 0)); if (WSTOP()) return; await LfcPack.packBlock(mkCols(k, k < 4 ? 3000 + k * 1000 : 16384), POPTS); }   /* the Save practice, last */
}
const LZT = { rd: 0, cv: 0, n: 0 };
/* (Dec 12) raw block cache: right after a reopen the helpers read each block's columns as they come out of the file (text as bytes, labels as ids), with no conversion (5-15 ms a block; converting is what costs 30-170 ms). A page of sorted rows then takes its cells from here instead of reading ~20 blocks, and the later conversion reads nothing again. #norawc = old way; off for giant files */
let LASTMSG = 0; const topQuiet = async () => { while (idle && performance.now() - LASTMSG < 300) await new Promise((r) => setTimeout(r, 50)); };   /* the quiet-time work waits until no message came for 0.3 s (an open right after Save was 4-30 ms slower while it ran) */
const TOPC = new Map(), TOPON = !/notopc/.test(location.hash) && (/wktopc/.test(location.hash) || !(/AppleWebKit\//.test((self.navigator && self.navigator.userAgent) || '') && !/Chrome\/|Chromium\//.test((self.navigator && self.navigator.userAgent) || '')));   /* (Dec 17) WebKitGTK: off (it slowed the filter after a reopen 2x, e-com 132-144 vs 64-82 ms); #wktopc = on */ let topRun = null;   /* (Dec 17) the first rows of each number column, both directions, worked out while the tab is quiet, so a sort's first page is a lookup (whole table, no filter only). #notopc = old way */
const topSig = () => { let n = 0, x = 0; for (const sh of shards.values()) { n += sh.n; x = (x * 31 + sh.id + 7) | 0; } return shards.size + ':' + n + ':' + x; };
const noFilter = () => { for (const sh of shards.values()) if (rowsOf(sh)) return false; return true; };
function topIdle() { if (!TOPON || topRun || !plan || !headers) return; if (WKG && !/wktopro/.test(location.hash) && [...shards.values()].some((x) => x.ro)) return;   /* (Dec 17) WebKitGTK: no quiet-time top rows on a reopened file (they slowed the next filter 2x: e-com 132 vs 64 ms); #wktopro = old way */ topRun = (async () => { for (let c = 0; c < plan.length; c++) { const k = plan[c] && plan[c].kind; if (k !== 'number' && k !== 'whole') continue; for (const dir of ['desc', 'asc']) { if (!idle) return; const key = headers[c] + '|' + dir + '|' + topSig(); if (TOPC.has(key)) continue; let n = 0, ready = true; for (const sh of shards.values()) { n += sh.n; if (sh.lz && sh.cols[c] === undefined) ready = false; } if (!ready || n < 1000 || !noFilter() || [...shards.values()].some((x) => x.cold)) continue;   /* packed (cold) shards would unpack every column again: skipped */ const per = new Map(); let ok2 = true; for (const id of [...shards.keys()]) { await topQuiet(); if (!idle || !noFilter()) { ok2 = false; break; } const skip = new Set(shards.keys()); skip.delete(id); const p1 = sortTopNum(headers[c], dir, 1024, skip); if (!p1) { ok2 = false; break; } per.set(id, p1); await new Promise((r) => setTimeout(r, 0)); }   /* one shard at a time (about 32,768 rows), so a step waits at most one small piece */
        if (ok2 && idle && noFilter()) TOPC.set(key, topMerge(per, dir, 1024)); } } })().catch(() => {}).finally(() => { topRun = null; }); }
function topMerge(per, dir, T) {   /* the first T of several shards' first-T lists: same order as sortTopNum (empties last, ties by shard then row) */
  const sg = dir === 'desc' ? -1 : 1, K = [], S = [], R = []; let n = 0; for (const p of per.values()) { n = p.n; for (let i = 0; i < p.K.length; i++) { K.push(p.K[i]); S.push(p.S[i]); R.push(p.R[i]); } }
  const ix = Array.from(K, (_, i) => i).sort((a, b) => { const x = K[a], y = K[b], ex = x !== x, ey = y !== y; if (ex !== ey) return ex ? 1 : -1; if (!ex && x !== y) return sg > 0 ? x - y : y - x; return S[a] - S[b] || R[a] - R[b]; }).slice(0, T);
  return { K: Float64Array.from(ix, (i) => K[i]), S: Int32Array.from(ix, (i) => S[i]), R: Int32Array.from(ix, (i) => R[i]), text: null, top: T, n }; }
const TOPSAFE = new Set(['rows', 'mem', 'sort', 'filter', 'group', 'gjoin', 'gather', 'gatherAll', 'csv', 'csvb', 'pq', 'pqg', 'pqwarm', 'pqe', 'selR', 'packCols']);
function pgCells(part, m) {   /* (Dec 17) the cells of this helper's first m.pg sorted rows, sent with the sorted list (the first page then needs no second ask); a row whose cells are not in memory yet is left out (null) and asked for as before */
  if (!m.pg || !part || !part.S || !headers) return; const k = Math.min(m.pg, part.S.length), ca = m.cols ? m.cols[0] : 0, cb = m.cols ? m.cols[1] : headers.length, out = new Array(k);
  for (let i = 0; i < k; i++) { const sh = shards.get(part.S[i]), r = part.R[i]; if (!sh || sh.cold) { out[i] = null; continue; } let ok = true;   /* a packed (cold) shard unpacks a whole column per cell read here: left to the rows ask */ if (sh.lz) for (let c = ca; c < cb && c < sh.plan.length; c++) if (sh.cols[c] === undefined) { ok = false; break; } if (!ok) { out[i] = null; continue; }
    const row = []; for (let c = 0; c < headers.length; c++) { if (c < ca || c >= cb) row.push(''); else if (c < sh.plan.length) row.push(RbParse.cellText(sh, sh.plan, c, r)); else row.push(derivedText(sh, c, r)); } out[i] = row; }
  part.pg = out; if (out.every((x) => x) && part.n < 1000000 && /fullnow/.test(location.hash)) FULLROWS = true; }   /* big views (taxi 1.5M) keep the short wait: starting the whole sort at once slowed their first page */   /* every first-page row went with the list: no rows ask will come, so the whole sort need not wait for one */
const RAWC = new Map(), RAWON = () => !/norawc/.test(location.hash) && !GIANTO;
function rawPick(v, pos) { const L = pos.length; if (v == null) return null; if (ArrayBuffer.isView(v)) { const o = new v.constructor(L); for (let k = 0; k < L; k++) o[k] = v[pos[k]]; return o; } if (Array.isArray(v)) return pos.map((p) => v[p]);
  if (v.ids && v.labels) { const ids = new v.ids.constructor(L); for (let k = 0; k < L; k++) ids[k] = v.ids[pos[k]]; return Object.assign({}, v, { ids }); }
  if (v.strs) return Object.assign({}, v, { strs: pos.map((p) => v.strs[p]) });
  if (v.bytes && v.start && v.end) { const a = new Int32Array(L), e = new Int32Array(L); for (let k = 0; k < L; k++) { a[k] = v.start[pos[k]]; e[k] = v.end[pos[k]]; } return Object.assign({}, v, { start: a, end: e }); }
  return undefined; }
async function rawPre(stop) { if (!RAWON()) return; for (const sh of [...shards.values()]) { if (stop()) return; if (!sh.lz || RAWC.has(sh.id)) continue; const blk = sh.lz.blk, b = await LZR.columns(blk, { text: 'bytes' }); if (sh.lz && sh.lz.blk === blk) RAWC.set(sh.id, b); await new Promise((r) => setTimeout(r, 0)); } }
async function lzLoad(sh, need) {
  if (/lzfail/.test(location.hash) && !self.__lzf) { self.__lzf = 1; throw PQFB(); }   /* test hook: the safety net (file read again whole) */
  const t0 = performance.now(), rc = RAWC.get(sh.id); let b = null; if (rc && need.every((c) => rc.cols[headers[c]] !== undefined)) { b = { n: rc.n, cols: {} }; for (const c of need) { b.cols[headers[c]] = rc.cols[headers[c]]; delete rc.cols[headers[c]]; } } else b = await LZR.columns(sh.lz.blk, { keys: need.map((c) => headers[c]), text: 'bytes' }); const t1 = performance.now(); LZT.rd += t1 - t0; LZT.n++;
  const r = lfcCols(b, need.map((c) => LZC[c]), need.map((c) => sh.plan[c]));
  need.forEach((c, k) => { sh.cols[c] = r.out[k]; }); sh.pc = null; LZT.cv += performance.now() - t1;
  if (sh.q) { const q = sh.q; sh.q = null; const nq = qview(sh); for (const c of need) { Object.defineProperty(q.cols, c, Object.getOwnPropertyDescriptor(nq.cols, c)); q.kind[c] = nq.kind[c]; } sh.q = q; }
  let all = true; for (let c = 0; c < sh.plan.length; c++) if (sh.cols[c] === undefined) { all = false; break; } if (all) { sh.lz = null; RAWC.delete(sh.id); if (!anyLazy() && LZdrop) { LZdrop(); LZdrop = null; } }
}
async function ensure(ids, cs) {
  const ps = [];
  for (const id of ids) { const sh = shards.get(id); if (!sh || !sh.lz) continue;
    const need = []; for (const c of cs) if (c >= 0 && c < sh.plan.length && sh.cols[c] === undefined && !sh.lz.p[c] && !need.includes(c)) need.push(c);
    if (need.length) { const p = lzLoad(sh, need).finally(() => { for (const c of need) delete sh.lz?.p[c]; }); if (sh.lz) for (const c of need) sh.lz.p[c] = p; }   /* (Dec 17) a load from the raw block cache can finish at once and clear sh.lz: the old line threw there and stopped the background read, so the last column of later blocks was never read and its raw copy stayed (taxi: 50 MB kept for good) */
    for (const c of cs) if (sh.lz && sh.lz.p[c]) ps.push(sh.lz.p[c]); }
  if (ps.length) await Promise.all(ps);
}
let lzEg = null;   /* #lzearly: right after a lazy open, every column is read in the background, one block and one column at a time, stepping aside whenever a step is waiting */
function lzEager() { if (lzEg) return; lzEg = (async () => { const ids = [...shards.keys()]; for (let c = 0; c < plan.length; c++) for (const id of ids) { const sh = shards.get(id); if (!sh || !sh.lz) continue;
  while (busy || opQ.length) await new Promise((r) => setTimeout(r, 1)); await ensure([id], [c]); await new Promise((r) => setTimeout(r, 0)); } })().catch(() => {}).finally(() => { lzEg = null; }); }
let lzBg = null;   /* at a quiet moment the rest of a lazily opened file is read, one shard at a time, stopping as soon as a step is asked for */
let BGQ = false, LASTQ = 0;   /* (Dec 12) set by 'lzbg': the reopened file's blocks are read soon after the last step instead of at the quiet moment 0.3 s later; any step clears it (a sort clicked 0.3 s after a reopen read the first page's rows from ~20 blocks: Chromium e-com 60-75 ms) */
function lzBackground() { if (lzBg || /nolzbg/.test(location.hash) || !anyLazy()) return; lzBg = (async () => { if (BGQ && !/lzbgwhole/.test(location.hash)) { await rawPre(() => !idle && !BGQ); const rk = (c) => { const k = plan[c] && plan[c].kind; return k === 'number' || k === 'whole' ? 0 : k === 'date' || k === 'ts' ? 2 : 1; }, cs = allCols().sort((a, b) => rk(a) - rk(b)); for (const c of cs) for (const sh of [...shards.values()]) { if (!idle && !BGQ) return; if (!sh.lz || sh.cols[c] !== undefined) continue; await ensure([sh.id], [c]); await new Promise((r) => setTimeout(r, 0)); } }   /* (Dec 12) the early read goes one column at a time, number columns first and dates last, so a step waits at most one column of one block */
    for (const sh of [...shards.values()]) { if (!idle && !BGQ) return; if (!sh.lz) continue; await ensure([sh.id], allCols()); if (MEMB < Infinity) await maybeCold(); await new Promise((r) => setTimeout(r, 0)); } })().catch(() => {}).finally(() => { lzBg = null; }); }
async function lzRows(S, Rw, keys) {   /* a page of a lazily read shard: only its rows are read from the file (a sorted page touches up to 60 blocks; reading them whole cost more than the sort) */
  const by = new Map(); for (let i = 0; i < S.length; i++) { const sh = shards.get(S[i]); if (!sh || !sh.lz) continue; let l = by.get(S[i]); if (!l) by.set(S[i], (l = new Set())); l.add(Rw[i]); }
  const few = new Map(), part = !/oldlzrows/.test(location.hash); await Promise.all([...by].map(async ([id, set]) => { const sh0 = shards.get(id), ks = part ? (keys || LZC.map((c) => c.name)).filter((k) => { const c = headers.indexOf(k); return c >= 0 && sh0.cols[c] === undefined; }) : keys; if (part && !ks.length) return;   /* (Dec 12) only the columns not read yet: the rest come from the shard (a sort 0.3 s after a reopen: the early read has the number columns, so only the text is read here) */
    const sh = sh0, pos = [...set].sort((a, b) => a - b), rc = RAWC.get(id); let cols = null;
    if (rc) { const want = new Set(ks || LZC.map((c) => c.name)); cols = {}; for (const col of LZC) { if (!want.has(col.name)) { cols[col.name] = null; continue; } const v = rc.cols[col.name], x = v === undefined ? undefined : rawPick(v, pos); if (x === undefined) { cols = null; break; } cols[col.name] = x; } }   /* the raw block cache has this block: no file read */
    if (!cols) { const objs = await LZR.block(sh.lz.blk, ks ? { rows: pos, keys: ks } : { rows: pos }); cols = {}; for (const col of LZC) cols[col.name] = objs.map((o) => (o[col.name] === undefined ? null : o[col.name])); }   /* keys: only those columns are decoded (the rest come back empty and are not shown) */
    const r = lfcCols({ n: pos.length, cols }, LZC, sh.plan); few.set(id, { sh: { n: pos.length, cols: r.out, plan: sh.plan }, at: new Map(pos.map((p, k) => [p, k])), has: part ? new Set(ks.map((k) => headers.indexOf(k))) : null }); }));
  return few;
}
const anyLazy = () => { for (const sh of shards.values()) if (sh.lz) return true; return false; };
const allCols = () => headers.map((h, c) => c);
/* Block ranges from the file's footer (zone maps, as the current app uses them): a number filter that every value of a not-yet-read block passes, or that none passes, is decided without reading the column (SEC file: the filter step read a whole column only to keep every row). 1 = all rows pass, 0 = none, -1 = read and test. #nozone = old way */
function zoneVerdict(sh, filters) {
  if (/nozone/.test(location.hash) || !sh || !sh.lz || !LZR || !filters.length) return -1; let all = true;
  for (const [c, f] of filters) { if (sh.cols[c] !== undefined || !f || f.kind !== 'num') return -1; const p = sh.plan[c], op = f.op; if (!p || (p.kind !== 'whole' && p.kind !== 'number') || (op !== 'gt' && op !== 'gte' && op !== 'lt' && op !== 'lte') || typeof f.value !== 'number' || f.value !== f.value) return -1;
    const z = LZR.zone(sh.lz.blk, headers[c]); if (!z || !(z.count > 0)) return -1; const s = LZC[c] && LZC[c].decimals ? 10 ** LZC[c].decimals : 1, lo = z.min / s, hi = z.max / s, v = f.value;
    if (op === 'gt' ? hi <= v : op === 'gte' ? hi < v : op === 'lt' ? lo >= v : lo > v) return 0;
    if (!(z.count === sh.n && (op === 'gt' ? lo > v : op === 'gte' ? lo >= v : op === 'lt' ? hi < v : hi <= v))) all = false; }
  return all ? 1 : -1; }
async function ensureFor(m) {   // the columns (and shards) a request reads
  if (!anyLazy()) return; const all = [...shards.keys()], ci = (n) => headers.indexOf(n), fc = (f) => (f || []).map((x) => x[0]);
  if (m.op === 'filter') return ensure(all.filter((id) => zoneVerdict(shards.get(id), m.filters) < 0), fc(m.filters));
  if (m.op === 'group') return ensure(all, [ci(m.key), m.key2 != null ? ci(m.key2) : -1, ...m.aggs.map((a) => (a.col != null ? ci(a.col) : -1)), ...fc(m.filters)]);
  if (m.op === 'derive') return ensure(all, [ci(m.source)]);
  if (m.op === 'sort') return m.dir === 'none' ? undefined : ensure(all, [ci(m.col)]);
  if (m.op === 'gather' || m.op === 'csv' || m.op === 'csvb') return ensure([...new Set(m.S)], allCols());
  if (m.op === 'pqwarm') return;
  if (m.op === 'pq') return ensure(m.groups.map((g) => g.id), allCols());
  if (m.op === 'pqg') return ensure([...new Set(m.S)], allCols());
}
// Query view of a shard: numbers as Float64Array (whole numbers widened lazily), ISO dates as epoch ms, everything else as text {bytes, start, end}. Built once per column on first use.
const isoTs = (p) => p.kind === 'date' && (p.fmt & 15) === 2 && (p.fmt & 32) && !(p.fmt & 4096) && [0, 3, 6].includes((p.fmt >> 8) & 15);
function qmake(sh, c) {   /* the query view's copy of column c (whole numbers as Float64 with NaN, dict and other dates as text), for a cold shard */
  const p = sh.plan[c], x = sh.cols[c], n = sh.n;
  if (p.numText) return numTextF64(sh, c);
  if (p.kind === 'whole') { if (!x.nullBits) return Float64Array.from(x.v); const v = new Float64Array(n); for (let r = 0; r < n; r++) v[r] = (x.nullBits[r >> 3] >> (r & 7)) & 1 ? NaN : x.v[r]; return v; }
  if (p.kind === 'dict') { const st = new Int32Array(n), en = new Int32Array(n), o = x.dict.off; for (let r = 0; r < n; r++) { const k = x.codes[r]; st[r] = o[k]; en[r] = o[k + 1]; } return { bytes: x.dict.bytes, start: st, end: en }; }
  const t = [], st = new Int32Array(n), en = new Int32Array(n); let L = 0; for (let r = 0; r < n; r++) { const s = RbParse.cellText(sh, sh.plan, c, r); t.push(s); st[r] = L; L += s.length; en[r] = L; } return { bytes: new TextEncoder().encode(t.join('')), start: st, end: en };
}
/* Cold shards (tables bigger than memory): over the budget, a parsed shard is packed (lfc-pack, ~80x smaller on taxi) and its parsed columns dropped. A step that reads a column of a cold shard
   unpacks just that column; recently read columns stay up to half the budget, least recently used dropped first. Under the budget nothing changes. #membudget=MB (per helper) forces a budget. */
let coldOn = false, opEp = 0, coldMs = 0, MEMB = Infinity, LRUMAX = Infinity, lruBytes = 0, coldBusy = null; const LRU = new Map();
let GIANTO = false; function setBudget(nOwners, giant) { GIANTO = !/nodirect/.test(location.hash) && (!!giant || /deepdirect/.test(location.hash)); const h = /membudget=(\d+)/.exec(location.hash); const nav = self.navigator || {}; const gb = Math.min(nav.deviceMemory || 8, 8); MEMB = h ? +h[1] * 1048576 : giant ? 300 * 1048576 : (gb * 0.6 * 1073741824) / Math.max(1, nOwners || 1); LRUMAX = MEMB / 4; }   /* giant: worker.js GIANT (WebKitGTK, file over about 2 GB) */
const abytes = (v) => { if (!v) return 0; if (ArrayBuffer.isView(v)) return v.byteLength; let t = 0; if (typeof v === 'object') for (const k in v) { const x = v[k]; if (ArrayBuffer.isView(x)) t += x.byteLength; } return t; };
function lazyCol(obj, c, key, compute, sid) {
  Object.defineProperty(obj, c, { configurable: true, enumerable: true,
    get() { const v = compute(), b = abytes(v); Object.defineProperty(obj, c, { value: v, writable: true, configurable: true, enumerable: true }); LRU.set(key, { b, ep: opEp, sid, c, drop: () => lazyCol(obj, c, key, compute, sid) }); lruBytes += b; trimLRU(key, sid, c); return v; },
    set(v) { Object.defineProperty(obj, c, { value: v, writable: true, configurable: true, enumerable: true }); } });
}
function trimLRU(keep, sid, c) { const tight = lruBytes > LRUMAX; for (const [k, e] of LRU) { if (lruBytes <= LRUMAX) break; if (k === keep) continue; if (e.ep === opEp && !(tight && e.sid !== sid && e.c !== c)) continue; LRU.delete(k); lruBytes -= e.b; e.drop(); } }   /* columns unpacked in this request stay, unless that passes the limit: then only the column and the shard being read now stay */
function shBytes(sh) { if (sh.buf) return sh.buf.byteLength; let t = 0; for (let c = 0; c < sh.plan.length; c++) t += abytes(sh.cols[c]) + (sh.cols[c] && sh.cols[c].v ? 0 : 0); return t; }
/* Compact form of a column (exact): numbers with up to 6 decimals and dates become small whole numbers from a base (1, 2 or 4 bytes a cell); whole numbers and label codes take the
   narrowest width; text keeps its bytes with narrow lengths. Anything else stays as it is. Decoding gives back the very same values. */
const narrow = (lo, hi) => (hi - lo < 256 ? Uint8Array : hi - lo < 65536 ? Uint16Array : hi - lo < 4294967296 ? Uint32Array : null);
function packF64(x) {
  const n = x.length; let nb = null, lo = Infinity, hi = -Infinity;
  for (let r = 0; r < n; r++) { const v = x[r]; if (v !== v) { nb ||= new Uint8Array((n + 7) >> 3); nb[r >> 3] |= 1 << (r & 7); continue; } if (v === 0 && 1 / v < 0) return { raw: x.slice() }; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (lo === Infinity) return { nb, base: 0, S: 1, u: new Uint8Array(n) };
  let d0 = 0; for (let S = 1, r0 = 0; d0 < 6; d0++, S *= 10) { let ok = true; for (let r = 0, k = 0; r < n && k < 256; r++) { const v = x[r]; if (v !== v) continue; k++; if (Math.round(v * S) / S !== v) { ok = false; break; } } if (ok) break; }   /* decimals the first 256 values need: a full check starts there */
  for (let d = d0, S = 10 ** d0; d <= 6; d++, S *= 10) {
    if (Math.abs(lo * S) > 9e15 || Math.abs(hi * S) > 9e15) break; const T = narrow(Math.round(lo * S), Math.round(hi * S)); if (!T) continue;
    let ok = true; for (let r = 0; r < n; r++) { const v = x[r]; if (v !== v) continue; if (Math.round(v * S) / S !== v) { ok = false; break; } } if (!ok) continue;
    const base = Math.round(lo * S), u = new T(n); for (let r = 0; r < n; r++) { const v = x[r]; if (v === v) u[r] = Math.round(v * S) - base; } return { nb, base, S, u };
  }
  return { raw: x.slice() };
}
function unpackF64(z, n) { if (z.raw) return z.raw; const x = new Float64Array(n), u = z.u, b = z.base, S = z.S, nb = z.nb; if (S === 1) { for (let r = 0; r < n; r++) x[r] = b + u[r]; } else for (let r = 0; r < n; r++) x[r] = (b + u[r]) / S; if (nb) for (let r = 0; r < n; r++) if ((nb[r >> 3] >> (r & 7)) & 1) x[r] = NaN; return x; }
function packInt(v) { let lo = Infinity, hi = -Infinity; for (let r = 0; r < v.length; r++) { const a = v[r]; if (a < lo) lo = a; if (a > hi) hi = a; } if (lo === Infinity) lo = hi = 0; const T = narrow(lo, hi); if (!T || T.BYTES_PER_ELEMENT >= v.BYTES_PER_ELEMENT) return { raw: v.slice() }; const u = new T(v.length); for (let r = 0; r < v.length; r++) u[r] = v[r] - lo; return { base: lo, u, C: v.constructor }; }
function unpackInt(z) { if (z.raw) return z.raw; const v = new z.C(z.u.length), u = z.u, b = z.base; for (let r = 0; r < v.length; r++) v[r] = b + u[r]; return v; }
const own = (o) => { for (const k in o) { const v = o[k]; if (ArrayBuffer.isView(v)) o[k] = v.slice(); else if (v && typeof v === 'object' && !Array.isArray(v)) o[k] = own(Object.assign({}, v)); } return o; };   /* kept pieces get their own memory: a view into the shard's parse buffer would keep all of it */
function textZ(x, n) { const st = x.start || x.off.subarray(0, n), en = x.end || x.off.subarray(1); let L = 0, mx = 0; for (let r = 0; r < n; r++) { const l = en[r] - st[r]; L += l; if (l > mx) mx = l; }
  const T = mx < 256 ? Uint8Array : mx < 65536 ? Uint16Array : Uint32Array, len = new T(n), b = new Uint8Array(L); L = 0; for (let r = 0; r < n; r++) { const l = en[r] - st[r]; len[r] = l; b.set(x.bytes.subarray(st[r], en[r]), L); L += l; } return { tb: b, len }; }
const SHEP = !/noshardep/.test((self.location && self.location.hash) || ''); const shardEp = () => { if (SHEP && lruBytes > LRUMAX) opEp++; };   /* loops that finish one shard before the next (filter, add column): columns of shards already done may go, so one column is not unpacked for every shard at once (WebKitGTK 100x) */
let SCR2 = null; function zF64(z, n) {   /* a giant table's compact column as numbers in a reused buffer (add column reads dates this way: no 8-bytes-a-row array per shard left for WebKitGTK to collect) */
  if (!SCR2 || SCR2.length < n) SCR2 = new Float64Array(Math.max(n, 65536)); const x = SCR2.subarray(0, n), u = z.u, b = z.b, S = z.S, nb = z.nb;
  if (S === 0) x.set(u); else if (S === 1) for (let r = 0; r < n; r++) x[r] = b + u[r]; else for (let r = 0; r < n; r++) x[r] = (b + u[r]) / S; if (nb) for (let r = 0; r < n; r++) if ((nb[r >> 3] >> (r & 7)) & 1) x[r] = NaN; return x; }
let SCR = null; const scratchF64 = (n) => { if (!SCR || SCR.length < n) SCR = new Float64Array(n); return SCR.subarray(0, n); };   /* an added number column of a compact shard is packed right away (packF64 copies), so one scratch array serves every shard: no 8-bytes-a-row array left behind per shard (WebKitGTK 100x: memory climbed through add column) */
function coldNew(raw, q, c) {   /* an added column of a compact shard is kept compact too (8 bytes a row otherwise) */
  if (!raw.cold) return; const x = raw.cols[c], z = x.bytes ? textZ(x, raw.n) : packF64(x); raw.cold.z[c] = z; raw.cold.keep[c] = x.bytes ? {} : undefined;
  raw.cold.bytes += abytes(z.u || z.raw) + abytes(z.nb) + abytes(z.tb) + abytes(z.len);
  lazyCol(raw.cols, c, raw.id + ':' + c, () => coldCol(raw, c), raw.id); if (q && q !== raw) Object.defineProperty(q.cols, c, { configurable: true, enumerable: true, get() { return raw.cols[c]; } });
}
async function coldShard(sh) {
  const t0 = performance.now(), z = [], keep = [], n = sh.n; let bytes = 0;
  if (GIANTO && n > 0) return coldDirect(sh, t0);
  for (let c = 0; c < sh.plan.length; c++) { const x = sh.cols[c], p = sh.plan[c];
    if (p.kind === 'number' || p.kind === 'date') z[c] = packF64(x);
    else if (p.kind === 'whole') { z[c] = packInt(x.v); keep[c] = Object.assign({}, x); delete keep[c].v; }
    else if (p.kind === 'dict') { z[c] = packInt(x.codes); keep[c] = Object.assign({}, x); delete keep[c].codes; }
    else { z[c] = textZ(x, n); keep[c] = Object.assign({}, x); for (const f of ['bytes', 'off', 'start', 'end']) delete keep[c][f]; }
    bytes += abytes(z[c].u || z[c].raw) + abytes(z[c].nb) + abytes(z[c].tb) + abytes(z[c].len); }
  for (let c = 0; c < keep.length; c++) if (keep[c]) keep[c] = own(keep[c]);
  coldMs += performance.now() - t0; if (shards.get(sh.id) !== sh) return;   /* parsed again meanwhile */
  sh.cold = { z, keep, bytes }; coldOn = true; sh.buf = null; sh.pc = null; sh.q = null;
  for (let c = 0; c < sh.plan.length; c++) lazyCol(sh.cols, c, sh.id + ':' + c, () => coldCol(sh, c), sh.id);
}
/* Save reads a cold shard's compact column in place, so a Save never unpacks whole columns of the table (30x taxi Chromium: Save's memory rise 2.0 GB -> 0.8 GB).
   Gives { u, b, S, nb, keep }: value = S === 0 ? u[r] : S === 1 ? b + u[r] : (b + u[r]) / S, empty where nb has the bit (the same values coldCol gives).
   null when the shard is hot or that column is unpacked right now (then sh.cols[c] already holds it). */
function coldRef(id, c, kept) { const sh = shards.get(id); if (!sh || !sh.cold) return null; const z0 = sh.cold.z[c]; if (!z0 || z0.tb) return null;
  const KS = kept && sh.cold.deep ? rowsOf(sh) : null; if (!KS) { const d = Object.getOwnPropertyDescriptor(sh.cols, c); if (d && 'value' in d) return null; }
  const p = c < sh.plan.length ? sh.plan[c] : { kind: 'number' }, keep = sh.cold.keep[c] || null; let z = z0;   /* columns added to a compact shard are compact numbers */
  if (!(p.kind === 'number' || p.kind === 'date' || p.kind === 'whole' || p.kind === 'dict')) return null;
  if (KS && z0.dz && KEPTALL) { z = keptDeep(sh, c, KS); z.kept = 1; }   /* Save of a giant table: only the rows it saves (looked up by place among them, save.js keptRowsOf); all columns of the shard unpacked in one go */
  else { if (z0.dz) z = Object.assign({}, z0, { u: deepU(sh, c, true) });   /* giant table: one column of this shard unpacked into a reused buffer */
    if (KS) { z = keptZ(z, KS); z.kept = 1; if (z0.direct) { const q = packF64(z.u); z = q.raw ? { raw: q.raw, kept: 1 } : Object.assign(q, { kept: 1 }); } } }   /* direct squeeze: kept numbers narrowed again (8 bytes a row otherwise; 100x Save peak 7.7 GB) */   /* Save of a giant table: only the rows it saves (looked up by place among them, save.js keptRowsOf) */
  let o;
  if (p.kind === 'number' || p.kind === 'date') o = z.raw ? { u: z.raw, b: 0, S: 0, nb: null, keep } : { u: z.u, b: z.base, S: z.S, nb: z.nb || null, keep };
  else o = { u: z.raw || z.u, b: z.raw ? 0 : z.base, S: 1, nb: (p.kind === 'whole' && keep && keep.nullBits) || null, keep };
  if (KS) { o.kept = 1; if (p.kind === 'whole' && o.nb) o.nb = keptNB(o.nb, KS); }
  return o; }
self.__coldRef = coldRef;
/* Giant tables (WebKitGTK closes a tab above 8 GB): once the compact columns of one helper pass DEEPF of its budget, each compact shard's whole-number arrays are packed again with
   lfc-pack (tier 'save', numberTrial on: 100x taxi set-aside 5.3 GB -> 1.3 GB, peak 7.7 -> 7.0 GB; #deeptier=none, #nodeepnt) and unpacked one column of one shard at a time when a step reads it. Never happens below that size (1x, 10x, 30x unchanged). #nodeep turns it off. */
const NODEEP = /nodeep/.test((self.location && self.location.hash) || ''), DEEPF = +((/deepf=([\d.]+)/.exec((self.location && self.location.hash) || '') || [])[1] || 0.35); let deepMs = 0, DSCR = new Map(); const DEEPNT = !/nodeepnt/.test((self.location && self.location.hash) || ''), DEEPT = (/deeptier=(\w+)/.exec((self.location && self.location.hash) || '') || [])[1] || 'save', DEEPL = +((/deepl=(\d+)/.exec((self.location && self.location.hash) || '') || [])[1] || 1);
async function deepShard(sh) {
  const t0 = performance.now(), cols = Object.create(null), z = sh.cold.z, n = sh.n; let any = false;
  for (let c = 0; c < sh.plan.length; c++) { const q = z[c]; if (q && q.u && !q.tb && !q.dz && n > 0) { cols['c' + c] = q.u; any = true; } }
  if (!any) return; await LfcPack.init(); const piece = await LfcPack.packBlock(cols, Object.assign({ level: DEEPL, blockBytes: 4194304, share: false, numberTrial: DEEPNT }, DEEPT && DEEPT !== 'none' ? { tier: DEEPT } : null));
  if (shards.get(sh.id) !== sh || !sh.cold || sh.cold.z !== z) return;
  let freed = 0; for (const k in cols) { const c = +k.slice(1), q = z[c]; if (q.u !== cols[k]) continue; freed += q.u.byteLength; z[c] = Object.assign({}, q, { u: null, dz: 1, T: q.u.constructor }); }
  sh.cold.deep = piece; sh.cold.bytes += piece.byteLength - freed; deepMs += performance.now() - t0;
}
/* Giant mode: a parsed shard is squeezed straight from its parsed columns (no narrow-number step first; 100x taxi read-in paid about 29 s per helper for that step).
   Numbers and dates go as Float64 (lfc-pack finds the decimals itself), whole numbers and label codes as they are; text stays in the narrow form. A number column holding -0 keeps the narrow form (exact). */
async function coldDirect(sh, t0) {
  const z = [], keep = [], n = sh.n, cols = Object.create(null); let bytes = 0;
  for (let c = 0; c < sh.plan.length; c++) { const x = sh.cols[c], p = sh.plan[c];
    if (p.kind === 'number' || p.kind === 'date') { let nz = false; for (let r = 0; r < n; r++) if (x[r] === 0 && 1 / x[r] < 0) { nz = true; break; }
      if (nz) z[c] = packF64(x); else { cols['c' + c] = x; z[c] = { dz: 1, direct: 1, T: Float64Array, base: 0, S: 0, nb: null }; } }
    else if (p.kind === 'whole' || p.kind === 'dict') { const v = p.kind === 'whole' ? x.v : x.codes; cols['c' + c] = v; z[c] = { dz: 1, T: v.constructor, C: v.constructor, base: 0 }; keep[c] = Object.assign({}, x); delete keep[c][p.kind === 'whole' ? 'v' : 'codes']; }
    else { z[c] = textZ(x, n); keep[c] = Object.assign({}, x); for (const f of ['bytes', 'off', 'start', 'end']) delete keep[c][f]; }
    if (!z[c].dz) bytes += abytes(z[c].u || z[c].raw) + abytes(z[c].nb) + abytes(z[c].tb) + abytes(z[c].len); }
  for (let c = 0; c < keep.length; c++) if (keep[c]) keep[c] = own(keep[c]);
  await LfcPack.init(); const piece = await LfcPack.packBlock(cols, Object.assign({ level: DEEPL, blockBytes: 4194304, share: false, numberTrial: DEEPNT }, DEEPT && DEEPT !== 'none' ? { tier: DEEPT } : null));
  deepMs += performance.now() - t0; if (shards.get(sh.id) !== sh) return;
  sh.cold = { z, keep, bytes: bytes + piece.byteLength, deep: piece }; coldOn = true; sh.buf = null; sh.pc = null; sh.q = null;
  for (let c = 0; c < sh.plan.length; c++) lazyCol(sh.cols, c, sh.id + ':' + c, () => coldCol(sh, c), sh.id);
}
function deepU(sh, c, scratch) {   /* column c of a deep shard as its compact whole numbers (the same values the compact form held) */
  const z = sh.cold.z[c], n = sh.n, T = z.T; let u;
  if (scratch) { const k = T.name, b = DSCR.get(k); u = b && b.length >= n ? b.subarray(0, n) : null; if (!u) { const nb = new T(Math.max(n, 65536)); DSCR.set(k, nb); u = nb.subarray(0, n); } } else u = new T(n);
  const bl = LfcPack.unpackColumns(sh.cold.deep, z.direct ? { keys: ['c' + c], nulls: 'NaN' } : { keys: ['c' + c] }); let o = 0; for (const b of bl) { u.set(b.cols['c' + c], o); o += b.n; }
  return u;
}
function keptZ(z, rows) { const m = rows.length, o = Object.assign({}, z); if (z.raw) { const v = new Float64Array(m), x = z.raw; for (let i = 0; i < m; i++) v[i] = x[rows[i]]; o.raw = v; return o; }
  const u = new z.u.constructor(m), x = z.u; for (let i = 0; i < m; i++) u[i] = x[rows[i]]; o.u = u; if (z.nb) o.nb = keptNB(z.nb, rows); return o; }
const KD = new Map(), KEPTALL = /keptall/.test((self.location && self.location.hash) || '');   /* #keptall: 100x Save 24 s instead of 30 s but peak 8.18 GB instead of 7.6 (one run), so off */   /* Save: a deep shard's kept rows of every packed column, unpacked in one call; each column is handed out once */
function keptDeep(sh, c, rows) { let e = KD.get(sh.id); if (!e || e.deep !== sh.cold.deep || e.rows !== rows) { e = { deep: sh.cold.deep, rows, cols: new Map() }; KD.set(sh.id, e); const z = sh.cold.z, keys = [];
    for (let k = 0; k < z.length; k++) if (z[k] && z[k].dz) keys.push(k);
    const m = rows.length, U = keys.map((k) => new z[k].T(m)); if (m) { const bl = LfcPack.unpackColumns(sh.cold.deep, { keys: keys.map((k) => 'c' + k) }); let off = 0, i = 0;
      for (const b of bl) { const end = off + b.n, A = keys.map((k) => b.cols['c' + k]); const i0 = i; while (i < m && rows[i] < end) i++; for (let j = 0; j < keys.length; j++) { const a = A[j], u = U[j]; for (let q = i0; q < i; q++) u[q] = a[rows[q] - off]; } off = end; } }
    keys.forEach((k, j) => e.cols.set(k, U[j])); }
  const u = e.cols.get(c), q = sh.cold.z[c]; e.cols.delete(c); if (!e.cols.size) KD.delete(sh.id);
  const o = Object.assign({}, q, { u: u || keptZ(Object.assign({}, q, { u: deepU(sh, c, true) }), rows).u }); if (q.nb) o.nb = keptNB(q.nb, rows); return o; }
function keptNB(nb, rows) { const m = rows.length, o = new Uint8Array((m + 7) >> 3); for (let i = 0; i < m; i++) { const r = rows[i]; if ((nb[r >> 3] >> (r & 7)) & 1) o[i >> 3] |= 1 << (i & 7); } return o; }
self.__keptRows = (id) => { const sh = shards.get(id); return sh && sh.cold && sh.cold.deep ? rowsOf(sh) : null; };
function coldCol(sh, c) {
  const p = sh.plan[c] || { kind: sh.kind[c] === 'text' ? 'text' : 'number' }, n = sh.n, keep = sh.cold.keep[c]; let z = sh.cold.z[c]; if (z.direct) return deepU(sh, c, false); if (z.dz) z = Object.assign({}, z, { u: deepU(sh, c, true) });   /* the reused buffer is safe here: every kind below copies it */
  if (p.kind === 'number' || p.kind === 'date') return unpackF64(z, n);
  if (p.kind === 'whole') return Object.assign({}, keep, { v: unpackInt(z) });
  if (p.kind === 'dict') return Object.assign({}, keep, { codes: unpackInt(z) });
  const off = new Int32Array(n + 1); for (let r = 0; r < n; r++) off[r + 1] = off[r] + z.len[r];
  return Object.assign({}, keep, { bytes: z.tb, off, start: off.subarray(0, n), end: off.subarray(1) });
}
function uncold(sh) { for (let c = 0; c < sh.plan.length; c++) { const v = sh.cols[c]; Object.defineProperty(sh.cols, c, { value: v, writable: true, configurable: true, enumerable: true }); const k = sh.id + ':' + c, e = LRU.get(k); if (e) { LRU.delete(k); lruBytes -= e.b; } } sh.cold = null; sh.q = null; }
async function maybeCold() {
  while (coldBusy) await coldBusy; let done; coldBusy = new Promise((r) => { done = r; });
  try { let hot = 0, cold = 0; const hs = []; for (const sh of shards.values()) if (sh.lz) continue; else if (!sh.cold) { hot += shBytes(sh); hs.push(sh); } else cold += sh.cold.bytes;
    for (const sh of hs) { if (hot + cold <= MEMB - LRUMAX) break; cold += sh.cold ? 0 : shBytes(sh) / 3.5; hot -= shBytes(sh); await coldShard(sh); }
    if (!NODEEP && MEMB < Infinity) { let lc = 0; for (const sh of shards.values()) if (sh.cold && !sh.cold.deep) lc += sh.cold.bytes; if (lc > MEMB * DEEPF) for (const sh of [...shards.values()]) if (sh.cold && !sh.cold.deep) await deepShard(sh); } } finally { coldBusy = null; done(); }
}
function numTextF64(sh, c) { const n = sh.n, v = new Float64Array(n); for (let r = 0; r < n; r++) { const s = RbParse.cellText(sh, sh.plan, c, r); v[r] = s === '' ? NaN : +s; } return v; }   /* numText: exact text cells that are plain numbers (12.50 next to 12.5): the query view holds their values, so filter, sort and summaries go by value as in live Workbench; pages and Save keep the text */
function qview(sh) {   // lazy: a column that needs a copy (whole numbers with empties, dict as text, other dates) is built only when something reads it
  if (sh.q && sh.q.cols.length === sh.cols.length) return sh.q;
  const old = sh.q, kind = [], cols = [];
  for (let c = 0; c < sh.cols.length; c++) {
    if (old && c < old.cols.length) { kind.push(old.kind[c]); Object.defineProperty(cols, c, Object.getOwnPropertyDescriptor(old.cols, c)); continue; }
    if (sh.cold && c >= sh.plan.length) { kind.push(sh.kind[c] === 'text' ? 'text' : 'num'); Object.defineProperty(cols, c, { configurable: true, enumerable: true, get() { return sh.cols[c]; } }); continue; }   /* added columns of a compact shard */
    if (sh.cold && c < sh.plan.length) { const p = sh.plan[c]; kind.push(!p || p.kind === 'number' || p.kind === 'whole' || p.numText ? 'num' : isoTs(p) ? 'ts' : 'text'); if (p.kind === 'number' || isoTs(p) || (p.kind === 'text' && !p.numText)) Object.defineProperty(cols, c, { configurable: true, enumerable: true, get() { return sh.cols[c]; } }); else lazyCol(cols, c, 'q' + sh.id + ':' + c, () => qmake(sh, c), sh.id); continue; }   /* a cold shard: nothing is read until a step asks */
    const p = sh.plan[c], x = sh.cols[c], n = sh.n;
    if (!p || p.kind === 'number') { kind.push('num'); cols[c] = x; continue; }   // derived columns are numbers
    if (isoTs(p)) { kind.push('ts'); cols[c] = x; continue; }
    if (p.kind === 'text' && !p.numText) { kind.push('text'); cols[c] = x; continue; }
    let make;
    if (p.numText) { kind.push('num'); make = () => numTextF64(sh, c); }
    else     if (p.kind === 'whole') { kind.push('num'); make = () => { if (!x.nullBits) return Float64Array.from(x.v); const v = new Float64Array(n); for (let r = 0; r < n; r++) v[r] = (x.nullBits[r >> 3] >> (r & 7)) & 1 ? NaN : x.v[r]; return v; }; }
    else if (p.kind === 'dict') { kind.push('text'); make = () => { const st = new Int32Array(n), en = new Int32Array(n), o = x.dict.off; for (let r = 0; r < n; r++) { const k = x.codes[r]; st[r] = o[k]; en[r] = o[k + 1]; } return { bytes: x.dict.bytes, start: st, end: en }; }; }
    else { kind.push('text'); make = () => { const t = [], st = new Int32Array(n), en = new Int32Array(n); let L = 0; for (let r = 0; r < n; r++) { const s = RbParse.cellText(sh, sh.plan, c, r); t.push(s); st[r] = L; L += s.length; en[r] = L; } return { bytes: new TextEncoder().encode(t.join('')), start: st, end: en }; }; }
    Object.defineProperty(cols, c, { configurable: true, enumerable: true, get() { const v = make(); Object.defineProperty(cols, c, { value: v, writable: true, configurable: true, enumerable: true }); return v; } });
  }
  sh.q = { id: sh.id, n: sh.n, kind, cols }; return sh.q;
}
// Direct reads of the reader's own layouts (no query-view copies): dict entries as strings once per column, null bits of whole numbers.
const dictStr = (x) => x._s || (x._s = (() => { const o = x.dict.off, v = { bytes: x.dict.bytes, start: o, end: o.subarray(1) }, a = new Array(o.length - 1); for (let k = 0; k < a.length; k++) a[k] = cellText(v, k); return a; })());
const isNull = (nb, r) => (nb[r >> 3] >> (r & 7)) & 1;
function wholeMask(x, n, f, mask) {   // same results as the Float64 view (empty = NaN); false = not handled here
  const v = x.v, nb = x.nullBits; let op, val;
  if (f.kind === 'num') { op = f.op === 'gt' || f.op === 'gte' || f.op === 'lt' ? f.op : 'lte'; val = f.value; }
  else if ((f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { op = f.op; val = Number(f.value); }
  else return false;
  let keep = null; if (nb && op === 'ne') { keep = []; for (let b = 0; b < nb.length; b++) if (nb[b]) for (let r = b * 8; r < b * 8 + 8 && r < n; r++) if (isNull(nb, r)) keep.push(r, mask[r]); }
  if (op === 'gt') for (let r = 0; r < n; r++) mask[r] &= v[r] > val; else if (op === 'gte') for (let r = 0; r < n; r++) mask[r] &= v[r] >= val; else if (op === 'lt') for (let r = 0; r < n; r++) mask[r] &= v[r] < val; else if (op === 'lte') for (let r = 0; r < n; r++) mask[r] &= v[r] <= val; else if (op === 'eq') for (let r = 0; r < n; r++) mask[r] &= v[r] === val; else for (let r = 0; r < n; r++) mask[r] &= v[r] !== val;
  if (keep) { for (let i = 0; i < keep.length; i += 2) mask[keep[i]] = keep[i + 1]; }
  else if (nb) { for (let b = 0; b < nb.length; b++) if (nb[b]) for (let r = b * 8; r < b * 8 + 8 && r < n; r++) if (isNull(nb, r)) mask[r] = 0; }
  return true;
}
const qshards = { get: (id) => qview(shards.get(id)), keys: () => shards.keys(), values: function* () { for (const sh of shards.values()) yield qview(sh); } };
let tsLen = [], tsUnit = [];   // kept for derived columns only; parsed dates are epoch ms
function quoteParity(b, s, to) { let q = 0, i = 0; for (; i < s; i++) q ^= b[i] === 34 ? 1 : 0; const h = q; for (; i < to; i++) q ^= b[i] === 34 ? 1 : 0; return (h << 1) | q; }
let RDB = null, RDK = 0; const RD_WK = /AppleWebKit/.test((self.navigator || {}).userAgent || '') && !/Chrome|Chromium/.test((self.navigator || {}).userAgent || '');   /* WebKitGTK reads into two reused buffers at every size: a fresh 4 MB buffer per read could set off WebKit memory cleanup that spun one helper for ~250 ms per read (about 1 import in 5-10 usable 3.5 s late; 0 with reuse). It also frees read buffers late: with a big table (30x taxi: usable 21.8 s instead of 46.8 s, read-in memory about 2 GB lower); Chromium reads faster with arrayBuffer() */
   /* two reused read buffers (one being parsed, one being read ahead): no new 4 MB buffer per range, which some browsers free late */
async function readInto(file, b0, end) {
  const n = end - b0; RDB ||= [null, null]; const k = RDK; RDK ^= 1; let ab = RDB[k]; if (!ab || ab.byteLength < n) ab = new ArrayBuffer(Math.max(n, 8519680));
  try { const rd = file.slice(b0, end).stream().getReader({ mode: 'byob' }); let off = 0; while (off < n) { const { done, value } = await rd.read(new Uint8Array(ab, off, n - off)); if (done) { ab = value ? value.buffer : ab; break; } ab = value.buffer; off += value.byteLength; } RDB[k] = ab; return new Uint8Array(ab, 0, off); }
  catch (e) { RDB = false; return new Uint8Array(await file.slice(b0, end).arrayBuffer()); }
}
async function readRange(file, b0, b1, first, q0, q1) {   /* q0, q1: quote state at b0 and b1 when known: cuts go to the first line end outside quotes */   // returns whole lines: from the first line start at/after b0 (b0 itself if first) to the line end at/after b1
  const pad = 65536; const end = Math.min(file.size, b1 + pad);
  const buf = RDB !== false && !/nordreuse/.test(location.hash) && (/rdreuse/.test(location.hash) || RD_WK) ? await readInto(file, b0, end) : new Uint8Array(await file.slice(b0, end).arrayBuffer());
  const lineEnd = (i, q) => { for (; i < buf.length; i++) { const c = buf[i]; if (c === 34) q ^= 1; else if (c === 10 && !q) return i + 1; } return buf.length; };
  if (q0 != null) { const s = first ? 0 : lineEnd(0, q0), e = b1 >= file.size ? buf.length : lineEnd(Math.min(buf.length, b1 - b0), q1); return { buf, s, e, qh: 0, qb: 0 }; }
  let s = 0; if (!first) { while (s < buf.length && buf[s] !== 10) s++; s++; }
  let e = b1 - b0; if (e >= buf.length) e = buf.length; else { while (e < buf.length && buf[e] !== 10) e++; if (e < buf.length) e++; }
  if (b1 >= file.size) e = buf.length;
  const qp = quoteParity(buf, s, Math.min(buf.length, b1 - b0));   /* quote parity: lets the coordinator see a cut that fell inside a quoted cell */
  return { buf, s, e, qh: qp >> 1, qb: qp & 1 };
}
const FMT = { 19: 'YYYY-MM-DD HH:MM:SS', 23: 'YYYY-MM-DD HH:MM:SS.fff', 26: 'YYYY-MM-DD HH:MM:SS.ffffff' };
function colsFor(sh) { const o = Object.create(null); for (let c = 0; c < headers.length; c++) { const k = sh.kind[c], x = sh.cols[c]; o[headers[c]] = k === 'ts' ? { kind: 'ts', unit: tsUnit[c], values: x, fmt: FMT[tsLen[c]] } : x; } return o; }
const SUB = 16384, FSUB = +((/fsub=(\d+)/.exec(location.hash) || [])[1] || 32768);   // FSUB: a Save is waiting, so pack bigger pieces (fewer fixed costs per call, smaller file); #fsub=N to sweep   // pre-pack in 16K-row pieces so a query waits at most one small piece
function colsSlice(sh, r0, r1) {   // packBlock input for rows [r0, r1) of a shard: views, no copies (whole numbers with empty cells and non-ISO dates are made by packCols)
  const all = sh.pc ||= RbParse.packCols(sh, sh.plan, headers.slice(0, sh.plan.length), TSNEG), o = Object.create(null);   /* no prototype: a column named __proto__ is an ordinary column */
  for (const k in all) { const v = all[k]; o[k] = ArrayBuffer.isView(v) ? v.subarray(r0, r1) : v.kind === 'ts' ? Object.assign({}, v, { values: v.values.subarray(r0, r1) }) : v.kind === 'dict' ? Object.assign({}, v, { ids: v.ids.subarray(r0, r1) }) : { bytes: v.bytes, start: v.start.subarray(r0, r1), end: v.end.subarray(r0, r1) }; }
  for (let c = sh.plan.length; c < sh.cols.length; c++) { const x = sh.cols[c]; o[headers[c]] = x.bytes ? { bytes: x.bytes, start: x.start.subarray(r0, r1), end: x.end.subarray(r0, r1) } : x.subarray(r0, r1); }   // derived columns
  return o;
}
let spareW = false; let forced = 0; let svHold = null, svRel = null, warmed = false, idle = false;   // idle: the coordinator saw no request for a while; storing (pre-pack) runs only then   // while a Save runs, pre-packing pauses inside packBlock (lfc-pack _hold) and between pieces (busy)
async function packOne(id) { const g0 = tsGen; try { await packOne0(id); } catch (err) { packed.delete(id); packErr.set(id, String(err && err.message || err)); if (cur === id) cur = -1; const ws = packWait.get(id); if (ws) { packWait.delete(id); ws.forEach((f) => f()); } return; } if (g0 !== tsGen && packed.has(id)) { packed.delete(id); if (!packQ.includes(id)) packQ.push(id); } }   /* packed before the table's date-time kinds were known: packed again */
const FGY = (/Firefox\//.test((self.navigator && self.navigator.userAgent) || '') && !/nofgy/.test(location.hash)) || /fgy/.test(location.hash.replace(/nofgy/g, ''));   /* Firefox (default since Dec 19): background storing pauses between its inner blocks while a step runs (idea from Codex PR 243). Owner devices, tester 2026.12.19.1145: laptop Firefox 163 e-com add column 61 vs 123 ms, steps after import 174 vs 259 (e-com) and 277 vs 315 ms (taxi); desktop Firefox 162 taxi first summary 33 vs 76 ms, e-com level. Cloud showed no gain (the wait does not happen there). #nofgy old way, #fgy on in any browser */
const fgWait = () => new Promise((r) => { const t = () => (busy ? setTimeout(t, 1) : r()); t(); });
async function packOne0(id) { const sh = shards.get(id), out = []; for (let r0 = 0, r1; r0 < sh.n; r0 = r1) { while (busy || (!idle && !forced)) await new Promise((r) => setTimeout(r, 2)); r1 = Math.min(sh.n, r0 + (forced ? FSUB : SUB)); out.push(await LfcPack.packBlock(colsSlice(sh, r0, r1), Object.assign({}, POPTS, forced ? { numberTrial: false } : null, forced && QSTORE ? { tier: 'quick' } : null, { _hold: () => svHold || (FGY && busy ? fgWait() : null) }))); await new Promise((r) => setTimeout(r, 0)); } packed.set(id, out); if (sh.cold) sh.pc = null; if (cur === id) cur = -1; const ws = packWait.get(id);   /* not 'being packed' any more before the waiters run: a second waiter that finds the copy taken queues it again (else it waited for ever: Save right after import, while storing) */ if (ws) { packWait.delete(id); ws.forEach((f) => f()); } }
const QSTORE = !/noquick/.test(self.location.hash) && !/noqstore/.test(self.location.hash);   /* quick Save (default since the owner's tap 12.11; #noquick = old Save tier): a store the user is waiting on (Save right after import) packs with the quick tier */
let POPTS = { level: 3, blockBytes: 2097152, share: false };
function wideBlocks() {   /* wide tables (more than 24 columns): the stored copy (and so a whole-table Save) is written in bigger blocks, so later reads make fewer calls per column (grants 116 columns: 2 MB blocks held ~845 rows, a filter then read 19 blocks one by one); #nobigblk = off, #bigb=N sets the block size in MB */
  const h = (self.location && self.location.hash) || ''; if (/nobigblk/.test(h) || !headers || headers.length <= 24 || POPTS.blockBytes > 2097152) return; const mb = +((/bigb=(\d+)/.exec(h) || [])[1] || 8); POPTS = Object.assign({}, POPTS, { blockBytes: mb * 1048576 }); }
// Tester switch #pwarm=KxN (e.g. 16x128): right after this owner's read-in, K small Save packs of N rows each, yielding between packs,
// so a helper's first real Save pack is not a cold one (Chromium 156, e-commerce: first pack 125 ms vs 37-41 ms warm).
// On the 4-core cloud box it is a whole-job loss (643 -> 726 ms, 12 rounds): it only pays where spare threads exist. Off unless set; the owner's tester run decides.
function spareWarm() { warmSoon(); const pw = /pwarm=(\d+)x(\d+)/.exec(location.hash); if (!pw || warmed) return; warmed = true; self.__WN = +pw[2]; const w0 = performance.now();
  LfcPack.init().then(() => RbSave.warm(qshards, headers, Object.assign({}, POPTS, { numberTrial: false }, !/noquick/.test(location.hash) ? { tier: 'quick' } : {}), +pw[1], (id) => shards.get(id))).catch(() => {}).finally(() => { self.__WN = 0; self.__pwarmMs = Math.round(performance.now() - w0); }); }
// No browser storage for this page (storing returned nothing, e.g. WebKitGTK here): idle pre-packing would keep every shard's packed copy in memory with nothing
// to take it (WebKitGTK 30x taxi, forced budget: 2.9 -> 7.4 GB in 30 s idle). Then only pieces someone waits for (a Save) are packed.
let noStore = false;
function pump() { if (packing || !packQ.length) return; packing = (async () => { await LfcPack.init(); while (packQ.length) { if (noStore) { for (let i = packQ.length - 1; i >= 0; i--) if (!packWait.has(packQ[i])) packQ.splice(i, 1); if (!packQ.length) break; } while (busy || (!NOPRIO && !idle && forced && !packQ.some((i) => fWant.get(i) > 0))) await new Promise((r) => setTimeout(r, 2)); if (!NOPRIO && !idle && forced) { const k = packQ.findIndex((i) => fWant.get(i) > 0); if (k > 0) packQ.unshift(packQ.splice(k, 1)[0]); }   /* while a Save waits, its pieces first; pieces only the store wants wait for idle */
    if (!warmed && idle) { warmed = true; try { await RbSave.warm(qshards, headers, Object.assign({}, POPTS, { numberTrial: false }, /savetier/.test(location.hash) ? { tier: 'save' } : {}), 1, (id) => shards.get(id)); } catch (e) {} continue; }   /* Save's warm-up only at a real idle (or a Save waiting): a step asked for meanwhile never queues behind it */ cur = packQ.shift(); await packOne(cur); cur = -1; } })().finally(() => { packing = null; if (packQ.length) pump(); }); }   /* a piece queued while the loop was ending */
/* Early warm-up, part 2: the Save gather loops of save.js are compiled in this thread too, on a small made-up table parsed by the real reader
   (labels, whole numbers, decimals, empties, two date layouts), so the first real Save does not pay for it. Runs only before any file (headers unset). */
const UA0 = (self.navigator && self.navigator.userAgent) || '', WKG = /AppleWebKit\//.test(UA0) && !/Chrome\/|Chromium\//.test(UA0);
const SAVEFIRST = /savefirst/.test(location.hash) || (WKG && !/practicefirst/.test(location.hash));   /* Dec 10 (part 3): WebKitGTK runs Save's warm-up before the practice (FHIR Save 76-80 vs 67.5-69 ms with the practice first); other browsers practice first (Chromium lost its sort gains otherwise). #savefirst / #practicefirst force one order */
async function saveWarmFake(mod) { if (headers) return; const R = 4096, W = ['RED', 'LAMP', 'CANDLE', 'BAG', 'HEART', 'GLASS'], C = ['United Kingdom', 'France', 'Germany'], z2 = (v) => (v < 10 ? '0' : '') + v; let t = 'Code,Name,Qty,When,Price,Who,Stamp,Land\n';
  for (let i = 0; i < R; i++) { const d = 1 + (i % 28), h = i % 24, mi = i % 60; t += (500000 + (i >> 3)) + ',' + W[i % 6] + ' ' + W[(i * 7) % 6] + ' ' + (i % 300) + ',' + (((i * 13) % 40) - 3) + ',' + (1 + (i % 12)) + '/' + d + '/2011 ' + h + ':' + z2(mi) + ',' + (((i * 37) % 5000) / 100).toFixed(2) + ',' + (i % 5 ? 12000 + (i % 4000) : '') + ',2016-01-' + z2(d) + ' ' + z2(h) + ':' + z2(mi) + ':00,' + C[i % 3] + '\n'; }
  const bytes = new TextEncoder().encode(t), S = RbParse.sample(bytes, true); const PP = /nopwreuse/.test(location.hash) ? RbParse.makeParser(mod) : (P ||= RbParse.makeParser(mod));   /* the practice parse uses the helper's own reader, not a second one: each WebAssembly memory counts against Chromium's 124-per-tab limit. #nopwreuse = old way */ const r = PP.parseRange(bytes.subarray(S.hdrEnd), S.plan, S.delim, S.enc), s = r.shard, n = s.n;
  for (let c = 0; c < s.cols.length; c++) if (r.plan[c].kind === 'text') { const x = s.cols[c]; x.start = x.off.subarray(0, n); x.end = x.off.subarray(1); }
  const sh = { id: 0, r0: 0, n, cols: s.cols, kind: r.plan.map((p) => QKIND[p.kind]), plan: r.plan, meta: r.meta, buf: s.buf, range: null, widened: [], q: null, enc: S.enc, hasHigh: false, bad: 0 }, tmp = new Map([[0, sh]]);
  const qm = { get: (id) => qview(tmp.get(id)), keys: () => tmp.keys(), values: function* () { for (const x of tmp.values()) yield qview(x); } };
  const SWK = +((/swk(\d+)/.exec(location.hash) || [])[1] || (/Firefox\//.test((self.navigator && self.navigator.userAgent) || '') ? 7 : 15)),   /* Firefox: no number-column practice (Dec 10, 6 rounds: it made the taxi number sort 29.5 vs 23.5 ms; without it 23) */
        SWN = +((/swn(\d+)/.exec(location.hash) || [])[1] || 2);   /* 2 passes (Dec 10, WebKitGTK 8 rounds: 4 passes slowed the e-commerce label filter in 2 of 4 runs; 1 pass slowed the SEC filter) */   /* test: which sort warm-ups run (1 text table, 2 Name, 4 Land, 8 Price) */
  if (headers) return; if (!SAVEFIRST) { await practiceSort(); if (headers) return; }   /* practice first again (Dec 10, part 3: with Save's warm-up first the practice was not done when the file came in Chromium; e-commerce sort 49 vs 46.5 ms, the gain gone); #savefirst = Save's warm-up first */
  self.__WN = 2048; try { await RbSave.warm(qm, S.headers, Object.assign({}, POPTS, { numberTrial: false }, !/noquick/.test(location.hash) ? { tier: 'quick' } : {}), 2, (id) => tmp.get(id)); } finally { self.__WN = 0; }
  if (SAVEFIRST) await practiceSort();   /* Dec 10: Save's warm-up first, then the sort and count practice (FHIR Save was 69 vs 59 ms in WebKitGTK with the practice first); #swfirst = old order */
  async function practiceSort() {
  if (!headers && !/nosortwarm/.test(location.hash)) { const H = S.headers, keep = new Int32Array(n >> 3); for (let k = 0; k < keep.length; k++) keep[k] = k * 8;   /* Dec 10: the sort code runs on this made-up table too (page load, before a file is picked; nothing in between user steps):
       the first real sort runs compiled code. Text (mostly distinct), label and number columns, both directions. #nosortwarm = off */
    if (SWK & 1) { let t2 = 'Id,Ref\n'; const hx = (v, n) => (v >>> 0).toString(16).padStart(8, '0').slice(0, n); for (let i = 0; i < 2048; i++) { const a = Math.imul(i + 1, 2654435761), b = Math.imul(i + 7, 40503) ^ (a >>> 7); t2 += i + ',' + hx(a, 8) + '-' + hx(b, 4) + '-' + hx(a ^ b, 4) + '-' + hx(b * 31, 4) + '-' + hx(a * 17, 8) + hx(b, 4) + '\n'; }   /* plus a mostly distinct plain-text column: record ids shaped like the FHIR set's (a file we may tune on), not like any test file */
    const b2 = new TextEncoder().encode(t2), S2 = RbParse.sample(b2, true), r2 = PP.parseRange(b2.subarray(S2.hdrEnd), S2.plan, S2.delim, S2.enc), s2 = r2.shard, n2 = s2.n; for (let c = 0; c < s2.cols.length; c++) if (r2.plan[c].kind === 'text') { const x = s2.cols[c]; x.start = x.off.subarray(0, n2); x.end = x.off.subarray(1); }
    const sh2 = { id: 0, r0: 0, n: n2, cols: s2.cols, kind: r2.plan.map((p) => QKIND[p.kind]), plan: r2.plan, meta: r2.meta, buf: s2.buf, range: null, widened: [], q: null, enc: S2.enc, hasHigh: false, bad: 0 }, keep2 = new Int32Array(n2 >> 2); for (let k = 0; k < keep2.length; k++) keep2[k] = k * 4;
    headers = S2.headers; shards.set(0, sh2); sel.set(0, keep2); try { for (let k = 0; k < SWN; k++) for (const dir of ['asc', 'desc']) { sortPart(S2.headers[1], dir); SORTUQ = null; } if (/(^|[^a-z])cw([^a-z]|$)/.test(location.hash)) for (let k = 0; k < SWN; k++) groupPart(S2.headers[1], [{ fn: 'count' }], []);   /* count by a mostly distinct text column too (Dec 11) */ if (/swlog/.test(location.hash)) console.log('sortwarm text kinds ' + sh2.kind.join('|')); } catch (e) { if (/swlog/.test(location.hash)) console.log('sortwarm text fail ' + e); } finally { headers = null; shards.delete(0); sel.delete(0); SORTUQ = null; } }
    headers = H; shards.set(0, sh); sel.set(0, keep); try { for (let k = 0; k < SWN; k++) for (const c of [1, 7, 4].filter((c) => SWK & (c === 1 ? 2 : c === 7 ? 4 : 8))) for (const dir of ['asc', 'desc']) { sortPart(H[c], dir); SORTUQ = null; }
      const GW = +((/gw(\d+)/.exec(location.hash) || [])[1] || 3); if (!/nogwarm/.test(location.hash)) for (let k = 0; k < SWN; k++) { if (GW & 1) { groupPart(H[1], [{ fn: 'count' }], [], H[7]); groupPart(H[7], [{ fn: 'count' }], [], H[1]); } if (GW & 2) { groupPart(H[7], [{ fn: 'count' }], [], H[2]); groupPart(H[2], [{ fn: 'count' }], [], H[7]); } if (/(^|[^a-z])cw([^a-z]|$)/.test(location.hash)) groupPart(H[0], [{ fn: 'count' }], []); }   /* count by one whole-number column too (Dec 11) */   /* Dec 10: the two-column count code too (label codes, label numbers, row pass), label by label and label by whole number (WebKitGTK 8 rounds: SEC count 40 vs 46.5-47 ms with both, 50 with label by label alone); #nogwarm = off, #gw1 / #gw2 one kind only */
      if (/swlog/.test(location.hash)) console.log('sortwarm ok ' + H.join('|') + ' kinds ' + sh.kind.join('|')); } catch (e) { if (/swlog/.test(location.hash)) console.log('sortwarm fail ' + e); } finally { headers = null; shards.delete(0); sel.delete(0); sh.q = null; SORTUQ = null; LAB.clear(); } }
  }
}
self.onmessage = async (ev) => { if (ev.data && ev.data.t === 'pwarmEarly') { const n = +((/ownwarm=(\d+)/.exec(location.hash) || [])[1] || 4096); const md = ev.data.mod; LfcPack.init().then(() => LfcPack.warmShared(n)).then(() => md && !/noownsave/.test(location.hash) ? saveWarmFake(md) : null).catch(() => {}); return; }
  const m = ev.data; opEp++; if (lruBytes > LRUMAX) trimLRU(null);   /* columns unpacked for one request stay until the next one (no unpacking the same column cell by cell) */
  if (m.t === 'parse' && spareW) { spareW = false; idle = false; }   // the spare's warm-up stops at its next gap
  if (m.t === 'parse' && m.stream) {   // a zipped or gzipped CSV: the coordinator unpacks it and sends each range's whole lines as they arrive ('bytes'), then 'end'
    LAB.clear(); CSVD.clear(); noStore = false; headers = m.headers; plan = m.plan; delim = m.delim.charCodeAt(0); enc = m.enc; DATA0 = m.dataStart; setBudget(m.nOwners, m.giant); if (m.popts) POPTS = m.popts; wideBlocks(); P ||= RbParse.makeParser(m.mod);
    ST = { t0: performance.now(), tp: 0, curPlan: plan, noPrepack: m.noPrepack };
  } else if (m.t === 'parse' && m.lfc && m.lazy) {   // a saved LFCP file, lazily (#lazyopen): every shard holds only its row count and the plan until a step asks for a column (ensure)
    LAB.clear(); CSVD.clear(); noStore = false; headers = m.headers; enc = 'utf-8'; FILE = m.file; setBudget(m.nOwners, m.giant); if (m.popts) POPTS = m.popts; wideBlocks(); warmed = true; const t0 = performance.now(); let tr = 0, tp = 0;
    try {
      await LfcPack.init(); const F = m.file;
      let go; const gate = new Promise((r) => { go = r; });   /* reads wait for the plan: the coordinator's read of block 0 (plan and first page) goes first */
      /* this owner's blocks sit end to end: read once, in pieces of about 1 MB so the first blocks can be decoded while the rest arrive */
      let cache = null; if (m.groups.length > 1 && !/nolzcache/.test(location.hash)) { cache = []; const gs = m.groups.map((x) => x.g).sort((a, b) => a.off - b.off); let a = gs[0].off, e = a;
        const piece = (a, e) => { const p = gate.then(() => F.slice(a, e).arrayBuffer()).then((b) => { const u = new Uint8Array(b); c.u = u; return u; }), c = { a, e, p, u: null }; cache.push(c); };
        for (const g of gs) { if (g.off !== e || e - a >= 1048576) { piece(a, e); a = g.off; } e = g.off + g.len; } piece(a, e); }
      const ft = (o, n) => { for (const [o0, u] of m.foot || []) if (o >= o0 && o + n <= o0 + u.length) return Promise.resolve(u.subarray(o - o0, o - o0 + n)); return null; };
      const rd = (o, n) => { const f = ft(o, n); if (f) return f; if (cache) for (const c of cache) if (o >= c.a && o + n <= c.e) return c.u ? Promise.resolve(c.u.subarray(o - c.a, o - c.a + n)) : c.p.then((u) => u.subarray(o - c.a, o - c.a + n)); return F.slice(o, o + n).arrayBuffer().then((b) => new Uint8Array(b)); }; rd.size = F.size;
      const pre = LZPRE && LZPRE.name === F.name && LZPRE.size === F.size ? LZPRE : null; LZPRE = null; let R = null; if (pre) { pre.box.rd = rd; R = await pre.R.catch(() => null); } if (!R) R = await LfcPack.open(rd); LZR = R; LZC = m.cols; LZdrop = () => { cache = null; };
      const want = lzPlanEarly || await new Promise((r) => { lzPlanRes = r; }); lzPlanEarly = null; go();   /* the plan comes from the coordinator (block 0 and the footer's ranges) */
      plan = want.map((p) => Object.assign({}, p)); const p1 = performance.now();
      for (const { id, g } of m.groups) {   /* every shard, block 0's too, starts empty: the first page reads only its rows (lzRows) */
        const sh = { id, ro: 1, r0: 0, n: g.rows, cols: new Array(want.length), kind: want.map((p) => QKIND[p.kind]), plan: want.map((p) => Object.assign({}, p)), meta: [], buf: null, range: null, widened: [], q: null, enc: 'utf-8', hasHigh: false, pq: true, lz: { blk: g.blk, p: {} } }; shards.set(id, sh);
        self.postMessage({ t: 'meta', id, n: sh.n, plan: sh.plan, meta: sh.meta, enc: 'utf-8' });
      }
      tp += performance.now() - p1;
    } catch (err) { self.postMessage({ t: 'pqerr', message: err && err.pqFallback ? 'pqfallback' : String(err && err.message || err) }); return; }
    labelCounts(); self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp, at0: performance.timeOrigin + t0, at1: performance.timeOrigin + performance.now() }); loadQ().then(() => setTimeout(warmFilter, 0)).catch(() => { qLoad = null; }); if (/lzearly/.test(location.hash)) lzEager();
    if (!/nolzbgq/.test(location.hash) && m.groups.reduce((a, x) => a + x.g.rows, 0) * (m.nOwners || 1) >= +((/lzbgmin=(\d+)/.exec(location.hash) || [])[1] || 100000)) { const Q = +((/lzbgq=(\d+)/.exec(location.hash) || [])[1] || 100), go = () => { if (opQ.length || opRun || !anyLazy()) return; const w = LASTQ + Q - performance.now(); if (w > 1 && !/lzbgnow/.test(location.hash)) return setTimeout(go, w); BGQ = true; lzBackground(); }; setTimeout(go, Q); }   /* waits until no step came for Q ms (steps taken one right after another never meet it) */   /* (Dec 12) files of 100,000+ rows (#lzbgmin=N): the blocks are read 150 ms after this helper's open (#lzbgq=MS) unless a step came first (it stops between columns). Smaller files skip it: Firefox health records (70k rows) sort was 20% slower with it */
    if (!/nogrow/.test(location.hash)) setTimeout(preGrow, 0);   /* a lazy open: room for the first summary is made now, while the first page shows (WebKitGTK spends 10-17 ms on each WebAssembly memory grow) */
  } else if (m.t === 'parse' && m.lfc) {   // a saved LFCP file: each owner reads its blocks (LfcPack.open reads only the footer; R.columns fetches one block) straight into shards
    LAB.clear(); CSVD.clear(); noStore = false; headers = m.headers; plan = m.plan; enc = 'utf-8'; FILE = m.file; setBudget(m.nOwners, m.giant); if (m.popts) POPTS = m.popts; wideBlocks(); const t0 = performance.now(); let tr = 0, tp = 0;
    try {
      await LfcPack.init(); const R = await LfcPack.open(m.file); let next = m.groups.length ? R.columns(m.groups[0].g.blk, { text: 'bytes' }) : null;
      for (let k = 0; k < m.groups.length; k++) {
        const { id } = m.groups[k]; const a0 = performance.now(); const b = await next; tr += performance.now() - a0; if (k + 1 < m.groups.length) next = R.columns(m.groups[k + 1].g.blk, { text: 'bytes' });
        const p0 = performance.now(); const sh = lfcShard(id, b, m.cols); tp += performance.now() - p0;
        self.postMessage({ t: 'meta', id, n: sh.n, plan: sh.plan, meta: sh.meta, enc: 'utf-8' }); if (!m.noPrepack) packQ.push(id); if (MEMB < Infinity) await maybeCold();
      }
    } catch (err) { self.postMessage({ t: 'pqerr', message: err && err.pqFallback ? 'pqfallback' : String(err && err.message || err) }); return; }
    labelCounts(); self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp }); spareWarm(); loadQ().then(() => setTimeout(warmFilter, 0)).catch(() => { qLoad = null; });
  } else if (m.t === 'parse' && m.pq) {   // Parquet: each row group becomes one shard, decoded column by column (rb/pq.js, the current engine's page reader) straight into the shard kinds; no CSV text in between
    LAB.clear(); CSVD.clear(); noStore = false; headers = m.headers; plan = m.plan; enc = 'utf-8'; FILE = m.file; setBudget(m.nOwners, m.giant); if (m.popts) POPTS = m.popts; wideBlocks(); RbPq.init(); const t0 = performance.now(); let tr = 0, tp = 0;
    const span = (g) => { let a = Infinity, b = 0; for (const ch of g.chunks) { a = Math.min(a, ch.start); b = Math.max(b, ch.start + ch.comp); } return [a, b]; };
    const rd = (g) => { const [a, b] = span(g); return m.file.slice(a, b).arrayBuffer().then((x) => ({ a, u: new Uint8Array(x) })); };
    try {
      let next = m.groups.length ? rd(m.groups[0].g) : null;
      for (let k = 0; k < m.groups.length; k++) {
        const { id, g } = m.groups[k]; const a0 = performance.now(); const r = await next; tr += performance.now() - a0; if (k + 1 < m.groups.length) next = rd(m.groups[k + 1].g);
        const p0 = performance.now(); const sh = pqShard(id, g, r, m.cols); tp += performance.now() - p0;
        self.postMessage({ t: 'meta', id, n: sh.n, plan: sh.plan, meta: sh.meta, enc: 'utf-8' }); if (!m.noPrepack) packQ.push(id); if (MEMB < Infinity) await maybeCold();
      }
    } catch (err) { self.postMessage({ t: 'pqerr', message: String(err && err.message || err) }); return; }
    labelCounts(); self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp }); spareWarm(); loadQ().then(() => setTimeout(warmFilter, 0)).catch(() => { qLoad = null; });
  } else if (m.t === 'bytes') {
    RAW.set(m.id, m.bytes); const p = performance.now(); const sh = parseShard(m.id, m.bytes, ST.curPlan, m.range); ST.tp += performance.now() - p; if (sh.widened.length) ST.curPlan = sh.plan;   // the range's bytes are kept until the final plan, for any range parsed again (no Blob copies: those cost ~0.7 s on taxi in Chromium)
    self.postMessage({ t: 'meta', id: m.id, n: sh.n, plan: sh.widened.length ? sh.plan : null, meta: sh.meta, enc: sh.enc, bad: sh.bad || 0, crc: m.crc ? RbUnpack.crc32(m.bytes) : null, len: m.bytes.length });   // zip: this range's CRC-32, combined in order by the coordinator
    if (!ST.noPrepack) packQ.push(m.id);
  } else if (m.t === 'zpiece') {   // a piece of a zip entry: find a block start (pieces after the first), unpack to the first block boundary at/after 'stop' (rb/pinf.c; method of pugz and rapidgzip)
    const t0 = performance.now(), X = (await WebAssembly.instantiate(m.pmod)).exports, fb = Math.floor(m.from / 8), lb = Math.min(m.csz, Math.ceil(Math.min(m.stop, m.csz * 8) / 8) + (4 << 20));
    const comp = new Uint8Array(await m.comp.slice(fb, lb).arrayBuffer()), ip = X.alloc(comp.length + 16); new Uint8Array(X.memory.buffer, ip, comp.length).set(comp);
    let start = 0; if (m.i) { const sc = X.alloc(4 << 20); start = X.find(ip, comp.length, m.from - fb * 8, m.from - fb * 8 + 8 * (4 << 20), sc, 2 << 20); }
    const n16 = m.i ? m.est : 4 << 20, o16 = X.alloc(2 * n16 + 64), cap8 = m.i ? 65536 : m.est, o8 = X.alloc(cap8 + 64);
    const r = start === 0xffffffff ? [0, 0, 0, 0, 99] : new Uint32Array(X.memory.buffer, X.piece(ip, comp.length, start, m.stop >= 0xffffffff ? 0xffffffff : m.stop - fb * 8, o16, n16, o8, cap8), 8).slice();
    const a = r[1] ? r[1] - 32768 : 0, b = r[2] ? r[2] - 32768 : 0;
    ZP = { X, i: m.i, o16, o8, a, b, n: a + b, dataStart: m.dataStart, RANGE: m.RANGE, ms: performance.now() - t0 };
    self.postMessage({ t: 'zdec', i: m.i, start: start + fb * 8, end: r[0] + fb * 8, fin: r[3], err: r[4], n: a + b });
  } else if (m.t === 'zwin') {   // the previous piece's last 32 KiB: resolve this piece's own last 32 KiB first (the next piece waits on it), then the rest; then CRC-32 and line cuts
    const Z = ZP, X = Z.X, n = Z.n, out = X.alloc(n + 16), win = X.alloc(32768);
    if (m.prev) new Uint8Array(X.memory.buffer, win, 32768).set(m.prev);
    if (Z.i === 0) { X.resolve(Z.o16 + 65536, Z.a, win, out); new Uint8Array(X.memory.buffer, out + Z.a, Z.b).set(new Uint8Array(X.memory.buffer, Z.o8 + 32768, Z.b)); }
    else { const t = Math.min(32768, n); X.resolve(Z.o16 + 65536 + 2 * (n - t), t, win, out + n - t); }
    const T = new Uint8Array(X.memory.buffer, out, n); self.postMessage({ t: 'ztail', i: Z.i, tail: T.slice(Math.max(0, n - 32768)) });
    if (Z.i) X.resolve(Z.o16 + 65536, n - Math.min(32768, n), win, out);
    const crc = X.crc32(out, n, 0) >>> 0, txt = new Uint8Array(X.memory.buffer, out, n);
    let s0 = 0; if (Z.i === 0) s0 = Z.dataStart; else if (!m.prev || m.prev[m.prev.length - 1] !== 10) { const j = txt.indexOf(10); s0 = j < 0 ? n : j + 1; }   // bytes before the first line break finish the previous piece's last line
    const cuts = [s0]; for (let s = s0; ;) { const j = s + Z.RANGE < n ? txt.indexOf(10, s + Z.RANGE) : -1; if (j < 0) break; s = j + 1; if (s >= n) break; cuts.push(s); }
    Z.txt = txt; Z.cuts = cuts; Z.T = m.T;
    self.postMessage({ t: 'zcuts', i: Z.i, m: s0 < n ? cuts.length : 0, head: Z.i ? txt.slice(0, s0) : new Uint8Array(0), crc, len: n });
  } else if (m.t === 'zgo') {   // parse this piece's ranges (ids from base); the last one takes the next piece's first partial line
    const Z = ZP, n = Z.n; if (Z.cuts[0] < n) for (let k = 0; k < Z.cuts.length; k++) {
      const s = Z.cuts[k], e = k + 1 < Z.cuts.length ? Z.cuts[k + 1] : n; let bytes = Z.txt.subarray(s, e);
      if (k + 1 === Z.cuts.length && m.next && m.next.length) { const c = new Uint8Array(bytes.length + m.next.length); c.set(bytes); c.set(m.next, bytes.length); bytes = c; }
      const id = m.base + k; RAW.set(id, bytes); const p = performance.now(); const sh = parseShard(id, bytes, ST.curPlan, [Z.T + s, Z.T + e]); ST.tp += performance.now() - p; if (sh.widened.length) ST.curPlan = sh.plan;
      self.postMessage({ t: 'meta', id, n: sh.n, plan: sh.widened.length ? sh.plan : null, meta: sh.meta, enc: sh.enc, bad: sh.bad || 0 });
      if (!ST.noPrepack) packQ.push(id); }
  } else if (m.t === 'end') {
    labelCounts(); self.postMessage({ t: 'parsed', ms: performance.now() - ST.t0, readMs: 0, parseMs: ST.tp, at0: performance.timeOrigin + ST.t0, at1: performance.timeOrigin + performance.now(), born: performance.timeOrigin, boot: BOOTMS }); spareWarm(); loadQ().then(() => setTimeout(warmFilter, 0)).catch(() => { qLoad = null; });
  } else if (m.t === 'parse') {
    LAB.clear(); CSVD.clear(); noStore = false; headers = m.headers; plan = m.plan; delim = m.delim.charCodeAt(0); enc = m.enc; FILE = m.file; DATA0 = m.dataStart; setBudget(m.nOwners, m.giant); if (m.popts) POPTS = m.popts; wideBlocks(); P ||= RbParse.makeParser(m.mod); const t0 = performance.now(); let tr = 0, tp = 0;
    let curPlan = plan;   // a column widened in one range stays widened for this owner's next ranges
    let next = m.ranges.length ? readRange(m.file, m.ranges[0][0], m.ranges[0][1], m.ranges[0][0] === m.dataStart, m.ranges[0][3], m.ranges[0][4]) : null;
    for (let k = 0; k < m.ranges.length; k++) {
      const [b0, b1, id] = m.ranges[k]; const a = performance.now(); const rd = await next; tr += performance.now() - a;
      if (k + 1 < m.ranges.length) next = readRange(m.file, m.ranges[k + 1][0], m.ranges[k + 1][1], m.ranges[k + 1][0] === m.dataStart, m.ranges[k + 1][3], m.ranges[k + 1][4]);
      const p = performance.now(); const sh = parseShard(id, rd.buf.subarray(rd.s, rd.e), curPlan, [b0, b1, m.ranges[k][3], m.ranges[k][4]]); tp += performance.now() - p; if (sh.widened.length) curPlan = sh.plan;
      self.postMessage({ t: 'meta', id, n: sh.n, plan: sh.widened.length ? sh.plan : null, meta: sh.meta, enc: sh.enc, bad: sh.bad || 0, qh: rd.qh, qb: rd.qb, b0 });
      if (!m.noPrepack) packQ.push(id);
      if (MEMB < Infinity) await maybeCold();
    }
    labelCounts(); self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp, at0: performance.timeOrigin + t0, at1: performance.timeOrigin + performance.now(), born: performance.timeOrigin, boot: BOOTMS }); spareWarm(); loadQ().then(() => setTimeout(warmFilter, 0)).catch(() => { qLoad = null; });   // packing starts after the coordinator's final plan (replan)
  } else if (m.t === 'replan') {   // the coordinator's final plan: shards that differ are widened in place or parsed again
    LAB.clear();
    plan = m.plan; enc = m.enc || enc;
    for (const sh of shards.values()) {
      if (sh.enc !== enc && sh.hasHigh) { lcDrop(sh.id); await reparse(sh); packed.delete(sh.id); if (MEMB < Infinity) await maybeCold(); continue; }   // read with the wrong text encoding: parse again
      const diff = []; for (let c = 0; c < plan.length; c++) if (sh.plan[c].kind !== plan[c].kind || (sh.plan[c].fmt | 0) !== (plan[c].fmt | 0)) diff.push(c);
      if (!diff.length) continue;
      lcDrop(sh.id);
      if (sh.cold) uncold(sh);   /* only a shard whose plan changes is unpacked (it is packed again below once over the budget) */
      if (diff.every((c) => (sh.pq && sh.plan[c].kind === 'date' && plan[c].kind === 'date') || RbParse.widenInPlace(sh, sh.plan, c, plan[c]))) { for (const c of diff) { sh.plan[c] = plan[c]; sh.kind[c] = QKIND[plan[c].kind]; } }
      else { await reparse(sh); }
      sh.q = null; packed.delete(sh.id); if (MEMB < Infinity) await maybeCold();
    }
    RAW.clear(); ZP = null; if (MEMB < Infinity) await maybeCold();   // the unpacked pieces (and their WebAssembly memory) go once the final plan is in
    self.postMessage({ t: 'replanned', lcw: lcWill() }); pump(); if (LCLATE && LCEARLY) setTimeout(() => labelCounts(true), 0);   /* Dec 17: the big counts now wait for the coordinator's 'lcgo' (after the first rows); sent here they held the first-rows reply (WebKitGTK import +5-9% same copy); #lcearly = here */
  } else if (m.t === 'numcin') { const c = headers ? headers.indexOf(m.col) : -1; if (c < 0) return;   /* (Dec 18) the coordinator's remembered copy of a number column: used in place of unpacking it from the file */
    for (const [id, f] of m.parts) { const sh = shards.get(id); if (!sh || !sh.lz || sh.cols[c] !== undefined || (sh.lz.p && sh.lz.p[c]) || f.length !== sh.n) continue; const k = sh.plan[c] && sh.plan[c].kind; if (k === 'number') sh.cols[c] = f;
      else if (k === 'whole') { const n = f.length, w = new Int32Array(n); let nb = null; for (let i = 0; i < n; i++) { const x = f[i]; if (x !== x) (nb ||= new Uint8Array((n + 7) >> 3))[i >> 3] |= 1 << (i & 7); else w[i] = x; } sh.cols[c] = { v: w, nullBits: nb }; } else continue;
      sh.pc = null; if (sh.q) { const q = sh.q; sh.q = null; const nq = qview(sh); Object.defineProperty(q.cols, c, Object.getOwnPropertyDescriptor(nq.cols, c)); q.kind[c] = nq.kind[c]; sh.q = q; }
      let all = true; for (let j = 0; j < sh.plan.length; j++) if (sh.cols[j] === undefined) { all = false; break; } if (all) { sh.lz = null; RAWC.delete(sh.id); if (!anyLazy() && LZdrop) { LZdrop(); LZdrop = null; } } }
    return;
  } else if (m.t === 'lzplan') { if (lzPlanRes) { lzPlanRes(m.plan); lzPlanRes = null; } else lzPlanEarly = m.plan;
  } else if (m.t === 'lzpre') {   // a save kept in this tab: its footer is read now, while idle; the open of that file uses it once (its later reads go through the open's own reader)
    const F = m.file, foot = m.foot, box = { rd: null }; const rdp = (o, n) => { if (box.rd) return box.rd(o, n); for (const [o0, u] of foot) if (o >= o0 && o + n <= o0 + u.length) return Promise.resolve(u.subarray(o - o0, o - o0 + n)); return F.slice(o, o + n).arrayBuffer().then((b) => new Uint8Array(b)); }; rdp.size = F.size;
    LZPRE = { name: F.name, size: F.size, box, R: LfcPack.init().then(() => LfcPack.open(rdp)) }; LZPRE.R.catch(() => { LZPRE = null; });
  } else if (m.t === 'warm') { if (RD_WK && !/nocwwarm/.test(location.hash) || /cwwarm/.test(location.hash)) cwWarm(); if (WFILT && !/nowfwarm/.test(location.hash)) wWarm(); if (/rswpre/.test(location.hash) && /AppleWebKit\//.test((self.navigator && self.navigator.userAgent) || '') && !/Chrome\/|Chromium\//.test((self.navigator && self.navigator.userAgent) || '')) setTimeout(rsWarm, 0);   /* (Dec 18, lead 7) WebKitGTK: the WebAssembly sort is warmed here too, at page load, so the warm-up right after import has nothing left to do (it held the first summary 10-20 ms or, moved later, the next step); #norswpre = off */   /* spare helpers warm the filter kernels at page load, before any file, so an import's owners never do it beside a Save (WebKitGTK 2.54.5 taxi Save right after import was 5-7% slower when owners warmed after import) */ loadQ().then(() => setTimeout(warmFilter, 0)).catch(() => { qLoad = null; }); const w0 = performance.now(); warmRead(m.blocks).then(() => { if (plan || HALT || /nospairs/.test(location.hash)) return; spareW = idle = true; return warmPairs().finally(() => { if (spareW) idle = false; spareW = false; }); }).then(   /* a spare also compiles and runs the summary loops now (first summary in WebKitGTK paid 5-19 ms per helper for it) */() => /lzlog/.test(location.hash) && fetch('/post', { method: 'POST', body: JSON.stringify({ warm: Math.round(performance.now() - w0) }) }), (e) => /lzlog/.test(location.hash) && fetch('/post', { method: 'POST', body: JSON.stringify({ warmErr: String(e) }) })).finally(() => self.postMessage({ t: 'spareReady' }));   /* tells the page this spare is done practicing (WebKitGTK makes its spares one at a time) */
  } else if (m.t === 'tsNeg') { TSNEG = new Set(m.cols); tsGen++; packErr.clear(); for (const sh of shards.values()) sh.pc = null; for (const id of [...packed.keys()]) { packed.delete(id); if (!packQ.includes(id)) packQ.push(id); } pump();   /* a date-time column has a value before 1970: pieces already packed are packed again, so every block keeps one kind per column */
  } else if (m.t === 'nostore') { noStore = true; packed.clear();
  } else if (m.t === 'lzbg') { if (!opQ.length && !opRun) { BGQ = true; lzBackground(); }
  } else if (m.t === 'lcgo') { labelCounts(true);
  } else if (m.t === 'ping') { self.postMessage({ t: 'pong' });
  } else if (m.t === 'idle') { if (!m.on && !/nohalt/.test(location.hash)) { HALT = true; spareW = false; } idle = m.on; if (idle) { pump(); warmLabels(); rsWarm(); lzBackground(); topIdle(); if (LCMAX > 256) labelCounts(true);  }
  } else if (m.t === 'svPorts') { RbSave.ownerPorts(m);
  } else if (m.t === 'saveView') {   // Save of a filtered or sorted view (rb/save.js): pre-packing and storing yield to it
    busy++; if (!svHold) svHold = new Promise((r) => { svRel = r; }); await LfcPack.init(); if (anyLazy()) await ensure([...shards.keys()], allCols());
    try { await RbSave.ownerSave(m, qshards, (x, tr) => self.postMessage(x, tr), (id) => shards.get(id)); } catch (err) { self.postMessage({ t: 'svError', message: String(err && err.message || err) }); }
    finally { if (--busy === 0 && svRel) { svRel(); svHold = svRel = null; } }
  } else if (m.t === 'pack') {
    const out = []; const t0 = performance.now(); let err = null;
    if (anyLazy()) await ensure(m.ids, allCols()); const f = m.idleOnly ? 0 : 1; forced += f; try { for (const id of m.ids) { if (f) fWant.set(id, (fWant.get(id) || 0) + 1); try { for (;;) { if (packErr.has(id)) { err = packErr.get(id); break; } if (packed.has(id) && (f || NOPRIO || !(fWant.get(id) > 0))) { out.push(packed.get(id)); packed.delete(id); if (f) { const ws = packWait.get(id); if (ws) { packWait.delete(id); ws.forEach((w) => w()); } } break; } if (!packed.has(id) && !packQ.includes(id) && cur !== id) packQ.push(id); pump(); await new Promise((r) => { let l = packWait.get(id); if (!l) packWait.set(id, (l = [])); l.push(r); }); } } finally { if (f) { const w = fWant.get(id) - 1; if (w) fWant.set(id, w); else fWant.delete(id); } } } } finally { forced -= f; }   /* a piece a waiting user's request (Save) wants goes to that request; the store's idle request leaves it and gets its own copy at idle. Before, whichever came first took it and the Save waited for a second pack (WebKitGTK SEC: 6 of 14 pieces packed twice inside the Save). #noprio = old way */   /* each request claims its own copy: a second request for a piece another one took packs it again */
    if (err) { self.postMessage({ t: 'packed', rid: m.rid, ids: m.ids, blocks: [], err }); return; }
    self.postMessage({ t: 'packed', rid: m.rid, ids: m.ids, blocks: out, ms: performance.now() - t0 }, out.flat().map((x) => x.buffer));
  }
};
// ---- queries on this owner's shards. Results are small partials; rows never leave unless Save asks.
const lat = new TextDecoder('latin1'), utf = new TextDecoder();
const cellText = (x, r) => { const s = x.start[r], e = x.end[r]; if (e - s <= 24) { let ascii = true, o = ''; for (let k = s; k < e; k++) { const c = x.bytes[k]; if (c > 127) { ascii = false; break; } o += String.fromCharCode(c); } if (ascii) return o; } return utf.decode(x.bytes.subarray(s, e)); };
const unitMs = (u) => (u === 's' ? 1000 : u === 'us' ? 0.001 : 1);   // parsed dates are epoch ms (unit undefined)
const SCALE = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9];
const sel = new Map();   // shard id -> Int32Array of kept local rows (current filter), or absent = all rows
let derived = [];   // names of derived columns, appended to headers
function colIdx(name) { const i = headers.indexOf(name); if (i < 0) throw new Error('No column ' + name); return i; }
function cellAt(sh, c, r) { const k = sh.kind[c], x = sh.cols[c]; if (k === 'text') return cellText(x, r); const v = x[r]; if (v !== v) return null; return k === 'ts' ? v * unitMs(tsUnit[c]) : v; }
function testFor(sh, c, f) {   // returns (r) => bool for one shard and column
  const k = sh.kind[c], x = sh.cols[c];
  if (k === 'num' || k === 'ts') {
    const mul = k === 'ts' ? unitMs(tsUnit[c]) : 1;
    if ((f.kind === 'num' && k === 'num') || (f.kind === 'date' && k === 'ts')) { const v = f.value / mul, op = f.op; return op === 'gt' ? (r) => x[r] > v : op === 'gte' ? (r) => x[r] >= v : op === 'lt' ? (r) => x[r] < v : (r) => x[r] <= v; }
    if (k === 'num' && (f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { const v = Number(f.value); return f.op === 'eq' ? (r) => x[r] === v : (r) => x[r] !== v; }
    if (f.op === 'empty') return (r) => x[r] !== x[r]; if (f.op === 'notEmpty') return (r) => x[r] === x[r];
  }
  const M = self.__matches; return (r) => { const v = k === 'text' ? cellText(x, r) : (x[r] === x[r] ? (k === 'ts' ? tsText(x[r], c) : String(x[r])) : null); return M(f, v, 0); };
}
function tsText(v, c) { const P0 = plan[c]; if (P0 && P0.kind === 'date') return RbParse.dateText(v, P0.fmt); const ms = v * unitMs(tsUnit[c]); const d = new Date(Math.floor(ms)); const p = (n, w = 2) => String(n).padStart(w, '0'); let s = d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()); const L = tsLen[c]; if (L === 23) s += '.' + p(Math.round(ms % 1000), 3); else if (L === 26) s += '.' + p(Math.round((v % 1e6 + 1e6) % 1e6), 6); return s; }
const CMASK = !/nocoldmask/.test((self.location && self.location.hash) || '');
function coldMask(z, n, op, v, mask) {   // value = S === 0 ? u[r] : S === 1 ? b + u[r] : (b + u[r]) / S, empty (NaN) where nb has the bit: the same numbers coldCol gives
  const u = z.u, b = z.b, S = z.S, nb = z.nb, val = S === 0 ? (r) => u[r] : S === 1 ? (r) => b + u[r] : (r) => (b + u[r]) / S;
  if (nb && op === 'ne') { for (let r = 0; r < n; r++) mask[r] &= (nb[r >> 3] >> (r & 7)) & 1 ? 1 : val(r) !== v; return; }
  if (op === 'gt') for (let r = 0; r < n; r++) mask[r] &= val(r) > v; else if (op === 'gte') for (let r = 0; r < n; r++) mask[r] &= val(r) >= v; else if (op === 'lt') for (let r = 0; r < n; r++) mask[r] &= val(r) < v;
  else if (op === 'lte') for (let r = 0; r < n; r++) mask[r] &= val(r) <= v; else if (op === 'eq') for (let r = 0; r < n; r++) mask[r] &= val(r) === v; else for (let r = 0; r < n; r++) mask[r] &= val(r) !== v;
  if (nb) for (let r = 0; r < n; r++) if ((nb[r >> 3] >> (r & 7)) & 1) mask[r] = 0;   /* empty cells: NaN fails every test but "not equal" (above) */
}
function maskFor(sh, c, f, mask) {   // mask[r] stays 1 only where the cell passes
  const raw = shards.get(sh.id), rk = raw.kind[c], n = sh.n;
  if (CMASK) { const z = coldRef(sh.id, c); if (z) { const k = rk === 'whole' ? 'num' : sh.kind[c]; let op = null, val = 0;   /* compact shard: compare its stored numbers in place, no unpacked 8-byte-a-row column per shard (WebKitGTK 100x memory climbed through filter) */
    if ((k === 'num' && f.kind === 'num') || (k === 'ts' && f.kind === 'date')) { op = f.op === 'gt' || f.op === 'gte' || f.op === 'lt' ? f.op : 'lte'; val = f.value / (k === 'ts' ? unitMs(tsUnit[c]) : 1); }
    else if (k === 'num' && (f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { op = f.op; val = Number(f.value); }
    if (op) { coldMask(z, n, op, val, mask); return; } } }
  if (rk === 'whole' && wholeMask(raw.cols[c], n, f, mask)) return;
  if (rk === 'dict') { const ds = dictStr(raw.cols[c]), pass = new Uint8Array(ds.length), cd = raw.cols[c].codes, M = self.__matches; for (let k = 0; k < ds.length; k++) pass[k] = M(f, ds[k], 0) ? 1 : 0; for (let r = 0; r < n; r++) mask[r] &= pass[cd[r]]; return; }
  const k = sh.kind[c], x = sh.cols[c];
  if ((k === 'num' && f.kind === 'num') || (k === 'ts' && f.kind === 'date')) { const v = f.value / (k === 'ts' ? unitMs(tsUnit[c]) : 1), op = f.op;
    if (op === 'gt') for (let r = 0; r < n; r++) mask[r] &= x[r] > v; else if (op === 'gte') for (let r = 0; r < n; r++) mask[r] &= x[r] >= v; else if (op === 'lt') for (let r = 0; r < n; r++) mask[r] &= x[r] < v; else for (let r = 0; r < n; r++) mask[r] &= x[r] <= v; return; }
  if (k === 'num' && (f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { const v = Number(f.value); if (f.op === 'eq') for (let r = 0; r < n; r++) mask[r] &= x[r] === v; else for (let r = 0; r < n; r++) mask[r] &= x[r] !== v; return; }
  const t = testFor(sh, c, f); for (let r = 0; r < n; r++) if (mask[r] && !t(r)) mask[r] = 0;
}
let MSK = null; const maskScratch = (n) => { if (!MSK || MSK.length < n) MSK = new Uint8Array(n); const m = MSK.subarray(0, n); m.fill(1); return m; };   /* one mask per helper, not one per shard */
/* the per-shard loops of applyFilter as small one-loop functions: inside the shard loop they were compiled for one loop, thrown away when it ended, and compiled again
   (Chromium 156 taxi: 33 'exit from OSR'd inner loop' restarts in one page). Same rows. */
function iotaRows(n) { const o = new Int32Array(n); for (let r = 0; r < n; r++) o[r] = r; return o; }
function rowsFromMask(mask, n) { let m = 0; for (let r = 0; r < n; r++) m += mask[r]; const out = new Int32Array(m); m = 0; for (let r = 0; r < n; r++) if (mask[r]) out[m++] = r; return out; }
/* WebAssembly filter (12.17; #nowfilt = old way, hidden test switch, no setting): number and whole-number compares and the kept-row list run in rb/filt.c (SIMD, 16 rows a step).
   The mask lives in the module's memory, so text and label tests (plain JavaScript, maskFor) write the same bytes. Same rows as the plain loops (Chromium taxi: helpers spent 4-9 ms on
   row tests and 2-5 ms on the row list, about 3x Arrow JS per row). Build: see rb/filt.c. */
const FILT64S = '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';   // rb/filt.c built for the shared memory: --import-memory --export-memory --global-base=1024 (build line in filt.c)
const FILT64 = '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';
const WFILT = !/nowfilt/.test((self.location && self.location.hash) || '') && typeof WebAssembly === 'object'; let FX = null;
const filtWasm = () => { if (!FX) { try { FX = SHM1 ? shmWrap(new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(FILT64S), (ch) => ch.charCodeAt(0))), { env: { memory: SHM1 } }).exports) : new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(FILT64), (ch) => ch.charCodeAt(0))), {}).exports; } catch (e) { FX = false; } } return FX; };
const WOP = { gt: 0, gte: 1, lt: 2, lte: 3, eq: 4, ne: 5 };
function wCmp(sh, c, f) {   // [kind, column, op, value] when rb/filt.c gives the same answer as maskFor for this test, else null (the same choices, in the same order)
  const raw = shards.get(sh.id), rk = raw.kind[c];
  if (CMASK && coldRef(sh.id, c)) return null;
  if (rk === 'whole') { const x = raw.cols[c]; let op, val; if (f.kind === 'num') { op = f.op === 'gt' || f.op === 'gte' || f.op === 'lt' ? f.op : 'lte'; val = f.value; } else if ((f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { op = f.op; val = Number(f.value); } else op = null;
    if (op) return x.nullBits && op === 'ne' || !(x.v instanceof Int32Array) ? null : [1, x.v, WOP[op], val]; }
  if (rk === 'dict') return null;
  const k = sh.kind[c], x = sh.cols[c]; if (!(x instanceof Float64Array)) return null;
  if ((k === 'num' && f.kind === 'num') || (k === 'ts' && f.kind === 'date')) return [0, x, WOP[f.op === 'gt' || f.op === 'gte' || f.op === 'lt' ? f.op : 'lte'], f.value / (k === 'ts' ? unitMs(tsUnit[c]) : 1)];
  if (k === 'num' && (f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) return [0, x, WOP[f.op], Number(f.value)];
  return null;
}
let wWarmed = false;
function wWarm() {   // the filter kernels run on made-up rows once after an import (WebKitGTK starts WebAssembly in a slow mode: the first real filter paid for it); #nowfwarm = off
  if (wWarmed) return; wWarmed = true; const X = filtWasm(); if (!X) return; const n = 16384, pM = (X.base() + 15) & ~15, pO = pM + n, pX = pO + n * 4, need = pX + n * 8 + 64, have = X.memory.buffer.byteLength; if (need > have) X.memory.grow(Math.ceil((need - have) / 65536));
  const F = new Float64Array(X.memory.buffer, pX, n); for (let r = 0; r < n; r++) F[r] = r & 63; const M = new Uint8Array(X.memory.buffer, pM, n);
  for (let k = 0; k < 4; k++) { M.fill(1); X.maskF64(pX, n, k % 6, 9, pM); X.maskI32(pX, n >> 1, 4, 3, pM); X.rows(pM, n, pO); }
}
function wFilterShard(sh, filters) {   // kept rows of one shard, or null (plain loops then)
  const X = filtWasm(); if (!X) return null; const n = sh.n, W = filters.map(([c, f]) => wCmp(sh, c, f)); if (!W.some((w) => w)) return null;
  const pM = (X.base() + 15) & ~15, pO = (pM + n + 15) & ~15, pX = (pO + n * 4 + 15) & ~15, need = pX + n * 8 + 64; const have = X.memory.buffer.byteLength; if (need > have) X.memory.grow(Math.ceil((need - have) / 65536));
  const buf = X.memory.buffer, mask = new Uint8Array(buf, pM, n); mask.fill(1);
  for (let i = 0; i < filters.length; i++) { const w = W[i]; if (!w) { maskFor(sh, filters[i][0], filters[i][1], mask); continue; }
    if (w[0]) { new Int32Array(buf, pX, n).set(w[1].length === n ? w[1] : w[1].subarray(0, n)); X.maskI32(pX, n, w[2], w[3], pM); } else { new Float64Array(buf, pX, n).set(w[1].length === n ? w[1] : w[1].subarray(0, n)); X.maskF64(pX, n, w[2], w[3], pM); } }
  const k = X.rows(pM, n, pO); return new Int32Array(buf, pO, k).slice();
}
function applyFilter(filters) {   // filters: [[colIndex, parsedFilter]]
  sel.clear(); if (!filters.length) return;
  const lzy = anyLazy(); for (const sh of qshards.values()) { const zv = lzy ? zoneVerdict(shards.get(sh.id), filters) : -1; if (zv >= 0) { sel.set(sh.id, iotaRows(zv ? sh.n : 0)); continue; } shardEp(); let wr = null; if (WFILT) try { wr = wFilterShard(sh, filters); } catch (e) { wr = null; }   /* any failure: the plain loops below */ if (wr) { sel.set(sh.id, wr); continue; } const mask = maskScratch(sh.n); for (const [c, f] of filters) maskFor(sh, c, f, mask); sel.set(sh.id, rowsFromMask(mask, sh.n)); }
}
/* label counts (owner tap Dec 11): the kept rows of one shard for a filter, as the one-loop helpers below make them */
function keptRows(sh, filters) { const mask = maskScratch(sh.n); for (const [c, f] of filters) maskFor(sh, c, f, mask); return rowsFromMask(mask, sh.n); }
/* Right after a helper finishes its part of an import: the shard views and label texts are made now and the filter loops run once on practice rows, so the first text filter is not
   the first run of this code (grants "state = CA" on a fresh import: 9-12 ms, mostly first-run costs; Arrow 1 ms). Nothing is kept from the practice. #nofwarm = off */
let fWarm = false;
/* Label counts: right after a helper's part of an import, each shard's label columns (up to 256 labels) send their labels and how many rows carry each one.
   The coordinator then counts a one-column text filter (state = CA) itself and answers at once; the helpers still make their row lists, in order, before the next step
   (grants fresh import: the filter step was 2 trips to the helpers and back, 8-14 ms; Arrow 1 ms). A shard whose column changes at the final plan sends the column again. #nolabcount = off */
let lcSent = false, lcSent2 = false;
const LCEARLY = /lcearly/.test(location.hash) || ((RD_WK || !/lcwkonly/.test(location.hash)) && !/nolcearly/.test(location.hash));   /* Dec 18: WebKitGTK sends the big counts at replan (see worker.js LCEARLY) */
const LCMAX = /nolcbig/.test(location.hash) || (/Chrome\/|Chromium\//.test((self.navigator || {}).userAgent || '') && !/lcsumall/.test(location.hash)) ? 256 : 16384, LCLATE = !/lcsoon/.test(location.hash), LCBYTES = +((/lcbytes=(\d+)/.exec(location.hash) || [])[1] || 65536);   /* the big counts go after the helper's last import step (replan), so import never waits on them (#lcsoon = right after reading) */   /* Dec 17: label columns with up to 16,384 labels per piece send their counts too (was 256), so a plain count by them needs no helper round trip (#nolcbig = 256) */
function labelCounts(big) { if (big ? lcSent2 : lcSent) return; if (!plan || /nolabcount/.test(location.hash)) return; if (big) lcSent2 = true; else { lcSent = true; if (LCMAX > 256 && !/lcbignow/.test(location.hash) && !LCLATE) setTimeout(() => labelCounts(true), 0); }   /* Dec 17: columns with 257-16,384 labels per piece send theirs in a second message just after reading ends, so the import never waits on them (#lcbignow = one message) */
  const E = []; let nb = 0, no = 0, nc = 0;   /* all in 4 arrays: index (shard, column, where its labels, offsets and counts start, labels), label bytes, offsets, counts */
  for (const sh of shards.values()) { if (sh.lz || sh.cold) continue; for (let c = 0; c < plan.length; c++) { const x = sh.cols[c], L = sh.kind[c] === 'dict' ? x.dict.off.length - 1 : 0;
    if (sh.kind[c] !== 'dict' || L > (big || /lcbignow/.test(location.hash) ? LCMAX : 256) || (big && L <= 256) || !x.cnt || x.cnt.length !== L) continue;   /* only counts the reader made while parsing (no extra pass here) */ if (big && x.dict.off[L] - x.dict.off[0] > LCBYTES) continue;   /* Dec 17: big counts only for short labels (codes, ids): long texts cost import time to copy and send */ E.push(sh, c, x, L); const o = x.dict.off; nb += o[L] - o[0]; no += L + 1; nc += L; } }
  if (!E.length) { if (big) self.postMessage({ t: 'labcount', big: 1, ix: new Int32Array(0), B: null, O: null, C: null, drop: [] }); return; } const ix = new Int32Array(E.length / 4 * 5), B = new Uint8Array(nb), O = new Int32Array(no), C = new Int32Array(nc); let ib = 0, io = 0, ic = 0;
  for (let e = 0, w = 0; e < E.length; e += 4, w += 5) { const sh = E[e], c = E[e + 1], x = E[e + 2], L = E[e + 3], o = x.dict.off, o0 = o[0];
    ix[w] = sh.id; ix[w + 1] = c; ix[w + 2] = io; ix[w + 3] = L; ix[w + 4] = ic;
    B.set(x.dict.bytes.subarray(o0, o[L]), ib); for (let k = 0; k <= L; k++) O[io + k] = ib + o[k] - o0; ib += o[L] - o0; io += L + 1;
    C.set(x.cnt, ic); ic += L; }
  self.postMessage({ t: 'labcount', big: big ? 1 : 0, ix, B, O, C, drop: [] }, [ix.buffer, B.buffer, O.buffer, C.buffer]);
}
function lcWill() { if (LCMAX <= 256 || !plan || /nolabcount|nolcwill/.test(location.hash)) return null; const out = [];   /* Dec 18: which columns of which pieces will come in the big counts, so the coordinator waits only for those (WebKitGTK taxi waited 14-41 ms for counts that never came) */
  for (const sh of shards.values()) { if (sh.lz || sh.cold) continue; for (let c = 0; c < plan.length; c++) { if (sh.kind[c] !== 'dict') continue; const x = sh.cols[c], L = x.dict.off.length - 1; if (L <= 256 || L > LCMAX || !x.cnt || x.cnt.length !== L || x.dict.off[L] - x.dict.off[0] > LCBYTES) continue; out.push(sh.id, c); } }
  return out; }
const lcDrop = (id) => { if (lcSent) self.postMessage({ t: 'labcount', ix: new Int32Array(0), B: null, O: null, C: null, drop: [id] }); };   /* a shard parsed again or widened at the final plan: its counts are dropped (the coordinator then asks the helpers) */
const PWK = RD_WK && !/nopwk/.test(location.hash);   /* Dec 18: in WebKitGTK the helpers that do the first import get only 'pwarmEarly' at page load (never 'warm'), so they ran the filter kernels, the number count and the sort for the first time right after the import, beside the first summary. They practise them here on made-up data, before any file; #nopwk = old way, #nopwkrs = without the sort */
function pwkWarm() { try { if (WFILT && !/nowfwarm/.test(location.hash)) wWarm(); if (!/nocwwarm/.test(location.hash)) cwWarm(); } catch (e) {} if (!/nopwkrs/.test(location.hash)) setTimeout(rsWarm, 0); }
function warmFilter() { if (!/norswarm0/.test(location.hash)) setTimeout(rsWarm, 0);   /* Dec 17 (lead 6): the WebAssembly sort warmed right after import too, not only at the quiet moment (WebKitGTK sort right after import was 39.5 vs 24 ms cold); #norswarm0 = quiet moment only */
  if (fWarm || !plan || !self.__matches || /nofwarm|nowarm/.test(location.hash)) return; fWarm = true;
  const F = { op: 'eq', value: '\u0001' }; let c0 = -1; for (let c = 0; c < plan.length; c++) if (plan[c].kind === 'dict') { c0 = c; break; }
  const steps = []; if (WFILT && !/nowfwarm/.test(location.hash)) steps.push(() => wWarm());
  for (const sh of qshards.values()) steps.push(() => { const raw = shards.get(sh.id); if (!raw || raw.lz) return; if (c0 >= 0 && raw.kind[c0] === 'dict') keptRows(sh, [[c0, F]]); });
  /* Dec 17: one piece per task, so a user step that arrives meanwhile starts at once (WebKitGTK: the whole warm-up was one 13-19 ms block that held the first summary on one helper); #oldfwarm = one block */
  if (/oldfwarm/.test(location.hash)) { for (const s of steps) { if (busy) { fWarm = false; return; } s(); } return; }
  const run = () => { if (busy) { fWarm = false; return; } const s = steps.shift(); if (!s) return; s(); if (steps.length) setTimeout(run, 0); }; run();
}

const rowsOf = (sh) => sel.get(sh.id) || null;
// CSV cells, exactly the file's text, quoted only where needed (same rule as src/export/csv.mjs). Labels are decoded and quoted once per shard; dates once per value.
const csvQ = (v, d) => (v.includes(d) || /["\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v), csvDates = new Map();
function csvCell(sh, c, r, d) {
  if (c >= sh.plan.length) return sh.cols[c].bytes ? csvQ(derivedText(sh, c, r), d) : (sh.cols[c][r] !== sh.cols[c][r] ? '' : String(sh.cols[c][r]));
  const x = sh.cols[c], p = sh.plan[c];
  if (p.kind === 'dict') { if (!x._q || x._qd !== d) { const o = x.dict.off, B = x.dict.bytes, a = new Array(o.length - 1); for (let k = 0; k < a.length; k++) a[k] = csvQ(utf.decode(B.subarray(o[k], o[k + 1])), d); x._q = a; x._qd = d; } return x._q[x.codes[r]]; }
  if (p.kind === 'text') { const s0 = x.off[r], e = x.off[r + 1], B = x.bytes; let o = '', ascii = e - s0 <= 64; if (ascii) for (let k = s0; k < e; k++) { const ch = B[k]; if (ch > 127) { ascii = false; break; } o += String.fromCharCode(ch); } return csvQ(ascii ? o : utf.decode(B.subarray(s0, e)), d); }
  if (p.kind === 'date') { const v = x[r]; if (v !== v) return ''; let mm = csvDates.get(c); if (!mm || mm.size > 200000) csvDates.set(c, (mm = new Map())); const k = v * 8192 + p.fmt; let t = mm.get(k); if (t === undefined) mm.set(k, (t = csvQ(RbParse.dateText(v, p.fmt), d))); return t; }
  return csvQ(RbParse.cellText(sh, sh.plan, c, r), d);
}
// CSV export as bytes (no JS strings for label and text cells, no string joins): the very same bytes as the text path (csvCell) above.
// Lines of rows (S[i], R[i]) in that order into one Uint8Array; lens[i] = byte length of line i including CRLF.
const csvEnc = new TextEncoder();
const CSVD = new Map(); function cacheForCol(c) { let m = CSVD.get(c); if (!m) CSVD.set(c, (m = new Map())); return m; }
// CSV writer state at top level, helpers at top level: no closures made per call (fresh closures on every call threw out
// the optimized code each time: "wrong call target"), no per-shard object literals (field type changes did the same)
let CB = new Uint8Array(65536), CA = 0;
// Number text written by WebAssembly (rb/numtxt.c, built with: clang --target=wasm32 -O2 -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=2162688 -Wl,--max-memory=1073741824).
// The same bytes as cInt/cNum (checked on 3.1M values and the taxi export); taxi sorted-view CSV Chromium 323 vs 337 ms, Firefox 252 vs 290, WebKitGTK level. CB is then a view of its memory from WB. #nownum: JS only
const WNUM = /nownum/.test(location.hash) ? null : SHM1 ? new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob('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'), (ch) => ch.charCodeAt(0))), { env: { memory: SHM1 } }).exports : new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob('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'), (ch) => ch.charCodeAt(0)))).exports, WB = 1048576;   // shared build: rb/numtxt.c --global-base=132096 (text at 1 MB, above SHMTOP)
function cView(need) { const L = WNUM.memory.buffer.byteLength - WB; if (need > L) WNUM.memory.grow(Math.ceil((need - L) / 65536)); CB = new Uint8Array(WNUM.memory.buffer, WB); }
function cRoom(k) { if (CA + k > CB.length) { if (WNUM) { cView(Math.max(CB.length * 2, CA + k + 65536)); return; } const b2 = new Uint8Array(Math.max(CB.length * 2, CA + k + 65536)); b2.set(CB.subarray(0, CA)); CB = b2; } }
function cStr(s) { const L = s.length; cRoom(L * 3); const B = CB; let k = 0; for (; k < L; k++) { const ch = s.charCodeAt(k); if (ch > 127) break; B[CA + k] = ch; } if (k === L) CA += L; else CA += csvEnc.encodeInto(s, B.subarray(CA)).written; }
function cU8(u) { const L = u.length; cRoom(L); const B = CB; let a = CA; for (let k = 0; k < L; k++) B[a++] = u[k]; CA = a; }
function cBytes(src, a, e) { cRoom(e - a); const B = CB; let o = CA; for (let k = a; k < e; k++) B[o++] = src[k]; CA = o; }
function cInt(v) { cRoom(21); const B = CB; if (v < 0) { B[CA++] = 45; v = -v; }
  if (v < 2147483648) { let t = v | 0, k = 1; for (let u = t; u >= 10; u = (u / 10) | 0) k++; let e = CA + k; do { const q = (t / 10) | 0; B[--e] = 48 + t - q * 10; t = q; } while (t > 0); CA += k; return; }   // small values in 32-bit steps
  let k = 1, t = v; while (t >= 10) { k++; t = Math.floor(t / 10); } let e = CA + k; t = v; do { const q = Math.floor(t / 10); B[--e] = 48 + (t - q * 10); t = q; } while (t > 0); CA += k; }
function c2(x) { const B = CB; B[CA] = 48 + ((x / 10) | 0); B[CA + 1] = 48 + (x % 10); CA += 2; }
function cDate(v, f, dc2) {   // the same text as RbParse.dateText: the date part once per day (cached), the time of day written as digits
  const t = f & 15, day = Math.floor(v / 86400000), tod = v - day * 86400000; let u = dc2.get(day);
  if (u === undefined) { if (dc2.size > 50000) dc2.clear(); u = csvEnc.encode(RbParse.dateText(day * 86400000, t === 2 ? 1 : t === 1 ? f : f & ~64)); dc2.set(day, u); }
  cU8(u); if (t === 1) return; cRoom(24); const B = CB; const h = Math.floor(tod / 3600000), mi = Math.floor(tod / 60000) % 60, s = Math.floor(tod / 1000) % 60, ml = tod % 1000;
  if (t === 2) { B[CA++] = (f >> 4) & 1 ? 84 : 32; c2(h); B[CA++] = 58; c2(mi); if ((f >> 5) & 1) { B[CA++] = 58; c2(s); } const fw = (f >> 8) & 15; if (fw) { B[CA++] = 46; const d0 = (ml / 100) | 0, d1 = ((ml / 10) | 0) % 10, d2 = ml % 10; for (let k = 0; k < fw; k++) B[CA++] = 48 + (k === 0 ? d0 : k === 1 ? d1 : k === 2 ? d2 : 0); } if ((f >> 12) & 1) B[CA++] = 90; return; }
  if ((f >> 6) & 1) { B[CA++] = 32; if ((f >> 7) & 1 || h >= 10) c2(h); else B[CA++] = 48 + h; B[CA++] = 58; c2(mi); if ((f >> 8) & 1) { B[CA++] = 58; c2(s); } } }
function cSafe(B, a, e, dc) { for (let k = a; k < e; k++) { const ch = B[k]; if (ch > 127 || ch === dc || ch === 34 || ch === 13 || ch === 10) return false; } return true; }
function cDict(x, r, d, dc) { const cd = x.codes[r], o = x.dict.off, B = x.dict.bytes, a = o[cd], e = o[cd + 1]; if (cSafe(B, a, e, dc)) { cBytes(B, a, e); return; } let u = x._qb[cd]; if (u === undefined) u = x._qb[cd] = csvEnc.encode(csvQ(utf.decode(B.subarray(a, e)), d)); cU8(u); }
function cWhole(x, r) { if (x.nullBits && (x.nullBits[r >> 3] >> (r & 7)) & 1) return; const v = x.v[r]; if (Number.isSafeInteger(v)) { if (WNUM) { cRoom(21); CA = WNUM.wi(v, CA); } else cInt(v); } else cStr(String(v)); }
function cNum(x, r, f) { const v = x[r]; if (v !== v) return; if (WNUM && !(f > 3)) { cRoom(40); const e = f ? WNUM.nf(v, f, CA) : WNUM.n0(v, CA); if (e >= 0) { CA = e; return; } } if (!f) { if (Number.isInteger(v) && Math.abs(v) < 1e15) { cInt(v === 0 ? 0 : v); return; }
    const neg = v < 0, a = neg ? -v : v;   // String(v) for values with up to 3 decimals: the shortest decimal that reads back as v, written from a scaled whole number
    if (a < 1e12) for (let k = 1, p = 10; k <= 3; k++, p *= 10) { const s = Math.round(a * p); if (s / p === a) { const ip = Math.floor(s / p); let q = s - ip * p; if (neg) { cRoom(1); CB[CA++] = 45; } cInt(ip); cRoom(4); const B = CB; B[CA++] = 46;
      if (k === 3) { B[CA++] = 48 + Math.floor(q / 100); q %= 100; B[CA++] = 48 + Math.floor(q / 10); B[CA++] = 48 + (q % 10); } else if (k === 2) { B[CA++] = 48 + Math.floor(q / 10); B[CA++] = 48 + (q % 10); } else B[CA++] = 48 + q; return; } }
    cStr(String(v)); return; }
  if (f <= 3) { const neg = v < 0, a = neg ? -v : v, p = f === 1 ? 10 : f === 2 ? 100 : 1000, y = a * p, fl = Math.floor(y), fr = y - fl;   // toFixed's text from a scaled whole number, unless the value sits near a rounding tie
    if (y < 1e15 && Math.abs(fr - 0.5) > 1e-6 + y * 1e-12) { const s = fr > 0.5 ? fl + 1 : fl, ip = Math.floor(s / p); let q = s - ip * p; if (neg) { cRoom(1); CB[CA++] = 45; } cInt(ip); cRoom(4); const B = CB; B[CA++] = 46;
      if (f === 3) { B[CA++] = 48 + Math.floor(q / 100); q %= 100; B[CA++] = 48 + Math.floor(q / 10); B[CA++] = 48 + (q % 10); } else if (f === 2) { B[CA++] = 48 + Math.floor(q / 10); B[CA++] = 48 + (q % 10); } else B[CA++] = 48 + q; return; } }
  cStr(v.toFixed(f)); }
function csvBytes(S, R, d) {
  const C = headers.length, n = S.length, dc = d.charCodeAt(0), safeD = d === ',' || d === ';' || d === '\t' || d === '|', dateOk = safeD && !/nodatefast/.test(location.hash);
  const SH = [], idx = new Int32Array(n); { const at = new Map(); for (let i = 0; i < n; i++) { let k = at.get(S[i]); if (k === undefined) { k = SH.length; SH.push(shards.get(S[i])); at.set(S[i], k); } idx[i] = k; } }
  const K = SH.length, KD = new Int8Array(K * C), XC = new Array(K * C).fill(null), FM = new Int32Array(K * C), DC = new Array(K * C).fill(null);
  for (let k = 0; k < K; k++) { const sh = SH[k]; for (let c = 0; c < C; c++) { const p = c < sh.plan.length ? sh.plan[c] : null, j = k * C + c; if (!p) { const x = sh.cols[c]; if (safeD && x && !x.bytes && !/noderfast/.test(location.hash) && (x instanceof Float64Array || x instanceof Int32Array)) { KD[j] = 4; XC[j] = x; } continue; }   /* added number columns: the same text as csvCell (String of the value) */
    if (p.kind === 'dict') { const x = sh.cols[c]; if (!x._qb || x._qbd !== d) { x._qb = new Array(x.dict.off.length - 1); x._qbd = d; } KD[j] = 1; XC[j] = x; }
    else if (p.kind === 'text') { KD[j] = 2; XC[j] = sh.cols[c]; }
    else if (safeD && p.kind === 'whole') { KD[j] = 3; XC[j] = sh.cols[c]; }
    else if (safeD && p.kind === 'number') { KD[j] = 4; XC[j] = sh.cols[c]; FM[j] = p.fmt | 0; }
    else if (dateOk && p.kind === 'date') { KD[j] = 5; XC[j] = sh.cols[c]; FM[j] = p.fmt | 0; DC[j] = cacheForCol(c * 65536 + ((p.fmt | 0) & 65535)); } } }
  if (WNUM) cView(Math.max(65536, n * 128)); else CB = new Uint8Array(Math.max(65536, n * 96)); CA = 0; const lens = new Int32Array(n);
  for (let i = 0; i < n; i++) { const r = R[i], k = idx[i], s0 = CA, b = k * C;
    for (let c = 0; c < C; c++) { if (c) { cRoom(1); CB[CA++] = dc; } const j = b + c, kd = KD[j];
      if (kd === 1) cDict(XC[j], r, d, dc);
      else if (kd === 4) cNum(XC[j], r, FM[j]);
      else if (kd === 3) cWhole(XC[j], r);
      else if (kd === 5) { const v = XC[j][r]; if (v === v) cDate(v, FM[j], DC[j]); }
      else if (kd === 2) { const x = XC[j], a = x.off[r], e = x.off[r + 1]; if (cSafe(x.bytes, a, e, dc)) cBytes(x.bytes, a, e); else cStr(csvCell(SH[k], c, r, d)); }
      else cStr(csvCell(SH[k], c, r, d)); }
    cRoom(2); CB[CA++] = 13; CB[CA++] = 10; lens[i] = CA - s0; }
  const bytes = WNUM ? CB.slice(0, CA) : CB.subarray(0, CA); if (!WNUM) CB = new Uint8Array(65536); CA = 0; return { bytes, lens };
}
// ---- Parquet export (rb/pqw.js + pqw.wasm, Parquet export thread): one row group per shard, columns straight from the typed shard columns ----
let pqW = null;
async function pqPart(m) {
  if (!pqW) { if (!self.RbPqw) importScripts('pqw.js'); pqW = pqW || fetch(new URL('pqw.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)).then((mod) => RbPqw.load(mod)); }
  const W = await pqW, codec = m.codec === 0 ? 0 : 1, out = [], tr = [];
  for (const g of m.groups) {
    const sh = shards.get(g.id), R = g.R || null, n = R ? R.length : sh.n, chunks = [];
    for (let c = 0; c < m.types.length; c++) {
      const ty = m.types[c]; let src;
      if (c >= sh.plan.length) { const x = sh.cols[c]; if (x.bytes) { const O = new Int32Array(sh.n + 1); for (let r = 0; r < sh.n; r++) O[r + 1] = O[r] + x.end[r] - x.start[r]; const B = new Uint8Array(O[sh.n]); for (let r = 0; r < sh.n; r++) B.set(x.bytes.subarray(x.start[r], x.end[r]), O[r]); src = { t: 'text', off: O, bytes: B }; } else src = { t: 'f64', v: x }; }
      else { const x = sh.cols[c], k = sh.plan[c].kind;
        if (k === 'dict') src = { t: 'dict', codes: x.codes, off: x.dict.off, bytes: x.dict.bytes };
        else if (k === 'text') src = { t: 'text', off: x.off, bytes: x.bytes };
        else if (k === 'whole') src = { t: 'i32', v: x.v, nb: x.nullBits || null };
        else if (k === 'date') src = { t: ty === 'date' ? 'date' : 'ts', v: x };
        else src = { t: 'f64', v: x }; }
      const want = ty === 'str' ? (src.t === 'dict' || src.t === 'text') : src.t === ty;
      if (!want) throw new Error('Parquet export: column ' + headers[c] + ' has a different kind in shard ' + g.id);
      chunks.push(W.chunk(src, R, n, codec)); }
    for (const ch of chunks) tr.push(ch.bytes.buffer);
    out.push({ id: g.id, rows: n, chunks });
  }
  return { groups: out, tr };
}
// sorted view: this owner's rows of one output batch as typed pieces (positions P in the batch), then the batch's packer owner stitches the pieces and encodes the row group
function pqGather(m) {
  const n = m.S.length, Sx = m.S, Rx = m.R; let mxId = 0, mxR = 0; for (let i = 0; i < n; i++) { if (Sx[i] > mxId) mxId = Sx[i]; if (Rx[i] > mxR) mxR = Rx[i]; }
  // rows read in (shard, row) order so every column is read forward (the sorted view jumps all over the table, and each jump is a cache miss); results land at their own batch positions.
  // PS[k] = position in the batch of the k-th row in (shard, row) order, RS[k] its row in the shard, segments = runs of one shard
  const PS = new Int32Array(n), RS = new Int32Array(n), segK = [0], segId = [];
  if (mxId < 64 && mxR < 67108864 && n < 1048576) { const K = new Float64Array(n); for (let i = 0; i < n; i++) K[i] = (Sx[i] * 67108864 + Rx[i]) * 1048576 + i; K.sort(); let last = -1;
    for (let k = 0; k < n; k++) { const x = K[k], i = x - Math.floor(x / 1048576) * 1048576; PS[k] = i; RS[k] = Rx[i]; if (Sx[i] !== last) { if (k) segK.push(k); segId.push(Sx[i]); last = Sx[i]; } } }
  else { const ix = Array.from({ length: n }, (_, i) => i).sort((p, q) => Sx[p] - Sx[q] || Rx[p] - Rx[q]); let last = -1; for (let k = 0; k < n; k++) { const i = ix[k]; PS[k] = i; RS[k] = Rx[i]; if (Sx[i] !== last) { if (k) segK.push(k); segId.push(Sx[i]); last = Sx[i]; } } }
  segK.push(n); const NS = segId.length, SG = segId.map((id) => shards.get(id));
  const cols = [], tr = [m.P.buffer], tc = []; let tq = performance.now(); const T0 = performance.timeOrigin + tq;
  for (let c = 0; c < m.types.length; c++) { const ty = m.types[c]; let o;
    if (ty === 'i32') { const v = new Int32Array(n); let nb = null;
      for (let g = 0; g < NS; g++) { const x = SG[g].cols[c], V = x.v, q = x.nullBits || null, e = segK[g + 1];
        if (q === null) for (let k = segK[g]; k < e; k++) v[PS[k]] = V[RS[k]];
        else for (let k = segK[g]; k < e; k++) { const r = RS[k]; if ((q[r >> 3] >> (r & 7)) & 1) { const i = PS[k]; (nb ||= new Uint8Array((n + 7) >> 3))[i >> 3] |= 1 << (i & 7); } else v[PS[k]] = V[r]; } }
      o = { v, nb }; tr.push(v.buffer); if (nb) tr.push(nb.buffer); }
    else if (ty === 'str') { const off = new Int32Array(n + 1), KD = [], A1 = [], A2 = [], A3 = [];
      for (let g = 0; g < NS; g++) { const sh = SG[g], x = sh.cols[c], e = segK[g + 1];
        if (c >= sh.plan.length) { if (x.bytes) { KD[g] = 2; A1[g] = x.start; A2[g] = x.end; A3[g] = x.bytes; for (let k = segK[g]; k < e; k++) { const r = RS[k]; off[PS[k] + 1] = x.end[r] - x.start[r]; } } else KD[g] = 3; }
        else if (sh.plan[c].kind === 'dict') { KD[g] = 0; const C = x.codes, d = x.dict.off; A1[g] = C; A2[g] = d; A3[g] = x.dict.bytes; for (let k = segK[g]; k < e; k++) { const cd = C[RS[k]]; off[PS[k] + 1] = d[cd + 1] - d[cd]; } }
        else { KD[g] = 1; const O = x.off; A1[g] = O; A3[g] = x.bytes; for (let k = segK[g]; k < e; k++) { const r = RS[k]; off[PS[k] + 1] = O[r + 1] - O[r]; } } }
      for (let i = 0; i < n; i++) off[i + 1] += off[i]; const tot = off[n], bytes = new Uint8Array(tot);
      for (let g = 0; g < NS; g++) { const kd = KD[g], e = segK[g + 1], B = A3[g]; if (kd === 3) continue;
        for (let k = segK[g]; k < e; k++) { const r = RS[k]; let a, z; if (kd === 1) { a = A1[g][r]; z = A1[g][r + 1]; } else if (kd === 0) { const cd = A1[g][r], d = A2[g]; a = d[cd]; z = d[cd + 1]; } else { a = A1[g][r]; z = A2[g][r]; } let d = off[PS[k]]; while (a < z) bytes[d++] = B[a++]; } }
      o = { off, bytes }; tr.push(off.buffer, bytes.buffer); }
    else { const v = new Float64Array(n); for (let g = 0; g < NS; g++) { const A = SG[g].cols[c], e = segK[g + 1]; for (let k = segK[g]; k < e; k++) v[PS[k]] = A[RS[k]]; } o = { v }; tr.push(v.buffer); }
    cols.push(o); const tn = performance.now(); tc.push(tn - tq); tq = tn; }
  return { P: m.P, cols, tr, tc, T: [T0, performance.timeOrigin + performance.now()] };
}
async function pqWarm() {   // load the writer and run it once on small made-up columns of every kind (code compiled and warm before the first Save)
  if (!pqW) { if (!self.RbPqw) importScripts('pqw.js'); pqW = pqW || fetch(new URL('pqw.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)).then((mod) => RbPqw.load(mod)); }
  const W = await pqW, n = 4096, off = new Int32Array(n + 1), B = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { off[i + 1] = off[i] + 3; B[i * 3] = 97 + (i % 7); B[i * 3 + 1] = 98; B[i * 3 + 2] = 99; }
  const v = new Int32Array(n), f = new Float64Array(n), cd = new Int32Array(n); for (let i = 0; i < n; i++) { v[i] = i % 50; f[i] = i % 17 === 0 ? NaN : i * 0.5; cd[i] = i % 3; }
  const dO = new Int32Array([0, 1, 2, 3]), dB = new Uint8Array([120, 121, 122]);
  for (const src of [{ t: 'text', off, bytes: B }, { t: 'dict', codes: cd, off: dO, bytes: dB }, { t: 'i32', v, nb: null }, { t: 'f64', v: f }, { t: 'ts', v: f }, { t: 'date', v: f }]) for (let k = 0; k < 2; k++) W.chunk(src, null, n, 1);
  return {};
}
async function pqEncode(m) {
  if (!pqW) { if (!self.RbPqw) importScripts('pqw.js'); pqW = pqW || fetch(new URL('pqw.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)).then((mod) => RbPqw.load(mod)); }
  const W = await pqW, nb = m.nb, chunks = [], tr = [], codec = m.codec === 0 ? 0 : 1, tc = [], ta = []; let tq = performance.now(); const T0 = performance.timeOrigin + tq;
  const cs = m.cs || m.types.map((_, c) => c);
  for (const c of cs) { const ty = m.types[c]; let src;
    if (ty === 'i32') { const v = new Int32Array(nb); let bits = null; for (const p of m.pieces) { const x = p.cols[c], P = p.P; for (let j = 0; j < P.length; j++) v[P[j]] = x.v[j]; if (x.nb) { bits ||= new Uint8Array((nb + 7) >> 3); for (let j = 0; j < P.length; j++) if ((x.nb[j >> 3] >> (j & 7)) & 1) bits[P[j] >> 3] |= 1 << (P[j] & 7); } } src = { t: 'i32', v, nb: bits }; }
    else if (ty === 'str') { const len = new Int32Array(nb); for (const p of m.pieces) { const o = p.cols[c].off, P = p.P; for (let j = 0; j < P.length; j++) len[P[j]] = o[j + 1] - o[j]; }
      const off = new Int32Array(nb + 1); for (let i = 0; i < nb; i++) off[i + 1] = off[i] + len[i]; const bytes = new Uint8Array(off[nb]);
      for (const p of m.pieces) { const o = p.cols[c].off, B = p.cols[c].bytes, P = p.P; for (let j = 0; j < P.length; j++) { let d = off[P[j]], a = o[j]; const b = o[j + 1]; while (a < b) bytes[d++] = B[a++]; } }
      src = { t: 'text', off, bytes }; }
    else { const v = new Float64Array(nb); for (const p of m.pieces) { const x = p.cols[c].v, P = p.P; for (let j = 0; j < P.length; j++) v[P[j]] = x[j]; } src = { t: ty, v }; }
    const t1 = performance.now(); ta.push(t1 - tq); const ch = W.chunk(src, null, nb, codec); chunks.push(ch); tr.push(ch.bytes.buffer); tq = performance.now(); tc.push(tq - t1); }
  return { groups: [{ id: m.b, rows: nb, chunks, cs }], tr, tc, ta, T: [T0, performance.timeOrigin + performance.now()] };
}
function pairCounts(i1, i2, n2, m, mask, slot, gk, acc, W) {   // two-key counts in a small function of its own: compiled early, runs about 5x faster than inside groupPart
  for (let r = 0; r < m; r++) { if (mask !== null && mask[r] === 0) continue; const pk = i1[r] * n2 + i2[r]; let gi = slot[pk];
    if (gi < 0) { gi = gk.length; gk.push(pk); slot[pk] = gi; if ((gi + 1) * W > acc.length) { const a2 = new Float64Array(acc.length * 2); a2.set(acc); acc = a2; } }
    acc[gi * W]++; }
  return acc;
}
function keyText(sh, c, r) { const k = sh.kind[c], x = sh.cols[c]; if (k === 'text') return cellText(x, r); const v = x[r]; return v !== v ? '' : k === 'ts' ? tsText(v, c) : String(v); }
// Two label keys (the usual case): every shard's labels are numbered owner-wide first, so all rows count straight into one table: no per-shard groups to merge.
// rb/pairs.c built to WebAssembly (3.1 KB; the coordinator uses its merge): clang --target=wasm32 -O3 -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=pairs -Wl,--export=merge -Wl,--export=agg -Wl,--export=base -Wl,--export=wrange -Wl,--export=wseen -Wl,--strip-all pairs.c -o pairs.wasm
const PAIRS64 = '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';
const PAIRS64S = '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';   // rb/pairs.c built for the shared memory (--global-base=66560)
let PX = null; const pairsWasm = () => PX ||= (SHM1 ? shmWrap(new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(PAIRS64S), (c) => c.charCodeAt(0))), { env: { memory: SHM1 } }).exports) : new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(PAIRS64), (c) => c.charCodeAt(0))), {}).exports);
// Owner-wide label numbers per label column, made once (at the first idle, or by the first summary that needs them) and kept until the next import or plan change:
// a two-key summary then maps no label text (e-commerce: 2-10 ms per owner on every first summary of a column). Memory: one string per distinct label of the owner.
const LAB = new Map();
function labelsFor(c) { let L = LAB.get(c); if (!L) LAB.set(c, (L = { P: new Map(), names: [], maps: new Map() }));
  for (const raw of shards.values()) if (raw.kind[c] === 'dict' && raw.cols[c] && !L.maps.has(raw.id)) { const P = L.P, names = L.names; L.maps.set(raw.id, Int32Array.from(dictStr(raw.cols[c]), (t) => { let v = P.get(t); if (v === undefined) { v = names.length; names.push(t); P.set(t, v); } return v; })); }
  return L; }
let labWarm = null;
// WebKitGTK starts WebAssembly in a slow interpreter and moves a loop to compiled code only after it has run a while: run the summary loops (rb/pairs.c pairs and agg,
// every code width, with and without a row mask) on small made-up rows once at idle, in short pieces, so the user's first two-key summary runs compiled.
// Nothing here is kept: the real pass clears what it uses, and it runs whole between two pieces.
/* #pwnow (test, Dec 10; OFF: it slowed other steps, taxi WebKitGTK whole job +21%) the summary loops warm right after this owner's parse, between the user's steps (a piece runs only while nothing is asked), not only at idle:
   WebKitGTK ran the first two-key count 5-7x slower than the second (grants 38 vs 6 ms, SEC 68 vs 10 ms, no pause between steps) */
let PWN = false; const warmSoon = () => { if (!/pwnow/.test(location.hash) || !/nopwshare/.test(location.hash) || PWN) return; PWN = true; setTimeout(() => warmPairs().catch(() => {}).then(() => practiceSort()), 0); };
/* #psort (test): a practice sort on 128 rows of each piece, once, right after parse and only while nothing is asked: the sort code is then compiled when the user's first
   sort comes (WebKitGTK grants name sort: first 16 ms in the helper, a repeat 6 ms). The user's filter (sel) is put back as it was; nothing else is kept. */
async function practiceSort() { if (!/psort/.test(location.hash) || !plan || anyLazy()) return; const kinds = ['text', 'dict'];
  for (const kd of kinds) { await new Promise((r) => setTimeout(r, 0)); if (busy || opQ.length) return; const c = plan.findIndex((p) => p.kind === kd); if (c < 0) continue;
    const keep = new Map(sel); try { sel.clear(); for (const sh of shards.values()) { const m = Math.min(128, sh.n), o = new Int32Array(m); for (let r = 0; r < m; r++) o[r] = r; sel.set(sh.id, o); } sortPart(headers[c], 'asc'); SORTUQ = null; } catch (e) {} finally { sel.clear(); for (const [k, v] of keep) sel.set(k, v); } } }
let pairsWarm = false; async function warmPairs() { const X = pairsWasm(); if (pairsWarm || /nowasmwarm/.test(location.hash)) return; pairsWarm = true;
  const m = 4096, hb = (X.base() + 7) & ~7, need = hb + 64 + m * 26 + 4096; if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
  const pSlot = hb, pGk = hb + 16, pCnt = hb + 32, pR = hb + 48, pC = hb + 64, pG = pC + m * 4, pV = (pG + m * 4 + 7) & ~7, pM = pV + m * 8, pN = pM + m, pAcc = (pN + m + 7) & ~7;
  const gap = () => new Promise((r) => setTimeout(r, 0)), clear = () => { const b = X.memory.buffer; new Uint8Array(b, hb, pAcc + 64 - hb).fill(0); new Uint8Array(b, pM, m).fill(1); };
  for (const w of [2, 4]) for (const mk of [0, pM]) { await gap(); if (!idle && !(PWN && !busy && !opQ.length)) { pairsWarm = false; return; } clear(); for (let k = 0; k < 12; k++) { new Int32Array(X.memory.buffer, pSlot, 1)[0] = -1; X.pairs(pC, w, pC, w, pR, pR, 1, m, mk, pSlot, pGk, pCnt, 0, k & 1 ? pG : 0); } }
  if (X.wseen) { await gap(); if (!idle && !(PWN && !busy && !opQ.length)) { pairsWarm = false; return; } clear(); for (let k = 0; k < 24; k++) { X.wrange(pC, m, pSlot); X.wseen(pC, m, 0, pM, 1, pGk); } }   /* whole-number key passes */
  for (const op of [0, 1, 2, 23]) for (const mk of [0, pM]) { await gap(); if (!idle && !(PWN && !busy && !opQ.length)) { pairsWarm = false; return; } clear(); for (let k = 0; k < 12; k++) { X.agg(pG, m, mk, pV, 0, 0, op, pAcc, 1, 0, m); X.agg(pG, m, mk, 0, pC, k & 1 ? pN : 0, op, pAcc, 1, 0, m); } } }
function preGrow0(bytes) { try { const X = pairsWasm(), need = X.base() + bytes; if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536)); } catch (e) {} }
function preGrow() { try { const X = pairsWasm(); let rows = 0; for (const sh of shards.values()) rows = Math.max(rows, sh.n); rows = [...shards.values()].reduce((a, sh) => a + sh.n, 0); const need = X.base() + rows * 64 + (4 << 20); if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536)); } catch (e) {} }
function warmLabels() { if (labWarm || !plan || /nowarm/.test(location.hash)) return; labWarm = (async () => { await warmPairs();   /* compiled now, not on the first summary (WebKitGTK compiles slowly) */ for (let c = 0; c < plan.length; c++) { if (!idle) return; if (plan[c].kind === 'dict') { labelsFor(c); await new Promise((r) => setTimeout(r, 0)); } } })().finally(() => { labWarm = null; }); }
function keyCodes(raw, c) {   // a key column as codes + label texts: labels as they are; whole numbers by value (empty cells = ''), only values present in this shard
  const x = raw.cols[c]; if (raw.kind[c] === 'dict') return { codes: x.codes, get labels() { return dictStr(x); } };
  const v = x.v, nb = x.nullBits, m = raw.n; let lo = 2147483647, hi = -2147483648, nul = false;
  if (!nb && v instanceof Int32Array && !/oldwholekey/.test(location.hash) && !/jswhole/.test(location.hash) && m) {   /* the same two passes in WebAssembly (rb/pairs.c wrange, wseen) */
    const X = pairsWasm(), hb = (X.base() + 7) & ~7, pV = hb + 64; let need = pV + m * 4 + m * 13 + 4096; if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
    new Int32Array(X.memory.buffer, pV, m).set(v); X.wrange(pV, m, hb); const lh = new Int32Array(X.memory.buffer, hb, 2); lo = lh[0]; hi = lh[1]; if (hi - lo >= 1 << 20) return null;
    const R = hi - lo + 1, pS = pV + m * 4, pK = (pS + R + 7) & ~7; need = pK + R * 4 + 64; if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
    new Uint8Array(X.memory.buffer, pS, R).fill(0); const nk = X.wseen(pV, m, lo, pS, R, pK), ks = Int32Array.from(new Int32Array(X.memory.buffer, pK, nk)), labels = new Array(nk); for (let j = 0; j < nk; j++) labels[j] = String(ks[j] + lo);
    return { codes: v, labels, lo, R, ks }; }
  if (!nb && v instanceof Int32Array && !/oldwholekey/.test(location.hash)) {   /* no empty cells (Dec 10): the values are the codes; the label map is read at value - lo (byVal). Two passes instead of three, no
       codes array (SEC count by unit x date: 13-16 ms of 24-27 ms in Firefox was making codes for the date) */
    for (let r = 0; r < m; r++) { const y = v[r]; if (y < lo) lo = y; if (y > hi) hi = y; } if (hi < lo) { lo = 0; hi = -1; } if (hi - lo >= 1 << 20) return null;
    const R = hi - lo + 1, seen = new Uint8Array(R); for (let r = 0; r < m; r++) seen[v[r] - lo] = 1; const labels = [], ks = []; for (let k = 0; k < R; k++) if (seen[k]) { ks.push(k); labels.push(String(k + lo)); }
    return { codes: v, labels, lo, R, ks }; }
  for (let r = 0; r < m; r++) { if (nb && isNull(nb, r)) { nul = true; continue; } const y = v[r]; if (y < lo) lo = y; if (y > hi) hi = y; }
  if (hi < lo) { lo = 0; hi = -1; } if (hi - lo >= 1 << 20) return null;
  const R = hi - lo + 1, at = new Int32Array(R + 1).fill(-1), codes = new Int32Array(m);
  for (let r = 0; r < m; r++) at[nb && isNull(nb, r) ? R : v[r] - lo] = 0;
  const labels = []; for (let k = 0; k <= R; k++) if (at[k] === 0) { at[k] = labels.length; labels.push(k === R ? '' : String(k + lo)); }
  for (let r = 0; r < m; r++) codes[r] = at[nb && isNull(nb, r) ? R : v[r] - lo];
  return { codes, labels };
}
/* Exact decimal totals (sum, avg of a number column with fixed decimals): each value as whole hundredths, thousandths, ... goes to 'scaled' while that stays below 2^51; past that the whole part goes to 'value' with its rounding error kept in 'carry' (two-sum of whole numbers: exact). Slots per total: value, seen, carry, scaled; total = (value + carry) * 10^decimals + scaled (rb/pairs.c op 3 + 10 * decimals). #inexact = old way */
const decP = (p) => (!/inexact/.test(location.hash) && p && p.kind === 'number' && p.fmt > 0 ? 10 ** p.fmt : 0);
function addDec(g, s, x, P) { g[s + 1]++; const y = Math.round(x * P); if (Math.abs(y) < 2 ** 51 && Math.abs(g[s + 3]) < 2 ** 51) { g[s + 3] += y; return; } const ip = Math.trunc(x), a = g[s], t = a + ip; g[s + 2] += Math.abs(a) >= Math.abs(ip) ? (a - t) + ip : (ip - t) + a; g[s] = t; g[s + 3] += Math.round((x - ip) * P); }
function decText(v, P) { const neg = v < 0n, a = neg ? -v : v, Pb = BigInt(P), w = a / Pb, f = String(a % Pb).padStart(String(P).length - 1, '0'); return (neg ? '-' : '') + w + (P > 1 ? '.' + f : ''); }
function exactDec(g, s, P, avg) { const sc = (BigInt(g[s]) + BigInt(g[s + 2])) * BigInt(P) + BigInt(g[s + 3]); if (!avg) return Number(decText(sc, P));   /* avg: rounded at 4 decimals, half up, as the shown text (Math.round(x * 10000) / 10000) */
  const num = sc * 10000n, den = BigInt(g[s + 1]) * BigInt(P), two = 2n * num + den, q = two >= 0n ? two / (2n * den) : -((-two + 2n * den - 1n) / (2n * den)); return Number(decText(q, 10000)); }
function exactText(g, s, P, avg) { const sc = (BigInt(g[s]) + BigInt(g[s + 2])) * BigInt(P) + BigInt(g[s + 3]); let t;   /* the shown text straight from the exact total: a number past 2^53 / 10^4 loses its last decimal on the way through a double */
  if (!avg) t = decText(sc, P); else { const num = sc * 10000n, den = BigInt(g[s + 1]) * BigInt(P), two = 2n * num + den, q = two >= 0n ? two / (2n * den) : -((-two + 2n * den - 1n) / (2n * den)); t = decText(q, 10000); }
  if (t.includes('.')) t = t.replace(/0+$/, '').replace(/\.$/, ''); return t === '-0' ? '0' : t; }
function sum2J(F, o, y) { const a = F[o], t = a + y; F[o + 2] += Math.abs(a) >= Math.abs(y) ? (a - t) + y : (y - t) + a; F[o] = t; }
function mergeDec(F, o, v, b, P) { sum2J(F, o, v[b]); F[o + 2] += v[b + 2]; F[o + 1] += v[b + 1]; const u = F[o + 3] + v[b + 3]; if (Math.abs(u) < 2 ** 52) { F[o + 3] = u; return; } const w = Math.trunc(v[b + 3] / P); sum2J(F, o, w); F[o + 3] += v[b + 3] - w * P; }
const decOp = (P) => 3 + 10 * (String(P).length - 1);   /* rb/pairs.c op code: 3 + 10 * decimals */
function twoKeyLabels(kc, kc2, aggs, filters) {   // kc2 < 0: one label key with sums, averages, lowest or highest
  const A = aggs.length, W = 1 + A * 4, all = [...shards.values()];
  const one = kc2 < 0, okKey = (raw, c) => raw.kind[c] === 'dict' || (!one && raw.kind[c] === 'whole'); if (!all.every((raw) => okKey(raw, kc) && (one || okKey(raw, kc2))) || aggs.some((a) => a.fn === 'rate')) return null;
  const KC = all.map((raw) => [keyCodes(raw, kc), one ? null : keyCodes(raw, kc2)]); if (KC.some((x) => !x[0] || (!one && !x[1]))) return null;   // label codes, or whole numbers as codes (values present in the shard, in order)
  const P1 = new Map(), P2 = new Map(); let n1 = [], n2 = []; const num = (P, names, t) => { let v = P.get(t); if (v === undefined) { v = names.length; names.push(t); P.set(t, v); } return v; };
  const allDict = (c) => all.every((raw) => raw.kind[c] === 'dict'), L1 = allDict(kc) ? labelsFor(kc) : null, L2 = !one && allDict(kc2) ? labelsFor(kc2) : null;
  if (L1) n1 = L1.names; if (L2) n2 = L2.names;
  const byVal = (x, P, names) => { const a = new Int32Array(x.R), ks = x.ks; for (let j = 0; j < ks.length; j++) a[ks[j]] = num(P, names, x.labels[j]); return a; };   /* label number at value - lo */
  const maps = KC.map(([x1, x2], k) => [L1 ? L1.maps.get(all[k].id) : x1.ks ? byVal(x1, P1, n1) : Int32Array.from(x1.labels, (t) => num(P1, n1, t)), one ? new Int32Array(1) : L2 ? L2.maps.get(all[k].id) : x2.ks ? byVal(x2, P2, n2) : Int32Array.from(x2.labels, (t) => num(P2, n2, t))]);
  if (one) n2.push('');
  const N2 = n2.length, cells = n1.length * N2; if (cells > 1 << 22) return null;
  // The row pass runs in WebAssembly (rb/pairs.c): no warm-up, so the first two-key summary is as fast as the next (JavaScript ran this loop 3-5x slower on a first call)
  const X = pairsWasm(), hb = X.base(), G0 = { n: 0 }, rowsAll = all.reduce((a, raw) => a + raw.n, 0), maxG = Math.min(cells, rowsAll) + 1;   // groups, counts and totals all live in WebAssembly memory
  let need = 0; for (let k = 0; k < all.length; k++) need = Math.max(need, (maps[k][0].length + maps[k][1].length) * 4 + all[k].n * (13 + 9 * A) + 64 * (A + 8));
  need += hb + cells * 4 + maxG * (8 + W * 8) + 64; if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
  const buf = X.memory.buffer, pSlot = hb, pGk = pSlot + cells * 4, pCnt = pGk + maxG * 4, pAcc = (pCnt + maxG * 4 + 7) & ~7, pVar = pAcc + maxG * W * 8; new Int32Array(buf, pSlot, cells).fill(-1);
  const acc = new Float64Array(buf, pAcc, maxG * W); acc.fill(0); const ops = aggs.map((a) => (a.fn === 'min' ? 1 : a.fn === 'max' ? 2 : 0)), P10 = aggs.map((a) => (a.fn === 'sum' || a.fn === 'avg' ? decP(all[0].plan[colIdx(a.col)]) : 0)); P10.forEach((p, q) => { if (p) ops[q] = decOp(p); });
  all.forEach((raw, k) => { const m = raw.n; let mask = null; if (filters && filters.length) { const sh = qview(raw); mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); }
    const vals = aggs.map((a) => { if (a.fn === 'count') return null; const c = colIdx(a.col); if (raw.kind[c] === 'whole') return raw.cols[c]; const sh = qview(raw); return sh.kind[c] === 'text' ? null : sh.cols[c]; });
    const needG = vals.some((v) => v), r1 = maps[k][0], r2 = maps[k][1], c1 = KC[k][0].codes, c2 = one ? null : KC[k][1].codes;
    let o = pVar; const put = (a) => { const at = (o + 7) & ~7; new Uint8Array(buf, at, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); o = at + a.byteLength; return at; };
    const q1 = put(r1) - (KC[k][0].lo || 0) * 4, q2 = put(r2) - (one ? 0 : (KC[k][1].lo || 0) * 4), qc1 = put(c1), qc2 = c2 ? put(c2) : 0, qm = mask ? put(mask) : 0, qg = needG ? (o + 7) & ~7 : 0; if (needG) o = qg + m * 4;
    const g0 = G0.n; G0.n = X.pairs(qc1, c1.BYTES_PER_ELEMENT, qc2, c2 ? c2.BYTES_PER_ELEMENT : 0, q1, q2, N2, m, qm, pSlot, pGk, pCnt, G0.n, qg);
    for (let gi = g0; gi < G0.n; gi++) for (let q = 0; q < A; q++) { if (ops[q] === 1) acc[gi * W + 1 + q * 4] = Infinity; else if (ops[q] === 2) acc[gi * W + 1 + q * 4] = -Infinity; }
    if (!needG) return; const mk = o;
    vals.forEach((y, q) => { if (!y) return; o = mk; if (y.v) X.agg(qg, m, qm, 0, put(y.v), y.nullBits ? put(y.nullBits) : 0, ops[q], pAcc, W, 1 + q * 4, rowsAll); else X.agg(qg, m, qm, put(y), 0, 0, ops[q], pAcc, W, 1 + q * 4, rowsAll); }); });
  const GN = G0.n, cnt = new Int32Array(buf, pCnt, GN), gk = new Int32Array(buf, pGk, GN); for (let gi = 0; gi < GN; gi++) acc[gi * W] = cnt[gi];
  const a1 = new Int32Array(gk.length), a2 = new Int32Array(gk.length); for (let i = 0; i < gk.length; i++) { a1[i] = Math.floor(gk[i] / N2); a2[i] = gk[i] % N2; }
  if (one && /onekeytext/.test(location.hash)) return { keys: Array.from(a1, (i) => n1[i]), flat: acc.slice(0, gk.length * W), W };   /* one label key: label list and numbers like two keys (n2 = ['']), so the coordinator numbers labels as each answer arrives and joins in WebAssembly; #onekeytext = old text keys */
  return { two: 1, n1, n2, a1, a2, flat: acc.slice(0, gk.length * W), W };
}
/* Count by one text column (Dec 11, part 3): all of this helper's pieces go through one byte-hash table, so each distinct value is found once for the
   whole helper, made into a string once (a slice of the piece's text when most values are distinct), and no group gets its own array or map entry by string.
   Keys that are not plain ASCII are merged once more by their text at the end (so bytes that decode the same still make one group). null = old path
   (other kinds, or more than 2 million rows here). #oldcount = old path. */
/* Count by one whole-number column (Dec 11, part 3): one count array over the helper's whole range, then the distinct numbers go back as one number array
   (moved, not copied) with their counts; no text and no map entry per group. null = old path (other kinds, or a range over 4 million). */
const CWR = new Float64Array(2);
function cwRange(v, m, R) { let lo = R[0], hi = R[1]; for (let r = 0; r < m; r++) { const y = v[r]; if (y < lo) lo = y; if (y > hi) hi = y; } R[0] = lo; R[1] = hi; }
function cwCount(v, m, lo, cnt) { for (let r = 0; r < m; r++) cnt[v[r] - lo]++; return 0; }
function cwCountSlow(v, nb, m, lo, cnt, mask) { let nn = 0; for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; if (nb && isNull(nb, r)) { nn++; continue; } cnt[v[r] - lo]++; } return nn; }
function cwWarm() { const v = new Int32Array(16384), R = new Float64Array(2), cnt = new Float64Array(300); for (let r = 0; r < v.length; r++) v[r] = (r * 7919) % 263 + 1; for (let k = 0; k < 8; k++) { R[0] = Infinity; R[1] = -Infinity; cwRange(v, v.length, R); cwCount(v, v.length, 1, cnt); } }   /* Dec 18: WebKitGTK ran the first count by a whole-number column in cold code (taxi helpers 11-35 ms for 67k rows); spares run these loops once at page load. #nocwwarm = off */
function countWholeAll(kc, filters, W) {
  const list = [...shards.values()]; if (!list.length || !list.every((r) => r.kind[kc] === 'whole')) return null;
  const R = CWR; R[0] = Infinity; R[1] = -Infinity; for (const raw of list) cwRange(raw.cols[kc].v, raw.n, R); let lo = R[0], hi = R[1];
  if (!(hi - lo < 4194304)) { if (lo !== Infinity) return null; lo = hi = 0; }
  const cnt = new Float64Array(hi - lo + 1); let nn = 0;
  for (const raw of list) { const rx = raw.cols[kc], v = rx.v, nb = rx.nullBits, m = raw.n; let mask = null; if (filters && filters.length) { const sh = qview(raw); mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); }
    nn += mask || nb ? cwCountSlow(v, nb, m, lo, cnt, mask) : cwCount(v, m, lo, cnt); }
  let G = nn ? 1 : 0; for (let k = 0; k < cnt.length; k++) if (cnt[k]) G++;
  const nk = new Float64Array(G), flat = new Float64Array(G * W); let g = 0; for (let k = 0; k < cnt.length; k++) if (cnt[k]) { nk[g] = k + lo; flat[g * W] = cnt[k]; g++; } if (nn) { nk[g] = NaN; flat[g * W] = nn; }
  return { nk, flat, W, n: G };
}
const KBYTES = !/nokbytes/.test(location.hash);
/* (Dec 19) count by one text column in WebAssembly (rb/kcount.c, 1.2 KB, compiled when the helper starts): the same hash, groups and bytes as the plain loops below, but no cold
   JavaScript on the first summary (collisions, 150,000 different IDs: each helper 48-66 ms cold, 12-18 ms when the same code ran a second time). #nokcw = the plain loops */
const KCW64 = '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';
let KCX = null; const KCW = !/nokcw(?!arm)/.test(location.hash); if (KCW) try { KCX = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(KCW64), (c) => c.charCodeAt(0))), {}).exports; } catch (e) { KCX = null; }
if (KCX && (!WKG || /wkkcwarm/.test(location.hash)) && !/nokcwarm/.test(location.hash)) try { const n = 2048, B = new Uint8Array(n * 16), off = new Int32Array(n + 1); for (let r = 0; r < n; r++) { off[r] = r * 16; for (let i = 0; i < 16; i++) B[r * 16 + i] = 97 + ((Math.imul(r % 1500, 2654435761) >>> (i % 24)) & 15); } off[n] = n * 16; const sh = { n, kind: ['text'], cols: [{ bytes: B, start: off.subarray(0, n), end: off.subarray(1) }] };
  for (let k = 0; k < 12; k++) countTextW([sh], 0, null, 5, n); } catch (e) {}   /* (Dec 19) a few small counts when the helper starts (well under 1 ms each): the first real count then runs the browser's compiled code; #nokcwarm = off */
function countTextW(list, kc, filters, W, tot, np) {
  const X = KCX; let nb = 0; for (const r of list) nb += r.cols[kc].bytes.length; let cap = 1024; while (cap < tot * 2) cap <<= 1;
  const al = (x) => (x + 7) & ~7; let p = al(X.__heap_base.value); const pB = p; p = al(p + nb); const pS = p; p += tot * 4; const pE = p; p += tot * 4; const pM = p; p = al(p + tot);
  const pT = p; p += cap * 4; const pA = p; p += tot * 4; const pL = p; p += tot * 4; const pH = p; p += tot * 4; const pC = p; p += tot * 8; const need = p + nb + tot * 4 + 64 + tot * W * 8;
  const mem = X.memory; if (mem.buffer.byteLength < need) mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536));
  const U8 = new Uint8Array(mem.buffer), I32 = new Int32Array(mem.buffer); let base = 0, g = 0, at = 0;
  for (const raw of list) { const m = raw.n, rx = raw.cols[kc]; U8.set(rx.bytes, pB + base); I32.set(rx.start.length === m ? rx.start : rx.start.subarray(0, m), (pS >> 2) + at); I32.set(rx.end.length === m ? rx.end : rx.end.subarray(0, m), (pE >> 2) + at);
    let mk = 0; if (filters && filters.length) { const sh = qview(raw), mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); U8.set(mask, pM + at); mk = pM + at; }
    g = X.kcount(pB, pS + at * 4, pE + at * 4, mk, m, base, pT, cap, pA, pL, pH, pC, g); base += rx.bytes.length; at += m; }
  if (X.khi() & 0x80) return null;   /* text beyond plain ASCII: the plain loops (they decode and join such keys) */
  if (np > 1 && np <= 64 && g > 32768) {   /* very many different keys: in piles by hash, one for each helper (Dec 21, see worker.js pileJoin) */
    const qK = al(p), qO = al(qK + nb), qH = qO + (g + np) * 4, qF = al(qH + g * 4), qG = qF + g * 8, qB = qG + (np + 1) * 4, end = qB + (np + 1) * 4 + 64; if (mem.buffer.byteLength < end) mem.grow(Math.ceil((end - mem.buffer.byteLength) / 65536));
    X.kpile(pB, pA, pL, pH, pC, g, np, qK, qO, qH, qF, qG, qB); const b = mem.buffer, gs = new Uint32Array(b, qG, np + 1), bs = new Uint32Array(b, qB, np + 1), pl = [];
    for (let i = 0; i < np; i++) { const g0 = gs[i], g1 = gs[i + 1]; pl.push({ kb: new Uint8Array(b.slice(qK + bs[i], qK + bs[i + 1])), ko: new Int32Array(b.slice(qO + (g0 + i) * 4, qO + (g1 + i + 1) * 4)), kh: new Int32Array(b.slice(qH + g0 * 4, qH + g1 * 4)), flat: new Float64Array(b.slice(qF + g0 * 8, qF + g1 * 8)), W: 1, cw: W, n: g1 - g0 }); }
    return { pl, W: 1, cw: W, n: g }; }
  const pK = al(p), L = X.kout(pB, pA, pL, pC, g, pK, al(pK + nb), al(al(pK + nb) + (g + 1) * 4), 1), pO = al(pK + nb), pF = al(pO + (g + 1) * 4);   /* counts only (cw = the full width): a fifth of the bytes to send and join */
  return { kb: new Uint8Array(mem.buffer.slice(pK, pK + L)), ko: new Int32Array(mem.buffer.slice(pO, pO + (g + 1) * 4)), kh: new Int32Array(mem.buffer.slice(pH, pH + g * 4)), flat: new Float64Array(mem.buffer.slice(pF, pF + g * 8)), W: 1, cw: W, n: g };
}
/* join one pile of every helper's counts (the parts share no buffers with this helper's table); the parts go back with the answer because the keys stay in them */
let pjOff = null; const pjHold = () => { busy++; const t = setTimeout(() => pjOff && pjOff(), 100); pjOff = () => { clearTimeout(t); pjOff = null; busy--; }; };   /* background storing stays paused between this helper's counts and its pile (at most 0.1 s) */
function pileJoinPart(L, TOPN) {
  try { const X = KCX; let tot = 0, nb = 0; for (const p of L) { tot += p.n; nb += p.kb.length; } let cap = 1024; while (cap < tot * 2) cap <<= 1; const al = (x) => (x + 7) & ~7;
    const pKB = al(X.__heap_base.value), pKO = al(pKB + nb), pKH = al(pKO + (tot + L.length) * 4), pFL = al(pKH + tot * 4), pT = pFL + tot * 8, pA = pT + cap * 4, pL = pA + tot * 4, pH = pL + tot * 4, pP = pH + tot * 4, pG = pP + tot * 4, pF = al(pG + tot * 4), pC = pF + tot * 8, pI = pC + tot * 8, pTop = pI + tot * 4, end = pTop + TOPN * 4 + 64;
    const mem = X.memory; if (mem.buffer.byteLength < end) mem.grow(Math.ceil((end - mem.buffer.byteLength) / 65536)); const B = mem.buffer, U8 = new Uint8Array(B), I32 = new Int32Array(B), F64 = new Float64Array(B); let base = 0, ko = pKO, kh = pKH, fl = pFL, n = 0;
    L.forEach((p, pi) => { U8.set(p.kb, pKB + base); I32.set(p.ko, ko >> 2); I32.set(p.kh, kh >> 2); F64.set(p.flat, fl >> 3); n = X.kmerge(pKB, ko, kh, fl, p.n, 1, base, pi, pT, cap, pA, pL, pH, pP, pG, pF, n); base += p.kb.length; ko += (p.n + 1) * 4; kh += p.n * 4; fl += p.n * 8; });
    const h = X.ktop(pKB, pA, pL, pF, n, 1, pC, pI, pTop, TOPN);
    return { L, n, sum: X.ksum(), gp: new Int32Array(B.slice(pP, pP + n * 4)), gg: new Int32Array(B.slice(pG, pG + n * 4)), cnt: new Float64Array(B.slice(pC, pC + n * 8)), top: new Int32Array(B.slice(pTop, pTop + h * 4)) };
  } catch (e) { return { fail: 1, L }; } }
function countTextAll(kc, filters, W, L, np) {
  const list = L || [...shards.values()]; if (!list.length || !list.every((r) => r.kind[kc] === 'text')) return null;
  let tot = 0; for (const r of list) tot += r.n; if (tot > 2097152) return null;
  if (KCX && KBYTES && !L) { try { const w = countTextW(list, kc, filters, W, tot, np); if (w) return w; } catch (e) {} }
  let cap = 1024; while (cap < tot * 2) cap <<= 1; const tab = new Int32Array(cap).fill(-1), msk = cap - 1;
  const fS = new Int32Array(tot), fR = new Int32Array(tot), fA = new Int32Array(tot), fL = new Int32Array(tot), fH = new Int32Array(tot), cnt = new Float64Array(tot), BS = [], SS = [], ES = []; let G = 0, hi = 0; const firstIn = new Int32Array(list.length);
  for (let si = 0; si < list.length; si++) { const raw = list[si], m = raw.n, rx = raw.cols[kc], B = rx.bytes, st = rx.start, en = rx.end; BS.push(B); SS.push(st); ES.push(en); const g0 = G;
    let mask = null; if (filters && filters.length) { const sh = qview(raw); mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); }
    for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const a = st[r], b = en[r]; let h = 2166136261; for (let i = a; i < b; i++) { const y = B[i]; hi |= y; h = Math.imul(h ^ y, 16777619); } let slot = h & msk;
      for (;;) { const g = tab[slot]; if (g < 0) { tab[slot] = G; fS[G] = si; fR[G] = r; fA[G] = a; fL[G] = b - a; fH[G] = h; cnt[G] = 1; G++; break; }
        if (fH[g] !== h) { slot = (slot + 1) & msk; continue; } const B2 = BS[fS[g]], a2 = fA[g], l2 = fL[g]; let same = l2 === b - a; if (same) for (let i = 0; i < l2; i++) if (B2[a2 + i] !== B[a + i]) { same = false; break; } if (same) { cnt[g]++; break; } slot = (slot + 1) & msk; } }
    firstIn[si] = G - g0; }
  if (KBYTES && !(hi & 0x80)) {   /* plain ASCII keys go back as bytes (one buffer, moved not copied) with their hashes: no string per group here (#kbytes off: #nokbytes) */
    let L = 0; for (let g = 0; g < G; g++) L += fL[g]; const kb = new Uint8Array(L), ko = new Int32Array(G + 1), flat = new Float64Array(G * W); let o = 0;
    for (let g = 0; g < G; g++) { const B = BS[fS[g]], a = fA[g], e = a + fL[g]; ko[g] = o; for (let i = a; i < e; i++) kb[o++] = B[i]; flat[g * W] = cnt[g]; } ko[G] = o; const kh = fH.slice(0, G);
    return { kb, ko, kh, flat, W, n: G }; }
  const whole = list.map((raw, si) => { const m = raw.n; if (firstIn[si] * 4 < m || hi & 0x80) return null; const B = BS[si]; if (B.length >= 268435456) return null; const s = utf.decode(B); return s.length === B.length ? s : null; });
  const keys = new Array(G); for (let g = 0; g < G; g++) { const si = fS[g], r = fR[g], s = whole[si]; keys[g] = s ? s.substring(SS[si][r], ES[si][r]) : cellText(list[si].cols[kc], r); }
  if (hi & 0x80) { const at = new Map(), K = [], C = []; for (let g = 0; g < G; g++) { const k = keys[g], j = at.get(k); if (j === undefined) { at.set(k, K.length); K.push(k); C.push(cnt[g]); } else C[j] += cnt[g]; }
    const flat = new Float64Array(K.length * W); for (let g = 0; g < K.length; g++) flat[g * W] = C[g]; return { keys: K, flat, W }; }
  const flat = new Float64Array(G * W); for (let g = 0; g < G; g++) flat[g * W] = cnt[g]; return { keys, flat, W };
}
function groupPart(key, aggs, filters, key2) {   // partial groups: key -> [count, then per agg: sum/seen or min/max]. Dict keys count codes; whole numbers read Int32 directly.
  const kc = colIdx(key), ac = aggs.map((a) => (a.fn === 'count' ? -1 : colIdx(a.col))), map = new Map(), numMap = new Map(), A = aggs.length, countOnly = aggs.every((a) => a.fn === 'count');
  const newG = () => { const g = new Float64Array(1 + A * 4); for (let q = 0; q < A; q++) { if (aggs[q].fn === 'min') g[1 + q * 4] = Infinity; else if (aggs[q].fn === 'max') g[1 + q * 4] = -Infinity; } return g; };
  const TK = { ids: new Map(), keys: [], acc: new Float64Array(0) }; const kc2 = key2 != null ? colIdx(key2) : -1; if (kc2 >= 0 || !countOnly || (!/oldcnt/.test(location.hash) && !(filters && filters.length) && shards.size && [...shards.values()].every((r) => r.kind[kc] === 'dict'))) { const f = twoKeyLabels(kc, kc2, aggs, filters); if (f) return f; }   /* Dec 17: a count by one label column with no filter also uses the label numbers and the WebAssembly count pass (WebKitGTK e-commerce first summary helpers 6-12 vs 9-34 ms; same answers). Label keys only: other kinds never reach twoKeyLabels, whose first call costs WebKitGTK a few ms (taxi first summary 37.5-43 vs 32 ms); #oldcnt = old path */ const P1 = { ids: new Map(), names: [] }, P2 = { ids: new Map(), names: [] }, pairs = new Map(); let pairAcc = new Float64Array(0), pairN = 0; const pa1 = [], pa2 = [];   // pairs across this owner's shards, by owner-wide label numbers   // two keys: one map keyed by both texts joined with a zero character (sorts like the pair)
  if (kc2 < 0 && countOnly && !/oldcount/.test(location.hash)) { const f = countTextAll(kc, filters, 1 + A * 4, null, self.__np) || (KBYTES ? countWholeAll(kc, filters, 1 + A * 4) : null); if (f) return f; }
  for (const raw of shards.values()) {
    const sh = qview(raw), m = raw.n, rk = raw.kind[kc], rx = raw.cols[kc];
    let mask = null; if (filters && filters.length) { mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); }
    const PD = ac.map((c, q) => (c >= 0 && (aggs[q].fn === 'sum' || aggs[q].fn === 'avg') ? decP(raw.plan[c]) : 0)), av = ac.map((c, q) => (c < 0 || aggs[q].fn === 'rate' ? null : raw.kind[c] === 'whole' ? raw.cols[c] : sh.kind[c] === 'text' ? null : sh.cols[c]));
    const add = (g, r, b = 0) => { g[b]++;
      for (let q = 0; q < A; q++) { const a = aggs[q]; if (a.fn === 'count') continue; const c = ac[q]; if (a.fn === 'rate') { const v = cellAt(sh, c, r); if ((v == null ? '' : String(v)) === a.equals) g[b + 1 + q * 4]++; continue; }
        const y = av[q]; if (y === null) continue; let x; if (y.v) { if (y.nullBits && isNull(y.nullBits, r)) continue; x = y.v[r]; } else x = y[r]; if (x !== x) continue;
        const s = b + 1 + q * 4; if (PD[q]) { addDec(g, s, x, PD[q]); continue; } if (a.fn === 'min') { if (x < g[s]) g[s] = x; } else if (a.fn === 'max') { if (x > g[s]) g[s] = x; } else g[s] += x; g[s + 1]++; } };
    if (kc2 >= 0) {   // two keys: each key column becomes shard-local ids (labels use their codes; other kinds get ids per distinct text); groups live in one flat array, no object per group
      const idsOf = (c) => { if (raw.kind[c] === 'dict') { const x = raw.cols[c]; return { id: x.codes, names: dictStr(x) }; } const id = new Int32Array(m), names = [], seen = new Map(); for (let r = 0; r < m; r++) { const t = keyText(sh, c, r); let v = seen.get(t); if (v === undefined) { v = names.length; names.push(t); seen.set(t, v); } id[r] = v; } return { id, names }; };
      const A1 = idsOf(kc), A2 = idsOf(kc2), n2 = A2.names.length, i1 = A1.id, i2 = A2.id, n12 = A1.names.length * n2, W = 1 + A * 4;
      const gid = (A0, L) => Int32Array.from(A0.names, (t) => { let v = L.ids.get(t); if (v === undefined) { v = L.names.length; L.names.push(t); L.ids.set(t, v); } return v; }), G1 = gid(A1, P1), G2 = gid(A2, P2);
      const big = n12 > 1 << 22, slot = big ? null : new Int32Array(n12).fill(-1), hm = big ? new Map() : null, gk = []; let acc = new Float64Array(Math.min(m, n12, 4096) * W + W);
      if (countOnly && !big) acc = pairCounts(i1, i2, n2, m, mask, slot, gk, acc, W); else
      for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const pk = i1[r] * n2 + i2[r]; let gi = big ? hm.get(pk) : slot[pk];
        if (gi === undefined || gi < 0) { gi = gk.length; gk.push(pk); if (big) hm.set(pk, gi); else slot[pk] = gi; if ((gi + 1) * W > acc.length) { const a2 = new Float64Array(acc.length * 2); a2.set(acc); acc = a2; } for (let q = 0; q < A; q++) { const fn = aggs[q].fn; if (fn === 'min') acc[gi * W + 1 + q * 4] = Infinity; else if (fn === 'max') acc[gi * W + 1 + q * 4] = -Infinity; } }
        if (countOnly) acc[gi * W]++; else add(acc, r, gi * W); }
      for (let gi = 0; gi < gk.length; gi++) { const pk = gk[gi], x1 = G1[Math.floor(pk / n2)], x2 = G2[pk % n2], b = gi * W; let in1 = pairs.get(x1); if (!in1) pairs.set(x1, (in1 = new Map())); let at = in1.get(x2);
        if (at === undefined) { at = pairN++; in1.set(x2, at); pa1.push(x1); pa2.push(x2); if ((at + 1) * W > pairAcc.length) { const a2 = new Float64Array(Math.max(pairAcc.length * 2, (at + 1) * W * 2)); a2.set(pairAcc); pairAcc = a2; } for (let k = 0; k < W; k++) pairAcc[at * W + k] = acc[b + k]; continue; }
        const o = at * W; pairAcc[o] += acc[b]; for (let q = 0; q < A; q++) { const s2 = 1 + q * 4, fn = aggs[q].fn; if (fn === 'min') pairAcc[o + s2] = Math.min(pairAcc[o + s2], acc[b + s2]); else if (fn === 'max') pairAcc[o + s2] = Math.max(pairAcc[o + s2], acc[b + s2]); else if (PD[q]) mergeDec(pairAcc, o + s2, acc, b + s2, PD[q]); else { pairAcc[o + s2] += acc[b + s2]; pairAcc[o + s2 + 1] += acc[b + s2 + 1]; } } }
      continue; }
    if (rk === 'dict') { const ds = dictStr(rx), cd = rx.codes;
      if (countOnly) { const cnt = new Float64Array(ds.length); if (mask) { for (let r = 0; r < m; r++) cnt[cd[r]] += mask[r]; } else for (let r = 0; r < m; r++) cnt[cd[r]]++; for (let k = 0; k < ds.length; k++) if (cnt[k]) { let g = map.get(ds[k]); if (!g) map.set(ds[k], (g = newG())); g[0] += cnt[k]; } continue; }
      const gs = new Array(ds.length); for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const k = cd[r]; let g = gs[k]; if (!g) { g = map.get(ds[k]); if (!g) map.set(ds[k], (g = newG())); gs[k] = g; } add(g, r); } continue; }
    if (rk === 'whole') { const v = rx.v, nb = rx.nullBits;
      if (countOnly && m) { let lo = Infinity, hi = -Infinity, nn = 0; for (let r = 0; r < m; r++) { const y = v[r]; if (y < lo) lo = y; if (y > hi) hi = y; }
        if (hi - lo < 1 << 20) { const cnt = new Float64Array(hi - lo + 1); for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; if (nb && isNull(nb, r)) { nn++; continue; } cnt[v[r] - lo]++; } for (let k = 0; k < cnt.length; k++) if (cnt[k]) numMap.set(k + lo, (numMap.get(k + lo) || 0) + cnt[k]); if (nn) numMap.set(NaN, (numMap.get(NaN) || 0) + nn); continue; }
        for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const y = nb && isNull(nb, r) ? NaN : v[r]; numMap.set(y, (numMap.get(y) || 0) + 1); } continue; }
      for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const kv = nb && isNull(nb, r) ? '' : String(v[r]); let g = map.get(kv); if (!g) map.set(kv, (g = newG())); add(g, r); } continue; }
    const k = sh.kind[kc], kx = sh.cols[kc];
    if (rk === 'text' && countOnly) {   // text key, counts only: hash the cell bytes into shard-local groups, decode each distinct value once
      const B = rx.bytes, st = rx.start, en = rx.end; let cap = 1024; while (cap < m * 2 && cap < (1 << 22)) cap <<= 1; if (cap > m * 4) cap = Math.max(1024, cap >> 1);
      let tab = new Int32Array(cap).fill(-1), mask2 = cap - 1; const firstRow = [], cnt = [];
      for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const a = st[r], b = en[r]; let h = 2166136261; for (let i = a; i < b; i++) h = Math.imul(h ^ B[i], 16777619); let slot = h & mask2;
        for (;;) { const g = tab[slot]; if (g < 0) { tab[slot] = cnt.length; firstRow.push(r); cnt.push(1); if (cnt.length * 2 > cap) { cap <<= 1; mask2 = cap - 1; const t2 = new Int32Array(cap).fill(-1); for (let q = 0; q < cnt.length; q++) { const rr = firstRow[q]; let hh = 2166136261; for (let i = st[rr]; i < en[rr]; i++) hh = Math.imul(hh ^ B[i], 16777619); let sl = hh & mask2; while (t2[sl] >= 0) sl = (sl + 1) & mask2; t2[sl] = q; } tab = t2; } break; }
          const fr = firstRow[g], la = en[fr] - st[fr]; let same = la === b - a; if (same) for (let i = 0; i < la; i++) if (B[st[fr] + i] !== B[a + i]) { same = false; break; } if (same) { cnt[g]++; break; } slot = (slot + 1) & mask2; } }
      for (let g = 0; g < cnt.length; g++) { const kv = cellText(rx, firstRow[g]); let G = map.get(kv); if (!G) map.set(kv, (G = newG())); G[0] += cnt[g]; }
      continue;
    }
    if (k === 'num' && countOnly) { const nm = numMap; for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const v = kx[r]; nm.set(v, (nm.get(v) || 0) + 1); } continue; }
    if (!/oldtextkey/.test(location.hash)) {   /* text keys into one flat array (key -> group number): no small array per group (grants file: 60,000 one-row groups); #oldtextkey = old way */
      const W = 1 + A * 4; let whole = null; if (k === 'text' && kx.bytes.length < 1 << 27) { const s = utf.decode(kx.bytes); if (s.length === kx.bytes.length) whole = s; }   /* plain ASCII text: the shard's bytes become one string once, each key a slice of it (a decode per cell was most of the summary) */
      for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; let kv; if (k === 'text') kv = whole !== null ? whole.substring(kx.start[r], kx.end[r]) : cellText(kx, r); else { const v = kx[r]; kv = v !== v ? '' : k === 'ts' ? tsText(v, kc) : String(v); }
        let gi = TK.ids.get(kv); if (gi === undefined) { gi = TK.keys.length; TK.ids.set(kv, gi); TK.keys.push(kv); if ((gi + 1) * W > TK.acc.length) { const a2 = new Float64Array(Math.max(4096 * W, TK.acc.length * 2)); a2.set(TK.acc); TK.acc = a2; } for (let q = 0; q < A; q++) { const fn = aggs[q].fn; if (fn === 'min') TK.acc[gi * W + 1 + q * 4] = Infinity; else if (fn === 'max') TK.acc[gi * W + 1 + q * 4] = -Infinity; } }
        add(TK.acc, r, gi * W); }
      continue; }
    for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; let kv; if (k === 'text') kv = cellText(kx, r); else { const v = kx[r]; kv = v !== v ? '' : k === 'ts' ? tsText(v, kc) : String(v); }
      let g = map.get(kv); if (!g) map.set(kv, (g = newG())); add(g, r); }
  }
  if (TK.keys.length) { const W = 1 + A * 4; if (!map.size && !numMap.size && kc2 < 0) return { keys: TK.keys, flat: TK.acc.slice(0, TK.keys.length * W), W };
    TK.keys.forEach((kv, gi) => { const g = TK.acc.subarray(gi * W, gi * W + W); const G = map.get(kv); if (!G) { map.set(kv, Float64Array.from(g)); return; } G[0] += g[0]; for (let q = 0; q < A; q++) { const s = 1 + q * 4, fn = aggs[q].fn; if (fn === 'min') G[s] = Math.min(G[s], g[s]); else if (fn === 'max') G[s] = Math.max(G[s], g[s]); else if (fn === 'rate') G[s] += g[s]; else if (decP(shards.values().next().value.plan[ac[q]] || null)) mergeDec(G, s, g, s, decP(shards.values().next().value.plan[ac[q]])); else { G[s] += g[s]; G[s + 1] += g[s + 1]; } } }); }
  for (const [v, cnt] of numMap) { const kv = v !== v ? '' : String(v); let g = map.get(kv); if (!g) { g = new Float64Array(1 + aggs.length * 4); map.set(kv, g); } g[0] += cnt; }
  if (kc2 >= 0) { const W = 1 + A * 4; return { two: 1, n1: P1.names, n2: P2.names, a1: Int32Array.from(pa1), a2: Int32Array.from(pa2), flat: pairAcc.slice(0, pairN * W), W }; }   // label lists and pair numbers: the coordinator joins texts once per group
  const W = 1 + aggs.length * 4, flat = new Float64Array(map.size * W); let i = 0; for (const g of map.values()) { flat.set(g.length === W ? g : g.subarray(0, W), i * W); i++; }   // one buffer: a typed array per group is slow to send
  return { keys: [...map.keys()], flat, W };
}
const TEXT_DERIVE = ['upper', 'lower', 'trim', 'first'];   /* these give text; the rest give numbers */
/* (Dec 21) first letter straight from the cell's stored bytes: no text is made per row. A row that starts with a non-English character takes the old way (whole characters, same result).
   Before, 1.0M rows of names cost each helper 130-175 ms in WebKitGTK on a real computer. #nofirstb = the old way for every row */
const FIRSTB = !/nofirstb/.test(location.hash);
function firstBytes(b, off, n, out, start, end, slow) { let L = 0; for (let r = 0; r < n; r++) { start[r] = L; const s = off[r]; if (off[r + 1] > s) { const x = b[s]; if (x < 128) out[L++] = x; else { const v = slow(r); for (let i = 0; i < v.length; i++) out[L++] = v[i]; } } end[r] = L; } return L; }
function firstCodes(codes, fb, fo, n, out, start, end) { let L = 0; for (let r = 0; r < n; r++) { start[r] = L; const k = codes[r], e = fo[k + 1]; for (let i = fo[k]; i < e; i++) out[L++] = fb[i]; end[r] = L; } return L; }
function firstCol(raw, c, one, enc) {   // null = this column is not kept as plain text cells
  const x = raw.cols[c], p = raw.plan[c], n = raw.n; if (c >= raw.plan.length || !p || !x) return null; const start = new Int32Array(n), end = new Int32Array(n), out = new Uint8Array(n * 4); let L;
  if (p.kind === 'text' && x.off && x.bytes) L = firstBytes(x.bytes, x.off, n, out, start, end, (r) => enc.encode(one(RbParse.cellText(raw, raw.plan, c, r))));
  else if (p.kind === 'dict' && x.codes && x.dict) { const D = x.dict, m = D.off.length - 1, fb = new Uint8Array(m * 4), fo = new Int32Array(m + 1), e0 = new Int32Array(m), st = new Int32Array(m); firstBytes(D.bytes, D.off, m, fb, st, e0, (k) => enc.encode(one(utf.decode(D.bytes.subarray(D.off[k], D.off[k + 1]))))); for (let k = 0; k < m; k++) fo[k + 1] = e0[k]; L = firstCodes(x.codes, fb, fo, n, out, start, end); }
  else return null;
  return { bytes: out.slice(0, L), start, end };
}
function deriveText(src, fn, name) {   // a text column from the source cell's text (exactly as the file has it), kept as one byte buffer per shard
  const c = colIdx(src); headers.push(name); plan.push({ kind: 'text', fmt: 0, derived: true }); tsLen.push(0); tsUnit.push(null); const TF = self.__deriveText, enc = new TextEncoder();
  const one = (t) => { let v = TF(fn, t); if (v.length === 1 && v.charCodeAt(0) >= 0xd800 && v.charCodeAt(0) < 0xdc00) v = String.fromCodePoint(t.codePointAt(0)); return v; };
  for (const sh of qshards.values()) { shardEp(); const fc = fn === 'first' && FIRSTB ? firstCol(shards.get(sh.id), c, one, enc) : null; if (fc) { const raw = shards.get(sh.id); sh.kind.push('text'); sh.cols.push(fc); raw.kind.push('text'); raw.cols.push(fc); packed.delete(sh.id); coldNew(raw, sh, raw.cols.length - 1); continue; }
    const raw = shards.get(sh.id), n = sh.n, memo = new Map(), parts = [], start = new Int32Array(n), end = new Int32Array(n); let L = 0;
    for (let r = 0; r < n; r++) { const t = c < raw.plan.length ? RbParse.cellText(raw, raw.plan, c, r) : derivedText(raw, c, r); let v = memo.get(t); if (v === undefined) { v = TF(fn, t); if (fn === 'first' && v.length === 1 && v.charCodeAt(0) >= 0xd800 && v.charCodeAt(0) < 0xdc00) v = String.fromCodePoint(t.codePointAt(0)); if (memo.size < 100000) memo.set(t, v); }   /* first letter: a whole character (an emoji is two UTF-16 units; half of one cannot be stored as UTF-8) */ parts.push(v); start[r] = L; L += v.length; end[r] = L; }
    const joined = parts.join(''), bytes = enc.encode(joined); let col;
    if (bytes.length === joined.length) col = { bytes, start, end };   // plain ASCII: character and byte positions agree
    else { const st2 = new Int32Array(n), en2 = new Int32Array(n); let b = 0; for (let r = 0; r < n; r++) { st2[r] = b; b += enc.encode(parts[r]).length; en2[r] = b; } col = { bytes, start: st2, end: en2 }; }
    sh.kind.push('text'); sh.cols.push(col); raw.kind.push('text'); raw.cols.push(col); packed.delete(sh.id); coldNew(raw, sh, raw.cols.length - 1); }
}
const derivedText = (raw, c, r) => { const x = raw.cols[c]; if (x && x.bytes) return utf.decode(x.bytes.subarray(x.start[r], x.end[r])); const v = x[r]; return v !== v ? '' : String(v); };   /* a derived column's cell as text */
/* deriveCol's row loops as small one-loop functions: inside the shard loop they were compiled, thrown away at each loop end and compiled again
   (Chromium 156 taxi: 11-27 'exit from OSR'd inner loop' restarts in one page). Same values. */
function hourOf(out, xs, n, per) { for (let r = 0; r < n; r++) { const v = xs[r]; out[r] = v !== v ? NaN : ((Math.floor(Math.floor(v / per) / 3600) % 24) + 24) % 24; } }
function minuteOf(out, xs, n, per) { for (let r = 0; r < n; r++) { const v = xs[r]; out[r] = v !== v ? NaN : ((Math.floor(Math.floor(v / per) / 60) % 60) + 60) % 60; } }
function ymdOf(out, xs, n, per, fn) { let lastDay = NaN, lastY = NaN; for (let r = 0; r < n; r++) { const v = xs[r]; if (v !== v) { out[r] = NaN; continue; } const day = Math.floor(Math.floor(v / per) / 86400); if (day !== lastDay) { const d = new Date(day * 86400000); lastDay = day; lastY = fn === 'year' ? d.getUTCFullYear() : fn === 'month' ? d.getUTCMonth() + 1 : d.getUTCDate(); } out[r] = lastY; } }
function memoOf(out, memo, cd, n) { for (let r = 0; r < n; r++) out[r] = memo[cd[r]]; }
function deriveCol(src, fn, name) {
  if (TEXT_DERIVE.includes(fn)) return deriveText(src, fn, name);
  const c = colIdx(src); headers.push(name); plan.push({ kind: 'number', fmt: 0, derived: true }); tsLen.push(0); tsUnit.push(null); const NF = self.__deriveNum;
  for (const sh of qshards.values()) { shardEp(); const n = sh.n, out = shards.get(sh.id).cold && !/noscratch/.test(location.hash) ? scratchF64(n) : new Float64Array(n), k = sh.kind[c], lazy = !!Object.getOwnPropertyDescriptor(sh.cols, c).get, x = lazy ? null : sh.cols[c];
    const raw0 = shards.get(sh.id), rts = raw0.kind[c] === 'ts' && raw0.plan[c];   // any parsed date (ISO or not): derive from its value (UTC, as read), never from character positions
    if ((k === 'ts' || rts) && (fn === 'hour' || fn === 'minute' || fn === 'year' || fn === 'month' || fn === 'day')) {
      const zr = rts && raw0.cold && raw0.cold.deep ? coldRef(sh.id, c) : null, xs = zr ? zF64(zr, n) : rts ? raw0.cols[c] : x, per = rts ? 1000 : 1000 / unitMs(tsUnit[c]), t = rts ? raw0.plan[c].fmt & 15 : 2, noTime = rts && (t === 1 || (t === 3 && !((raw0.plan[c].fmt >> 6) & 1)));
      if (noTime && (fn === 'hour' || fn === 'minute')) out.fill(NaN);   // a date with no time of day has no hour
      else if (fn === 'hour') hourOf(out, xs, n, per);
      else if (fn === 'minute') minuteOf(out, xs, n, per);
      else ymdOf(out, xs, n, per, fn); }
    else if (lazy) {   // whole/dict/other dates read directly (same values as their text view; no view copy)
      const f = NF(fn), raw = shards.get(sh.id), rx = raw.cols[c], rk = raw.kind[c], p = raw.plan[c];
      if (rk === 'dict') { const memo = Float64Array.from(dictStr(rx), (t) => f(t)); memoOf(out, memo, rx.codes, n); }
      else if (rk === 'whole') out.fill(NaN);   // the number view gives no text, so these derive to empty, as before
      else { const e = f(''), memo = new Map(); for (let r = 0; r < n; r++) { const v = rx[r]; if (v !== v) { out[r] = e; continue; } let y = memo.get(v); if (y === undefined) memo.set(v, (y = f(RbParse.dateText(v, p.fmt)))); out[r] = y; } } }
    else { const f = NF(fn); for (let r = 0; r < n; r++) { const v = cellAt(sh, c, r); out[r] = typeof v === 'string' ? f(v) : k === 'ts' && v != null ? f(tsText(x[r], c)) : NaN; } }
    sh.kind.push('num'); sh.cols.push(out); const raw = shards.get(sh.id); raw.kind.push('num'); raw.cols.push(out); packed.delete(sh.id); coldNew(raw, sh, raw.cols.length - 1); }
}
// Stable LSD radix sort of row refs by a double key (4 passes of 16 bits over the sortable bit pattern); empty cells last; ties keep file order.
function radixIdx(key, sign) {
  const n = key.length, hi = new Uint32Array(n), lo = new Uint32Array(n), f = new Float64Array(1), u = new Uint32Array(f.buffer);
  let loSame = true, loV = -1; for (let i = 0; i < n; i++) { let v = key[i]; if (v !== v) { hi[i] = 0xffffffff; lo[i] = 0xffffffff; continue; } f[0] = sign * v + 0; let h = u[1], l = u[0]; if (h & 0x80000000) { h = ~h >>> 0; l = ~l >>> 0; } else h = (h | 0x80000000) >>> 0; hi[i] = h; lo[i] = l; if (loV < 0) loV = l; else if (l !== loV) loSame = false; }
  let idx = new Int32Array(n), tmp = new Int32Array(n); for (let i = 0; i < n; i++) idx[i] = i; const cnt = new Int32Array(65536);
  for (let pass = loSame && !/noloskip/.test(location.hash) ? 2 : 0; pass < 4; pass++) {   /* low words all equal (whole numbers, short decimals): only the two high passes */ const src = pass < 2 ? lo : hi, sh = (pass & 1) * 16; cnt.fill(0); for (let i = 0; i < n; i++) cnt[(src[idx[i]] >>> sh) & 0xffff]++; let sum = 0; for (let b = 0; b < 65536; b++) { const t = cnt[b]; cnt[b] = sum; sum += t; } for (let i = 0; i < n; i++) { const j = idx[i]; tmp[cnt[(src[j] >>> sh) & 0xffff]++] = j; } const t = idx; idx = tmp; tmp = t; }
  return [idx, hi, lo];
}
/* Big tables (over 4M kept rows in this helper, number or time column): 24 bytes a row instead of ~40. No separate key array: the sortable bit pattern is
   written straight into one 8-byte-a-row buffer, compact shards are read in place (no unpacked column per shard), rows are reordered in place, and the
   bit pattern is turned back into the key value in the same buffer. #nobigsort uses the general path. */
function sortBigNum(c, ids, n, sign) {
  const HL = new Float64Array(n), U = new Uint32Array(HL.buffer), sid = new Int32Array(n), row = new Int32Array(n), f = new Float64Array(1), fu = new Uint32Array(f.buffer); let i = 0, loSame = true, loV = -1;
  const put = (v) => { const a = i << 1; if (v !== v) { U[a] = 0xffffffff; U[a + 1] = 0xffffffff; return; } f[0] = sign * v + 0; let h = fu[1], l = fu[0]; if (h & 0x80000000) { h = ~h >>> 0; l = ~l >>> 0; } else h = (h | 0x80000000) >>> 0; U[a] = l; U[a + 1] = h; if (loV < 0) loV = l; else if (l !== loV) loSame = false; };
  for (const id of ids) { const raw = shards.get(id), rows = rowsOf(raw), m = rows ? rows.length : raw.n, z = coldRef(id, c);
    if (z) { const u = z.u, b = z.b, S = z.S, nb = z.nb; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; put(nb && isNull(nb, r) ? NaN : S === 0 ? u[r] : S === 1 ? b + u[r] : (b + u[r]) / S); } }
    else if (raw.kind[c] === 'whole') { const v = raw.cols[c].v, nb = raw.cols[c].nullBits; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; put(nb && isNull(nb, r) ? NaN : v[r]); } }
    else { const x = qview(raw).cols[c]; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; put(x[r]); } }
    shardEp(); }
  let idx = new Int32Array(n), tmp = new Int32Array(n); for (let k = 0; k < n; k++) idx[k] = k; const cnt = new Int32Array(65536);
  for (let pass = loSame ? 2 : 0; pass < 4; pass++) { const o = pass < 2 ? 0 : 1, sh = (pass & 1) * 16; cnt.fill(0); for (let k = 0; k < n; k++) cnt[(U[(idx[k] << 1) + o] >>> sh) & 0xffff]++; let sum = 0; for (let b = 0; b < 65536; b++) { const t = cnt[b]; cnt[b] = sum; sum += t; } for (let k = 0; k < n; k++) { const j = idx[k]; tmp[cnt[(U[(j << 1) + o] >>> sh) & 0xffff]++] = j; } const t = idx; idx = tmp; tmp = t; }
  tmp = null;
  for (let q = 0; q < n; q++) { let j = idx[q]; if (j < 0 || j === q) continue; const l0 = U[q << 1], h0 = U[(q << 1) + 1], s0 = sid[q], r0 = row[q]; let d = q; while (j !== q) { U[d << 1] = U[j << 1]; U[(d << 1) + 1] = U[(j << 1) + 1]; sid[d] = sid[j]; row[d] = row[j]; idx[d] = ~j; d = j; j = idx[d]; } U[d << 1] = l0; U[(d << 1) + 1] = h0; sid[d] = s0; row[d] = r0; idx[d] = ~q; }
  idx = null;
  for (let q = 0; q < n; q++) { const a = q << 1; let l = U[a], h = U[a + 1]; if (h === 0xffffffff && l === 0xffffffff) { HL[q] = NaN; continue; } if (h & 0x80000000) h = (h & 0x7fffffff) >>> 0; else { h = ~h >>> 0; l = ~l >>> 0; } fu[0] = l; fu[1] = h; HL[q] = sign * f[0]; }
  return { K: HL, S: sid, R: row, text: null };
}
/* rows in order of small whole ranks 0..NB-1 (NaN = empty, last), ties in row order: one counting pass, no compare (Dec 10) */
function rankIdx(rank, NB, sign) { const n = rank.length, cnt = new Int32Array(NB + 2); for (let q = 0; q < n; q++) { const r = rank[q]; cnt[(r !== r ? NB : r) + 1]++; }
  const pos = new Int32Array(NB + 1); let p0 = 0; if (sign > 0) for (let j = 0; j < NB; j++) { pos[j] = p0; p0 += cnt[j + 1]; } else for (let j = NB - 1; j >= 0; j--) { pos[j] = p0; p0 += cnt[j + 1]; } pos[NB] = p0;
  const idx = new Int32Array(n); for (let q = 0; q < n; q++) { const r = rank[q]; idx[pos[r !== r ? NB : r]++] = q; } return idx; }
/* text keys that repeat (distinct values at most a quarter of the rows): their strings and distinct set; mostly distinct text (grants names) keeps the old compare sort,
   which measured faster there in Firefox (and the coordinator's one global order of 60,000 names cost more than it saved). #uqall = always */
function textSet(textKeys, n, all) { if (!all && n >= 1024 && !/uqall|nosample/.test(location.hash)) { const g = new Set(), st = n / 256; for (let k = 0; k < 256; k++) { const t = textKeys[Math.floor(k * st)]; g.add(t == null ? '' : t); } if (g.size >= 250) return null; }   /* 256 keys spread over the rows nearly all different: mostly distinct text, skip the full check (it cost 1-2 ms per helper on grants names; #nosample = always check) */
  const T = new Array(n); for (let q = 0; q < n; q++) { const t = textKeys[q]; T[q] = t == null ? '' : t; } const u = new Set(T); return u.size * 4 <= n || /uqall/.test(location.hash) ? { T, u } : all ? { T, u, distinct: true } : null; }
/* text sort keys (Dec 10): a text column whose bytes are all ASCII is decoded once with one native call, and each key is a slice of it (no decoder call per cell); #notb = per cell */
const TB = /tbon/.test(location.hash) || (!/notb/.test(location.hash) && !(/AppleWebKit\//.test((self.navigator && self.navigator.userAgent) || '') && !/Chrome\/|Chromium\//.test((self.navigator && self.navigator.userAgent) || ''))),   /* off in WebKitGTK (Dec 10, part 3: no sort gain there, 19.5-24 vs 20-24.5 ms, and the next FHIR Save ran 64-72 vs 58-62 ms with it); #tbon = on */ NATALL = /natall/.test(location.hash), utfFatal = new TextDecoder('utf-8', { fatal: true });
const ASC = new WeakMap(), ASCKEEP = /asckeep/.test(location.hash), asciiText = (x) => { if (ASCKEEP && ASC.has(x)) return ASC.get(x); let s = null; try { const b = x.bytes; if (b.length < 268435456) { const t = utfFatal.decode(b); if (t.length === b.length) s = t; } } catch (e) {} if (ASCKEEP) ASC.set(x, s); return s; };   /* not kept between sorts by default (#asckeep = keep): a kept copy of the whole column's text slowed the next Save in WebKitGTK */   /* kept beside the column, not on it: a new field on the column object slowed the next Save in WebKitGTK (FHIR Save 64.5 vs 58 ms; #notb 58) */
/* #catsort (test, Dec 10): each non-empty key becomes key + NUL + row number as two fixed 16-bit characters (counted down for Z to A, so ties stay in row order
   after the reverse); the browser's sort with no compare function then gives the same order as the compare sort (strings compare by UTF-16 units, NUL is the
   lowest unit, so a shorter key sorts first). Empty keys go last in row order. null when a key holds NUL. */
function catSort(textKeys, n, sign) { const A = [], E = []; for (let q = 0; q < n; q++) { const t = textKeys[q]; if (t == null || t === '') { E.push(q); continue; } if (t.indexOf('\0') >= 0) return null; const k = sign > 0 ? q : 4294967295 - q; A.push(t + '\0' + String.fromCharCode(k >>> 16, k & 65535)); }
  A.sort(); if (sign < 0) A.reverse(); const idx = new Int32Array(n); let i = 0; for (const s of A) { const L = s.length, k = (s.charCodeAt(L - 2) * 65536) + s.charCodeAt(L - 1); idx[i++] = sign > 0 ? k : 4294967295 - k; } for (const q of E) idx[i++] = q; return idx; }
/* label/text ranks sorted (UQ): rows in order with their ranks as K. Kept apart from the number path so sortPart's key array stays one array (a reassigned key slowed
   the taxi number sort in Chromium, 50-57 vs 64-86 ms). Big pieces reorder in place, as the number path does. */
function gatherSorted(key, sid, row, idx, spare, n, text = null) { const ipm = /sortinplace=(\d+)/.exec(location.hash), inPlace = n > (ipm ? +ipm[1] : 4000000);
  if (!inPlace) { const K = new Float64Array(n), S = new Int32Array(n), R = new Int32Array(n); for (let q = 0; q < n; q++) { const j = idx[q]; K[q] = key[j]; S[q] = sid[j]; R[q] = row[j]; } return { K, S, R, text }; }
  for (let q = 0; q < n; q++) { let j = idx[q]; if (j < 0 || j === q) continue; const k0 = key[q], s0 = sid[q], r0 = row[q]; let d = q; while (j !== q) { key[d] = key[j]; sid[d] = sid[j]; row[d] = row[j]; idx[d] = ~j; d = j; j = idx[d]; } key[d] = k0; sid[d] = s0; row[d] = r0; idx[d] = ~q; }
  return { K: key, S: sid, R: row, text }; }
let SORTUQ = null; const rankFor = (ds, used, at) => { const a = new Float64Array(ds.length); for (let k = 0; k < a.length; k++) if (!used || used[k]) a[k] = at.get(ds[k]); return a; };
/* Dec 10: text and label sorts run in their own function; number and file-order sorts run the unchanged earlier function (one bigger function made the
   taxi number sort slower in Chromium, 43.5-48 vs 50.5-55.5 ms over 8 rounds) */
function sortPart(col, dir) { if (dir !== 'none') { const c = colIdx(col); for (const raw of shards.values()) if (raw.kind[c] === 'dict' || qview(raw).kind[c] === 'text') return sortPartText(col, dir); } return sortPartNum(col, dir); }
function sortPartText(col, dir) {   // this owner's kept rows, sorted: keys + (shard, row); empties last; ties in file order (shard id, row). Whole numbers and dict codes read directly.
  const c = colIdx(col); let n = 0; const ids = [...shards.keys()].sort((a, b) => a - b); for (const id of ids) { const sh = shards.get(id), rows = rowsOf(sh); n += rows ? rows.length : sh.n; }
  if (dir !== 'none' && !/nobigsort/.test(location.hash)) { const bm = /sortinplace=(\d+)/.exec(location.hash); if (n > (bm ? +bm[1] : 4000000) && ids.every((id) => { const raw = shards.get(id); return raw.kind[c] === 'whole' || (raw.kind[c] !== 'dict' && qview(raw).kind[c] !== 'text'); })) return sortBigNum(c, ids, n, dir === 'desc' ? -1 : 1); }
  const key = new Float64Array(n), sid = new Int32Array(n), row = new Int32Array(n); let textKeys = null, rank = null, i = 0;
  const allDict = ids.every((id) => { const raw = shards.get(id); return raw.kind[c] === 'dict' || qview(raw).kind[c] !== 'text'; });
  let rankOf = null, UQ = null; const usedBy = new Map(); if (allDict && dir !== 'none' && ids.some((id) => shards.get(id).kind[c] === 'dict')) {   // one sorted list of the distinct entries: rows sort by rank (same order as comparing the strings)
    /* only the entries the kept rows use are ranked (Dec 10): SEC sort by tag after a filter ranked every tag of the table, 26-28 ms per helper in Firefox; #nouseddict = all entries */
    const u = new Set(); for (const id of ids) { const raw = shards.get(id); if (raw.kind[c] !== 'dict') continue; const x = raw.cols[c], rows = rowsOf(raw); if (!rows || /nouseddict/.test(location.hash)) { const ds = dictStr(x); for (const t of ds) u.add(t); usedBy.set(id, { used: null, str: ds }); continue; }
      const N = x.dict.off.length - 1, cd = x.codes, used = new Uint8Array(N), str = x._s || new Array(N), v = x._s ? null : { bytes: x.dict.bytes, start: x.dict.off, end: x.dict.off.subarray(1) }; for (let q = 0; q < rows.length; q++) used[cd[rows[q]]] = 1;
      for (let k = 0; k < N; k++) if (used[k]) { if (v) str[k] = cellText(v, k); u.add(str[k]); } usedBy.set(id, { used, str }); }
    const L = [...u].sort(), at = new Map(); L.forEach((t, j) => at.set(t, t ? j : NaN)); rankOf = at; rank = new Float64Array(n);
    if (!/nouq/.test(location.hash) && ids.every((id) => shards.get(id).kind[c] === 'dict')) UQ = L; }   /* every shard a label column: send the sorted entries once and a rank per row, not a string per row */
  for (const id of ids) { const raw = shards.get(id), sh = qview(raw), rows = rowsOf(raw), m = rows ? rows.length : raw.n, rk = raw.kind[c];
    if (dir === 'none') { for (let q = 0; q < m; q++, i++) { sid[i] = id; row[i] = rows ? rows[q] : q; } continue; }   /* file order: no keys read */
    if (rk === 'whole') { const v = raw.cols[c].v, nb = raw.cols[c].nullBits; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; key[i] = nb && isNull(nb, r) ? NaN : v[r]; } continue; }
    if (rk === 'dict' && UQ) { const ub = usedBy.get(id), cd = raw.cols[c].codes, rr = rankFor(ub.str, ub.used, rankOf); for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; rank[i] = rr[cd[r]]; } continue; }
    if (rk === 'dict') { const ds = dictStr(raw.cols[c]), cd = raw.cols[c].codes, tk = textKeys ||= new Array(n), rr = rankOf ? rankFor(ds, (usedBy.get(id) || {}).used, rankOf) : null; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; const k = cd[r]; tk[i] = ds[k]; if (rr) rank[i] = rr[k]; } continue; }
    const x = sh.cols[c], tk = sh.kind[c] === 'text', AS = tk && TB ? asciiText(x) : null; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; if (tk) (textKeys ||= new Array(n))[i] = AS ? AS.substring(x.start[r], x.end[r]) : cellText(x, r); else key[i] = x[r]; } }
  const sign = dir === 'desc' ? -1 : 1; let idx, spare = null, TS = null;   /* spare: the radix sort's two key-word arrays, reused for the shard and row lists */
  if (dir === 'none') idx = null;
  else if (UQ) idx = rankIdx(rank, UQ.length, sign);
  else if (!textKeys) { let hl; [idx, ...hl] = radixIdx(key, sign); spare = hl; }
  else if (rank) { let hl; [idx, ...hl] = radixIdx(rank, sign); spare = hl; }
  else if (!/nonatsort/.test(location.hash) && (TS = textSet(textKeys, n, NATALL))) {   /* text (Dec 10): the browser's own sort of the distinct strings (same order as <), then rows placed by rank, ties in file order;
       no JavaScript compare per pair (grants sort by name: 5-6 ms per helper). The sorted distinct strings go to the coordinator as uq with a rank per row. #nonatsort = old */
    const T = TS.T, U = Array.from(TS.u).sort(); if (U.length && U[0] === '') U.shift(); const NU = U.length, at = new Map(); for (let j = 0; j < NU; j++) at.set(U[j], j);
    rank = new Float64Array(n); for (let q = 0; q < n; q++) { const t = T[q]; rank[q] = t ? at.get(t) : NaN; } idx = rankIdx(rank, NU, sign);
    if (TS.distinct) { const text = Array.from(idx, (j) => T[j]); textKeys = null; return gatherSorted(new Float64Array(n), sid, row, idx, null, n, text); }   /* mostly distinct (#natall): rows go back with their strings, as before */
    UQ = U; }
  else if (/catsort/.test(location.hash) && n < 2147483647 && (idx = catSort(textKeys, n, sign))) {}   /* test: text + row number in one string, the browser's own sort with no compare function */
  else { idx = new Int32Array(n); for (let q = 0; q < n; q++) idx[q] = q; const A = Array.from(idx); A.sort((a, b) => { const x = textKeys[a] ?? '', y = textKeys[b] ?? ''; if (!x !== !y) return x ? -1 : 1; return (x < y ? -sign : x > y ? sign : 0) || a - b; }); idx = Int32Array.from(A); }
  if (!idx) return { K: key, S: sid, R: row, text: null };
  if (UQ) { textKeys = null; SORTUQ = UQ; return gatherSorted(rank, sid, row, idx, spare, n, null); }
  const text = textKeys ? Array.from(idx, (j) => textKeys[j] ?? '') : null; textKeys = null;
  const ipm = /sortinplace=(\d+)/.exec(location.hash), inPlace = n > (ipm ? +ipm[1] : 4000000);   /* big tables (100x): reorder in place (slower by ~40%, 1/3 less memory); otherwise gather, writing shard and row lists into the radix key-word arrays */
  if (!inPlace) { const K = new Float64Array(n), S = spare ? new Int32Array(spare[0].buffer) : new Int32Array(n), R = spare ? new Int32Array(spare[1].buffer) : new Int32Array(n); for (let q = 0; q < n; q++) { const j = idx[q]; K[q] = key[j]; S[q] = sid[j]; R[q] = row[j]; } return { K, S, R, text }; }
  spare = null;   /* in place by following cycles of idx (done slots marked ~j): no second set of key/shard/row arrays (at 100x rows that was ~800 MB per helper) */
  for (let q = 0; q < n; q++) { let j = idx[q]; if (j < 0 || j === q) continue; const k0 = key[q], s0 = sid[q], r0 = row[q]; let d = q; while (j !== q) { key[d] = key[j]; sid[d] = sid[j]; row[d] = row[j]; idx[d] = ~j; d = j; j = idx[d]; } key[d] = k0; sid[d] = s0; row[d] = r0; idx[d] = ~q; }
  return { K: key, S: sid, R: row, text };
}
function sortTopNum(col, dir, T, skip) {   // (Dec 12) only this owner's first T rows of the sorted order, in one pass with a small heap: the first page needs no more. Number and whole columns only; null = sort it all
  const c = colIdx(col), ids = [...shards.keys()].sort((a, b) => a - b), sign = dir === 'desc' ? -1 : 1;
  for (const id of ids) { if (skip && skip.has(id)) continue; const raw = shards.get(id); if (raw.kind[c] === 'dict' || qview(raw).kind[c] === 'text') return null; }
  const HK = new Float64Array(T), HS = new Int32Array(T), HR = new Int32Array(T); let h = 0, n = 0;
  const worse = (k1, s1, r1, k2, s2, r2) => { const e1 = k1 !== k1, e2 = k2 !== k2; if (e1 !== e2) return e1; if (!e1 && k1 !== k2) return sign > 0 ? k1 > k2 : k1 < k2; return s1 > s2 || (s1 === s2 && r1 > r2); };   /* true: entry 1 comes after entry 2 */
  const up = (i) => { while (i > 0) { const p = (i - 1) >> 1; if (!worse(HK[i], HS[i], HR[i], HK[p], HS[p], HR[p])) return; let t = HK[i]; HK[i] = HK[p]; HK[p] = t; t = HS[i]; HS[i] = HS[p]; HS[p] = t; t = HR[i]; HR[i] = HR[p]; HR[p] = t; i = p; } };
  const down = (i) => { for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h && worse(HK[l], HS[l], HR[l], HK[m], HS[m], HR[m])) m = l; if (r < h && worse(HK[r], HS[r], HR[r], HK[m], HS[m], HR[m])) m = r; if (m === i) return; let t = HK[i]; HK[i] = HK[m]; HK[m] = t; t = HS[i]; HS[i] = HS[m]; HS[m] = t; t = HR[i]; HR[i] = HR[m]; HR[m] = t; i = m; } };
  const put = (k, s, r) => { if (h < T) { HK[h] = k; HS[h] = s; HR[h] = r; up(h++); } else if (worse(HK[0], HS[0], HR[0], k, s, r)) { HK[0] = k; HS[0] = s; HR[0] = r; down(0); } };   /* the root is the worst kept entry */
  for (const id of ids) { const raw = shards.get(id), sh = skip && skip.has(id) ? null : qview(raw), rows = rowsOf(raw), m = rows ? rows.length : raw.n; n += m; if (!sh) continue;
    /* rows come in file order, so once the heap is full a row only gets in with a strictly better key (an equal key loses the tie); one comparison a row (#oldtop = every row through the heap) */
    const fast = !/oldtop/.test(location.hash);
    if (raw.kind[c] === 'whole') { const v = raw.cols[c].v, nb = raw.cols[c].nullBits; for (let q = 0; q < m; q++) { const r = rows ? rows[q] : q, k = nb && isNull(nb, r) ? NaN : v[r]; if (fast && h === T) { const w = HK[0]; if (k !== k || (w === w && (sign > 0 ? k >= w : k <= w))) continue; } put(k, id, r); } continue; }
    const x = sh.cols[c]; for (let q = 0; q < m; q++) { const r = rows ? rows[q] : q, k = x[r]; if (fast && h === T) { const w = HK[0]; if (k !== k || (w === w && (sign > 0 ? k >= w : k <= w))) continue; } put(k, id, r); } }
  const ix = Array.from({ length: h }, (_, i) => i).sort((a, b) => (worse(HK[a], HS[a], HR[a], HK[b], HS[b], HR[b]) ? 1 : -1));
  return { K: Float64Array.from(ix, (i) => HK[i]), S: Int32Array.from(ix, (i) => HS[i]), R: Int32Array.from(ix, (i) => HR[i]), text: null, top: T, n }; }
/* (Dec 17) WebAssembly radix sort for number keys (rb/rsort.c, built as in its first lines): same order as radixIdx (stable, empties last), 3-4x less work in the helpers' sort. #norsort = old way */
const RS64 = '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', RSON = !/norsort/.test(location.hash) && typeof WebAssembly === 'object'; let RSX = null, RSM = null; const RSDROP = /Chrome\//.test(navigator.userAgent) || /rsdrop/.test(location.hash);   /* Chromium runs out of memory with many helpers each holding WebAssembly memories; WebKitGTK re-making the memory each sort cost back the first-page gain (taxi 28-30 vs 16 ms) */
const GSORT = !/nogsort|norsort/.test(location.hash);   /* (Dec 18) the helpers' sort of number keys gathers the keys inside the WebAssembly module (blocks copied in whole, no JavaScript loop that is cold on the first sort) and sorts with 11-bit digits (less fixed work for a few hundred thousand rows); #nogsort = old way */
function gsWarm(x, sign) {   /* the gather and the 11-bit sort practised on made-up keys (WebKitGTK runs new WebAssembly code slowly at first) */
  const X = RSX || new WebAssembly.Instance(RSM ||= new WebAssembly.Module(Uint8Array.from(atob(RS64), (ch) => ch.charCodeAt(0))), {}).exports; if (!X.gat) return; const n = x.length, m = n >> 1;
  const b0 = X.base(), kp = b0, ap = kp + 8 * m, bp = ap + 8 * m, sp = bp + 8 * m, rp = sp + 4 * m, iap = rp + 4 * m, ibp = iap + 4 * m, cp = ibp + 4 * m, xp = cp + 4 * 6 * 2048, ip = xp + 8 * n, need = ip + 4 * m + 64, mem = X.memory;
  if (mem.buffer.byteLength < need) mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536)); const B = mem.buffer; new Float64Array(B, xp, n).set(x); const ix = new Int32Array(B, ip, m); for (let q = 0; q < m; q++) ix[q] = 2 * q;
  X.gat(xp, ip, m, 0, kp, sp, rp, 0); X.rsort11(kp, sp, rp, m, sign, ap, bp, iap, ibp, cp); if (RSDROP) RSX = null; else RSX = X; }
function gsortW(c, ids, n, sign) { let mx = 0, mm = 0; for (const id of ids) { const raw = shards.get(id), q = qview(raw); if (raw.kind[c] === 'dict' || raw.kind[c] === 'whole' || q.kind[c] !== 'num') return null; const x = q.cols[c]; if (!(x instanceof Float64Array) || x.length < raw.n) return null; const rows = rowsOf(raw); mx = Math.max(mx, raw.n); mm = Math.max(mm, rows ? rows.length : 0); }
  const X = RSX || new WebAssembly.Instance(RSM ||= new WebAssembly.Module(Uint8Array.from(atob(RS64), (ch) => ch.charCodeAt(0))), {}).exports; if (!X.gat) return null;
  const b0 = X.base(), kp = b0, ap = kp + 8 * n, bp = ap + 8 * n, sp = bp + 8 * n, rp = sp + 4 * n, iap = rp + 4 * n, ibp = iap + 4 * n, cp = ibp + 4 * n, xp = cp + 4 * 6 * 2048, ip = xp + 8 * mx, need = ip + 4 * mm + 64, mem = X.memory;
  if (mem.buffer.byteLength < need) mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536)); const B = mem.buffer; let at = 0;
  for (const id of ids) { const raw = shards.get(id), x = qview(raw).cols[c], rows = rowsOf(raw), m = rows ? rows.length : raw.n; if (!m) continue; new Float64Array(B, xp, raw.n).set(x.length === raw.n ? x : x.subarray(0, raw.n)); if (rows) new Int32Array(B, ip, m).set(rows); X.gat(xp, rows ? ip : 0, m, id, kp, sp, rp, at); at += m; }
  X.rsort11(kp, sp, rp, n, sign, ap, bp, iap, ibp, cp); const B2 = mem.buffer, out = { K: new Float64Array(B2, kp, n).slice(), S: new Int32Array(B2, sp, n).slice(), R: new Int32Array(B2, rp, n).slice(), text: null };
  if (RSDROP || need > 33554432) RSX = null; else RSX = X; return out; }
function rsortW(key, sid, row, sign) { const n = key.length, X = RSX || new WebAssembly.Instance(RSM ||= new WebAssembly.Module(Uint8Array.from(atob(RS64), (c) => c.charCodeAt(0))), {}).exports, b0 = X.base(), need = b0 + 40 * n + 4 * 262144 + 64, mem = X.memory; if (mem.buffer.byteLength < need) mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536));
  const kp = b0, ap = kp + 8 * n, bp = ap + 8 * n, sp = bp + 8 * n, rp = sp + 4 * n, iap = rp + 4 * n, ibp = iap + 4 * n, cp = ibp + 4 * n; let B = mem.buffer; new Float64Array(B, kp, n).set(key); new Int32Array(B, sp, n).set(sid); new Int32Array(B, rp, n).set(row);
  X.rsort(kp, sp, rp, n, sign, ap, bp, iap, ibp, cp); B = mem.buffer; key.set(new Float64Array(B, kp, n)); sid.set(new Int32Array(B, sp, n)); row.set(new Int32Array(B, rp, n)); if (RSDROP || need > 33554432) RSX = null; else RSX = X;   /* (Dec 17) Chromium keeps no WebAssembly memory is kept between sorts (the compiled code is): Chromium runs out of memory with many helpers each holding WebAssembly memories */
  return { K: key, S: sid, R: row, text: null }; }
const RSPIECE = (RD_WK || !/rswwkonly/.test(location.hash)) && !/rswone/.test(location.hash);   /* Dec 18 (lead 8): every browser now; 8- and 16-thread desktops waited on the slowest of 7-12 helpers' one-block practice at the first summary (#rswwkonly = WebKitGTK only) */   /* Dec 18: WebKitGTK compiles the sort off the helper's thread and runs the practice sorts one per task, each only while no step waits (one 30-60 ms block right after an import made the first summary wait on helpers that had not practised at page load); #rswone = one block */
function rsWarmStep(k) { if (k >= 3) return; if (busy || opQ.length) { setTimeout(() => rsWarmStep(k), 4); return; } try { const n = 8192, key = Float64Array.from({ length: n }, (_, i) => ((i * 2654435761) % 100003) / 7 - 5000 + (i % 13 === 0 ? NaN : 0)); rsortW(key, new Int32Array(n), new Int32Array(n), k & 1 ? -1 : 1); if (GSORT) gsWarm(key, k & 1 ? -1 : 1); } catch (e) { return; } setTimeout(() => rsWarmStep(k + 1), 0); }
let RSWARM = false; function rsWarm() { if (!RSON || RSWARM || /norswarm/.test(location.hash)) return; RSWARM = true; if (RSPIECE) { (RSM ? Promise.resolve() : WebAssembly.compile(Uint8Array.from(atob(RS64), (c) => c.charCodeAt(0))).then((m) => { RSM ||= m; })).then(() => setTimeout(() => rsWarmStep(0), 0), () => {}); return; } try { for (let k = 0; k < 3; k++) { const n = 8192, key = Float64Array.from({ length: n }, (_, i) => ((i * 2654435761) % 100003) / 7 - 5000 + (i % 13 === 0 ? NaN : 0)); rsortW(key, new Int32Array(n), new Int32Array(n), k & 1 ? -1 : 1); if (GSORT) gsWarm(key, k & 1 ? -1 : 1); } } catch (e) {} }   /* (Dec 17) compile the WebAssembly sort and run it a few times on small made-up keys while the tab is quiet: WebKitGTK runs new WebAssembly code slowly at first (lead 5's filter warm-up found the same). #norswarm = no warm-up */
function sortPartNum(col, dir) {   // this owner's kept rows, sorted: keys + (shard, row); empties last; ties in file order (shard id, row). Whole numbers and dict codes read directly.
  const c = colIdx(col); let n = 0; const ids = [...shards.keys()].sort((a, b) => a - b); for (const id of ids) { const sh = shards.get(id), rows = rowsOf(sh); n += rows ? rows.length : sh.n; }
  if (dir !== 'none' && !/nobigsort/.test(location.hash)) { const bm = /sortinplace=(\d+)/.exec(location.hash); if (n > (bm ? +bm[1] : 4000000) && ids.every((id) => { const raw = shards.get(id); return raw.kind[c] === 'whole' || (raw.kind[c] !== 'dict' && qview(raw).kind[c] !== 'text'); })) return sortBigNum(c, ids, n, dir === 'desc' ? -1 : 1); }
  if (GSORT && dir !== 'none' && n >= 4096 && n <= 4000000 && typeof WebAssembly === 'object') { const g = gsortW(c, ids, n, dir === 'desc' ? -1 : 1); if (g) return g; }
  const key = new Float64Array(n), sid = new Int32Array(n), row = new Int32Array(n); let textKeys = null, rank = null, i = 0;
  const allDict = ids.every((id) => { const raw = shards.get(id); return raw.kind[c] === 'dict' || qview(raw).kind[c] !== 'text'; });
  let rankOf = null; if (allDict && dir !== 'none' && ids.some((id) => shards.get(id).kind[c] === 'dict')) {   // one sorted list of the distinct entries: rows sort by rank (same order as comparing the strings)
    const u = new Set(); for (const id of ids) { const raw = shards.get(id); if (raw.kind[c] === 'dict') for (const t of dictStr(raw.cols[c])) u.add(t); }
    const L = [...u].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)), at = new Map(); L.forEach((t, j) => at.set(t, t ? j : NaN)); rankOf = at; rank = new Float64Array(n); }
  for (const id of ids) { const raw = shards.get(id), sh = qview(raw), rows = rowsOf(raw), m = rows ? rows.length : raw.n, rk = raw.kind[c];
    if (dir === 'none') { for (let q = 0; q < m; q++, i++) { sid[i] = id; row[i] = rows ? rows[q] : q; } continue; }   /* file order: no keys read */
    if (rk === 'whole') { const v = raw.cols[c].v, nb = raw.cols[c].nullBits; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; key[i] = nb && isNull(nb, r) ? NaN : v[r]; } continue; }
    if (rk === 'dict') { const ds = dictStr(raw.cols[c]), cd = raw.cols[c].codes, tk = textKeys ||= new Array(n), rr = rankOf ? Float64Array.from(ds, (t) => rankOf.get(t)) : null; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; const k = cd[r]; tk[i] = ds[k]; if (rr) rank[i] = rr[k]; } continue; }
    const x = sh.cols[c], tk = sh.kind[c] === 'text'; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; if (tk) (textKeys ||= new Array(n))[i] = cellText(x, r); else key[i] = x[r]; } }
  const sign = dir === 'desc' ? -1 : 1; let idx, spare = null;
  if (RSON && dir !== 'none' && !textKeys && n >= 4096 && n <= 4000000) return rsortW(key, sid, row, sign);   /* spare: the radix sort's two key-word arrays, reused for the shard and row lists */
  if (dir === 'none') idx = null;
  else if (!textKeys) { let hl; [idx, ...hl] = radixIdx(key, sign); spare = hl; }
  else if (rank) { let hl; [idx, ...hl] = radixIdx(rank, sign); spare = hl; }
  else { idx = new Int32Array(n); for (let q = 0; q < n; q++) idx[q] = q; const A = Array.from(idx); A.sort((a, b) => { const x = textKeys[a] ?? '', y = textKeys[b] ?? ''; if (!x !== !y) return x ? -1 : 1; return (x < y ? -sign : x > y ? sign : 0) || a - b; }); idx = Int32Array.from(A); }
  if (!idx) return { K: key, S: sid, R: row, text: null };
  const text = textKeys ? Array.from(idx, (j) => textKeys[j] ?? '') : null; textKeys = null;
  const ipm = /sortinplace=(\d+)/.exec(location.hash), inPlace = n > (ipm ? +ipm[1] : 4000000);   /* big tables (100x): reorder in place (slower by ~40%, 1/3 less memory); otherwise gather, writing shard and row lists into the radix key-word arrays */
  if (!inPlace) { const K = new Float64Array(n), S = spare ? new Int32Array(spare[0].buffer) : new Int32Array(n), R = spare ? new Int32Array(spare[1].buffer) : new Int32Array(n); for (let q = 0; q < n; q++) { const j = idx[q]; K[q] = key[j]; S[q] = sid[j]; R[q] = row[j]; } return { K, S, R, text }; }
  spare = null;   /* in place by following cycles of idx (done slots marked ~j): no second set of key/shard/row arrays (at 100x rows that was ~800 MB per helper) */
  for (let q = 0; q < n; q++) { let j = idx[q]; if (j < 0 || j === q) continue; const k0 = key[q], s0 = sid[q], r0 = row[q]; let d = q; while (j !== q) { key[d] = key[j]; sid[d] = sid[j]; row[d] = row[j]; idx[d] = ~j; d = j; j = idx[d]; } key[d] = k0; sid[d] = s0; row[d] = r0; idx[d] = ~q; }
  return { K: key, S: sid, R: row, text };
}
function gatherPart(pos, S, R, kinds) {   // the given rows of this owner, in the given order: columns for Save. kinds: global kind per column (text wins)
  const n = S.length, out = [];
  for (let c = 0; c < headers.length; c++) {
    if (kinds[c] === 'text') { let tb = 0; for (let i = 0; i < n; i++) { const sh = qshards.get(S[i]); tb += sh.kind[c] === 'text' ? sh.cols[c].end[R[i]] - sh.cols[c].start[R[i]] : 24; } const bytes = new Uint8Array(tb), off = new Int32Array(n + 1); let at = 0;
      for (let i = 0; i < n; i++) { const sh = qshards.get(S[i]), x = sh.cols[c], r = R[i]; off[i] = at; if (sh.kind[c] === 'text') { bytes.set(x.bytes.subarray(x.start[r], x.end[r]), at); at += x.end[r] - x.start[r]; } else { const v = x[r]; if (v === v) { const s = sh.kind[c] === 'ts' ? tsText(v, c) : String(v); for (let q = 0; q < s.length; q++) bytes[at++] = s.charCodeAt(q); } } }
      off[n] = at; out.push({ bytes: bytes.subarray(0, at), off });
    } else { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = qshards.get(S[i]).cols[c][R[i]]; out.push(a); }
  }
  return { pos, cols: out };
}
let qLoad = null;   // the query modules load right after this owner's parse, so the first summarize does not wait for them (about 0.2 s)
const loadQ = () => qLoad ||= Promise.all([import('../src/query/query.mjs'), import('../src/query/derive.mjs')]).then(([q, d]) => { self.__matches = q.matches; self.__deriveNum = (fn) => (s) => d.derive([s], 1, fn)[0]; self.__deriveText = (fn, s) => { const v = d.derive([s], 1, fn)[0]; return v == null ? '' : String(v); }; });
function memPart() {
  const seen = new Set(), o = { cols: 0, view: 0, packed: 0, raw: 0, sel: 0, other: 0 };
  const add = (k, v, d) => { if (!v || d > 4) return; if (ArrayBuffer.isView(v)) { if (!seen.has(v.buffer)) { seen.add(v.buffer); o[k] += v.buffer.byteLength; } return; } if (v instanceof ArrayBuffer) { if (!seen.has(v)) { seen.add(v); o[k] += v.byteLength; } return; } if (typeof v === 'object') for (const key of Object.keys(v)) { const ds = Object.getOwnPropertyDescriptor(v, key); if (ds && 'value' in ds) add(k, ds.value, d + 1); } };
  for (const sh of shards.values()) { if (sh.cold) { o.cold = (o.cold || 0) + sh.cold.bytes; o.coldShards = (o.coldShards || 0) + 1; continue; } for (let c = 0; c < sh.cols.length; c++) { const k = 'c_' + (sh.plan[c] ? sh.plan[c].kind + (sh.plan[c].fmt ? sh.plan[c].fmt : '') : 'derived') + '_' + (headers[c] || c); if (o[k] == null) o[k] = 0; add('cols', sh.cols[c], 0); const vw = (v, d) => { if (!v || d > 3) return 0; if (ArrayBuffer.isView(v)) return v.byteLength; let t = 0; if (typeof v === 'object') for (const key of Object.keys(v)) if (key !== 'start' && key !== 'end') t += vw(v[key], d + 1); return t; }; o[k] += vw(sh.cols[c], 0); } if (sh.q) add('view', sh.q, 0); }
  o.lru = lruBytes; o.coldMs = Math.round(coldMs) * 1048576; o.deepMs = Math.round(deepMs) * 1048576; for (const sh of shards.values()) if (sh.cold && sh.cold.deep) { o.deep = (o.deep || 0) + sh.cold.deep.byteLength; } for (const v of packed.values()) add('packed', v, 0); for (const v of RAW.values()) add('raw', v, 0); o.rawc = 0; for (const v of RAWC.values()) add('rawc', v, 0); for (const v of sel.values()) add('sel', v, 0);
  return o;
}
const opQ = []; let opRun = null;
let FULLC = null, FULLP = null;   /* (Dec 12) after a quick first-rows sort pick, the whole sort is worked out at the next quiet moment and kept, so "all rows" never sorts twice (a step taken right after the sort paid for the pick plus a second sort: Chromium e-com +5% in the timing flow). Any other step drops it. #nofullc = old way */
let FULLROWS = false; function fullPre(col, dir) { FULLC = null; FULLROWS = false; if (/nofullc/.test(location.hash)) return; const tok = {}, t0 = performance.now(); FULLP = tok; const go = () => { if (FULLP !== tok) return; if (opQ.length || opRun || (!FULLROWS && performance.now() - t0 < 40)) return setTimeout(go, 4);   /* the first page's rows go first */ SORTUQ = null; const part = sortPart(col, dir); if (SORTUQ) { part.uq = SORTUQ; SORTUQ = null; } if (FULLP === tok) FULLC = { col, dir, part }; }; setTimeout(go, 4); }
async function runOp(m) {
  if (!TOPSAFE.has(m.op)) TOPC.clear();
  if (m.op !== 'rows' && m.op !== 'mem' && !(m.op === 'sort' && !m.top)) { FULLC = null; FULLP = null; } if (m.op === 'rows') FULLROWS = true;
  opT0 = performance.now(); opEp++; if (lruBytes > LRUMAX) trimLRU(null); busy++; try {
    if (!self.__matches) await loadQ();
    const e0 = performance.now(); await ensureFor(m); if (/lzlog/.test(location.hash)) { const e1 = performance.now(), op = m.op, n = LZT.n, rd = Math.round(LZT.rd), cv = Math.round(LZT.cv); LZT.rd = LZT.cv = LZT.n = 0; setTimeout(() => fetch('/post', { method: 'POST', body: JSON.stringify({ lz: op, at: Math.round(e0), ens: Math.round(e1 - e0), all: Math.round(lastOpMs), rd, cv, n }) }), 0); } let part = null;
    if (m.op === 'filter') { applyFilter(m.filters); let k = 0; for (const s of shards.values()) k += rowsOf(s) ? rowsOf(s).length : s.n; part = { count: k, per: m.per ? Array.from(shards.values(), (s) => [s.id, rowsOf(s) ? rowsOf(s).length : s.n]) : undefined }; }
    else if (m.op === 'numc') { const c = colIdx(m.col), parts = []; for (const sh of shards.values()) { const v = qview(sh).cols[c]; parts.push([sh.id, Float64Array.from(v)]); } self.postMessage({ t: 'part', qid: m.qid, part: { parts } }, parts.map((x) => x[1].buffer)); return; }   /* (Dec 18) a number column as numbers, for the page's remembered copy after a Save (worker.js ncBuild) */
    else if (m.op === 'gjoin') { if (pjOff) pjOff(); part = pileJoinPart(m.L, m.top); const tr = part.L.flatMap((x) => [x.kb.buffer, x.ko.buffer, x.kh.buffer, x.flat.buffer]); if (part.gp) tr.push(part.gp.buffer, part.gg.buffer, part.cnt.buffer); self.postMessage({ t: 'part', qid: m.qid, part }, tr); return; }
    else if (m.op === 'group') { self.__np = m.np || 0; part = groupPart(m.key, m.aggs, m.filters, m.key2); self.__np = 0; if (part) part.dt = dtOf(m); if (part && part.pl) { if (!pjOff) pjHold(); self.postMessage({ t: 'part', qid: m.qid, part }, part.pl.flatMap((x) => [x.kb.buffer, x.ko.buffer, x.kh.buffer, x.flat.buffer])); return; } if (part && part.kb) { self.postMessage({ t: 'part', qid: m.qid, part }, [part.kb.buffer, part.ko.buffer, part.kh.buffer, part.flat.buffer]); return; } if (part && part.nk) { self.postMessage({ t: 'part', qid: m.qid, part }, [part.nk.buffer, part.flat.buffer]); return; } }
    else if (m.op === 'derive') { deriveCol(m.source, m.fn, m.name); part = { dt: dtOf(m) }; }
    else if (m.op === 'gatherAll') { const cols = [], tr = [], sh0 = anyLazy() ? [] : [...shards.values()];   // one-place summaries: this owner's label columns (codes + labels) and number columns (as decimals, empty = NaN), piece by piece
      for (let c = 0; c < headers.length; c++) { const per = []; for (const raw of sh0) { const k = raw.kind[c], x = raw.cols[c]; if (k === 'dict') { const codes = Int32Array.from(x.codes); tr.push(codes.buffer); per.push({ codes, labels: dictStr(x) }); continue; }
          const sh = qview(raw); if (sh.kind[c] === 'num') { const v = Float64Array.from(sh.cols[c]); tr.push(v.buffer); per.push({ v }); continue; } if (k === 'whole') { const v = new Float64Array(raw.n), w = x.v, nb = x.nullBits; for (let r = 0; r < raw.n; r++) v[r] = nb && isNull(nb, r) ? NaN : w[r]; tr.push(v.buffer); per.push({ v }); continue; } per.length = 0; break; }
        cols.push(per.length === sh0.length ? per : null); }
      part = { n: sh0.reduce((a, r) => a + r.n, 0), cols: sh0.length ? cols : null }; self.postMessage({ t: 'part', qid: m.qid, part }, tr); return; }
    else if (m.op === 'mem') part = memPart();   /* memory held by this owner, by kind, in bytes (each buffer counted once) */
    else if (m.op === 'sort') { SORTUQ = null; const fc = !m.top && FULLC && FULLC.col === m.col && FULLC.dir === m.dir ? FULLC.part : null; FULLC = null; FULLP = null; const tc = !fc && m.top && m.top <= 1024 && m.dir !== 'none' && TOPC.get(m.col + '|' + m.dir + '|' + topSig()); part = fc || (tc && noFilter() ? { K: tc.K.slice(0, m.top), S: tc.S.slice(0, m.top), R: tc.R.slice(0, m.top), text: null, top: m.top, n: tc.n } : null) || (m.top && m.dir !== 'none' && sortTopNum(m.col, m.dir, m.top)) || sortPart(m.col, m.dir); if (m.cap && part && !part.top && part.S.length > m.cap) { const n0 = part.S.length; part = { K: part.K.slice(0, m.cap), S: part.S.slice(0, m.cap), R: part.R.slice(0, m.cap), text: part.text ? part.text.slice(0, m.cap) : null, top: m.cap, n: n0 }; SORTUQ = null; }   /* (Dec 17) remembered first page: only the first rows of a whole sort */ if (m.top && part && part.top && !m.cap) fullPre(m.col, m.dir); if (fc) { pgCells(part, m); self.postMessage({ t: 'part', qid: m.qid, part }, [part.K.buffer, part.S.buffer, part.R.buffer]); return; } if (SORTUQ) { part.uq = SORTUQ; SORTUQ = null; } pgCells(part, m); self.postMessage({ t: 'part', qid: m.qid, part }, [part.K.buffer, part.S.buffer, part.R.buffer]); return; }
    else if (m.op === 'gather') { part = gatherPart(m.pos, m.S, m.R, m.kinds); self.postMessage({ t: 'part', qid: m.qid, part }, [part.pos.buffer].concat(part.cols.map((x) => (x.off ? x.bytes.buffer : x.buffer)))); return; }
    else if (m.op === 'csv') { const d = m.d, lines = new Array(m.S.length), C = headers.length; for (let i = 0; i < m.S.length; i++) { const sh = shards.get(m.S[i]), r = m.R[i]; let line = csvCell(sh, 0, r, d); for (let c = 1; c < C; c++) line += d + csvCell(sh, c, r, d); lines[i] = line; } part = { text: lines.join('\r\n') + (lines.length ? '\r\n' : '') }; }
    else if (m.op === 'csvb') { const c0 = performance.now(); part = csvBytes(m.S, m.R, m.d); part.ms = performance.now() - c0; part.wait = c0 - e0; const bb = part.bytes.buffer.byteLength === part.bytes.length ? part.bytes : part.bytes.slice(); part.bytes = bb; self.postMessage({ t: 'part', qid: m.qid, part }, [bb.buffer, part.lens.buffer]); return; }
    else if (m.op === 'pq') { part = await pqPart(m); const tr = part.tr; delete part.tr; self.postMessage({ t: 'part', qid: m.qid, part }, tr); return; }
    else if (m.op === 'pqwarm') { part = await pqWarm(); }
    else if (m.op === 'pqg') { part = pqGather(m); const tr = part.tr; delete part.tr; self.postMessage({ t: 'part', qid: m.qid, part }, tr); return; }
    else if (m.op === 'pqe') { part = await pqEncode(m); const tr = part.tr; delete part.tr; self.postMessage({ t: 'part', qid: m.qid, part }, tr); return; }
    else if (m.op === 'selR') { part = { R: Int32Array.from(m.R, (x, i) => { const rs = rowsOf(shards.get(m.S[i])); return rs ? rs[x] : x; }) }; }   /* file rows of kept rows (the page builds block 0's rows from the columns it already holds) */
    else if (m.op === 'rows') { if (m.sel) m.R = Int32Array.from(m.R, (x, i) => { const rs = rowsOf(shards.get(m.S[i])); return rs ? rs[x] : x; });   /* sel: R counts kept rows of the shard, not file rows */
      const ca = m.cols ? m.cols[0] : 0, cb = m.cols ? m.cols[1] : headers.length;   /* a page that names its columns: only those are read and sent (the others are empty) */
      const few = anyLazy() ? await lzRows(m.S, m.R, m.cols ? headers.slice(ca, Math.min(cb, LZC ? LZC.length : cb)) : null) : null, out = []; for (let i = 0; i < m.S.length; i++) { const sh = shards.get(m.S[i]), r = m.R[i], row = [], f = few && few.get(m.S[i]), fs = f ? f.sh : sh, fr = f ? f.at.get(r) : r; for (let c = 0; c < headers.length; c++) { if (c < ca || c >= cb) row.push(''); else if (c < sh.plan.length) { const uf = f && (!f.has || f.has.has(c)); if (!uf && sh.cols[c] === undefined) await ensure([sh.id], [c]); row.push(uf ? RbParse.cellText(fs, sh.plan, c, fr) : RbParse.cellText(sh, sh.plan, c, r)); } else row.push(derivedText(sh, c, r)); } out.push(row); } part = { rows: out, R: m.R }; }
    else if (m.op === 'packCols') { await LfcPack.init(); const r = await LfcPack.packBlock(m.cols, m.o); self.postMessage({ t: 'part', qid: m.qid, part: r }, [r.buffer]); return; }
    self.postMessage({ t: 'part', qid: m.qid, part });
  } catch (err) { self.postMessage({ t: 'part', qid: m.qid, error: String(err && err.message || err) }); } finally { busy--; lastOpMs = performance.now() - opT0; }
}
let lastOpMs = 0, opT0 = 0;
const dtOf = (m) => ({ w: m.at ? Math.round(performance.timeOrigin + opT0 - m.at) : -1, ms: Math.round(performance.now() - opT0), pk: cur, pq: packQ.length, idle: idle ? 1 : 0 });   /* (Dec 18, lead 8) timing only, for device runs: how long a summary or add column waited to start in this helper (w), ran (ms), and whether storing was packing a piece (pk = piece id, -1 none; pq = pieces left; idle) */
const prevOn = self.onmessage;
// lfc-pack's WebAssembly compiled once by the coordinator and shared (LfcPack.modules, lfc-pack 1.8.2): owners init lfc-pack with those modules,
// so browsers that share compiled code between copies (Chromium, WebKitGTK) also share the coordinator's one warm-up (#noshmod: each owner compiles its own)
if (!/noshmod/.test(location.hash)) { const _i = LfcPack.init; let res; const got = new Promise((r) => { res = r; }); LfcPack.init = (o) => got.then((mods) => _i(Object.assign({}, o || {}, { modules: mods }))); self.__lfcmods = res; }
self.onmessage = (ev) => { LASTMSG = performance.now(); const m = ev.data; if (m.t !== 'warm' && m.t !== 'lfcmods' && m.t !== 'pairsmod' && m.t !== 'lzpre' && m.t !== 'pwarmEarly') JOB = true; if (m.t === 'pwarmEarly' && PWK) setTimeout(pwkWarm, 0); if (m.t === 'pairsmod') { if (!PX) PX = WebAssembly.Module.imports(m.mod).length ? (SHM1 ? shmWrap(new WebAssembly.Instance(m.mod, { env: { memory: SHM1 } }).exports) : null) : (SHM1 ? null : new WebAssembly.Instance(m.mod, {}).exports); return; } if (m.t === 'lfcmods') { self.__lfcmods && self.__lfcmods(m.mods); return; } if (m.t === 'q') { BGQ = false; LASTQ = performance.now(); if (m.op === 'pqe') opQ.unshift(m); else opQ.push(m); if (!opRun) opRun = (async () => { while (opQ.length) await runOp(opQ.shift()); opRun = null; })(); } else prevOn(ev); };
