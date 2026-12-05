// LFCP Workbench rebuild: zipped CSV (.zip) and .csv.gz as a stream of unpacked bytes for the read-in reader (rb/worker.js doImport).
// Zip directory reading and the CRC check follow the current engine (app/worker.js unzipFile, zipEntryStream): the entry is wrapped as a gzip stream so the browser's own gzip decoder checks the CRC-32.
'use strict';
self.RbUnpack = (() => {
  const CSVISH = /\.(csv|tsv|tab|txt)$/i;
  const packed = (f) => /\.zip$/i.test(f.name || '') || /\.(csv|tsv|tab|txt)\.gz$/i.test(f.name || '');
  const GZ_HDR = new Uint8Array([31, 139, 8, 0, 0, 0, 0, 0, 0, 255]), ZIP_BAD = 'This zip entry failed its checksum, so the file inside is damaged or was changed.';
  function entryStream(raw, pick) {
    const rd = raw.getReader(); let st = 0;
    const wrapped = new ReadableStream({
      async pull(ctl) {
        if (st === 0) { ctl.enqueue(GZ_HDR); st = 1; return; }
        if (st === 1) {
          const { done, value } = await rd.read();
          if (done) { if (pick.method === 0) ctl.enqueue(new Uint8Array([1, 0, 0, 255, 255])); st = 2; return; }
          if (pick.method === 8) { ctl.enqueue(value); return; }
          for (let o = 0; o < value.length; o += 65535) { const len = Math.min(65535, value.length - o), b = new Uint8Array(5 + len); b[1] = len & 255; b[2] = len >> 8; b[3] = ~len & 255; b[4] = (~len >> 8) & 255; b.set(value.subarray(o, o + len), 5); ctl.enqueue(b); }
          return;
        }
        const t = new Uint8Array(8), dv = new DataView(t.buffer); dv.setUint32(0, pick.crc, true); dv.setUint32(4, pick.usz >>> 0, true); ctl.enqueue(t); ctl.close(); st = 3;
      },
      cancel(r) { return rd.cancel(r); }
    }).pipeThrough(new DecompressionStream('gzip')), out = wrapped.getReader();
    return new ReadableStream({
      async pull(ctl) { try { const { done, value } = await out.read(); if (done) ctl.close(); else ctl.enqueue(value); } catch (err) { ctl.error(new Error(ZIP_BAD)); } },
      cancel(r) { return out.cancel(r); }
    });
  }
  function wasmStream(comp, csz, pmodP) {   // the entry unpacked about 1 MB of compressed bytes at a time, each chunk continuing from the last 32 KiB of the one before
    let X = null, ip = 0, out = 0, start = 0, wl = 0, fin = false; const cap = 64 << 20, STEP = 1 << 20;
    return new ReadableStream({ async pull(ctl) {
      if (!X) { X = (await WebAssembly.instantiate(await pmodP)).exports; const b = new Uint8Array(await comp.arrayBuffer()); ip = X.alloc(csz + 16); new Uint8Array(X.memory.buffer, ip, csz).set(b); out = X.alloc(cap + 64); }
      if (fin) { X = null; ctl.close(); return; }
      const r = new Uint32Array(X.memory.buffer, X.chunk(ip, csz, start, start + STEP * 8, out, wl, cap), 4).slice();
      if (r[3]) { X = null; ctl.error(new Error(ZIP_BAD)); return; }
      const mem = new Uint8Array(X.memory.buffer); ctl.enqueue(mem.slice(out + wl, out + r[1]));
      const keep = Math.min(32768, r[1]); mem.copyWithin(out, out + r[1] - keep, out + r[1]); wl = keep; start = r[0]; fin = !!r[2];
    } });
  }
  async function zipPick(file, want, pmodP) {   // the entry to import: m.zipEntry, else the largest .csv/.tsv/.txt; null when the zip holds no such entry the reader can take
    const sz = file.size, tailN = Math.min(sz, 65557), tail = new DataView(await file.slice(sz - tailN, sz).arrayBuffer());
    let e = -1; for (let i = tailN - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) return null;
    let n = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
    if (n === 0xFFFF || cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) {   // zip64 end record
      const loc = e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50 ? e - 20 : -1; if (loc < 0) return null;
      const off64 = Number(tail.getBigUint64(loc + 8, true)), r = new DataView(await file.slice(off64, off64 + 56).arrayBuffer());
      n = Number(r.getBigUint64(32, true)); cdSize = Number(r.getBigUint64(40, true)); cdOff = Number(r.getBigUint64(48, true));
    }
    const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer()), dec = new TextDecoder(), ents = []; let p = 0;
    for (let i = 0; i < n && p + 46 <= cdSize; i++) {
      if (cd.getUint32(p, true) !== 0x02014b50) break;
      const flags = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true); let csz = cd.getUint32(p + 20, true), usz = cd.getUint32(p + 24, true);
      const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true); let lho = cd.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nl));
      if (csz === 0xFFFFFFFF || usz === 0xFFFFFFFF || lho === 0xFFFFFFFF) { let q = p + 46 + nl; const end = q + el; while (q + 4 <= end) { const id = cd.getUint16(q, true), len = cd.getUint16(q + 2, true); if (id === 1) { let o = q + 4; if (usz === 0xFFFFFFFF) { usz = Number(cd.getBigUint64(o, true)); o += 8; } if (csz === 0xFFFFFFFF) { csz = Number(cd.getBigUint64(o, true)); o += 8; } if (lho === 0xFFFFFFFF) lho = Number(cd.getBigUint64(o, true)); } q += 4 + len; } }
      ents.push({ name, method, csz, usz, lho, crc: cd.getUint32(p + 16, true), enc: !!(flags & 1) }); p += 46 + nl + el + cl;
    }
    const files = ents.filter((x) => !x.name.endsWith('/'));
    let pick = want ? files.find((x) => x.name === want) : null;
    if (!pick) pick = files.filter((x) => CSVISH.test(x.name)).sort((a, b) => b.usz - a.usz)[0] || null;
    if (!pick || !CSVISH.test(pick.name) || pick.enc || (pick.method !== 0 && pick.method !== 8)) return null;   // the current engine handles (or explains) everything else
    const lh = new DataView(await file.slice(pick.lho, pick.lho + 30).arrayBuffer()), start = pick.lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    // stream: CRC-32 checked by the browser's gzip decoder (entryStream); pieces (comp, #zippieces): the owners' CRC-32s of their pieces, combined in order (zcrc)
    const comp = file.slice(start, start + pick.csz), ua = self.navigator.userAgent || '', own = pick.method === 8 && pmodP && !/nativezip/.test(self.location.hash) && (/ownzip/.test(self.location.hash) || (/AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)));   // deflate: our own unpacker (rb/pinf.wasm) in WebKit only, where it beat the browser's (taxi zip usable 0.77-0.83 vs 0.87-0.92 s); level in Chromium, slower in Firefox. The owners then check the CRC-32 of their ranges
    return { name: pick.name.split('/').pop(), size: pick.usz, crc: own ? pick.crc >>> 0 : null, zcrc: pick.crc >>> 0, stream: own ? wasmStream(comp, pick.csz, pmodP) : entryStream(comp.stream(), pick), comp: pick.method === 8 ? comp : null, csz: pick.csz };
  }
  async function open(file, want, pmodP) {
    if (/\.zip$/i.test(file.name || '')) return zipPick(file, want, pmodP);
    return { name: String(file.name).replace(/\.gz$/i, ''), size: null, stream: file.stream().pipeThrough(new DecompressionStream('gzip')) };
  }
  // Unpacked bytes so far, as a list of chunks with absolute offsets. bytes(a, b) copies a span into its own buffer (for transfer to an owner). Spans already handed out are dropped.
  class Acc {
    constructor() { this.ch = []; this.at = []; this.n = 0; this.first = 0; this.done = false; }
    push(u) { if (!u.length) return; this.ch.push(u); this.at.push(this.n); this.n += u.length; }
    bytes(a, b) { const out = new Uint8Array(Math.max(0, b - a)); let i = this._find(a); for (let k = i; k < this.ch.length && this.at[k] < b; k++) { const c = this.ch[k], o = this.at[k], s = Math.max(a, o), e = Math.min(b, o + c.length); if (e > s) out.set(c.subarray(s - o, e - o), s - a); } return out; }
    lineEnd(pos) { if (pos >= this.n) return -1; for (let k = this._find(pos); k < this.ch.length; k++) { const c = this.ch[k], o = this.at[k], j = c.indexOf(10, Math.max(0, pos - o)); if (j >= 0) return o + j + 1; } return -1; }
    drop(pos) { let k = 0; while (k < this.ch.length && this.at[k] + this.ch[k].length <= pos) k++; if (k) { this.ch.splice(0, k); this.at.splice(0, k); } }
    _find(pos) { let lo = 0, hi = this.at.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.at[m] <= pos) lo = m; else hi = m - 1; } return lo; }
  }
  // CRC-32 (zip/gzip polynomial): slice-by-8 tables; combine(a, b, lenB) = CRC of A followed by B (zlib crc32_combine, multiply mod P)
  const T = new Int32Array(2048); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; T[n] = c; }
  for (let n = 0; n < 256; n++) { let c = T[n]; for (let k = 1; k < 8; k++) { c = T[c & 255] ^ (c >>> 8); T[k * 256 + n] = c; } }
  function crc32(u, crc = 0) { let c = ~crc, i = 0; const n = u.length, e8 = n - (n & 7);
    for (; i < e8; i += 8) { const a = c ^ (u[i] | (u[i + 1] << 8) | (u[i + 2] << 16) | (u[i + 3] << 24)), b = u[i + 4] | (u[i + 5] << 8) | (u[i + 6] << 16) | (u[i + 7] << 24);
      c = T[1792 + (a & 255)] ^ T[1536 + ((a >>> 8) & 255)] ^ T[1280 + ((a >>> 16) & 255)] ^ T[1024 + (a >>> 24)] ^ T[768 + (b & 255)] ^ T[512 + ((b >>> 8) & 255)] ^ T[256 + ((b >>> 16) & 255)] ^ T[b >>> 24]; }
    for (; i < n; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
  const mulp = (a, b) => { let m = 0x80000000, p = 0; a >>>= 0; b >>>= 0; for (;;) { if (a & m) { p ^= b; if ((a & (m - 1)) === 0) break; } m >>>= 1; b = b & 1 ? (b >>> 1) ^ 0xEDB88320 : b >>> 1; } return p >>> 0; };
  const X2N = [0x40000000]; for (let k = 1; k < 32; k++) X2N[k] = mulp(X2N[k - 1], X2N[k - 1]);
  const x2nmodp = (n, k) => { let p = 0x80000000; while (n) { if (n % 2) p = mulp(X2N[k & 31], p); n = Math.floor(n / 2); k++; } return p; };
  const combine = (a, b, lenB) => (mulp(x2nmodp(lenB, 3), a) ^ b) >>> 0;
  return { packed, open, Acc, crc32, combine, ZIP_BAD };
})();
