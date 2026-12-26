// rb/parse.js: the rebuild's read-in step (read-in thread). Copyright (c) 2026 LFC Foundry. MIT License.
// Classic script (importScripts) or module side effect: sets self.RbParse.
(function () {
'use strict';
// makeParser(wasmModule) -> { parseRange(bytes, plan, delim, enc) }   runs inside an owner; the shard stays there.
// sample(bytes, isWholeFile) -> { delim, enc, headers, hdrEnd, plan }   runs in the coordinator on the first 64 KB.
// cellText(shard, plan, c, r) -> the cell as text (exactly the file's text for every kind; used by checks, display and CSV export).
// Plan entries: { kind: 'text' | 'dict' | 'whole' | 'number' | 'date', fmt }   (fmt: number 0 = String(v), d = toFixed(d); date: see rbparse.c)
const KIND = { text: 0, dict: 1, whole: 2, number: 3, date: 4 };
const KNAME = ['text', 'dict', 'whole', 'number', 'date'];

function makeParser(mod) {
  const X = new WebAssembly.Instance(mod, WebAssembly.Module.imports(mod).length ? { env: { memory: self.__SHM1 } } : {}).exports;   // rbparse-shm.wasm shares the helper's one memory (owner.js SHM1)
  // bytes: Uint8Array of whole lines (the range); returns { shard, plan (possibly widened), widened: [col...] }
  // shard.badUtf8: read as UTF-8 but a cell was not valid UTF-8 (the file is then Windows-1252: parse again every range with shard.hasHigh)
  function parseRange(bytes, plan, delim, enc) {
    plan = plan.map((p) => Object.assign({}, p)); const n = plan.length, widened = [];
    X.setup(n, delim.charCodeAt(0), enc === 'windows-1252' ? 1 : 0);
    for (let guard = 0; guard < 4 * n + 4; guard++) {
      for (let c = 0; c < n; c++) X.set_col(c, KIND[plan[c].kind], plan[c].fmt | 0);
      const at = X.input(bytes.length); if (!at) throw new Error('rbparse: out of memory');
      new Uint8Array(X.memory.buffer, at, bytes.length).set(bytes);
      if (X.parse(bytes.length)) break;
      const c = X.widen_col(), k = X.widen_kind(); if (k >= 254) throw new Error('rbparse: out of memory');
      const was = plan[c]; plan[c] = { kind: KNAME[k], fmt: 0 }; if ((KNAME[k] === 'text' || KNAME[k] === 'dict') && numish(was)) plan[c].numText = 1; widened.push(c);   /* a number column that met a cell it cannot keep exactly (12.50 next to 12.5) stays text but still filters by value, as live Workbench does */
    }
    const base = X.finish(), len = X.image_len(); if (!base && len) throw new Error('rbparse: out of memory');
    const buf = X.memory.buffer.slice(base, base + len);   // the ONE copy out of the reader: one ArrayBuffer per shard
    const CN = X.cnto ? new Uint32Array(X.memory.buffer, X.cnto(), n) : null; const R = X.rows(), D = new Uint32Array(X.memory.buffer, X.desc(), n * 8), S = new Float64Array(X.memory.buffer, X.stat(), n * 2);
    const cols = [], meta = [];
    for (let c = 0; c < n; c++) {
      const d = D.subarray(c * 8, c * 8 + 8), k = d[0];
      if (k === 3 || k === 4) cols.push(new Float64Array(buf, d[1], R));
      else if (k === 2) cols.push({ v: new Int32Array(buf, d[1], R), nullBits: d[4] ? new Uint8Array(buf, d[3], d[4]) : null });
      else if (k === 1) cols.push({ codes: d[2] === R * 2 ? new Uint16Array(buf, d[1], R) : new Uint32Array(buf, d[1], R), dict: { bytes: new Uint8Array(buf, d[3], d[4]), off: new Int32Array(buf, d[5], d[7] + 1) }, cnt: CN ? new Int32Array(buf, CN[c], d[7]) : null });
      else cols.push({ bytes: new Uint8Array(buf, d[1], d[2]), off: new Int32Array(buf, d[3], R + 1) });
      let empty = d[7] > 0; if (k === 1) { const o = cols[c].dict.off; empty = false; for (let j = 0; j < d[7]; j++) if (o[j + 1] === o[j]) { empty = true; break; } }   // empty: this range has an empty cell in the column (the column table's empty_cells)
      meta.push(k === 1 ? { nulls: -1, distinct: d[7], empty } : k === 0 ? { nulls: d[7], empty } : { nulls: d[7], min: S[c * 2], max: S[c * 2 + 1], empty });
    }
    for (let c = 0; c < n; c++) if (plan[c].kind === 'dict' && plan[c].tryDict && meta[c].distinct > Math.max(256, R / 4)) {   // tried as labels but too varied here: plain text from now on
      const t = dictToText(cols[c], R); cols[c] = t.col; meta[c] = { nulls: t.nulls }; plan[c] = plan[c].numText ? { kind: 'text', fmt: 0, numText: 1 } : { kind: 'text', fmt: 0 }; widened.push(c); }
    for (let c = 0; c < n; c++) if (plan[c].blank && meta[c].nulls !== R) delete plan[c].blank;
    for (let c = 0; c < n; c++) if (plan[c].numText && !plainNums(cols[c], R)) delete plan[c].numText;   /* every cell of this range must be a plain number (no 007, no N/A), as live Workbench keeps such a column as text */
    return { shard: { n: R, buf, cols, padded: X.padded(),  truncated: X.truncated(), open: X.open_quote() & 1, extra: X.open_quote() >> 1, hasHigh: !!X.had_high(), badUtf8: !!X.bad_utf8() }, meta, plan, widened };
  }
  return { parseRange };
}

// ---- cell text (the file's text) ----
const dec8 = new TextDecoder();
const p2 = (x) => (x < 10 ? '0' : '') + x;
function dateText(ms, f) {
  const t = f & 15, d = new Date(ms), Y = d.getUTCFullYear(), M = d.getUTCMonth() + 1, D = d.getUTCDate(), h = d.getUTCHours(), mi = d.getUTCMinutes(), s = d.getUTCSeconds(), ml = d.getUTCMilliseconds();
  if (t === 1) return Y + '-' + p2(M) + '-' + p2(D);
  if (t === 2) { let o = Y + '-' + p2(M) + '-' + p2(D) + ((f >> 4) & 1 ? 'T' : ' ') + p2(h) + ':' + p2(mi); if ((f >> 5) & 1) o += ':' + p2(s); const fw = (f >> 8) & 15; if (fw) o += '.' + (String(ml).padStart(3, '0') + '000000').slice(0, fw); if ((f >> 12) & 1) o += 'Z'; return o; }
  let o = ((f >> 4) & 1 ? p2(M) : M) + '/' + ((f >> 5) & 1 ? p2(D) : D) + '/' + Y;
  if ((f >> 6) & 1) { o += ' ' + ((f >> 7) & 1 ? p2(h) : h) + ':' + p2(mi); if ((f >> 8) & 1) o += ':' + p2(s); }
  return o;
}
function cellText(sh, plan, c, r) {
  const x = sh.cols[c], p = plan[c];
  if (p.kind === 'number') { const v = x[r]; return v !== v ? '' : p.fmt ? v.toFixed(p.fmt) : String(v); }
  if (p.kind === 'date') { const v = x[r]; return v !== v ? '' : dateText(v, p.fmt); }
  if (p.kind === 'whole') return x.nullBits && (x.nullBits[r >> 3] >> (r & 7)) & 1 ? '' : String(x.v[r]);
  if (p.kind === 'dict') { const k = x.codes[r]; return dec8.decode(x.dict.bytes.subarray(x.dict.off[k], x.dict.off[k + 1])); }
  return dec8.decode(x.bytes.subarray(x.off[r], x.off[r + 1]));
}

// ---- sampling: first 64 KB, plain JavaScript (target under 50 ms) ----
function splitLines(text, delim) {   // RFC 4180 rows (quotes, "" escapes, line breaks inside quotes)
  const rows = []; let row = [], cell = '', q = false, i = 0, quoted = false; const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; } cell += ch; i++; continue; }
    if (ch === '"' && cell === '' && !quoted) { q = true; quoted = true; i++; continue; }
    if (ch === delim) { row.push(cell); cell = ''; quoted = false; i++; continue; }
    if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; quoted = false; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const RE_LOOSE = /^-?(0|[1-9]\d*)(\.\d+)?$/, numish = (p) => !!p && (p.kind === 'number' || p.kind === 'whole' || !!p.numText);   // numText: kept as text (exact cells) but every sampled cell is a plain number, so >, >=, <, <= compare by value
const RE_WHOLE = /^-?(0|[1-9]\d{0,9})$/, RE_FREE = /^-?(0|[1-9]\d*)(\.\d*[1-9])?$/;
// Two columns with one name would share one place (columns are kept by name), so the second replaced the first. Unique headings are left as they are.
function uniqNames(h) {
  if (new Set(h).size === h.length) return h;
  const used = new Set(), own = new Set(h);
  return h.map((raw, i) => { const base = String(raw).trim() ? String(raw) : 'column_' + (i + 1); let name = base, k = 2; while (used.has(name) || (name !== raw && own.has(name))) name = base + '_' + k++; used.add(name); return name; });
}
function guessDate(vals) {
  const v = vals[0]; let m;
  if (/^\d{4}-\d\d-\d\d$/.test(v)) return 1;
  if ((m = /^\d{4}-\d\d-\d\d([ T])\d\d:\d\d(:\d\d)?(?:\.(\d{1,9}))?(Z)?$/.exec(v))) return 2 | (m[1] === 'T' ? 16 : 0) | (m[2] ? 32 : 0) | ((m[3] ? m[3].length : 0) << 8) | (m[4] ? 4096 : 0);
  if ((m = /^(\d{1,2})\/(\d{1,2})\/\d{4}(?: (\d{1,2}):\d\d(:\d\d)?)?$/.test(v))) {
    const pad = (k) => vals.some((x) => { const y = /^(\d{1,2})\/(\d{1,2})\/\d{4}(?: (\d{1,2}):)?/.exec(x); return y && y[k] && y[k].length === 2 && y[k][0] === '0'; });
    const t = / \d{1,2}:\d\d/.test(v);
    return 3 | (pad(1) ? 16 : 0) | (pad(2) ? 32 : 0) | (t ? 64 : 0) | (t && pad(3) ? 128 : 0) | (/:\d\d:\d\d$/.test(v) ? 256 : 0);
  }
  return 0;
}
function sample(bytes, wholeFile, want) {   // want: a delimiter picked by hand (',', '\t', ';', '|'); otherwise detected
  let enc = 'utf-8', cut = bytes.length;
  if (!wholeFile) { const k = bytes.lastIndexOf(10); if (k > 0) cut = k + 1; }
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, cut)); } catch { enc = 'windows-1252'; text = new TextDecoder('windows-1252').decode(bytes.subarray(0, cut)); }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split('\n', 30); let delim = ',', best = -1, loose = 0, looseD = ',';
  if ([',', '\t', ';', '|'].includes(want)) { delim = want; best = 1; } else for (const d of [',', '\t', ';', '|']) { const det = text.slice(0, 16384), rs = splitLines(det, d); if (det.length < text.length || !wholeFile) rs.pop(); const cnt = rs.slice(0, 30).map((r) => r.length - 1);   /* cells counted with quotes understood: a quoted comma is not a delimiter */
    if (cnt.length && cnt[0] > 0 && cnt.every((x) => x === cnt[0]) && cnt[0] > best) { best = cnt[0]; delim = d; } if (cnt.length && cnt[0] > 0 && cnt[0] > loose) { loose = cnt[0]; looseD = d; } }
  if (best < 0 && loose > 0) { best = loose; delim = looseD; }   /* rows of uneven length: the delimiter of the header row */
  const rows = splitLines(text, delim); if (!wholeFile && rows.length > 1) rows.pop();
  const raw = rows[0] || [], headers = uniqNames(raw), body = rows.slice(1), n = headers.length, plan = [];
  for (let c = 0; c < n; c++) {
    const vals = body.map((r) => (r[c] == null ? '' : r[c])), ne = vals.filter((v) => v !== '');
    if (!ne.length) { plan.push({ kind: 'text', fmt: 0, numText: 1, blank: 1 }); continue; }   /* nothing filled in yet: each range decides (blank = still nothing filled), so numbers that start far down the file sort and filter by value */
    if (ne.every((v) => RE_WHOLE.test(v) && Math.abs(+v) <= 2147483647)) { plan.push({ kind: 'whole', fmt: 0 }); continue; }
    if (ne.every((v) => RE_FREE.test(v) && v.replace(/[-.]/g, '').length <= 15)) { plan.push({ kind: 'number', fmt: 0 }); continue; }
    const dd = /\.(\d+)$/.exec(ne[0]); if (dd && ne.every((v) => /^-?(0|[1-9]\d*)\.\d+$/.test(v) && v.length - v.indexOf('.') - 1 === dd[1].length && v.replace(/0+$/, '').replace(/[-.]/g, '').length <= 15)) { plan.push({ kind: 'number', fmt: dd[1].length }); continue; }
    const df = guessDate(ne); if (df) { plan.push({ kind: 'date', fmt: df }); continue; }
    const nt = ne.every((v) => RE_LOOSE.test(v)) ? { numText: 1 } : null;
    const dist = new Set(vals).size; plan.push(Object.assign(dist <= 4096 && dist * 4 <= vals.length ? { kind: 'dict', fmt: 0 } : dist * 5 <= vals.length * 4 ? { kind: 'dict', fmt: 0, tryDict: 1 } : { kind: 'text', fmt: 0 }, nt));   // some repetition in the sample: try labels per range (a 64 KB sample is too small to judge a few thousand distinct values); a range with too many distinct values turns the column back to text
  }
  let hdrEnd = 0; { let q = false; for (let i = 0; i < bytes.length; i++) { const b = bytes[i]; if (b === 34) q = !q; else if (b === 10 && !q) { hdrEnd = i + 1; break; } } }
  return { delim, found: best > 0, enc, renamed: headers.filter((h, i) => h !== raw[i]), headers, hdrEnd, plan, sampleRows: body.length };
}

