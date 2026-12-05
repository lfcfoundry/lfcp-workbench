// LFCP Workbench rebuild: shard owner. Parses its byte ranges into shards it keeps, packs them at idle, answers queries on its own rows.
'use strict';
importScripts('../vendor/lfcp/1.4.1/lfc-pack-format1.js', 'save.js');
const shards = new Map(); let plan = null, headers = null, delim = 44, packQ = [], packing = null, busy = 0, cur = -1;
const packed = new Map(); const packWait = new Map();
const NaN_ = NaN;
// A number cell is kept as a double only when String(value) gives back its exact text (shortest form, up to 15 digits); else the shard's column turns to text.
function parseNum(b, s, e) {
  if (s === e) return NaN; let i = s, neg = false; if (b[i] === 45) { neg = true; i++; if (i === e) return undefined; }
  let v = 0, nd = 0, frac = -1, c = b[i];
  if (c === 48 && i + 1 < e && b[i + 1] !== 46) return undefined;   // leading zero
  for (; i < e; i++) { c = b[i]; if (c >= 48 && c <= 57) { v = v * 10 + (c - 48); nd++; if (frac >= 0) frac++; } else if (c === 46 && frac < 0 && nd > 0) frac = 0; else return undefined; }
  if (nd === 0 || nd > 15 || frac === 0) return undefined;
  if (frac > 0) { if (b[e - 1] === 48) return undefined; v = v / P10[frac]; }
  if (neg && v === 0) return undefined; return neg ? -v : v;
}
const P10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16];
let dKey = -1, dBase = 0;
function parseTs(b, s, e, L) {   // 'YYYY-MM-DD HH:MM:SS[.fff|.ffffff]' -> epoch in the column's unit; undefined when the cell breaks the pattern
  if (s === e) return NaN; if (e - s !== L || b[s + 4] !== 45 || b[s + 7] !== 45 || b[s + 10] !== 32 || b[s + 13] !== 58 || b[s + 16] !== 58 || (L > 19 && b[s + 19] !== 46)) return undefined;
  const D = (k) => b[s + k] - 48; const y = D(0) * 1000 + D(1) * 100 + D(2) * 10 + D(3), mo = D(5) * 10 + D(6), dd = D(8) * 10 + D(9), hh = D(11) * 10 + D(12), mi = D(14) * 10 + D(15), sc = D(17) * 10 + D(18);
  for (const k of [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18]) if ((D(k) >>> 0) > 9) return undefined;
  if (hh > 23 || mi > 59 || sc > 59) return undefined; const key = y * 10000 + mo * 100 + dd;
  if (key !== dKey) { if (y < 1000 || mo < 1 || mo > 12 || dd < 1) return undefined; const dim = mo === 2 ? ((y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28) : (mo === 4 || mo === 6 || mo === 9 || mo === 11) ? 30 : 31; if (dd > dim) return undefined;
    const yy = mo <= 2 ? y - 1 : y, era = (yy / 400) | 0, yoe = yy - era * 400, doy = ((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5 | 0) + dd - 1, doe = yoe * 365 + ((yoe / 4) | 0) - ((yoe / 100) | 0) + doy; dBase = (era * 146097 + doe - 719468) * 86400; dKey = key; }
  let fr = 0; for (let j = 20; j < L; j++) { const q = b[s + j] - 48; if ((q >>> 0) > 9) return undefined; fr = fr * 10 + q; }
  return (dBase + hh * 3600 + mi * 60 + sc) * (L === 19 ? 1 : L === 23 ? 1000 : 1e6) + fr;
}
// Cells: plain or quoted ("" inside quotes is one quote). A quoted cell's text is its inside; one with "" gets an unescaped copy in the shard's side buffer.
// A newline inside quotes is reported (qnl) so the coordinator can re-read that file serially (byte-range cuts assume rows never span lines).
function parseShard(id, buf, s0, s1) {
  const b = buf, nc = headers.length, D = delim; let n = 0; for (let i = s0; i < s1; i++) if (b[i] === 10) n++;
  if (s1 > s0 && b[s1 - 1] !== 10) n++;
  const kind = plan.slice(), cols = kind.map((k) => (k === 'text' ? { bytes: b, start: new Int32Array(n), end: new Int32Array(n) } : new Float64Array(n)));
  const st = kind.map((k) => (k === 'text' ? null : new Int32Array(n))), en = kind.map((k) => (k === 'text' ? null : new Int32Array(n)));   // kept until the shard is checked, for a column that must turn to text
  const bad = new Uint8Array(nc); let side = null, sideAt = 0, qnl = false, r = 0, i = s0;
  while (i < s1 && r < n) {
    for (let c = 0; c < nc; c++) {
      let cs, ce, j;
      if (b[i] === 34) {   // quoted
        cs = i + 1; j = cs; let esc = false;
        for (;;) { while (j < s1 && b[j] !== 34) { if (b[j] === 10) qnl = true; j++; } if (j + 1 < s1 && b[j + 1] === 34) { esc = true; j += 2; continue; } break; }
        ce = j; j++;
        if (esc) { side ||= new Uint8Array(65536); const need = sideAt + (ce - cs); if (need > side.length) { const nb = new Uint8Array(Math.max(need, side.length * 2)); nb.set(side); side = nb; } const a0 = sideAt; for (let k = cs; k < ce; k++) { side[sideAt++] = b[k]; if (b[k] === 34) k++; } cs = -1 - a0; ce = -1 - sideAt; }
        while (j < s1 && b[j] !== D && b[j] !== 10) j++;
      } else { cs = i; j = i; while (j < s1 && b[j] !== D && b[j] !== 10) j++; ce = j; if (ce > cs && b[ce - 1] === 13 && (j >= s1 || b[j] === 10)) ce--; }
      const k = kind[c];
      if (k === 'text') { cols[c].start[r] = cs; cols[c].end[r] = ce; }
      else { st[c][r] = cs; en[c][r] = ce; if (!bad[c]) { const v = cs < 0 ? undefined : k === 'num' ? parseNum(b, cs, ce) : parseTs(b, cs, ce, tsLen[c]); if (v === undefined) bad[c] = 1; else cols[c][r] = v; } }
      i = j + 1;
      if ((j >= s1 || b[j] === 10) && c < nc - 1) { for (let q = c + 1; q < nc; q++) { if (kind[q] === 'text') { cols[q].start[r] = cols[q].end[r] = j; } else { cols[q][r] = NaN; st[q][r] = en[q][r] = j; } } break; }
    }
    r++;
  }
  let sideBuf = null;
  if (side) {   // escaped cells: one buffer = range bytes + side bytes; side offsets move behind the range
    sideBuf = new Uint8Array(b.length + sideAt); sideBuf.set(b); sideBuf.set(side.subarray(0, sideAt), b.length);
    const fix = (sa, ea) => { for (let q = 0; q < n; q++) if (sa[q] < 0) { sa[q] = b.length + (-1 - sa[q]); ea[q] = b.length + (-1 - ea[q]); } };
    for (let c = 0; c < nc; c++) { if (kind[c] === 'text') { cols[c].bytes = sideBuf; fix(cols[c].start, cols[c].end); } else fix(st[c], en[c]); }
  }
  const bytes = sideBuf || b;
  for (let c = 0; c < nc; c++) if (bad[c]) { kind[c] = 'text'; cols[c] = { bytes, start: st[c], end: en[c] }; }
  const sh = { id, n, kind, cols, qnl, units: tsUnit }; shards.set(id, sh); return sh;
}
let tsLen = [], tsUnit = [];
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
function colsSlice(sh, r0, r1) { const o = {}; for (let c = 0; c < headers.length; c++) { const k = sh.kind[c], x = sh.cols[c]; o[headers[c]] = k === 'ts' ? { kind: 'ts', unit: tsUnit[c], values: x.subarray(r0, r1), fmt: FMT[tsLen[c]] } : k === 'text' ? { bytes: x.bytes, start: x.start.subarray(r0, r1), end: x.end.subarray(r0, r1) } : x.subarray(r0, r1); } return o; }
let svHold = null, svRel = null, warmed = false, idle = false;   // idle: the coordinator saw no request for a while; storing (pre-pack) runs only then   // while a Save runs, pre-packing pauses inside packBlock (lfc-pack _hold) and between pieces (busy)
async function packOne(id) { const sh = shards.get(id), out = []; for (let r0 = 0; r0 < sh.n; r0 += SUB) { while (busy || (!idle && !packWait.size)) await new Promise((r) => setTimeout(r, 2)); out.push(await LfcPack.packBlock(colsSlice(sh, r0, Math.min(sh.n, r0 + SUB)), Object.assign({}, POPTS, { _hold: () => svHold }))); await new Promise((r) => setTimeout(r, 0)); } packed.set(id, out); const w = packWait.get(id); if (w) { packWait.delete(id); w(out); } }
let POPTS = { level: 3, blockBytes: 2097152, share: false };
function pump() { if (packing || !packQ.length) return; packing = (async () => { await LfcPack.init(); if (!warmed) { warmed = true; try { await RbSave.warm(shards, headers, POPTS, 1); } catch (e) {} } while (packQ.length) { while (busy) await new Promise((r) => setTimeout(r, 2)); cur = packQ.shift(); await packOne(cur); cur = -1; } })().finally(() => { packing = null; }); }
self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.t === 'parse') {
    headers = m.headers; plan = m.plan; tsLen = m.tsLen || []; tsUnit = tsLen.map((L) => (L === 19 ? 's' : L === 23 ? 'ms' : 'us')); delim = m.delim; if (m.popts) POPTS = m.popts; const t0 = performance.now(); let tr = 0, tp = 0;
    let next = m.ranges.length ? readRange(m.file, m.ranges[0][0], m.ranges[0][1], m.ranges[0][0] === m.dataStart) : null;
    for (let k = 0; k < m.ranges.length; k++) {
      const [b0, b1, id] = m.ranges[k]; const a = performance.now(); const rd = await next; tr += performance.now() - a;
      if (k + 1 < m.ranges.length) next = readRange(m.file, m.ranges[k + 1][0], m.ranges[k + 1][1], m.ranges[k + 1][0] === m.dataStart);
      const p = performance.now(); const sh = parseShard(id, rd.buf, rd.s, rd.e); tp += performance.now() - p;
      self.postMessage({ t: 'meta', id, n: sh.n, kind: sh.kind, qnl: sh.qnl });
      if (!m.noPrepack) packQ.push(id);
    }
    self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp }); pump();
  } else if (m.t === 'idle') { idle = m.on; if (idle) pump();
  } else if (m.t === 'svPorts') { RbSave.ownerPorts(m);
  } else if (m.t === 'saveView') {   // Save of a filtered or sorted view (rb/save.js): pre-packing and storing yield to it
    busy++; if (!svHold) svHold = new Promise((r) => { svRel = r; }); await LfcPack.init();
    try { await RbSave.ownerSave(m, shards, (x, tr) => self.postMessage(x, tr)); } catch (err) { self.postMessage({ t: 'svError', message: String(err && err.message || err) }); }
    finally { if (--busy === 0 && svRel) { svRel(); svHold = svRel = null; } }
  } else if (m.t === 'pack') {
    const out = []; const t0 = performance.now();
    for (const id of m.ids) { if (!packed.has(id)) { if (!packQ.includes(id) && cur !== id) packQ.push(id); pump(); await new Promise((r) => packWait.set(id, r)); } out.push(packed.get(id)); }
    self.postMessage({ t: 'packed', rid: m.rid, ids: m.ids, blocks: out, ms: performance.now() - t0 }, out.flat().map((x) => x.buffer)); for (const id of m.ids) packed.delete(id);
  }
};
// ---- queries on this owner's shards. Results are small partials; rows never leave unless Save asks.
const lat = new TextDecoder('latin1'), utf = new TextDecoder();
const cellText = (x, r) => { const s = x.start[r], e = x.end[r]; if (e - s <= 24) { let ascii = true, o = ''; for (let k = s; k < e; k++) { const c = x.bytes[k]; if (c > 127) { ascii = false; break; } o += String.fromCharCode(c); } if (ascii) return o; } return utf.decode(x.bytes.subarray(s, e)); };
const unitMs = (u) => (u === 's' ? 1000 : u === 'ms' ? 1 : 0.001);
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
function tsText(v, c) { const ms = v * unitMs(tsUnit[c]); const d = new Date(Math.floor(ms)); const p = (n, w = 2) => String(n).padStart(w, '0'); let s = d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()); const L = tsLen[c]; if (L === 23) s += '.' + p(Math.round(ms % 1000), 3); else if (L === 26) s += '.' + p(Math.round((v % 1e6 + 1e6) % 1e6), 6); return s; }
function maskFor(sh, c, f, mask) {   // mask[r] stays 1 only where the cell passes
  const k = sh.kind[c], x = sh.cols[c], n = sh.n;
  if ((k === 'num' && f.kind === 'num') || (k === 'ts' && f.kind === 'date')) { const v = f.value / (k === 'ts' ? unitMs(tsUnit[c]) : 1), op = f.op;
    if (op === 'gt') for (let r = 0; r < n; r++) mask[r] &= x[r] > v; else if (op === 'gte') for (let r = 0; r < n; r++) mask[r] &= x[r] >= v; else if (op === 'lt') for (let r = 0; r < n; r++) mask[r] &= x[r] < v; else for (let r = 0; r < n; r++) mask[r] &= x[r] <= v; return; }
  if (k === 'num' && (f.op === 'eq' || f.op === 'ne') && String(Number(f.value)) === f.value) { const v = Number(f.value); if (f.op === 'eq') for (let r = 0; r < n; r++) mask[r] &= x[r] === v; else for (let r = 0; r < n; r++) mask[r] &= x[r] !== v; return; }
  const t = testFor(sh, c, f); for (let r = 0; r < n; r++) if (mask[r] && !t(r)) mask[r] = 0;
}
function applyFilter(filters) {   // filters: [[colIndex, parsedFilter]]
  sel.clear(); if (!filters.length) return;
  for (const sh of shards.values()) { const mask = new Uint8Array(sh.n).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); let m = 0; for (let r = 0; r < sh.n; r++) m += mask[r]; const out = new Int32Array(m); m = 0; for (let r = 0; r < sh.n; r++) if (mask[r]) out[m++] = r; sel.set(sh.id, out); }
}
const rowsOf = (sh) => sel.get(sh.id) || null;
function groupPart(key, aggs, filters) {   // partial groups: key -> [count, then per agg: sum/seen or min/max]
  const kc = colIdx(key), ac = aggs.map((a) => (a.fn === 'count' ? -1 : colIdx(a.col))), map = new Map(), numMap = new Map();
  for (const sh of shards.values()) {
    const tests = (filters || []).map(([c, f]) => testFor(sh, c, f)), m = sh.n, k = sh.kind[kc], kx = sh.cols[kc];
    let mask = null; if (tests.length) { mask = new Uint8Array(m).fill(1); for (const [c, f] of filters) maskFor(sh, c, f, mask); }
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
  const c = colIdx(src); headers.push(name); plan.push('num'); tsLen.push(0); tsUnit.push(null); const NF = self.__deriveNum;
  for (const sh of shards.values()) { const n = sh.n, out = new Float64Array(n), k = sh.kind[c], x = sh.cols[c];
    if (k === 'ts' && (fn === 'hour' || fn === 'minute' || fn === 'year' || fn === 'month' || fn === 'day')) { const per = 1000 / unitMs(tsUnit[c]); for (let r = 0; r < n; r++) { const v = x[r]; if (v !== v) { out[r] = NaN; continue; } const sec = Math.floor(v / per); if (fn === 'hour') out[r] = ((Math.floor(sec / 3600) % 24) + 24) % 24; else if (fn === 'minute') out[r] = ((Math.floor(sec / 60) % 60) + 60) % 60; else { const d = new Date(sec * 1000); out[r] = fn === 'year' ? d.getUTCFullYear() : fn === 'month' ? d.getUTCMonth() + 1 : d.getUTCDate(); } } }
    else { const f = NF(fn); for (let r = 0; r < n; r++) { const v = cellAt(sh, c, r); out[r] = typeof v === 'string' ? f(v) : k === 'ts' && v != null ? f(tsText(x[r], c)) : NaN; } }
    sh.kind.push('num'); sh.cols.push(out); packed.delete(sh.id); }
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
  const c = colIdx(col); let n = 0; const ids = [...shards.keys()].sort((a, b) => a - b); for (const id of ids) { const sh = shards.get(id), rows = rowsOf(sh); n += rows ? rows.length : sh.n; }
  const key = new Float64Array(n), sid = new Int32Array(n), row = new Int32Array(n); let textKeys = null, i = 0;
  for (const id of ids) { const sh = shards.get(id), rows = rowsOf(sh), m = rows ? rows.length : sh.n, x = sh.cols[c], tk = sh.kind[c] === 'text'; for (let q = 0; q < m; q++, i++) { const r = rows ? rows[q] : q; sid[i] = id; row[i] = r; if (tk) (textKeys ||= new Array(n))[i] = cellText(x, r); else key[i] = x[r]; } }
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
    if (kinds[c] === 'text') { let tb = 0; for (let i = 0; i < n; i++) { const sh = shards.get(S[i]); tb += sh.kind[c] === 'text' ? sh.cols[c].end[R[i]] - sh.cols[c].start[R[i]] : 24; } const bytes = new Uint8Array(tb), off = new Int32Array(n + 1); let at = 0;
      for (let i = 0; i < n; i++) { const sh = shards.get(S[i]), x = sh.cols[c], r = R[i]; off[i] = at; if (sh.kind[c] === 'text') { bytes.set(x.bytes.subarray(x.start[r], x.end[r]), at); at += x.end[r] - x.start[r]; } else { const v = x[r]; if (v === v) { const s = sh.kind[c] === 'ts' ? tsText(v, c) : String(v); for (let q = 0; q < s.length; q++) bytes[at++] = s.charCodeAt(q); } } }
      off[n] = at; out.push({ bytes: bytes.subarray(0, at), off });
    } else { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = shards.get(S[i]).cols[c][R[i]]; out.push(a); }
  }
  return { pos, cols: out };
}
const opQ = []; let opRun = null;
async function runOp(m) {
  busy++; try {
    if (!self.__matches) { const q = await import('../src/query/query.mjs'), d = await import('../src/query/derive.mjs'); self.__matches = q.matches; self.__deriveNum = (fn) => (s) => d.derive([s], 1, fn)[0]; }
    let part = null;
    if (m.op === 'filter') { applyFilter(m.filters); let k = 0; for (const s of shards.values()) k += rowsOf(s) ? rowsOf(s).length : s.n; part = { count: k }; }
    else if (m.op === 'group') part = groupPart(m.key, m.aggs, m.filters);
    else if (m.op === 'derive') { deriveCol(m.source, m.fn, m.name); part = {}; }
    else if (m.op === 'sort') { part = sortPart(m.col, m.dir); self.postMessage({ t: 'part', qid: m.qid, part }, [part.K.buffer, part.S.buffer, part.R.buffer]); return; }
    else if (m.op === 'gather') { part = gatherPart(m.pos, m.S, m.R, m.kinds); self.postMessage({ t: 'part', qid: m.qid, part }, [part.pos.buffer].concat(part.cols.map((x) => (x.off ? x.bytes.buffer : x.buffer)))); return; }
    else if (m.op === 'packCols') { await LfcPack.init(); const r = await LfcPack.packBlock(m.cols, m.o); self.postMessage({ t: 'part', qid: m.qid, part: r }, [r.buffer]); return; }
    self.postMessage({ t: 'part', qid: m.qid, part });
  } catch (err) { self.postMessage({ t: 'part', qid: m.qid, error: String(err && err.message || err) }); } finally { busy--; }
}
const prevOn = self.onmessage;
self.onmessage = (ev) => { const m = ev.data; if (m.t === 'q') { opQ.push(m); if (!opRun) opRun = (async () => { while (opQ.length) await runOp(opQ.shift()); opRun = null; })(); } else prevOn(ev); };
