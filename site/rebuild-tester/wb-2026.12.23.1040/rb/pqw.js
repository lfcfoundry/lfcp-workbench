// rb/pqw.js: Parquet writer for the rebuild (Parquet export thread). Copyright (c) 2026 LFC Foundry. MIT License.
// Classic script or module side effect: sets self.RbPqw. Own code from the public Parquet format (https://parquet.apache.org/docs/file-format/,
// Thrift compact protocol https://github.com/apache/thrift/blob/master/doc/specs/thrift-compact-protocol.md); page encoders in pqw.wasm (pqw.c).
// Owner side:  const W = await RbPqw.load(wasmModule);  W.chunk(src, R, n, codec) -> { bytes, nv, unc, comp, dictLen, nulls, type, dict }   (one column chunk of one row group)
// Coordinator: RbPqw.footer(cols, groups) / RbPqw.MAGIC; the file is MAGIC + chunk bytes of every group in order + footer + u32 footer length + MAGIC.
// src: { t: 'dict', codes, off, bytes } | { t: 'text', off, bytes } | { t: 'i32', v, nb } | { t: 'f64', v } | { t: 'ts', v } | { t: 'date', v }   (v Float64 epoch ms for ts and date; NaN is null)
(function () {
'use strict';
const DICTOFF = /nopqdict/.test((self.location && self.location.hash) || '');
const MAGIC = new Uint8Array([0x50, 0x41, 0x52, 0x31]);
const TYPE = { i32: 1, i64: 2, f64: 5, bin: 6 }, CODEC = { none: 0, snappy: 1 };
// ---- Thrift compact writer (only what Parquet metadata needs) ----
class TW {
  constructor() { this.b = new Uint8Array(1024); this.n = 0; this.last = [0]; }
  u8(x) { if (this.n >= this.b.length) { const a = new Uint8Array(this.b.length * 2); a.set(this.b); this.b = a; } this.b[this.n++] = x; }
  uv(v) { while (v >= 128) { this.u8((v % 128) | 128); v = Math.floor(v / 128); } this.u8(v); }
  zz(v) { this.uv(v >= 0 ? v * 2 : -v * 2 - 1); }
  field(id, t) { const d = id - this.last[this.last.length - 1]; if (d > 0 && d <= 15) this.u8((d << 4) | t); else { this.u8(t); this.zz(id); } this.last[this.last.length - 1] = id; }
  i32(id, v) { this.field(id, 5); this.zz(v); }
  i64(id, v) { this.field(id, 6); this.zz(v); }
  str(id, s) { this.field(id, 8); this.bin(new TextEncoder().encode(s)); }
  bin(a) { this.uv(a.length); for (let i = 0; i < a.length; i++) this.u8(a[i]); }
  bool(id, v) { this.field(id, v ? 1 : 2); }
  begin(id) { if (id !== null) this.field(id, 12); this.last.push(0); }
  end() { this.u8(0); this.last.pop(); }
  list(id, t, n) { this.field(id, 9); if (n < 15) this.u8((n << 4) | t); else { this.u8(0xF0 | t); this.uv(n); } }
  out() { return this.b.slice(0, this.n); }
}
function pageHeader(type, unc, comp, nv, enc) {   // type 0 data page v1, 2 dictionary page
  const t = new TW(); t.i32(1, type); t.i32(2, unc); t.i32(3, comp);
  if (type === 0) { t.begin(5); t.i32(1, nv); t.i32(2, enc); t.i32(3, 3); t.i32(4, 3); t.end(); }
  else { t.begin(7); t.i32(1, nv); t.i32(2, 0); t.end(); }
  t.end(); return t.out();
}
// ---- wasm ----
function load(mod) {
  const X = new WebAssembly.Instance(mod).exports, mem = X.memory, base = X.base(); let top = base;
  const al = (n) => { const p = (top + 7) & ~7; top = p + n; const need = top + 65536; if (need > mem.buffer.byteLength) mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536)); return p; };
  const U8 = (p, n) => new Uint8Array(mem.buffer, p, n);
  const put = (a, T) => { const p = al(T ? a.length * T.BYTES_PER_ELEMENT : a.byteLength); if (T) new T(mem.buffer, p, a.length).set(a); else U8(p, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return p; };
  const put32 = (a) => (a instanceof Int32Array ? put(a) : put(a, Int32Array));
  const DMAX = 1 << 20;   // a dictionary page stays under about 1 MB
  function chunk(src, R, n, codec) {
    top = base; const rp = R ? put32(R) : 0; const pages = []; let nulls = 0, type = TYPE.i32, unc = 0, comp = 0, dictLen = 0, enc = [0], denc = 0, dl = 0;
    const defsOpt = (nbP, rr, nn, dst) => { const nz = al(4); const l = X.defs(nbP, rr, nn, dst + 4, nz); new DataView(mem.buffer).setUint32(dst, l, true); nulls = new Uint32Array(mem.buffer, nz, 1)[0]; return 4 + l; };
    const wrap = (pBody, len, dict) => {   // compress and add the page header
      let outP = pBody, outN = len; if (codec === CODEC.snappy) { outP = al(32 + len + (len / 6 | 0) + 16); outN = X.snappy(pBody, len, outP); }
      const h = pageHeader(dict ? 2 : 0, len, outN, dict ? dict : nvals, dict ? 0 : denc); const o = new Uint8Array(h.length + outN); o.set(h); o.set(U8(outP, outN), h.length); return { o, unc: len + h.length, comp: outN + h.length };
    };
    const nvals = n; let body = 0, bl = 0;
    const addDict = (pd, ld, nd) => { const d = wrap(pd, ld, nd); pages.push(d.o); dictLen = d.o.length; unc += d.unc; comp += d.comp; };
    const bw = (nd) => Math.max(1, 32 - Math.clz32(Math.max(1, nd - 1)));
    // values already compacted at vp (cnt values of wb bytes): dictionary when few distinct values and it is smaller
    const tryDict = (vp, cnt, wb, dlBytes) => {
      if (cnt < 32 || DICTOFF) return false; const codes = al(cnt * 4), dv = al(60000 * 8 + 8); const nd = wb === 4 ? X.dict32(vp, cnt, codes, dv) : X.dict64(vp, cnt, codes, dv);
      if (nd < 0) return false; const w = bw(nd); if (nd * wb + cnt * w / 8 > 0.85 * cnt * wb) return false;
      addDict(dv, nd * wb, nd); return { codes, nd, w, cnt }; };
    if (src.t === 'dict' || src.t === 'text') {   // text: empty cells are nulls (definition levels), the other cells a dictionary when few are distinct
      type = TYPE.bin; const isD = src.t === 'dict', op = put32(src.off), bp = put(src.bytes), cp = isD ? put32(src.codes) : 0, nbP = al((n >> 3) + 8);
      const z = isD ? X.nulls_dict(cp, op, rp, n, nbP) : X.nulls_text(op, rp, n, nbP); let r2 = rp, k = n;
      if (z) { r2 = al(n * 4 + 4); k = isD ? X.nonnull_dict(cp, op, rp, n, r2) : X.nonnull_text(op, rp, n, r2); }
      const nbd = isD ? src.off.length - 1 : 0; let w = 0, vp0, vl = 0;
      body = al(n * 4 + src.bytes.length + 4 * n + 4096 + (n >> 3)); dl = defsOpt(nbP, 0, n, body); const vb = body + dl; enc = [0, 3];
      if (isD) { w = bw(nbd); const dp = al(src.off[nbd] + 4 * nbd + 16), ld = X.plain_dict(op, bp, nbd, dp); addDict(dp, ld, nbd); U8(vb, 1)[0] = w; vl = 1 + X.hybrid(cp, r2, k, w, vb + 1); enc = [0, 3, 8]; denc = 8; }
      else {
        let done = false;
        if (k >= 32 && !DICTOFF) { const codes = al(k * 4), first = al(60000 * 4 + 4), nd = X.dict_text(op, bp, r2, k, codes, first, DMAX);
          if (nd >= 0) { w = bw(nd); const f32 = new Uint32Array(mem.buffer, first, nd), fr = new Int32Array(nd); const r2a = new Int32Array(mem.buffer, r2 || 0, 0); for (let i = 0; i < nd; i++) fr[i] = r2 ? new Int32Array(mem.buffer, r2, k)[f32[i]] : f32[i];
            let tot = 0; for (let i = 0; i < nd; i++) tot += src.off[fr[i] + 1] - src.off[fr[i]]; const frp = put32(fr), dp = al(tot + 4 * nd + 16), ld = X.plain_text(op, bp, frp, nd, dp);
            addDict(dp, ld, nd); U8(vb, 1)[0] = w; vl = 1 + X.hybrid(codes, 0, k, w, vb + 1); enc = [0, 3, 8]; denc = 8; done = true; void r2a; } }
        if (!done) { vl = X.plain_text(op, bp, r2, k, vb); }
      }
      bl = dl + vl;
    } else {
      let nbP = 0, vp, cnt = 0, wb = 4, dpart;
      const nbCap = (n >> 3) + 64; body = al(n * 8 + 8 + nbCap);
      if (src.t === 'i32') { type = TYPE.i32; const vP = put32(src.v); if (src.nb) nbP = put(src.nb); else { nbP = al((src.v.length >> 3) + 8); U8(nbP, (src.v.length >> 3) + 8).fill(0); } dl = defsOpt(nbP, rp, n, body); vp = body + dl; cnt = X.plain_i32(vP, nbP, rp, n, vp); wb = 4; }
      else { const vP = put(src.v, Float64Array); const nbp = al((n >> 3) + 8); X.nan_bits(vP, rp, n, nbp); dl = defsOpt(nbp, 0, n, body); vp = body + dl;
        if (src.t === 'f64') { type = TYPE.f64; cnt = X.plain_f64(vP, rp, n, vp); wb = 8; } else if (src.t === 'ts') { type = TYPE.i64; cnt = X.plain_ms(vP, rp, n, vp); wb = 8; } else { type = TYPE.i32; cnt = X.plain_days(vP, rp, n, vp); wb = 4; } }
      enc = [0, 3]; denc = 0; bl = dl + cnt * wb;
      const dd = tryDict(vp, cnt, wb, 0);
      if (dd) { const w = dd.w; const nbody = al(dl + 1 + cnt * 4 + 4096); new Uint8Array(mem.buffer, nbody, dl).set(new Uint8Array(mem.buffer, body, dl)); U8(nbody + dl, 1)[0] = w; bl = dl + 1 + X.hybrid(dd.codes, 0, cnt, w, nbody + dl + 1); body = nbody; enc = [0, 3, 8]; denc = 8; }
    }
    const d = wrap(body, bl, 0); pages.push(d.o); unc += d.unc; comp += d.comp;
    const out = new Uint8Array(pages.reduce((a, p) => a + p.length, 0)); let at = 0; for (const p of pages) { out.set(p, at); at += p.length; }
    return { bytes: out, nv: nvals, unc, comp, dictLen, nulls, type, enc };
  }
  return { chunk, X };
}
// cols: [{ name, type, ct (converted type), logical: 'string' | 'date' | 'ts', opt }]; groups: [{ rows, chunks: [chunk meta + off (absolute file offset of the chunk)] }]
function footer(cols, groups, codec) {
  const t = new TW(); t.i32(1, 1);
  t.list(2, 12, cols.length + 1); t.last.push(0); t.str(4, 'schema'); t.i32(5, cols.length); t.u8(0); t.last.pop();
  for (const c of cols) { t.last.push(0); t.i32(1, c.type); t.i32(3, c.opt ? 1 : 0); t.str(4, c.name); if (c.ct !== undefined) t.i32(6, c.ct);
    if (c.logical) { t.begin(10); if (c.logical === 'string') { t.begin(1); t.end(); } else if (c.logical === 'date') { t.begin(6); t.end(); } else { t.begin(8); t.bool(1, false); t.begin(2); t.begin(1); t.end(); t.end(); t.end(); } t.end(); }
    t.u8(0); t.last.pop(); }
  let nr = 0; for (const g of groups) nr += g.rows; t.i64(3, nr);
  t.list(4, 12, groups.length);
  for (const g of groups) { t.last.push(0); t.list(1, 12, cols.length); let tot = 0;
    cols.forEach((c, i) => { const m = g.chunks[i]; tot += m.comp; t.last.push(0); t.i64(2, m.off); t.begin(3); t.i32(1, m.type); t.list(2, 5, m.enc.length); for (const e of m.enc) t.zz(e); t.list(3, 8, 1); t.bin(new TextEncoder().encode(c.name)); t.i32(4, codec); t.i64(5, m.nv); t.i64(6, m.unc); t.i64(7, m.comp); t.i64(9, m.off + m.dictLen); if (m.dictLen) t.i64(11, m.off); t.end(); t.u8(0); t.last.pop(); });
    t.i64(2, tot); t.i64(3, g.rows); t.u8(0); t.last.pop(); }
  t.str(6, 'LFC Foundry Workbench');
  t.u8(0); return t.out();
}
self.RbPqw = { MAGIC, TYPE, CODEC, load, footer, TW };
})();