// Columns for LfcPack.packBlock (no copies for text, dict, numbers; date columns in ISO form go as typed timestamps, other date forms as text).
function packCols(sh, plan, headers, tsNeg) { const g = packColsGen(sh, plan, headers, tsNeg, 0); for (;;) { const x = g.next(); if (x.done) return x.value; } }
// The same work with a stop every `step` rows of a long loop and after each column (step 0 = no stops), so quiet-time storing can let a tapped step go first.
function* packColsGen(sh, plan, headers, tsNeg, step) {   // tsNeg: column numbers saved as dates in text even when ISO (a value before 1970 somewhere in the table: lfc-pack's time columns start at 1970)
  const o = Object.create(null), n = sh.n, enc = new TextEncoder();
  for (let c = 0; c < plan.length; c++) {
    const x = sh.cols[c], p = plan[c]; let v;
    if (p.kind === 'number') v = x;
    else if (p.kind === 'whole') { if (!x.nullBits) v = x.v; else { v = new Float64Array(n); const D = step || n; for (let a = 0; a < n; a += D) { wholeNaN(v, x, a, Math.min(n, a + D)); if (step) yield; } } }
    else if (p.kind === 'dict') { const k = x.dict.off.length - 1; v = { kind: 'dict', labels: { bytes: x.dict.bytes, start: x.dict.off.subarray(0, k), end: x.dict.off.subarray(1) }, ids: x.codes }; }
    else if (p.kind === 'date' && !(tsNeg && tsNeg.has(c)) && (p.fmt & 15) === 2 && (p.fmt & 32) && !(p.fmt & 4096) && [0, 3, 6].includes((p.fmt >> 8) & 15)) { const fw = (p.fmt >> 8) & 15; v = { kind: 'ts', unit: 'ms', values: x, fmt: 'YYYY-MM-DD' + (p.fmt & 16 ? 'T' : ' ') + 'HH:MM:SS' + (fw ? '.' + 'f'.repeat(fw) : '') }; }
    else if (p.kind === 'date') { const parts = [], start = new Int32Array(n), end = new Int32Array(n), seen = new Map(); const D = step || n, st = { len: 0 }; for (let a = 0; a < n; a += D) { dateSpans(sh, plan, c, x, a, Math.min(n, a + D), parts, start, end, seen, st); if (step) yield; } v = { bytes: enc.encode(parts.join('')), start, end }; }   // each distinct date is written once and rows point at it (same file bytes; e-commerce whole-table Save -20%)
    else v = { bytes: x.bytes, start: x.off.subarray(0, n), end: x.off.subarray(1) };
    o[headers[c]] = v; if (step) yield;
  }
  return o;
}
function wholeNaN(v, x, a, b) { for (let r = a; r < b; r++) v[r] = (x.nullBits[r >> 3] >> (r & 7)) & 1 ? NaN : x.v[r]; }
function dateSpans(sh, plan, c, x, a, b, parts, start, end, seen, st) { for (let r = a; r < b; r++) { const k = x[r]; let at = seen.get(k); if (at === undefined) { const t = cellText(sh, plan, c, r); parts.push(t); at = [st.len, st.len + t.length]; st.len += t.length; seen.set(k, at); } start[r] = at[0]; end[r] = at[1]; } }
// Widening after the fact: whole -> number needs no file bytes (exact), anything else needs the range parsed again.
function dictToText(x, R) {   // label codes -> text { bytes, off(n+1) } (one new buffer for this column)
  const o = x.dict.off, B = x.dict.bytes, cd = x.codes; let L = 0, nulls = 0; for (let r = 0; r < R; r++) { const k = cd[r]; L += o[k + 1] - o[k]; }
  const bytes = new Uint8Array(L), off = new Int32Array(R + 1); let at = 0;
  for (let r = 0; r < R; r++) { const k = cd[r], a = o[k], e = o[k + 1]; off[r] = at; if (e === a) nulls++; else if (e - a < 24) { for (let q = a; q < e; q++) bytes[at++] = B[q]; } else { bytes.set(B.subarray(a, e), at); at += e - a; } }
  off[R] = at; return { col: { bytes, off, start: off.subarray(0, R), end: off.subarray(1) }, nulls };
}
function widenInPlace(sh, plan, c, to) {
  if (plan[c].kind === 'dict' && to.kind === 'text') { sh.cols[c] = dictToText(sh.cols[c], sh.n).col; return true; }
  if (plan[c].kind === 'whole' && to.kind === 'number' && !to.fmt) { const x = sh.cols[c], v = new Float64Array(sh.n); for (let r = 0; r < sh.n; r++) v[r] = x.nullBits && (x.nullBits[r >> 3] >> (r & 7)) & 1 ? NaN : x.v[r]; sh.cols[c] = v; return true; }
  if (plan[c].kind === 'number' && to.kind === 'text') { const x = sh.cols[c], n = sh.n; for (let r = 0; r < n; r++) if (x[r] === x[r]) return false; const off = new Int32Array(n + 1); sh.cols[c] = { bytes: new Uint8Array(0), off, start: off.subarray(0, n), end: off.subarray(1) }; return true; }   /* a saved block with no filled cell in a column that later blocks keep as text */
  return false;
}
// A piece of a saved or Parquet file has no text range to read again: its cells are written out as text, exactly as the page shows them.
function textFromCells(sh, plan, c) {
  const n = sh.n, off = new Int32Array(n + 1), parts = new Array(n), enc = new TextEncoder(); let at = 0;
  for (let r = 0; r < n; r++) { const t = cellText(sh, plan, c, r); parts[r] = t; at += t.length; off[r + 1] = at; }   // numbers and dates are plain ASCII: one byte per character
  sh.cols[c] = { bytes: enc.encode(parts.join('')), off, start: off.subarray(0, n), end: off.subarray(1) }; return true;
}
const WIDTH = { whole: 1, number: 2, date: 2, dict: 3, text: 4 };
function widest(a, b) { const w = widest0(a, b); if (w.kind === 'text' || w.kind === 'dict') { const nt = numish(a) && numish(b), bl = !!(a.blank && b.blank); if (!!w.numText !== nt || !!w.blank !== bl) { const o = Object.assign({}, w); if (nt) o.numText = 1; else delete o.numText; if (bl) o.blank = 1; else delete o.blank; return o; } } return w; }
function widest0(a, b) { if (a.kind === b.kind && (a.fmt | 0) === (b.fmt | 0)) return a; if ((a.kind === 'whole' && b.kind === 'number' && !b.fmt) || (b.kind === 'whole' && a.kind === 'number' && !a.fmt)) return { kind: 'number', fmt: 0 }; return { kind: 'text', fmt: 0 }; }
/* Text cells (bytes + start/end) to labels: each distinct text once (first-seen order) and a number per row, found by hashing the bytes, so no string is made
   per row. cap: give up (null) past that many distinct texts. Used when a saved block keeps a repeating text column as plain cells (Dec 12: quick Save does
   that for some blocks; the reopen made the labels one decoded string at a time, Chromium e-com summary after reopen 138-168 ms against the public app's 96). */
