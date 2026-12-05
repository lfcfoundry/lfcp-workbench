// LFCP Workbench rebuild: shard owner. Parses its byte ranges into shards it keeps, packs them at idle, answers queries on its own rows.
'use strict';
importScripts('../vendor/lfcp/1.7.2/lfc-pack-format1.js', 'save.js', 'parse.js');
const shards = new Map(); let plan = null, headers = null, delim = 44, packQ = [], packing = null, busy = 0, cur = -1;
const packed = new Map(); const packWait = new Map();
const NaN_ = NaN;
let P = null, enc = 'utf-8', FILE = null, DATA0 = 0;   // the read-in reader (rb/parse.js + rbparse.wasm, read-in thread), the file and its first data byte
const QKIND = { number: 'num', whole: 'whole', date: 'ts', dict: 'dict', text: 'text' };
// One range's bytes (whole lines) into a shard this owner keeps: all columns in ONE ArrayBuffer (no copies after this).
// sh.kind[c]: 'num' Float64Array | 'whole' { v: Int32Array, nullBits } | 'ts' Float64Array epoch ms | 'dict' { codes, dict: { bytes, off } } | 'text' { bytes, off, start, end }
function parseShard(id, bytes, curPlan, range) {
  const r = P.parseRange(bytes, curPlan, String.fromCharCode(delim), enc), s = r.shard, n = s.n;
  for (let c = 0; c < s.cols.length; c++) if (r.plan[c].kind === 'text') { const x = s.cols[c]; x.start = x.off.subarray(0, n); x.end = x.off.subarray(1); }
  const sh = { id, r0: 0, n, cols: s.cols, kind: r.plan.map((p) => QKIND[p.kind]), plan: r.plan, meta: r.meta, buf: s.buf, range, widened: r.widened, q: null };
  shards.set(id, sh); return sh;
}
// Query view of a shard: numbers as Float64Array (whole numbers widened lazily), ISO dates as epoch ms, everything else as text {bytes, start, end}. Built once per column on first use.
const isoTs = (p) => p.kind === 'date' && (p.fmt & 15) === 2 && (p.fmt & 32) && !(p.fmt & 4096) && [0, 3, 6].includes((p.fmt >> 8) & 15);
function qcol(sh, c) {   // one column of the query view, built on first use
  const p = sh.plan[c], x = sh.cols[c], n = sh.n;
  if (!p) return ['num', x];   // derived column
  if (p.kind === 'number') return ['num', x];
  if (p.kind === 'whole') { let v; if (!x.nullBits) v = Float64Array.from(x.v); else { v = new Float64Array(n); for (let r = 0; r < n; r++) v[r] = (x.nullBits[r >> 3] >> (r & 7)) & 1 ? NaN : x.v[r]; } return ['num', v]; }
  if (isoTs(p)) return ['ts', x];
  if (p.kind === 'text') return ['text', x];
  if (p.kind === 'dict') { const st = new Int32Array(n), en = new Int32Array(n), o = x.dict.off; for (let r = 0; r < n; r++) { const k = x.codes[r]; st[r] = o[k]; en[r] = o[k + 1]; } return ['text', { bytes: x.dict.bytes, start: st, end: en }]; }
  const t = [], st = new Int32Array(n), en = new Int32Array(n); let L = 0; for (let r = 0; r < n; r++) { const s = RbParse.cellText(sh, sh.plan, c, r); t.push(s); st[r] = L; L += s.length; en[r] = L; } return ['text', { bytes: new TextEncoder().encode(t.join('')), start: st, end: en }];
}
const qkindOf = (p) => (!p || p.kind === 'number' || p.kind === 'whole' ? 'num' : isoTs(p) ? 'ts' : 'text');
function qview(sh) {   // kinds now, columns lazily (whole numbers and dictionary text are only widened when a query reads them that way)
  if (sh.q && sh.q.n === sh.n && sh.q.kind.length === sh.cols.length) return sh.q;
  const kind = [], cols = [], cache = [];
  for (let c = 0; c < sh.cols.length; c++) { kind.push(qkindOf(sh.plan[c])); Object.defineProperty(cols, c, { enumerable: true, get: () => (cache[c] ||= qcol(sh, c)[1]) }); }
  sh.q = { id: sh.id, n: sh.n, kind, cols, raw: sh }; return sh.q;
}
const qshards = { get: (id) => qview(shards.get(id)), keys: () => shards.keys(), values: function* () { for (const sh of shards.values()) yield qview(sh); } };
let tsLen = [], tsUnit = [];   // kept for derived columns only; parsed dates are epoch ms
async function readRange(file, b0, b1, first) {   // returns whole lines: from the first line start at/after b0 (b0 itself if first) to the line end at/after b1
  const pad = 65536; const end = Math.min(file.size, b1 + pad);
  const buf = new Uint8Array(await file.slice(b0, end).arrayBuffer());
  let s = 0; if (!first) { while (s < buf.length && buf[s] !== 10) s++; s++; }
  let e = b1 - b0; if (e >= buf.length) e = buf.length; else { while (e < buf.length && buf[e] !== 10) e++; if (e < buf.length) e++; }
  if (b1 >= file.size) e = buf.length;
  return { buf, s, e };
}
const FMT = { 19: 'YYYY-MM-DD HH:MM:SS', 23: 'YYYY-MM-DD HH:MM:SS.fff', 26: 'YYYY-MM-DD HH:MM:SS.ffffff' };
function colsFor(sh) { const o = {}; for (let c = 0; c < headers.length; c++) { const k = sh.kind[c], x = sh.cols[c]; o[headers[c]] = k === 'ts' ? { kind: 'ts', unit: tsUnit[c], values: x, fmt: FMT[tsLen[c]] } : x; } return o; }
const SUB = 16384;   // pre-pack in 16K-row pieces so a query waits at most one small piece
function colsSlice(sh, r0, r1) {   // packBlock input for rows [r0, r1) of a shard: views, no copies (whole numbers with empty cells and non-ISO dates are made by packCols)
  const all = sh.pc ||= RbParse.packCols(sh, sh.plan, headers.slice(0, sh.plan.length)), o = {};
  for (const k in all) { const v = all[k]; o[k] = ArrayBuffer.isView(v) ? v.subarray(r0, r1) : v.kind === 'ts' ? Object.assign({}, v, { values: v.values.subarray(r0, r1) }) : v.kind === 'dict' ? Object.assign({}, v, { ids: v.ids.subarray(r0, r1) }) : { bytes: v.bytes, start: v.start.subarray(r0, r1), end: v.end.subarray(r0, r1) }; }
  for (let c = sh.plan.length; c < sh.cols.length; c++) o[headers[c]] = sh.cols[c].subarray(r0, r1);   // derived columns
  return o;
}
let forced = 0; let svHold = null, svRel = null, warmed = false, idle = false;   // idle: the coordinator saw no request for a while; storing (pre-pack) runs only then   // while a Save runs, pre-packing pauses inside packBlock (lfc-pack _hold) and between pieces (busy)
async function packOne(id) { const sh = shards.get(id), out = []; for (let r0 = 0; r0 < sh.n; r0 += SUB) { while (busy || (!idle && !forced)) await new Promise((r) => setTimeout(r, 2)); out.push(await LfcPack.packBlock(colsSlice(sh, r0, Math.min(sh.n, r0 + SUB)), Object.assign({}, POPTS, { _hold: () => svHold }))); await new Promise((r) => setTimeout(r, 0)); } packed.set(id, out); const w = packWait.get(id); if (w) { packWait.delete(id); w(out); } }
let POPTS = { level: 3, blockBytes: 2097152, share: false };
function pump() { if (packing || !packQ.length) return; packing = (async () => { await LfcPack.init(); if (!warmed) { warmed = true; try { await RbSave.warm(qshards, headers, POPTS, 1, (id) => shards.get(id)); } catch (e) {} } while (packQ.length) { while (busy) await new Promise((r) => setTimeout(r, 2)); cur = packQ.shift(); await packOne(cur); cur = -1; } })().finally(() => { packing = null; }); }
self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.t === 'parse') {
    headers = m.headers; plan = m.plan; delim = m.delim.charCodeAt(0); enc = m.enc; FILE = m.file; DATA0 = m.dataStart; if (m.popts) POPTS = m.popts; P ||= RbParse.makeParser(m.mod); const t0 = performance.now(); let tr = 0, tp = 0;
    let curPlan = plan;   // a column widened in one range stays widened for this owner's next ranges
    let next = m.ranges.length ? readRange(m.file, m.ranges[0][0], m.ranges[0][1], m.ranges[0][0] === m.dataStart) : null;
    for (let k = 0; k < m.ranges.length; k++) {
      const [b0, b1, id] = m.ranges[k]; const a = performance.now(); const rd = await next; tr += performance.now() - a;
      if (k + 1 < m.ranges.length) next = readRange(m.file, m.ranges[k + 1][0], m.ranges[k + 1][1], m.ranges[k + 1][0] === m.dataStart);
      const p = performance.now(); const sh = parseShard(id, rd.buf.subarray(rd.s, rd.e), curPlan, [b0, b1]); tp += performance.now() - p; if (sh.widened.length) curPlan = sh.plan;
      self.postMessage({ t: 'meta', id, n: sh.n, plan: sh.widened.length ? sh.plan : null, meta: sh.meta });
      if (!m.noPrepack) packQ.push(id);
    }
    self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp });   // packing starts after the coordinator's final plan (replan)
  } else if (m.t === 'replan') {   // the coordinator's final plan: shards that differ are widened in place or parsed again
    plan = m.plan;
    for (const sh of shards.values()) {
      const diff = []; for (let c = 0; c < plan.length; c++) if (sh.plan[c].kind !== plan[c].kind || (sh.plan[c].fmt | 0) !== (plan[c].fmt | 0)) diff.push(c);
      if (!diff.length) continue;
      if (diff.every((c) => RbParse.widenInPlace(sh, sh.plan, c, plan[c]))) { for (const c of diff) { sh.plan[c] = plan[c]; sh.kind[c] = QKIND[plan[c].kind]; } }
      else { const rd = await readRange(FILE, sh.range[0], sh.range[1], sh.range[0] === DATA0); parseShard(sh.id, rd.buf.subarray(rd.s, rd.e), plan, sh.range); }
      sh.q = null; packed.delete(sh.id);
    }
    self.postMessage({ t: 'replanned' }); pump();
  } else if (m.t === 'idle') { idle = m.on; if (idle) pump();
  } else if (m.t === 'svPorts') { RbSave.ownerPorts(m);
  } else if (m.t === 'saveView') {   // Save of a filtered or sorted view (rb/save.js): pre-packing and storing yield to it
    busy++; if (!svHold) svHold = new Promise((r) => { svRel = r; }); await LfcPack.init();
    try { await RbSave.ownerSave(m, qshards, (x, tr) => self.postMessage(x, tr), (id) => shards.get(id)); } catch (err) { self.postMessage({ t: 'svError', message: String(err && err.message || err) }); }
    finally { if (--busy === 0 && svRel) { svRel(); svHold = svRel = null; } }
  } else if (m.t === 'pack') {
    const out = []; const t0 = performance.now();
    const f = m.idleOnly ? 0 : 1; forced += f; try { for (const id of m.ids) { if (!packed.has(id)) { if (!packQ.includes(id) && cur !== id) packQ.push(id); pump(); await new Promise((r) => packWait.set(id, r)); } out.push(packed.get(id)); } } finally { forced -= f; }
    self.postMessage({ t: 'packed', rid: m.rid, ids: m.ids, blocks: out, ms: performance.now() - t0 }, out.flat().map((x) => x.buffer)); for (const id of m.ids) packed.delete(id);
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
function maskFor(sh, c, f, mask) {   // mask[r] stays 1 only where the cell passes
  const k = sh.kind[c], x = sh.cols[c], n = sh.n;
  if ((k === 'num' && f.kind === 'num') || (k === 'ts' && f.kind === 'date')) { const v = f.value / (k === 'ts' ? unitMs(tsUnit[c]) : 1), op = f.op;
    if (op === 'gt') for (let r = 0; r < n; r++) mask[r] &= x[r] > v; else if (op === 'gte') for (let r = 0; r < n; r++) mask[r] &= x[r] >= v; else if (op === 'lt') for (let r = 0; r < n; r++) mask[r] &= x[r] < v; else for (let r = 0; r < n; r++) mask[r] &= x[r] <= v; return; }
  if (k === 'num' && (f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { const v = Number(f.value); if (f.op === 'eq') for (let r = 0; r < n; r++) mask[r] &= x[r] === v; else for (let r = 0; r < n; r++) mask[r] &= x[r] !== v; return; }
  const t = testFor(sh, c, f); for (let r = 0; r < n; r++) if (mask[r] && !t(r)) mask[r] = 0;
}
function applyFilter(filters) {   // filters: [[colIndex, parsedFilter]]
  sel.clear(); if (!filters.length) return;
  for (const sh of qshards.values()) { const mask = new Uint8Array(sh.n).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); let m = 0; for (let r = 0; r < sh.n; r++) m += mask[r]; const out = new Int32Array(m); m = 0; for (let r = 0; r < sh.n; r++) if (mask[r]) out[m++] = r; sel.set(sh.id, out); }
}
const rowsOf = (sh) => sel.get(sh.id) || null;
function groupPart(key, aggs, filters) {   // partial groups: key -> [count, then per agg: sum/seen or min/max]
  const kc = colIdx(key), ac = aggs.map((a) => (a.fn === 'count' ? -1 : colIdx(a.col))), map = new Map(), numMap = new Map();
  for (const sh of qshards.values()) {
    const tests = (filters || []).map(([c, f]) => testFor(sh, c, f)), m = sh.n, k = sh.kind[kc], kx = sh.cols[kc];
    let mask = null; if (tests.length) { mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); }
    const raw = sh.raw, rk = raw && raw.plan[kc] ? raw.plan[kc].kind : null;
    if (aggs.every((a) => a.fn === 'count') && (rk === 'whole' || rk === 'dict')) {
      const x = raw.cols[kc];
      if (rk === 'dict') { const nl = x.dict.off.length - 1, cnt = new Float64Array(nl); const codes = x.codes; if (mask) { for (let r = 0; r < m; r++) if (mask[r]) cnt[codes[r]]++; } else for (let r = 0; r < m; r++) cnt[codes[r]]++; for (let q = 0; q < nl; q++) if (cnt[q]) { const kv = utf.decode(x.dict.bytes.subarray(x.dict.off[q], x.dict.off[q + 1])); let g = map.get(kv); if (!g) { g = new Float64Array(1 + aggs.length * 2); map.set(kv, g); } g[0] += cnt[q]; } continue; }
      const v = x.v, nb = x.nullBits, nm = numMap; for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const key = nb && (nb[r >> 3] >> (r & 7)) & 1 ? NaN : v[r]; nm.set(key, (nm.get(key) || 0) + 1); } continue;
    }
    if (k === 'num' && aggs.every((a) => a.fn === 'count')) { const nm = numMap; for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; const v = kx[r]; nm.set(v, (nm.get(v) || 0) + 1); } continue; }
    for (let r = 0; r < m; r++) { if (mask && !mask[r]) continue; let kv; if (k === 'text') kv = cellText(kx, r); else { const v = kx[r]; kv = v !== v ? '' : k === 'ts' ? tsText(v, kc) : String(v); }
      let g = map.get(kv); if (!g) { g = new Float64Array(1 + aggs.length * 2); for (let q = 0; q < aggs.length; q++) { if (aggs[q].fn === 'min') g[1 + q * 2] = Infinity; else if (aggs[q].fn === 'max') g[1 + q * 2] = -Infinity; } map.set(kv, g); }
      g[0]++;
      for (let q = 0; q < aggs.length; q++) { const a = aggs[q]; if (a.fn === 'count') continue; const c = ac[q]; let x; if (a.fn === 'rate') { const v = cellAt(sh, c, r); if ((v == null ? '' : String(v)) === a.equals) g[1 + q * 2]++; continue; } x = sh.kind[c] === 'text' ? NaN : sh.cols[c][r]; if (x !== x) continue; const s = 1 + q * 2; if (a.fn === 'min') { if (x < g[s]) g[s] = x; } else if (a.fn === 'max') { if (x > g[s]) g[s] = x; } else g[s] += x; g[s + 1]++; }
    }
  }
  for (const [v, cnt] of numMap) { const kv = v !== v ? '' : String(v); let g = map.get(kv); if (!g) { g = new Float64Array(1 + aggs.length * 2); map.set(kv, g); } g[0] += cnt; }
  return { keys: [...map.keys()], vals: [...map.values()] };
}
function deriveCol(src, fn, name) {
  const c = colIdx(src); headers.push(name); plan.push({ kind: 'number', fmt: 0, derived: true }); tsLen.push(0); tsUnit.push(null); const NF = self.__deriveNum;
  for (const sh of qshards.values()) { const n = sh.n, out = new Float64Array(n), k = sh.kind[c], x = sh.cols[c];
    if (k === 'ts' && (fn === 'hour' || fn === 'minute' || fn === 'year' || fn === 'month' || fn === 'day')) { const per = 1000 / unitMs(tsUnit[c]); for (let r = 0; r < n; r++) { const v = x[r]; if (v !== v) { out[r] = NaN; continue; } const sec = Math.floor(v / per); if (fn === 'hour') out[r] = ((Math.floor(sec / 3600) % 24) + 24) % 24; else if (fn === 'minute') out[r] = ((Math.floor(sec / 60) % 60) + 60) % 60; else { const d = new Date(sec * 1000); out[r] = fn === 'year' ? d.getUTCFullYear() : fn === 'month' ? d.getUTCMonth() + 1 : d.getUTCDate(); } } }
    else { const f = NF(fn); for (let r = 0; r < n; r++) { const v = cellAt(sh, c, r); out[r] = typeof v === 'string' ? f(v) : k === 'ts' && v != null ? f(tsText(x[r], c)) : NaN; } }
    sh.kind.push('num'); sh.cols.push(out); const raw = shards.get(sh.id); raw.kind.push('num'); raw.cols.push(out); packed.delete(sh.id); }
}
// Stable LSD radix sort of row refs by a double key (4 passes of 16 bits over the sortable bit pattern); empty cells last; ties keep file order.
function radixIdx(key, sign) {
  const n = key.length, hi = new Uint32Array(n), lo = new Uint32Array(n), f = new Float64Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < n; i++) { let v = key[i]; if (v !== v) { hi[i] = 0xffffffff; lo[i] = 0xffffffff; continue; } f[0] = sign * v + 0; let h = u[1], l = u[0]; if (h & 0x80000000) { h = ~h >>> 0; l = ~l >>> 0; } else h = (h | 0x80000000) >>> 0; hi[i] = h; lo[i] = l; }
  let idx = new Int32Array(n), tmp = new Int32Array(n); for (let i = 0; i < n; i++) idx[i] = i; const cnt = new Int32Array(65536);
  for (let pass = 0; pass < 4; pass++) { const src = pass < 2 ? lo : hi, sh = (pass & 1) * 16; cnt.fill(0); for (let i = 0; i < n; i++) cnt[(src[idx[i]] >>> sh) & 0xffff]++; let sum = 0; for (let b = 0; b < 65536; b++) { const t = cnt[b]; cnt[b] = sum; sum += t; } for (let i = 0; i < n; i++) { const j = idx[i]; tmp[cnt[(src[j] >>> sh) & 0xffff]++] = j; } const t = idx; idx = tmp; tmp = t; }
  return idx;
}
function sortPart(col, dir) {   // this owner's kept rows, sorted: keys + (shard, row); empties last; ties in file order (shard id, row)
  const c = colIdx(col); let n = 0; const ids = [...shards.keys()].sort((a, b) => a - b); for (const id of ids) { const sh = qshards.get(id), rows = rowsOf(sh); n += rows ? rows.length : sh.n; }
  const key = new Float64Array(n), sid = new Int32Array(n), row = new Int32Array(n); let textKeys = null, i = 0;
  for (const id of ids) { const sh = qshards.get(id), rows = rowsOf(sh), m = rows ? rows.length : sh.n, x = sh.cols[c], tk = sh.kind[c] === 'text'; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; if (tk) (textKeys ||= new Array(n))[i] = cellText(x, r); else key[i] = x[r]; } }
  const sign = dir === 'desc' ? -1 : 1; let idx;
  if (dir === 'none') idx = null;
  else if (!textKeys) idx = radixIdx(key, sign);
  else { idx = new Int32Array(n); for (let q = 0; q < n; q++) idx[q] = q; const A = Array.from(idx); A.sort((a, b) => { const x = textKeys[a] ?? '', y = textKeys[b] ?? ''; if (!x !== !y) return x ? -1 : 1; return (x < y ? -sign : x > y ? sign : 0) || a - b; }); idx = Int32Array.from(A); }
  if (!idx) return { K: key, S: sid, R: row, text: null };
  const K = new Float64Array(n), S = new Int32Array(n), R = new Int32Array(n); for (let q = 0; q < n; q++) { const j = idx[q]; K[q] = key[j]; S[q] = sid[j]; R[q] = row[j]; }
  return { K, S, R, text: textKeys ? Array.from(idx, (j) => textKeys[j] ?? '') : null };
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
const opQ = []; let opRun = null;
const modsP = Promise.all([import('../src/query/query.mjs'), import('../src/query/derive.mjs')]).then(([q, d]) => { self.__matches = q.matches; self.__deriveNum = (fn) => (s) => d.derive([s], 1, fn)[0]; });   // loaded while the file is read
async function runOp(m) {
  busy++; try {
    if (!self.__matches) await modsP;
    let part = null;
    if (m.op === 'filter') { applyFilter(m.filters); let k = 0; for (const s of shards.values()) k += rowsOf(s) ? rowsOf(s).length : s.n; part = { count: k }; }
    else if (m.op === 'group') part = groupPart(m.key, m.aggs, m.filters);
    else if (m.op === 'derive') { deriveCol(m.source, m.fn, m.name); part = {}; }
    else if (m.op === 'sort') { part = sortPart(m.col, m.dir); self.postMessage({ t: 'part', qid: m.qid, part }, [part.K.buffer, part.S.buffer, part.R.buffer]); return; }
    else if (m.op === 'gather') { part = gatherPart(m.pos, m.S, m.R, m.kinds); self.postMessage({ t: 'part', qid: m.qid, part }, [part.pos.buffer].concat(part.cols.map((x) => (x.off ? x.bytes.buffer : x.buffer)))); return; }
    else if (m.op === 'rows') { const out = []; for (let i = 0; i < m.S.length; i++) { const sh = shards.get(m.S[i]), r = m.R[i], row = []; for (let c = 0; c < headers.length; c++) { if (c < sh.plan.length) row.push(RbParse.cellText(sh, sh.plan, c, r)); else { const v = sh.cols[c][r]; row.push(v !== v ? '' : String(v)); } } out.push(row); } part = { rows: out }; }
    else if (m.op === 'packCols') { await LfcPack.init(); const r = await LfcPack.packBlock(m.cols, m.o); self.postMessage({ t: 'part', qid: m.qid, part: r }, [r.buffer]); return; }
    self.postMessage({ t: 'part', qid: m.qid, part });
  } catch (err) { self.postMessage({ t: 'part', qid: m.qid, error: String(err && err.message || err) }); } finally { busy--; }
}
const prevOn = self.onmessage;
self.onmessage = (ev) => { const m = ev.data; if (m.t === 'q') { opQ.push(m); if (!opRun) opRun = (async () => { while (opQ.length) await runOp(opQ.shift()); opRun = null; })(); } else prevOn(ev); };
