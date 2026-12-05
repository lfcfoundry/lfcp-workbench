// LFCP Workbench rebuild: shard owner. Parses its byte ranges into shards it keeps, packs them at idle, answers queries on its own rows.
'use strict';
importScripts('../vendor/lfcp/1.4.1/lfc-pack-format1.js');
const shards = new Map(); let plan = null, headers = null, delim = 44, packQ = [], packing = null, busy = 0, cur = -1;
const packed = new Map(); const packWait = new Map();
const NaN_ = NaN;
function parseNum(b, s, e) {   // plain decimal / integer; anything else gives undefined (caller widens)
  if (s === e) return NaN_; let i = s, neg = false; if (b[i] === 45) { neg = true; i++; }
  let v = 0, d = 0, frac = -1, any = false;
  for (; i < e; i++) { const c = b[i]; if (c >= 48 && c <= 57) { v = v * 10 + (c - 48); any = true; if (frac >= 0) frac++; } else if (c === 46 && frac < 0) frac = 0; else return undefined; }
  if (!any) return undefined; if (frac > 0) v = v / P10[frac]; return neg ? -v : v;
}
const P10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18];
function parseShard(id, r0, buf, s0, s1) {   // buf: Uint8Array of the range, rows are lines [s0,s1)
  const b = buf, nc = headers.length; let n = 0; for (let i = s0; i < s1; i++) if (b[i] === 10) n++;
  if (s1 > s0 && b[s1 - 1] !== 10) n++;
  const cols = plan.map((k) => (k === 'num' ? new Float64Array(n) : { bytes: b, start: new Int32Array(n), end: new Int32Array(n) }));
  let r = 0, i = s0, widen = null;
  while (i < s1 && r < n) {
    for (let c = 0; c < nc; c++) {
      let j = i; while (j < s1 && b[j] !== delim && b[j] !== 10) j++;
      let e = j; if (c === nc - 1 && e > i && b[e - 1] === 13) e--;
      const col = cols[c];
      if (plan[c] === 'num') { const v = parseNum(b, i, e); if (v === undefined) { (widen ||= new Set()).add(c); col[r] = NaN; } else col[r] = v; }
      else { col.start[r] = i; col.end[r] = e; }
      i = j + 1; if (b[j] === 10 && c < nc - 1) { for (let q = c + 1; q < nc; q++) { if (plan[q] === 'num') cols[q][r] = NaN; else { cols[q].start[r] = cols[q].end[r] = j; } } break; }
    }
    r++;
  }
  const sh = { id, r0, n, cols, widen }; shards.set(id, sh); return sh;
}
async function readRange(file, b0, b1, first) {   // returns whole lines: from the first line start at/after b0 (b0 itself if first) to the line end at/after b1
  const pad = 65536; const end = Math.min(file.size, b1 + pad);
  const buf = new Uint8Array(await file.slice(b0, end).arrayBuffer());
  let s = 0; if (!first) { while (s < buf.length && buf[s] !== 10) s++; s++; }
  let e = b1 - b0; if (e >= buf.length) e = buf.length; else { while (e < buf.length && buf[e] !== 10) e++; if (e < buf.length) e++; }
  if (b1 >= file.size) e = buf.length;
  return { buf, s, e };
}
function colsFor(sh) { const o = {}; for (let c = 0; c < headers.length; c++) o[headers[c]] = sh.cols[c]; return o; }
async function packOne(id) { const sh = shards.get(id); const r = await LfcPack.packBlock(colsFor(sh), POPTS); packed.set(id, r); const w = packWait.get(id); if (w) { packWait.delete(id); w(r); } }
let POPTS = { level: 3, blockBytes: 2097152, share: false };
function pump() { if (packing || !packQ.length) return; packing = (async () => { await LfcPack.init(); while (packQ.length) { while (busy) await new Promise((r) => setTimeout(r, 2)); cur = packQ.shift(); await packOne(cur); cur = -1; } })().finally(() => { packing = null; }); }
self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.t === 'parse') {
    headers = m.headers; plan = m.plan; delim = m.delim; if (m.popts) POPTS = m.popts; const t0 = performance.now(); let tr = 0, tp = 0;
    let next = m.ranges.length ? readRange(m.file, m.ranges[0][0], m.ranges[0][1], m.ranges[0][0] === m.dataStart) : null;
    for (let k = 0; k < m.ranges.length; k++) {
      const [b0, b1, id] = m.ranges[k]; const a = performance.now(); const rd = await next; tr += performance.now() - a;
      if (k + 1 < m.ranges.length) next = readRange(m.file, m.ranges[k + 1][0], m.ranges[k + 1][1], m.ranges[k + 1][0] === m.dataStart);
      const p = performance.now(); const sh = parseShard(id, 0, rd.buf, rd.s, rd.e); tp += performance.now() - p;
      self.postMessage({ t: 'meta', id, n: sh.n, widen: sh.widen ? [...sh.widen] : null });
      if (!m.noPrepack) packQ.push(id);
    }
    self.postMessage({ t: 'parsed', ms: performance.now() - t0, readMs: tr, parseMs: tp }); pump();
  } else if (m.t === 'pack') {
    const out = []; const t0 = performance.now();
    for (const id of m.ids) { if (!packed.has(id)) { if (!packQ.includes(id) && cur !== id) packQ.push(id); pump(); await new Promise((r) => packWait.set(id, r)); } out.push(packed.get(id)); }
    self.postMessage({ t: 'packed', rid: m.rid, ids: m.ids, blocks: out, ms: performance.now() - t0 }, out.map((x) => x.buffer)); for (const id of m.ids) packed.delete(id);
  }
};