function bytesDict(B, st, en, n, cap) {
  let sz = 16; while (sz < Math.min(cap, n) * 2 + 16) sz <<= 1; const M = sz - 1, slot = new Int32Array(sz).fill(-1), first = []; const codes = new Uint32Array(n); let k = 0;
  for (let r = 0; r < n; r++) { const a = st[r], e = en[r]; let h = 2166136261; for (let i = a; i < e; i++) h = Math.imul(h ^ B[i], 16777619); h = Math.imul(h ^ (e - a), 16777619); let j = (h ^ (h >>> 16)) & M;
    for (;;) { const q = slot[j]; if (q < 0) { if (k >= cap) return null; slot[j] = k; first.push(r); codes[r] = k++; break; }
      const fr = first[q], fa = st[fr], L = en[fr] - fa; if (L === e - a) { let i = 0; while (i < L && B[fa + i] === B[a + i]) i++; if (i === L) { codes[r] = q; break; } } j = (j + 1) & M; } }
  const off = new Int32Array(k + 1); for (let q = 0; q < k; q++) off[q + 1] = off[q] + en[first[q]] - st[first[q]];
  const bytes = new Uint8Array(off[k]); for (let q = 0; q < k; q++) bytes.set(B.subarray(st[first[q]], en[first[q]]), off[q]);
  return { codes, dict: { bytes, off }, k }; }
