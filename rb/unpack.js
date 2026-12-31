// LFCP Workbench rebuild: zipped CSV (.zip) and .csv.gz as a stream of unpacked bytes for the read-in reader (rb/worker.js doImport).
// Zip directory, zip entry streams and .gz files: JS-modules zip-open 1.24.0 (vendor/zip-open/1.24.0), loaded on the first packed file. WebKit keeps our own deflate unpacker (rb/pinf.wasm).
'use strict';
self.RbUnpack = (() => {
  const CSVISH = /\.(csv|tsv|tab|txt)$/i;
  const packed = (f) => /\.zip$/i.test(f.name || '') || /\.(csv|tsv|tab|txt)\.gz$/i.test(f.name || '');
  const ZIP_BAD = 'This zip entry failed its checksum, so the file inside is damaged or was changed.';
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
  // zip-open (JS-modules, vendor/zip-open/1.22.0): loaded on the first .zip or .gz only, so page start is unchanged
  const ZO = () => { if (!self.ZipOpen) importScripts(new URL('../vendor/zip-open/1.24.0/zip-open.js', self.location.href).href); return self.ZipOpen; };
  async function zipPick(file, want, pmodP) {   // the entry to import: m.zipEntry, else the largest .csv/.tsv/.txt; null when the zip holds no such entry the reader can take
    let toc; try { toc = await ZO().listBlob(file); } catch (e) { return null; }   // not a zip zip-open can read: the current engine handles (or explains) it
    const files = toc.entries.filter((x) => !x.dir && x.path && !/(^|\/)(__MACOSX(\/|$)|\._)/i.test(x.path)).map((x) => ({ name: x.path, raw: x.rawName, method: x.method, csz: x.csize, usz: x.usize, lho: x.start, crc: x.crc >>> 0, enc: !!(x.flags & 1), e: x }));
    let pick = want ? files.find((x) => x.name === want || x.raw === want) : null;
    if (!pick) pick = files.filter((x) => CSVISH.test(x.name)).sort((a, b) => b.usz - a.usz)[0] || null;
    if (!pick || !CSVISH.test(pick.name) || pick.enc || (pick.method !== 0 && pick.method !== 8)) return null;   // the current engine handles (or explains) everything else
    const ua = self.navigator.userAgent || '', own = pick.method === 8 && pmodP && !/nativezip/.test(self.location.hash) && /ownzip/.test(self.location.hash);   // deflate: our own unpacker (rb/pinf.wasm) in WebKit only, where it beat the browser's (taxi zip usable 0.77-0.83 vs 0.87-0.92 s); level in Chromium, slower in Firefox. The owners then check the CRC-32 of their ranges
    let comp = null;
    if (own || (pick.method === 8 && /zippieces/.test(self.location.hash))) { const lh = new DataView(await file.slice(pick.lho, pick.lho + 30).arrayBuffer()), start = pick.lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true); comp = file.slice(start, start + pick.csz); }
    // stream: zip-open entryStream (the browser's own decoder checks CRC-32 and size as the bytes go by); WebKit: rb/pinf.wasm, CRC-32 checked by the owners
    return { name: pick.name.split('/').pop(), size: pick.usz, crc: own ? pick.crc : null, zcrc: pick.crc, stream: own ? wasmStream(comp, pick.csz, pmodP) : await ZO().entryStream(file, pick.e), comp: pick.method === 8 ? comp : null, csz: pick.csz };
  }
  // .gz: zip-open gunzipStream (since 1.24.0): hands out bytes while it unpacks, every member of a joined file, each member's CRC-32 and size checked
  // (Chromium/Firefox: the browser's reader in a helper thread; WebKit: zip-open's own decoder). #gznative: the browser's reader in this thread, as before.
  async function gzOpen(file) {
    const name = String(file.name).replace(/\.gz$/i, '');
    if (/gznative/.test(self.location.hash)) return { name, size: null, stream: file.stream().pipeThrough(new DecompressionStream('gzip')) };
    return { name, size: null, stream: ZO().gunzipStream(file, { maxSize: Number.MAX_SAFE_INTEGER }) };
  }
  // A packed file may unpack to far more than the device can hold: past LIMIT the page asks before going on (a .zip states its size up front; a .gz does not, so it pauses there). #unpacklimit=N sets it for tests.
  const LIMIT = +(/unpacklimit=(\d+)/.exec(self.location.hash) || [])[1] || 2 * 1024 ** 3;
  const allowed = new WeakSet(), stop = () => Object.assign(new Error('Canceled.'), { canceledBig: true });
  const gate = async (file, ask, bytes, known) => { if (!ask || allowed.has(file)) return; if (!(await ask(bytes, known))) throw stop(); allowed.add(file); };
  function held(stream, file, ask) {
    const rd = stream.getReader(); let n = 0;
    return new ReadableStream({ async pull(ctl) { const { done, value } = await rd.read(); if (done) return ctl.close(); n += value.length; if (n > LIMIT) { try { await gate(file, ask, n, false); } catch (e) { rd.cancel().catch(() => {}); throw e; } } ctl.enqueue(value); }, cancel: (why) => rd.cancel(why) });
  }
  async function open(file, want, pmodP, ask) {
    if (/\.zip$/i.test(file.name || '')) { const src = await zipPick(file, want, pmodP); if (src && src.size > LIMIT) await gate(file, ask, src.size, true); return src; }
    const src = await gzOpen(file); src.stream = held(src.stream, file, ask); return src;
  }
  /* Dec 23 (lead 10): where rows end, by the reader's own quote rules (rb/rbparse.c): a quote opens a quoted cell only as the first character of a cell, "" inside one is an escaped quote, any other quote is
     plain text (12" pizza). State at a byte: 0 = outside quotes, 1 = inside, 2 = outside and a cell starts here, 3 = inside and the byte before was a quote (it closes the cell unless this byte is one too).
     Counting quotes (before) took a stray quote for an open cell: pieces were cut in the wrong places and rows were lost without a word. */
  // the state at byte `to`, given the state st at byte i. log: Int32Array of 65 (log[64] = count) that keeps the first cells opened; look: such a log of another walk: returns -1 once this walk opens a cell the other one opened too (from there on both agree)
  function qEnd(b, i, to, st, D, log, look) {
    const u = to < b.length ? b.subarray(0, to) : b;
    for (;;) {
      if (st === 3) { if (i >= to) return 3; if (u[i] === 34) { i++; st = 1; } else st = 0; continue; }
      if (st === 1) { const j = nq(u, i, to); if (j < 0) return 1; i = j + 1; st = 3; continue; }
      if (i >= to) return st;
      if (st === 2 && u[i] === 34) i++;
      else { let k = i + 1; for (;;) { const j = nq(u, k, to); if (j < 0) { const c = u[to - 1]; return c === D || c === 10 ? 2 : 0; } const c = u[j - 1]; if (c === D || c === 10) { i = j + 1; break; } k = j + 1; } }
      if (look && look.subarray(0, look[64]).indexOf(i) >= 0) return -1;
      if (log && log[64] < 64) log[log[64]++] = i;
      st = 1;
    }
  }
  // the next quote at or after k (before `to`), -1 = none: a short look first, because indexOf costs more than a few bytes when quotes are close together
  function nq(u, k, to) { for (const m = Math.min(k + 24, to); k < m; k++) if (u[k] === 34) return k; return k < to ? u.indexOf(34, k) : -1; }
  // which quote state at byte i (0 or 1) gives rows of nc cells after it, looking 64 KB ahead; -1 = neither (uneven rows)
  function cutFits(b, i, q, lim, nc, D) { i = qLine(b, i, q, D, lim)[0]; if (i < 0) return false; let rows = 0, d = 0, st = 2;
    for (; i < lim; i++) { const c = b[i]; if (st === 3) { if (c === 34) { st = 1; continue; } st = 0; } if (st === 1) { if (c === 34) st = 3; continue; } if (c === 34 && st === 2) { st = 1; continue; } st = 0; if (c === D) { d++; st = 2; } else if (c === 10) { st = 2; if (d !== nc - 1) return false; d = 0; if (++rows === 4) return true; } }
    return rows > 0 && st !== 1; }
  const cutState = (b, i, nc, D) => { if (nc < 2) return -1; const lim = Math.min(b.length, i + 65536); return cutFits(b, i, 0, lim, nc, D) ? 0 : cutFits(b, i, 1, lim, nc, D) ? 1 : -1; };
  // [the byte after the first line break outside quotes at or after i, 0], or [-1, state at the end] when there is none before `to`
  function qLine(b, i, st, D, to = b.length) {
    for (; i < to; i++) { const c = b[i]; if (st === 3) { if (c === 34) { st = 1; continue; } st = 0; } if (st === 1) { if (c === 34) st = 3; continue; } if (c === 34 && st === 2) { st = 1; continue; } if (c === 10) return [i + 1, 0]; st = c === D ? 2 : 0; }
    return [-1, st];
  }
  // Unpacked bytes so far, as a list of chunks with absolute offsets. bytes(a, b) copies a span into its own buffer (for transfer to an owner). Spans already handed out are dropped.
  class Acc {
    constructor() { this.ch = []; this.at = []; this.n = 0; this.first = 0; this.done = false; }
    push(u) { if (!u.length) return; this.ch.push(u); this.at.push(this.n); this.n += u.length; }
    bytes(a, b) { const out = new Uint8Array(Math.max(0, b - a)); let i = this._find(a); for (let k = i; k < this.ch.length && this.at[k] < b; k++) { const c = this.ch[k], o = this.at[k], s = Math.max(a, o), e = Math.min(b, o + c.length); if (e > s) out.set(c.subarray(s - o, e - o), s - a); } return out; }
    lineEnd(pos) { if (pos >= this.n) return -1; for (let k = this._find(pos); k < this.ch.length; k++) { const c = this.ch[k], o = this.at[k], j = c.indexOf(10, Math.max(0, pos - o)); if (j >= 0) return o + j + 1; } return -1; }
    // a likely row end at or after `to`, from the 64 KB that follow; the reader says afterward whether every piece ended outside quotes (worker.js doImport reads again with rowEnd if not); -1 = not here yet
    likelyEnd(from, to, nc, D) {
      if (from > to) return from; if (to >= this.n || (!this.done && this.n < to + 65536)) return -1;
      const w = this.bytes(to, Math.min(this.n, to + 65536)), q = cutState(w, 0, nc, D), r = q < 0 ? -1 : qLine(w, 0, q, D)[0]; return r >= 0 ? to + r : this.lineEnd(to); }
    // the end of the row that holds byte `to` (rows start at `from`, outside quotes): kept across calls while more bytes arrive; -1 = not here yet
    rowEnd(from, to, D) {
      let w = this.w; if (!w || w.from !== from || w.to !== to) w = this.w = { from, to, pos: from, st: 2 }; if (from > to) { this.w = null; return from; }
      for (let k = this._find(w.pos); k < this.ch.length && this.ch.length; k++) { const c = this.ch[k], o = this.at[k]; let i = w.pos - o; if (i >= c.length) continue;
        if (w.pos < to) { const e = Math.min(c.length, to - o); w.st = qEnd(c, i, e, w.st, D); i = e; w.pos = o + e; if (w.pos < to) continue; if (i >= c.length) continue; }
        const r = qLine(c, i, w.st, D); if (r[0] >= 0) { this.w = null; return o + r[0]; } w.st = r[1]; w.pos = o + c.length; }
      return -1;
    }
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
  return { packed, open, Acc, qEnd, qLine, cutState, crc32, combine, ZIP_BAD };
})();
