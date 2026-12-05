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
  async function zipPick(file, want) {   // the entry to import: m.zipEntry, else the largest .csv/.tsv/.txt; null when the zip holds no such entry the reader can take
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
    return { name: pick.name.split('/').pop(), size: pick.usz, stream: entryStream(file.slice(start, start + pick.csz).stream(), pick) };
  }
  async function open(file, want) {
    if (/\.zip$/i.test(file.name || '')) return zipPick(file, want);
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
  return { packed, open, Acc };
})();
