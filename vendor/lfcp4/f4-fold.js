// LFCP format 4: write edits into the packed columns of a saved file (helper side). Copyright (c) 2026 LFC Foundry. MIT License.
// Loaded by f4-helper.js; uses its zc, zd, readSlice, strList and readStrList.
const FP10 = [1, 10, 100, 1000, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];   // a shrunk column can have up to 15 decimals
const FPAD = 0xffffffff;
// a packed number column is blocks of 1,024 rows: i64 smallest, u8 bits, u8 has-empty, 6 spare bytes, then the bits. Only touched blocks are redone.
function blkRead(dv, u, o, m, out) {                 // whole numbers out, NaN = empty
  const lo = dv.getUint32(o, true), hi = dv.getInt32(o + 4, true), mn = hi * 4294967296 + lo, w = u[o + 8], hn = u[o + 9]; let bit = (o + 16) * 8, big = 0;
  if (w > 53) {                                      // too wide for a plain number to hold every digit: add up in whole-number form, then turn into a number once
    const V = new Array(m), M = dv.getBigInt64(o, true); let top = -1n;
    for (let i = 0; i < m; i++) { let v = 0n, k = 0, b = bit; while (k < w) { const take = Math.min(8 - (b & 7), w - k); v |= BigInt((u[b >> 3] >> (b & 7)) & ((1 << take) - 1)) << BigInt(k); k += take; b += take; } bit = b; V[i] = v; if (v > top) top = v; }
    for (let i = 0; i < m; i++) out[i] = hn && V[i] === top ? NaN : Number(V[i] + M); return o + blkSize(w, m);
  }
  for (let i = 0; i < m; i++) { let v = 0, k = 0, b = bit; while (k < w) { const take = Math.min(8 - (b & 7), w - k); v += ((u[b >> 3] >> (b & 7)) & ((1 << take) - 1)) * 2 ** k; k += take; b += take; } bit = b; out[i] = v; if (v > big) big = v; }
  for (let i = 0; i < m; i++) out[i] = hn && out[i] === big ? NaN : out[i] + mn;
  return o + 16 + Math.ceil(m * w / 32) * 4;
}
function blkSize(w, m) { return 16 + Math.ceil(m * w / 32) * 4; }
function blkWrite(v, m) {
  let mn = Infinity, mx = -Infinity, nn = 0; for (let i = 0; i < m; i++) { const x = v[i]; if (x !== x) nn++; else { if (x < mn) mn = x; if (x > mx) mx = x; } } if (nn === m) mn = mx = 0;
  const range = mx - mn + (nn ? 1 : 0); if (range > 9007199254740991) return null; let w = 0, t = range; while (t >= 1) { w++; t = Math.floor(t / 2); }
  const u = new Uint8Array(blkSize(w, m)), dv = new DataView(u.buffer); dv.setUint32(0, mn >>> 0, true); dv.setInt32(4, Math.floor(mn / 4294967296), true); u[8] = w; u[9] = nn ? 1 : 0; let b = 128;
  for (let i = 0; i < m; i++) { let x = v[i] !== v[i] ? mx - mn + 1 : v[i] - mn, k = 0; while (k < w) { const take = Math.min(8 - (b & 7), w - k); u[b >> 3] |= (x % (1 << take)) << (b & 7); x = Math.floor(x / (1 << take)); k += take; b += take; } }
  return u;
}
const fits = (v, s) => { if (v !== v) return true; const x = Math.round(v * FP10[s]); return Math.abs(x) <= 9007199254740991 && !Object.is(v, -0) && Object.is(x / FP10[s], v); };
// one segment: u32 rows, u32 type, u32 1, u8 kind, u8 scale, u16 0, u32 size, data. Returns a new segment with E = [[row in segment, value], ...] put in
function segPatch(u, o, E) {
  const dv = new DataView(u.buffer, u.byteOffset), rows = dv.getUint32(o, true), kind = u[o + 12], scale = u[o + 13], sz = dv.getUint32(o + 16, true), D = o + 20;
  const make = (k, s, parts) => { let n = 0; for (const p of parts) n += p.length; const r = new Uint8Array(20 + n); r.set(u.subarray(o, o + 12)); r[12] = k; r[13] = s; new DataView(r.buffer).setUint32(16, n, true); let q = 20; for (const p of parts) { r.set(p, q); q += p.length; } return r; };
  if (kind === 3) {
    const nb = new Map(E.map(([r, v]) => [r, v === null ? null : TE.encode(v)])), lens = new Uint8Array(4 * rows), L = new DataView(lens.buffer), parts = [lens]; let at = D + 4 * rows, from = at, tot = 0;
    const cp = to => { if (to > from) { parts.push(u.subarray(from, to)); tot += to - from; } };
    for (let r = 0; r < rows; r++) { const l = dv.getUint32(D + 4 * r, true), n = l === FPAD ? 0 : l; if (nb.has(r)) { cp(at); const b = nb.get(r); L.setUint32(4 * r, b ? b.length : b === null ? FPAD : 0, true); if (b && b.length) { parts.push(b); tot += b.length; } from = at + n; } else L.setUint32(4 * r, l, true); at += n; }
    cp(at); if (tot & 3) parts.push(new Uint8Array(4 - (tot & 3))); return make(3, scale, parts);
  }
  const all = () => { const f = new Float64Array(rows); if (kind === 2) { new Uint8Array(f.buffer).set(u.subarray(D, D + 8 * rows)); return f; } let p = D; const t = new Array(1024); for (let r = 0; r < rows; r += 1024) { const m = Math.min(1024, rows - r); p = blkRead(dv, u, p, m, t); for (let i = 0; i < m; i++) f[r + i] = t[i] / FP10[kind === 1 ? scale : 0]; } return f; };
  const rawSeg = f => { for (const [r, v] of E) f[r] = v; return make(2, 0, [new Uint8Array(f.buffer)]); };
  if (kind === 2) return rawSeg(all());
  let s = kind === 1 ? scale : 0; const s0 = s; const top = Math.max(6, s0); while (s <= top && !E.every(([, v]) => fits(v, s))) s++; if (s > top) return rawSeg(all());
  const parts = [], t = new Array(1024); let p = D, k = 0, from = D;
  for (let r = 0; r < rows; r += 1024) {
    const m = Math.min(1024, rows - r), touched = k < E.length && E[k][0] < r + m, next = p + blkSize(u[p + 8], m);
    if (touched || s !== s0) {
      if (p > from) parts.push(u.subarray(from, p)); blkRead(dv, u, p, m, t); if (s !== s0) for (let i = 0; i < m; i++) t[i] *= FP10[s - s0];
      while (k < E.length && E[k][0] < r + m) { t[E[k][0] - r] = Math.round(E[k][1] * FP10[s]); k++; }
      for (let i = 0; i < m; i++) if (Math.abs(t[i]) > 9007199254740991) return rawSeg(all()); const b = blkWrite(t, m); if (!b) return rawSeg(all()); parts.push(b); from = next;
    }
    p = next;
  }
  if (p > from) parts.push(u.subarray(from, p)); return make(s ? 1 : kind, s, parts);
}
// words whose own bytes are not proper UTF-8 must keep those bytes: place -> bytes
function oddWords(u, keys) { const o = new Map(), dv = new DataView(u.buffer, u.byteOffset, u.length), n = keys.length; let at = 4 + 4 * n; for (let i = 0; i < n; i++) { const L = dv.getUint32(4 + 4 * i, true); if (L === FPAD) continue; if (/[^\x00-\x7f]/.test(keys[i])) { const b = u.slice(at, at + L), e = TE.encode(keys[i]); if (e.length !== L || e.some((x, k) => x !== b[k])) o.set(i, b); } at += L; } return o; }
// all changed rows of one column. Values that do not fit the column (text in a number column) are blanked here and stay in the file's patch
function foldCol(m) {
  const h = m.h, base = m.base, col = h.cols[m.c], gc = new Map(), raw = r => zd(fcrc(r, readSlice(m.blob, base + r[0], base + r[0] + r[1])), r[2]);
  const fr = r => { if (r[0] !== 'g') return raw(r); let g = gc.get(r[1]); if (!g) { g = raw(h.groups[r[1]]); gc.set(r[1], g); } return g.slice(r[2], r[2] + r[3]); };
  const sq = u => { const z = zc(u, m.LV); return { z, crc: F4CRC(z), raw: u.length }; };
  // a list, words or notes kept in a shared group are swapped inside that group, so the old values really go
  const put = (k, u) => { const r = col[k]; if (r[0] !== 'g') return u ? sq(u) : 0; frames.push({ fi: k, g: r[1], at: r[2], len: r[3], u: u ? u.slice() : new Uint8Array(0) }); return u ? { len: u.length } : 0; };
  const rows = m.rows, vals = m.vals, left = [], frames = [], meta = {}, out = { c: m.c, frames, left, meta }; let k = 0, r0 = 0;
  const give = (fi, u) => { const f = col.f[fi]; if (f[0] === 'g') frames.push({ fi, g: f[1], at: f[2], len: f[3], u }); else frames.push(Object.assign({ fi }, sq(u))); };
  // rows noted as minus zero lose the note when they are edited (the new value says itself what it is)
  if (col.nz) { const a = new Uint32Array(fr(col.nz).slice().buffer), t = new Set(m.rows), keep = []; let r = 0, q = 0; for (let i = 0; i < a.length; i++) { r += a[i]; if (!t.has(r)) { keep.push(r - q); q = r; } } if (keep.length !== a.length) out.nz = put('nz', keep.length ? new Uint8Array(Uint32Array.from(keep).buffer) : null); }
  // the same for rows whose own way of writing the number was kept: u32 count, row gaps, then the texts one per line
  if (col.tx) { const u = fr(col.tx).slice(), n = new Uint32Array(u.buffer, 0, 1)[0], g = new Uint32Array(u.buffer, 4, n), b = u.subarray(4 + 4 * n), t = new Set(m.rows), gap = [], cut = []; let r = 0, q = 0, at = 0, size = 0; for (let i = 0; i < n; i++) { r += g[i]; let e = b.indexOf(10, at); if (e < 0) e = b.length; if (!t.has(r)) { gap.push(r - q); q = r; cut.push(b.subarray(at, e)); size += e - at + 1; } at = e + 1; }
    if (gap.length !== n) { if (!gap.length) out.tx = put('tx', null); else { const w = new Uint8Array(4 + 4 * gap.length + size - 1), H = new Uint32Array(w.buffer, 0, gap.length + 1); H[0] = gap.length; H.set(gap, 1); let o = 4 + 4 * gap.length; cut.forEach((x, i) => { if (i) w[o++] = 10; w.set(x, o); o += x.length; }); out.tx = put('tx', w); } } }
  // new values join the end of the value list; list entries nobody uses any more are emptied, so the old value is really gone
  const words = col.t === 'list' ? 'list' : col.words ? 'words' : null; let keys = null, idx = null, n0 = 0, isN = false, odd = new Map(); const oldC = new Set();
  if (words) { const b = fr(col[words]); isN = col.lt === 'n'; keys = isN ? Array.from(new Float64Array(b.slice().buffer)) : readStrList(b); n0 = keys.length; idx = new Map(); if (!isN) odd = oddWords(b, keys); keys.forEach((x, i) => { if (!idx.has(x) && !odd.has(i)) idx.set(x, i); }); if (isN) { idx = { m: new Map(keys.map((x, i) => [Object.is(x, -0) ? '-0' : x, i])), get(x) { return this.m.get(Object.is(x, -0) ? '-0' : x); }, set(x, i) { this.m.set(Object.is(x, -0) ? '-0' : x, i); } }; } }
  const code = v => { let c = idx.get(v); if (c === undefined) { c = keys.length; keys.push(v); idx.set(v, c); } return c; };
  const whole = v => Number.isInteger(v) && Math.abs(v) <= 8.64e12 && !Object.is(v, -0);   // date columns hold whole seconds only; any other number stays in the patch
  const isNull = v => v === null || v === undefined;
  if (col.t === 'list') {
    for (let i = 0; i < rows.length; i++) if (!isNull(vals[i]) && (typeof vals[i] !== (isN ? 'number' : 'string') || col.ty === 1 && !whole(vals[i]))) { left.push(rows[i]); vals[i] = null; }
    // a few values the list has no room for at its present code width stay in the patch: one odd edit must not widen a whole column
    const W0 = col.W, room = W0 === 1 ? 254 : W0 === 2 ? 65534 : W0 === 3 ? 16777214 : 4294967294, few = Math.max(100, h.rows / 50); { const nw = new Set(vals.filter(v => !isNull(v) && idx.get(v) === undefined)); if (keys.length + nw.size > room && rows.length <= few) { let n = keys.length; const ok = new Set(); for (const v of nw) if (n < room) { ok.add(v); n++; } for (let i = 0; i < rows.length; i++) if (nw.has(vals[i]) && !ok.has(vals[i])) { left.push(rows[i]); vals[i] = null; } } }
    const nc = vals.map(v => isNull(v) ? 0 : code(v) + 1), W = keys.length < 255 ? W0 : Math.max(W0, keys.length < 65535 ? 2 : keys.length < 16777215 ? 3 : 4), got = [];
    const rd = (u, r) => { let c = 0; for (let b = 0; b < W0; b++) c |= u[r * W0 + b] << (8 * b); return c >>> 0; };
    for (let fi = 0; fi < col.f.length; fi++) {
      const u = fr(col.f[fi]), n = u.length / W0; let v = u, hit = false; if (W !== W0) { v = new Uint8Array(n * W); for (let r = 0; r < n; r++) for (let b = 0; b < W0; b++) v[r * W + b] = u[r * W0 + b]; hit = true; }
      while (k < rows.length && rows[k] < r0 + n) { const r = rows[k] - r0, c = nc[k]; const o = rd(u, r); if (o) oldC.add(o); for (let b = 0; b < W; b++) v[r * W + b] = (c >>> (8 * b)) & 255; k++; hit = true; }
      got.push([v, hit]); r0 += n;
    }
    if (oldC.size) { const live = new Uint8Array(keys.length + 1); for (const [v] of got) { if (W === 1) for (let r = 0; r < v.length; r++) live[v[r]] = 1; else if (W === 2) for (let r = 0; r < v.length; r += 2) live[v[r] | v[r + 1] << 8] = 1; else for (let r = 0; r < v.length; r += W) { let c = 0; for (let b = 0; b < W; b++) c |= v[r + b] << (8 * b); live[c >>> 0] = 1; } } for (const o of oldC) if (!live[o]) keys[o - 1] = isN ? NaN : null; }
    got.forEach(([v, hit], fi) => { if (hit) give(fi, v); }); if (W !== W0) meta.W = W;
  } else {
    let any3 = false; const got = [];
    for (let fi = 0; fi < col.f.length; fi++) {
      const u = fr(col.f[fi]), dv = new DataView(u.buffer, u.byteOffset); let o = 0, hit = false; const parts = [];
      while (o < u.length) {
        const n = dv.getUint32(o, true), pty = dv.getUint32(o + 4, true), sz = dv.getUint32(o + 16, true), kind = u[o + 12]; const E = [];
        while (k < rows.length && rows[k] < r0 + n) { let v = vals[k]; const txt = pty === 3 || kind === 3; if (!isNull(v) && (typeof v !== (txt ? 'string' : 'number') || pty === 1 && !txt && !whole(v))) { left.push(rows[k]); v = null; } if (pty === 3) v = isNull(v) ? NaN : code(v); else if (isNull(v)) v = kind === 3 ? null : NaN; E.push([rows[k] - r0, v]); k++; }
        if (pty === 3) any3 = true;
        if (kind !== 3 && pty !== 3 && kind !== 2) { const odd = E.filter(e => !fits(e[1], kind === 1 ? u[o + 13] : 0)); if (odd.length <= n / 50) for (const e of odd) { left.push(r0 + e[0]); e[1] = NaN; } }   // a few numbers with more digits than the packed form holds stay in the patch, so the column stays small
        if (E.length) { if (pty === 3) wordCodes(u, o, n, E.map(e => e[0]), oldC); parts.push(segPatch(u, o, E)); hit = true; } else parts.push(u.subarray(o, o + 20 + sz)); r0 += n; o += 20 + sz;
      }
      let t = 0; for (const p of parts) t += p.length; const w = new Uint8Array(t); let q = 0; for (const p of parts) { w.set(p, q); q += p.length; } got.push([w, hit]);
    }
    if (oldC.size) { const live = new Set(); for (const [w] of got) { const dv = new DataView(w.buffer); let o = 0; while (o < w.length) { if (dv.getUint32(o + 4, true) === 3) wordCodes(w, o, dv.getUint32(o, true), null, live, oldC); o += 20 + dv.getUint32(o + 16, true); } } for (const c of oldC) if (!live.has(c)) keys[c] = null; }
    got.forEach(([w, hit], fi) => { if (hit) give(fi, w); });
  }
  if (words && (keys.length !== n0 || oldC.size)) { const b = isN ? new Uint8Array(Float64Array.from(keys).buffer) : strList(keys, [...odd].filter(x => keys[x[0]] !== null)); out[words] = put(words, b); if (keys.length !== n0 && col.t === 'list') meta.ls = Math.min(col.ls === undefined ? n0 : col.ls, n0); }   // ls = how many entries at the front are still in sorted order
  return out;
}
// word codes used by some rows (only = sorted rows) or by every row (only = null; then just the codes in "want" are noted)
function wordCodes(u, o, n, only, into, want) { const dv = new DataView(u.buffer, u.byteOffset), t = new Array(1024); let p = o + 20, k = 0; for (let r = 0; r < n; r += 1024) { const m = Math.min(1024, n - r); let go = !only; if (only) { while (k < only.length && only[k] < r) k++; go = k < only.length && only[k] < r + m; } if (go) { blkRead(dv, u, p, m, t); if (only) for (; k < only.length && only[k] < r + m; k++) { const c = t[only[k] - r]; if (c === c) into.add(c); } else for (let i = 0; i < m; i++) { const c = t[i]; if (c === c && want.has(c)) into.add(c); } } p += blkSize(u[p + 8], m); } }
function foldGroup(m) {
  const g = zd(fcrc(m.ref, readSlice(m.blob, m.base + m.ref[0], m.base + m.ref[0] + m.ref[1])), m.ref[2]), ps = m.parts.slice().sort((a, b) => a.at - b.at), out = [], shift = []; let at = 0, n = 0;
  for (const p of ps) { out.push(g.subarray(at, p.at), p.u); n += p.at - at + p.u.length; at = p.at + p.len; if (p.u.length !== p.len) shift.push([p.at, p.u.length - p.len]); } out.push(g.subarray(at)); n += g.length - at;
  const u = new Uint8Array(n); let q = 0; for (const x of out) { u.set(x, q); q += x.length; } const z = zc(u, m.LV); return { z, crc: F4CRC(z), raw: n, shift };
}
if (typeof module !== 'undefined') module.exports = { blkRead, blkWrite, segPatch, blkSize };