/* Same answer as guessDate's padding test over every cell (m/d/yyyy with an optional " h:" after it), read from the bytes: bit 1 month, 2 day, 4 hour
   written with a leading zero in at least one cell. Stops once all three are seen. */
function slashPad(B, st, en, n) {
  let p = 0;
  const two = (i, e) => { let d = 0; while (i + d < e && d < 3 && B[i + d] >= 48 && B[i + d] <= 57) d++; return d; };
  for (let r = 0; r < n && p !== 7; r++) { let i = st[r]; const e = en[r];
    const d1 = two(i, e); if (d1 < 1 || d1 > 2 || B[i + d1] !== 47 || i + d1 >= e) continue; const m0 = d1 === 2 && B[i] === 48; i += d1 + 1;
    const d2 = two(i, e); if (d2 < 1 || d2 > 2 || i + d2 >= e || B[i + d2] !== 47) continue; const dd0 = d2 === 2 && B[i] === 48; i += d2 + 1;
    let y = 0; while (y < 4 && i + y < e && B[i + y] >= 48 && B[i + y] <= 57) y++; if (y < 4) continue; i += 4;
    if (m0) p |= 1; if (dd0) p |= 2;
    if (i < e && B[i] === 32) { const d3 = two(i + 1, e); if (d3 >= 1 && d3 <= 2 && i + 1 + d3 < e && B[i + 1 + d3] === 58 && d3 === 2 && B[i + 1] === 48) p |= 4; } }
  return p; }
function plainNum(B, a, e) {   // bytes a..e are empty or -?(0|[1-9]d*)(.d+)?
  if (a === e) return true; if (B[a] === 45) a++; if (a === e) return false; if (B[a] === 48) { a++; } else if (B[a] >= 49 && B[a] <= 57) { while (a < e && B[a] >= 48 && B[a] <= 57) a++; } else return false;
  if (a === e) return true; if (B[a] !== 46) return false; a++; if (a === e) return false; while (a < e && B[a] >= 48 && B[a] <= 57) a++; return a === e;
}
function plainNums(x, R) { if (x.dict) { const o = x.dict.off, k = o.length - 1; for (let j = 0; j < k; j++) if (!plainNum(x.dict.bytes, o[j], o[j + 1])) return false; return true; } if (!x.off) return true; for (let r = 0; r < R; r++) if (!plainNum(x.bytes, x.off[r], x.off[r + 1])) return false; return true; }
function numTextOf(v, labels, dec) {   /* reopen: block 0's text cells (up to 2,000 non-empty) are all plain numbers: filter by value, as the import did */
  const src = labels || v; let seen = 0; const n = src.strs ? src.strs.length : src.start ? src.start.length : 0;
  for (let k = 0; k < n && seen < 2000; k++) { const t = src.strs ? (src.strs[k] == null ? '' : String(src.strs[k])) : dec.decode(src.bytes.subarray(src.start[k], src.end[k])); if (t === '') continue; if (!RE_LOOSE.test(t)) return false; seen++; }
  return seen > 0;
}
function lfcPlan(b, cols, R) {   /* the plan lfcCols would make from block 0, without making its columns: number kinds from the catalog type and the footer's ranges over all blocks (whole only when every block fits 32 bits);
   text kept as labels or as cells as block 0 keeps it; the date form from block 0's values (month/day/year padding judged on all of them). A later block that does not fit throws PQFB and the file is read again whole. */
  const dec = new TextDecoder();
  return cols.map((col, c) => {
    const show = col.decimals || col.fmt || 0;
    const numType = col.type === 'integer' || col.type === 'number', b0v = b.cols[col.name], asText = numType && b0v != null && !ArrayBuffer.isView(b0v) && (!Array.isArray(b0v) || b0v.some((x) => typeof x === 'string'));   /* a number column kept as exact text (long decimals): read as text that still sorts and filters by value */
    if (numType && !asText) { if (col.type === 'integer' && !show) { for (let i = 0; i < R.blocks.length; i++) { const z = R.zone(i, col.name); if (z && z.count === 0) continue; if (!z || !(z.min >= -2147483648 && z.max <= 2147483647 && Number.isInteger(z.min) && Number.isInteger(z.max))) return { kind: 'number', fmt: show }; } return { kind: 'whole', fmt: 0 }; } return { kind: 'number', fmt: show }; }
    let v = b.cols[col.name]; if (v == null) return col.type === 'date' ? { kind: 'date', fmt: 1 } : { kind: 'text', fmt: 0 };
    if (ArrayBuffer.isView(v) || (Array.isArray(v) && !v.some((x) => typeof x === 'string'))) { if (col.type === 'date') throw Object.assign(new Error('pqfallback'), { pqFallback: true }); return v.every ? (v.every((x) => x == null) ? { kind: 'text', fmt: 0 } : { kind: 'number', fmt: show }) : { kind: 'number', fmt: show }; }
    if (Array.isArray(v)) v = { strs: v };
    const labels = v.ids && v.labels ? v.labels : null;
    if (col.type !== 'date') { const pl = labels || (!/nob0dict/.test((self.location && self.location.hash) || '') && v.bytes && b.n >= 256 && bytesDict(v.bytes, v.start, v.end, b.n, b.n >> 3)) ? { kind: 'dict', fmt: 0 } : { kind: 'text', fmt: 0 }; if (col.nt !== undefined ? col.nt : asText || (!col.said && numTextOf(v, labels, dec))) pl.numText = 1;   /* said: the file itself names this a text column (one word far down is enough), so block 0 is not asked */ return pl; }   /* block 0 kept as cells but repeating (at most 1 distinct text in 8 rows): labels, as a fresh import makes them (#nob0dict = old way) */
    const cnt = labels ? labels.start.length : b.n, str = (k) => (labels ? dec.decode(labels.bytes.subarray(labels.start[k], labels.end[k])) : v.strs ? (v.strs[k] == null ? '' : String(v.strs[k])) : dec.decode(v.bytes.subarray(v.start[k], v.end[k])));
    let first = ''; for (let k = 0; k < cnt && !first; k++) first = str(k); let fmt = first ? guessDate([first]) : 1; if ((fmt & 15) === 3) { const lb = labels || (v.bytes ? v : null); if (lb && !/noslashpad/.test((self.location && self.location.hash) || '')) { const p = slashPad(lb.bytes, lb.start, lb.end, cnt); fmt = (fmt & ~176) | (p & 1 ? 16 : 0) | (p & 2 ? 32 : 0) | (fmt & 64 && p & 4 ? 128 : 0); } else { const all = []; for (let k = 0; k < cnt; k++) { const t = str(k); if (t) all.push(t); } fmt = guessDate(all); } }   /* month/day/year padding read straight from the bytes, one pass, no string per cell (Dec 12: guessDate over every decoded cell was 38 of the 45 ms plan on a picked e-com file); #noslashpad = old way */
    if (!fmt) throw Object.assign(new Error('pqfallback'), { pqFallback: true }); return { kind: 'date', fmt };
  });
}
self.RbParse = { uniqNames, KIND, slashPad, bytesDict, lfcPlan, makeParser, sample, cellText, dateText, guessDate, splitLines, packCols, packColsGen, widenInPlace, textFromCells, widest };
})();
