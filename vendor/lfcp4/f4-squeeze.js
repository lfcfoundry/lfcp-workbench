// LFCP format 4: makes a finished file small in the background. Same values, same layout, same reader.
// Copyright (c) 2026 LFC Foundry. MIT License.
// It reads a quick F4D1 file (memory or browser storage) in its own workers, one column at a time, so the table and its helpers are never touched:
//   1. value lists where they win, 2. numbers in whole-byte widths where that squeezes smaller, 3. one frame per column (up to 4 MB, text 16 MB) instead of one per helper, 4. a strong zstd squeeze.
// Page:  const job = F4Squeeze(file, {base, f4});      // f4: rests while the table's helpers work
//        const {blob} = await job.done;                // the small file
//        job.pause() / job.resume() / job.cancel();  job.hurry() uses all processors (a download is waiting)
(function (root) {
  'use strict';
  if (typeof document === 'undefined' && typeof importScripts === 'function') { worker(); return; }

  // one part of a file = exactly one zstd frame, whole, holding exactly the size the header says. Refused before any memory is taken: a made-up size must not reach the unzip code
  function f4one(z,raw){const bad=()=>{throw Error('DAMAGED_FILE part')},n=z.length;if(!Number.isInteger(raw)||raw<0||raw>n*32768||raw>2147000000)bad();
   if(n<9||z[0]!==0x28||z[1]!==0xb5||z[2]!==0x2f||z[3]!==0xfd)bad();const d=z[4],sg=d&32,cs=d>>6?1<<(d>>6):sg?1:0;let p=5+(sg?0:1)+[0,1,2,4][d&3];if(p+cs>n)bad();
   if(cs){let v=0;for(let i=cs-1;i>=0;i--)v=v*256+z[p+i];if((cs===2?v+256:v)!==raw)bad()}p+=cs;
   for(;;){if(p+3>n)bad();const b=z[p]|z[p+1]<<8|z[p+2]<<16,t=b>>1&3;p+=3+(t===1?1:b>>3);if(t===3||p>n)bad();if(b&1)break}if(d&4)p+=4;if(p!==n)bad();return z}

  function worker() {
    let X, squeeze, squeezePart, h = null, at = 0, paused = false, wake = null, last = 0, reply = null, restMs = 0;
    const ch = new MessageChannel(), waits = []; ch.port1.onmessage = () => waits.shift()();
    const turn = () => new Promise(r => { waits.push(r); ch.port2.postMessage(0); });                       // let waiting messages in
    const rest = async () => { await turn(); if (paused) { const t = performance.now(); while (paused) await new Promise(r => { wake = r; }); restMs += performance.now() - t; } last = performance.now(); };
    let lull = 2, RAW = false; const breathe = () => performance.now() - last >= lull || paused ? rest() : null;   // lull, RAW: a person waits for this file (opt.now), so messages are looked at every 50 ms, and waiting codes are not squeezed when the table is not big
    const env = { tick: () => performance.now() - last >= lull ? 1 : 0, rest: () => {} };
    const u8 = (p, n) => new Uint8Array(X.memory.buffer, p, n), M = n => { const p = X.malloc(n + 16); if (!p) throw Error('squeeze: no memory'); return p; };
    const put = u => { const p = M(u.length); u8(p, u.length).set(u); return p; };
    const read = (blob, a, n) => new Uint8Array(new FileReaderSync().readAsArrayBuffer(blob.slice(a, a + n)));
    const unz = (z, raw) => { f4one(z, raw); const a = put(z), o = M(raw); if (X.decompress(o, raw, a, z.length) !== raw) throw Error('squeeze: a frame does not open'); const r = u8(o, raw).slice(); X.free(a); X.free(o); return r; };

    async function init(m) {
      lull = m.now ? 50 : 2; RAW = !!m.now; at = 0; full = false; wake = null; reply = null; restMs = 0;
      const jspi = !m.noRest && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';
      env.rest = () => {}; if (jspi) env.rest = new WebAssembly.Suspending(rest);
      X = (await WebAssembly.instantiate(m.mod, { env })).exports;
      const whole = jspi ? WebAssembly.promising(X.compress) : null, part = jspi ? WebAssembly.promising(X.part) : X.part;
      // with promise integration the squeeze can rest anywhere; without it, it rests between 128 KB pieces
      squeeze = jspi ? (o, bo, p, n, lv) => whole(o, bo, p, n, lv, 0)
        : async (o, bo, p, n, lv) => { X.s_begin(lv, n, 1); X.s_out(o, bo); let r = 0; if (!n) return X.s_step(p, 0, 1, 0); for (let i = 0; i < n; i += 131072) { const k = Math.min(n, i + 131072); r = X.s_step(p, k, k >= n ? 1 : 0, i); if (X.is_error(r)) throw Error('squeeze: failed'); await breathe(); } return r; };
      if (m.name) try { const d = await navigator.storage.getDirectory(); h = await (await d.getFileHandle(m.name, { create: true })).createSyncAccessHandle(); h.truncate(0); } catch (_) { h = null; }   // no browser storage: keep it in memory
      squeezePart = part; last = performance.now(); return { ok: 1, jspi };
    }
    async function pack(u, lv, pt, mem) {   // pt = {pre, first, last, total}: u is a part of one frame, with the pre bytes before it in front
           // one squeezed part; to the output file when there is one and it has room, else back in memory
      const p = put(u), bo = X.bound(u.length), o = M(bo); let n = await (pt ? squeezePart(o, bo, p, pt.pre, u.length - pt.pre, pt.first, pt.last, pt.total, lv) : squeeze(o, bo, p, u.length, lv)); n >>>= 0; X.free(p);
      if (X.is_error(n)) throw Error('squeeze: failed');
      const z = u8(o, n).slice(), crc = X.crc32(o, n, 0) >>> 0; X.free(o);
      if (h && !mem) { let ok = false; try { ok = !(m_cap && at + n > m_cap) && h.write(z, { at }) === n; } catch (_) { } if (ok) { const fo = at; at += n; return { fo, n, crc }; } try { h.truncate(at); h.flush(); } catch (_) { } full = true; }
      return { z, n, crc };
    }
    let m_cap = 0, full = false;
    // plain codes waiting for the later steps are kept squeezed (quickly, in 1 MB cuts), so what waits stays a small part of a big table: {b: Blob or list, at: place of each cut, n: bytes when open}
    const CUT = 1 << 20, zq = u => { const p = put(u), bo = X.bound(u.length), o = M(bo), n = X.compress(o, bo, p, u.length, 1, 0) >>> 0; X.free(p); if (X.is_error(n)) { X.free(o); throw Error('squeeze: failed'); } const z = u8(o, n).slice(); X.free(o); return z; };
    function keep() {
      if (RAW) { const z = []; let n = 0; return { add(u) { z.push(u.slice()); n += u.length; }, end() { return { b: new Blob(z), at: new Float64Array(1), n, raw: 1 }; } }; }
      const z = [], at = [0]; let buf = null, k = 0, n = 0, t = 0; const cut = u => { const q = zq(u); z.push(q); t += q.length; at.push(t); };
      return { add(u) { n += u.length; for (let a = 0; a < u.length;) { if (!k && u.length - a >= CUT) { cut(u.subarray(a, a += CUT)); continue; } if (!buf) buf = new Uint8Array(CUT); const q = Math.min(CUT - k, u.length - a); buf.set(u.subarray(a, a + q), k); k += q; a += q; if (k === CUT) { cut(buf); k = 0; } } }, end() { if (k) cut(buf.subarray(0, k)); buf = null; return { b: new Blob(z), at: Float64Array.from(at), n }; } };
    }
    const lastCut = new WeakMap();            // the cut opened last, for each column's codes
    const readC = (c, a, n) => { let r = null; const e = a + n; if (!n) return new Uint8Array(0); if (c.raw) return read(c.b, a, n); let L = lastCut.get(c.at); if (!L) lastCut.set(c.at, L = { i: -1, u: null });
      for (let i = Math.floor(a / CUT); i * CUT < e; i++) { if (L.i !== i) { L.u = unz(read(c.b, c.at[i], c.at[i + 1] - c.at[i]), Math.min(CUT, c.n - i * CUT)); L.i = i; } const s = i * CUT, p = Math.max(a, s) - s, q = Math.min(e, s + CUT) - s; if (!r) { if (s + q === e) return L.u.slice(p, q); r = new Uint8Array(n); } r.set(L.u.subarray(p, q), s + p - a); } return r; };
    // about how big it gets: all of it up to 1 MB, else pieces spread over it
    const size = async (u, lv) => { if (u.length <= 1 << 20) return size1(u, lv); const k = Math.min(16, Math.max(2, u.length >> 19)), q = 1 << 18; let n = 0; for (let i = 0; i < k; i++) { const a = Math.floor((u.length - q) * i / Math.max(1, k - 1)); n += await size1(u.subarray(a, a + q), lv); } return n / (k * q) * u.length; };
    const size1 = async (u, lv) => { const p = put(u), bo = X.bound(u.length), o = M(bo); const n = X.compress(o, bo, p, u.length, lv, 0) >>> 0; X.free(p); X.free(o); await breathe(); return n; };

    // ---- one column
    const segsOf = u => { const out = [], dv = new DataView(u.buffer, u.byteOffset, u.length); let o = 0; while (o < u.length) { const n = dv.getUint32(o + 16, true); out.push({ rows: dv.getUint32(o, true), ty: dv.getUint32(o + 4, true), kind: u[o + 12], scale: u[o + 13], u: u.subarray(o, o + 20 + n) }); o += 20 + n; } return out; };
    const LOHI0 = [0x7fffffffffffffffn, -0x7fffffffffffffffn];
    // numbers of one segment as whole numbers in wasm; null when it is text or does not fit
    function ints(s, lohi) {
      if (s.kind > 2) return null; const p = put(s.u.subarray(20)), v = M(8 * s.rows); let kind = s.kind, scale = s.scale;
      if (kind === 2) { scale = X.f64_ints(p, s.rows, v, lohi); kind = 1; if (scale === 99) { X.free(p); X.free(v); return null; } } else X.seg_ints(p, s.rows, v, lohi);
      X.free(p); return { v, rows: s.rows, kind, scale, ty: s.ty };
    }
    const setLohi = (p, a) => { new BigInt64Array(X.memory.buffer, p, 2).set(a); };
    function head(s, kind, scale, n) { const h = new Uint8Array(20), d = new DataView(h.buffer); d.setUint32(0, s.rows, true); d.setUint32(4, s.ty, true); d.setUint32(8, 1, true); h[12] = kind; h[13] = scale; d.setUint32(16, n, true); return h; }
    // the segments of one coming frame, written one way: 0 as they are, 1 whole bytes from each block's lowest, 2 whole bytes from one lowest value
    function form(segs, mode) {
      if (!mode) return join(segs.map(s => s.u));
      const lp = M(16); setLohi(lp, LOHI0); const vs = segs.map(s => ints(s, lp)); let out = null;
      if (vs.every(Boolean)) {
        let [lo, hi] = new BigInt64Array(X.memory.buffer, lp, 2); if (lo > hi) lo = hi = 0n; const parts = [];
        for (const v of vs) { const cap = 8 * v.rows + 16 * (Math.ceil(v.rows / 1024) + 1), o = M(cap), n = X.pack_bytes(v.v, v.rows, mode, lo, hi, o) >>> 0; parts.push(head(v, v.kind, v.scale, n), u8(o, n).slice()); X.free(o); }
        out = join(parts);
      }
      for (const v of vs) if (v) X.free(v.v); X.free(lp); return out;
    }
    const join = a => { if (a.length === 1) return a[0]; let n = 0; for (const x of a) n += x.length; const u = new Uint8Array(n); n = 0; for (const x of a) { u.set(x, n); n += x.length; } return u; };

    async function buildList(frames, total) {      // null when the column has too many different values
      const lim = Math.min(Math.floor(total / 4), 1 << 20); let begun = false, text = false, seen = 0; const codes = [], shut = t => ({ z: RAW ? new Uint8Array(t.buffer) : zq(new Uint8Array(t.buffer)), n: t.byteLength, rows: t.length, w: t.BYTES_PER_ELEMENT }), open = c => { const u = RAW ? c.z.buffer : unz(c.z, c.n).buffer; return c.w === 1 ? new Uint8Array(u) : c.w === 2 ? new Uint16Array(u) : new Uint32Array(u); };
      const lp = M(16); try {
        for (const get of frames) for (const s of segsOf(get())) {
          const isText = s.kind === 3; if (!begun) { text = isText; if (!X.l_begin(text ? 1 : 0, Math.max(1, lim))) return null; begun = true; } else if (isText !== text) return null;
          // in slices, so a bad column is given up early and a tap waits little
          const c = M(4 * s.rows); let ok = 1;
          if (text) { const p = put(s.u.subarray(20)); ok = X.l_text(p, s.rows, c); X.free(p); }
          else { let d; if (s.kind === 2) d = put(s.u.subarray(20)); else { setLohi(lp, LOHI0); const v = ints(s, lp); d = M(8 * s.rows); X.ints_f64(v.v, s.rows, v.kind, v.scale, d); X.free(v.v); } ok = X.l_nums(d, s.rows, c); X.free(d); }
          seen += s.rows; const n = X.l_count();
          if (!ok || (seen >= Math.max(20000, total / 4) && n > 0.4 * seen)) { X.free(c); return null; }
          const a = new Uint32Array(X.memory.buffer, c, s.rows); { const t = n < 256 ? Uint8Array.from(a) : n < 65536 ? Uint16Array.from(a) : a.slice(); X.free(c); codes.push(shut(t)); } await breathe();
        }
        const n = X.l_count(); if (!n) return null; const W = n < 255 ? 1 : n < 65535 ? 2 : n < 16777215 ? 3 : 4;
        const rk = M(4 * n + 8), o = M(X.l_size()), sz = X.l_sort(rk, o) >>> 0; if (!sz) return null; const list = u8(o, sz).slice(); X.free(o); await breathe();
        const out = (i, stay) => { const a = open(codes[i]); if (!stay) codes[i] = null; const c = M(4 * a.length); new Uint32Array(X.memory.buffer, c, a.length).set(a); const o = M(W * a.length); X.l_codes(c, a.length, rk, W, o); const u = u8(o, W * a.length).slice(); X.free(c); X.free(o); return u; };
        return { W, list, n, lt: text ? 's' : 'n', parts: codes.length, out, rows: i => codes[i].rows, peek: i => out(i, 1), end: () => { X.free(rk); X.l_free(); } };
      } finally { X.free(lp); }
    }

    // send one coming frame on: small ones go back to be bundled with their neighbors, big ones are squeezed here or by a worker with nothing to do
    async function emit(m, out, key, u, meta) {
      const e = { key, raw: u.length, meta }; out.push(e);
      if (u.length < m.small) { e.u = u; return; }
      e.parts = []; const step = u.length > m.whole ? m.part : u.length;   // a big one is split so several workers share it; each part sees the 4 MB before it
      for (let a = 0; a < u.length; a += step) { const pre = Math.min(a, m.lap), end = Math.min(u.length, a + step), v = u.subarray(a - pre, end), pt = u.length > step ? { pre, first: a ? 0 : 1, last: end === u.length ? 1 : 0, total: u.length } : null, k = e.parts.length; e.parts.push(null);
        const id = m.id + '/' + (out.length - 1) + '/' + k; const give = await new Promise(r => { reply = r; postMessage({ offer: id, n: v.length }); });
        if (give) { const c = v.slice(); postMessage({ give: id, u: c, pt, lv: lvOf(m, u.length) }, [c.buffer]); e.parts[k] = { away: id }; } else { e.parts[k] = await pack(v, lvOf(m, u.length), pt); postMessage({ did: end - a, id: m.id }); } }
    }
    const lvOf = (m, n) => n > m.bigRaw ? Math.min(m.level, m.bigLevel) : m.level;
    // ---- a column, first look: its value list or the best way to write its numbers, and its plain codes for the row ordering
    const U = 65536, unitsOf = rp => { const r = []; let a = 0; for (const n of rp) { for (let o = 0; o < n; o += U) r.push([a + o, Math.min(U, n - o)]); a += n; } return r; };
    async function scan(m) {
      const { col, base, blob } = m, gc = new Map(), get = r => { if (r[0] === 'g') { let g = gc.get(r[1]); if (!g) { g = get(m.groups[r[1]]); gc.set(r[1], g); } return g.subarray(r[2], r[2] + r[3]); } return unz(read(blob, base + r[0], r[1]), r[2]); };
      const S = { t: 'x', W: 0, est: 0 }, total = m.rows;
      if (col.t === 'list') { S.t = 'list'; S.lt = col.lt; S.W = col.W; S.ty = col.ty; S.list = get(col.list).slice(); const k = keep(); for (const f of col.f) { k.add(get(f)); await breathe(); } S.codes = k.end(); }
      else {
        const frames = col.f.map(r => () => get(r)), t0 = col.segs[0] && col.segs[0][1], same = col.segs.every(x => x[1] === t0), first = segsOf(frames[0]()); let L = null;
        if (same && t0 !== 3 && !m.noLists && total) L = await buildList(frames, total);
        // which way of writing the numbers squeezes smallest: judged on the first segments
        let mode = 0, best = Infinity, z2 = 0; const probe = []; { let n = 0; for (const x of first) { if (n && n + x.u.length > (1 << 19)) break; probe.push(x); n += x.u.length; } }
        const pr = probe.reduce((a, x) => a + x.rows, 0);
        if (probe[0] && probe[0].kind < 3 && !m.noBytes) for (const k of [0, 1, 2]) { const u = form(probe, k); if (!u) break; const z = await size(u, m.probe); if (k === 2) z2 = z; if (z < best) { best = z; mode = k; } }
        if (best === Infinity) best = await size(join(probe.map(x => x.u)), m.probe); S.est = pr ? best / pr * total : 0; S.mode = mode; S.zr = z2 ? best / z2 : 1;
        if (L) {
          let cz = 0, cr = 0; for (let i = 0; i < L.parts && cr < pr; i++) { cz += await size(L.peek(i), m.probe); cr += L.rows(i); }
          const lz = await size(L.list, m.probe); S.ests = [Math.round(best / pr * total), Math.round(cz / cr * total), Math.round(lz), L.n];
          // with row ordering a list gains more than the numbers do, so near ties go to the list; not for a list of very many values, which is slow to open
          if (cz / cr * total + lz < best / pr * total * (m.order && L.n <= m.tie ? 1.1 : 1)) { S.t = 'list'; S.lt = L.lt; S.W = L.W; if (t0 === 1) S.ty = 1; S.list = L.list; const k = keep(); for (let i = 0; i < L.parts; i++) { k.add(L.out(i)); await breathe(); } S.codes = k.end(); S.est = cz / cr * total; }
          L.end();
        }
        if (S.t !== 'list' && m.order && total) {
          const kinds = new Set(col.segs.length ? first.map(x => x.kind) : []); if (kinds.size === 1 && kinds.has(3)) S.t = 'text';
          else if (!kinds.has(3)) {
            // one smallest value for the whole column, every cell in the same number of whole bytes
            const lp = M(16); setLohi(lp, LOHI0); let ok = true; const heads = []; for (const f of frames) { for (const x of segsOf(f())) { if (x.kind === 3) { ok = false; break; } const v = x.rows ? ints(x, lp) : { v: 0, rows: 0, kind: x.kind === 2 ? 1 : x.kind, scale: x.scale, ty: x.ty }; if (!v) { ok = false; break; } heads.push([v.rows, v.ty, v.kind, v.scale]); if (v.v) X.free(v.v); } if (!ok) break; await breathe(); }
            let [lo, hi] = new BigInt64Array(X.memory.buffer, lp, 2); if (lo > hi) lo = hi = 0n; if (hi - lo > 0x3fffffffffffffffn) ok = false;
            if (ok) { const kp = keep(); let W = 1; while (hi - lo + 1n >= 1n << BigInt(8 * W)) W++; for (const f of frames) for (const x of segsOf(f())) { if (!x.rows) continue; const v = ints(x, lp), o = M(8 * v.rows + 16 * (Math.ceil(v.rows / 1024) + 1)); X.pack_bytes(v.v, v.rows, 2, lo, hi, o); const c = new Uint8Array(v.rows * W); for (let r = 0; r < v.rows; r += 1024) { const k = Math.min(1024, v.rows - r) * W; c.set(u8(o + r * W + (r >> 10) * 16 + 16, k), r * W); } kp.add(c); X.free(o); X.free(v.v); await breathe(); } S.t = 'num'; S.W = W; S.lo = lo; S.heads = heads; S.codes = kp.end(); }
            else if (first.length && kinds.size === 1 && kinds.has(2)) S.t = 'raw';
            X.free(lp);
          }
          if (S.t === 'text' || S.t === 'raw') { S.heads = []; S.at = [0]; const kp = keep(); let o = 0; for (const f of frames) for (const x of segsOf(f())) { if (x.kind !== first[0].kind) { S.t = 'x'; break; } S.heads.push([x.rows, x.ty, x.kind, x.scale]); kp.add(x.u.subarray(20)); S.at.push(o += x.u.length - 20); await breathe(); } if (S.t !== 'x') { S.codes = kp.end(); if (S.t === 'raw') S.W = 8; } else delete S.at; }
        }
      }
      // the rows the ordering is tried on
      if (m.order && S.t !== 'x' && total) { const [a, n, p, o] = m.where; if (S.t === 'text') { const u = readC(S.codes, S.at[p], S.at[p + 1] - S.at[p]); S.sam = textPart(u, S.heads[p][0], o, n); } else S.sam = readC(S.codes, a * S.W, n * S.W); if (!S.est) S.est = await size(S.sam, m.probe) / n * total; }
      return S;
    }
    // rows a to a + n of one text body
    function textPart(u, rows, a, n) { const L = new Uint32Array(u.buffer.slice(u.byteOffset, u.byteOffset + 4 * rows)); let s = 4 * rows, e; for (let i = 0; i < a; i++) if (L[i] !== 0xffffffff) s += L[i]; e = s; for (let i = a; i < a + n; i++) if (L[i] !== 0xffffffff) e += L[i]; const r = new Uint8Array(4 * n + e - s); r.set(new Uint8Array(L.buffer, 4 * a, 4 * n)); r.set(u.subarray(s, e), 4 * n); return r; }

    // ---- row ordering: inside units of 65,536 rows a column may be stored in the order of another column's codes
    const T16 = new Uint16Array(U), H8 = new Uint32Array(256);
    function order(c, W, n, out) {                     // stable, smallest code first
      let a = out, b = T16, any = false; for (let d = 0; d < W; d++) { H8.fill(0); for (let i = 0, p = d; i < n; i++, p += W) H8[c[p]]++; if (n && H8[c[d]] === n) continue; let s = 0; for (let i = 0; i < 256; i++) { const x = H8[i]; H8[i] = s; s += x; } if (!any) for (let i = 0, p = d; i < n; i++, p += W) b[H8[c[p]]++] = i; else for (let i = 0; i < n; i++) { const r = a[i]; b[H8[c[r * W + d]]++] = r; } any = true; const t = a; a = b; b = t; }
      if (!any) for (let i = 0; i < n; i++) out[i] = i; else if (a !== out) out.set(a.subarray(0, n)); return out;
    }
    const move = (c, W, n, o, planes) => { const r = new Uint8Array(n * W); if (planes && W > 1) { for (let d = 0; d < W; d++) { const q = d * n; if (o) for (let i = 0; i < n; i++) r[q + i] = c[o[i] * W + d]; else for (let i = 0; i < n; i++) r[q + i] = c[i * W + d]; } return r; }
      if (!o) { r.set(c.subarray(0, n * W)); return r; } if (W === 1) { for (let i = 0; i < n; i++) r[i] = c[o[i]]; return r; } if (W === 2 && !(c.byteOffset & 1)) { const a = new Uint16Array(c.buffer, c.byteOffset, n), b = new Uint16Array(r.buffer); for (let i = 0; i < n; i++) b[i] = a[o[i]]; return r; } for (let i = 0, p = 0; i < n; i++) { const q = o[i] * W; for (let d = 0; d < W; d++) r[p++] = c[q + d]; } return r; };
    const moveText = (u, n, o) => { const L = new Uint32Array(u.buffer.slice(u.byteOffset, u.byteOffset + 4 * n)), at = new Uint32Array(n), r = new Uint8Array(u.length), l2 = new Uint32Array(n); let p = 4 * n; for (let i = 0; i < n; i++) { at[i] = p; if (L[i] !== 0xffffffff) p += L[i]; } p = 4 * n; for (let i = 0; i < n; i++) { const k = o[i], l = L[k]; l2[i] = l; if (l !== 0xffffffff) { const a = at[k]; if (l < 32) for (let j = 0; j < l; j++) r[p + j] = u[a + j]; else r.set(u.subarray(a, a + l), p); p += l; } } r.set(new Uint8Array(l2.buffer)); return r.subarray(0, p); };
    // which keys help these columns: all: [{t, W, at, len}] in one blob of samples of n rows; mine = [[column, about how big]]
    async function links(m) {
      const { n, all } = m, B = read(m.sams, 0, m.sams.size), get = c => B.subarray(all[c].at, all[c].at + all[c].len), q = Math.min(n, 8192), O = [], out = [], keys = [];
      for (let c = 0; c < all.length; c++) if (all[c] && (all[c].t === 'list' || all[c].t === 'num') && all[c].W <= 4) { const u = get(c), o = order(u, all[c].W, q, new Uint16Array(q)); let many = false; for (let i = all[c].W; i < n * all[c].W; i++) if (u[i] !== u[i % all[c].W]) { many = true; break; } if (many) { O[c] = o; keys.push(c); } if (keys.length % 16 === 0) await breathe(); }
      const full = new Map(), fullOf = k => { let o = full.get(k); if (!o) { if (full.size > 40) full.delete(full.keys().next().value); full.set(k, o = order(get(k), all[k].W, n, new Uint16Array(n))); } return o; };
      for (const [c, est] of m.mine) {
        const A = all[c], u = get(c), W = A.t === 'text' ? 1 : A.W, planes = []; let ids = null;
        if (A.t === 'text') { ids = new Uint32Array(q); const L = new Uint32Array(u.buffer.slice(u.byteOffset, u.byteOffset + 4 * n)); let p = 4 * n; for (let i = 0; i < q; i++) { let h = 7; const l = L[i] === 0xffffffff ? 0 : L[i]; for (let j = 0; j < l; j++) h = Math.imul(h ^ u[p + j], 0x01000193); p += l; ids[i] = L[i] === 0xffffffff ? 0 : h | 1; } }
        const hops = o => { let x = 0; if (ids) { let a = ids[o ? o[0] : 0]; for (let i = 1; i < q; i++) { const b = ids[o ? o[i] : i]; if (b !== a) { x++; a = b; } } return x; } for (let d = 0; d < W; d++) { let a = u[(o ? o[0] : 0) * W + d]; for (let i = 1; i < q; i++) { const b = u[(o ? o[i] : i) * W + d]; if (b !== a) { x++; a = b; } } } return x; };
        const h0 = hops(null), top = []; for (const k of keys) if (k !== c) { const x = hops(O[k]); if (x < h0 * .98) top.push([x, k]); } await breathe(); top.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const z0 = await size1(u, 3); for (const [, k] of top.slice(0, 4)) { const o = fullOf(k), z = await size1(ids ? moveText(u, n, o) : move(u, W, n, o), 3); if (z < z0 * .98) out.push([(1 - z / z0) * est, c, k]); }
      }
      return { links: out };
    }

    // ---- the column as it goes into the file: frames of up to m.frame bytes, one after the other
    // S = first look; K = the key column's codes (or null); ro, pl = how it is stored (ro null: in row order, as the quick file has it)
    const ordOf = K => { let at = -1, O = null; return (a, n) => { if (at !== a) { O = order(readC(K.codes, a * K.W, n * K.W), K.W, n, O && O.length >= n ? O : new Uint16Array(U)); at = a; } return O; }; };
    async function* listFrames(m, S, ord) {
      const W = S.W; let acc = [], n = 0, a = 0;
      for (const r of m.rp) { const k = r * W; if (n && n + k > m.frame) { yield [join(acc)]; acc = []; n = 0; } if (!ord) acc.push(readC(S.codes, a * W, k)); else for (let o = 0; o < r; o += U) { const q = Math.min(U, r - o); acc.push(move(readC(S.codes, (a + o) * W, q * W), W, q, ord(a + o, q))); } a += r; n += k; await breathe(); } if (n) yield [join(acc)];
    }
    async function* plainFrames(m, S, get) {
      let acc = [], n = 0; const cut = () => { const u = (S.mode && form(acc, S.mode)) || form(acc, 0), t = acc.map(s => [s.rows, s.ty]); acc = []; n = 0; return [u, t]; };
      for (const f of m.col.f) for (const s of segsOf(get(f))) { if (n && n + s.u.length > (s.kind === 3 ? m.textFrame : m.frame)) { yield cut(); await breathe(); } acc.push(s); n += s.u.length; } if (acc.length) yield cut();
    }
    async function* movedFrames(m, S, ord, pl) {
      const W = S.W; let acc = [], n = 0, meta = [], a = 0, p = 0; const cut = () => { const x = [join(acc), meta]; acc = []; meta = []; n = 0; return x; };
      for (const [rows, ty, kind, scale] of S.heads) {
        let u; if (S.t === 'text') { const b = readC(S.codes, S.at[p], S.at[p + 1] - S.at[p]), ls = [], bs = []; for (let o = 0; o < rows; o += U) { const q = Math.min(U, rows - o), t = moveText(textPart(b, rows, o, q), q, ord(a + o, q)); ls.push(t.subarray(0, 4 * q)); bs.push(t.subarray(4 * q)); await breathe(); } u = join([...ls, ...bs, new Uint8Array(0)]); if (u.length & 3) u = join([u, new Uint8Array(4 - (u.length & 3))]); }
        else { const c = readC(S.codes, a * W, rows * W), t = []; if (ord) for (let o = 0; o < rows; o += U) { const q = Math.min(U, rows - o); t.push(move(c.subarray(o * W, (o + q) * W), W, q, ord(a + o, q))); } let b = ord ? join(t.length ? t : [c]) : c; if (S.t === 'raw') u = b; else { const h = new Uint8Array(16), d = new DataView(h.buffer); d.setBigInt64(0, S.lo, true); h[8] = 8 * W; let e = 0; for (let i = 0; i < rows && !e; i++) { let k = 0; while (k < W && b[i * W + k] === 255) k++; e = k === W ? 1 : 0; } h[9] = e; h[10] = pl && W > 1 ? 1 : 0; if (h[10]) b = move(b, W, rows, null, 1); u = join([h, b]); } }
        if (n && n + u.length > (S.t === 'text' ? m.textFrame : m.frame)) { yield cut(); await breathe(); } acc.push(join([head({ rows, ty }, kind, scale, u.length), u])); meta.push([rows, ty]); n += u.length + 20; a += rows; p++; await breathe();
      }
      if (acc.length) yield cut();
    }
    const getter = (m, seen) => { const gc = new Map(), get = r => { if (r[0] === 'g') { let g = gc.get(r[1]); if (!g) { g = get(m.groups[r[1]]); gc.set(r[1], g); } return g.subarray(r[2], r[2] + r[3]); } if (seen) seen(r[1]); return unz(read(m.blob, m.base + r[0], r[1]), r[2]); }; return get; };
    // is another order worth it for this column? First on a few units with a strong squeeze, then on the whole column with a quick one: a table may repeat itself over longer distances than one unit shows.
    // m.gain, the bytes a cell must save to pay for the work of putting it back. Answer: {ro, pl, save, alt: the same without a key, must: extra bytes when it has to serve as a key}
    async function judge(m, S) {
      const K = m.key || null, units = unitsOf(m.rp), W = S.W, rows = m.rows, num = S.t === 'num', way = [0, 0, 0, 0], k = Math.min(units.length, m.quickLook || 6), pick = Array.from({ length: k }, (_, i) => units[Math.floor((units.length - 1) * i / Math.max(1, k - 1))]), ord = K && ordOf(K); let tried = 0;
      if (S.t === 'text') { if (K) for (let i = 0; i < Math.min(3, k); i++) { let p = 0, r = 0; const [a, n] = pick[i]; tried += n; while (a >= r + m.rp[p]) r += m.rp[p++]; const u = textPart(readC(S.codes, S.at[p], S.at[p + 1] - S.at[p]), m.rp[p], a - r, n); way[0] += await size1(u, m.probe); way[2] += await size1(moveText(u, n, ord(a, n)), m.probe); } }
      else for (const [a, n] of pick) { tried += n; const u = readC(S.codes, a * W, n * W); for (const w of [0, 1, 2, 3]) if ((w < 2 || K) && (!(w & 1) || num && W > 1)) way[w] += await size1(move(u, W, n, w & 2 ? ord(a, n) : null, w & 1), m.probe); }
      const b0 = way[0] * (num ? S.zr : 1) * .99, cost = [0, 0, m.gain * (S.t === 'text' ? 3 : 1), m.gain * 1.2], whole = async it => { let n = 0; for await (const [u] of it) n += u.length > 1 << 22 ? await size(u, 3) : await size1(u, 3); return n; };
      let z0 = -1; const old = async () => z0 < 0 ? z0 = await whole(S.t === 'list' ? listFrames(m, S, null) : plainFrames(m, S, getter(m))) : z0, now = w => whole(S.t === 'list' ? listFrames(m, S, ord) : movedFrames(m, S, w & 2 ? ord : null, w & 1));
      const test = async w => { if (!way[w] || way[w] + cost[w] * tried >= b0) return null; const s0 = (b0 - way[w]) / tried * rows, s = m.quickLook ? s0 : Math.min(s0, await old() - await now(w)); return s > cost[w] * rows ? { ro: w & 2 ? K.c : -1, pl: w & 1, save: s } : null; };
      const r = (way[3] && way[3] + cost[3] * tried < way[2] + cost[2] * tried ? await test(3) : await test(2)) || { ro: null, pl: 0, save: 0 }, alt = num && W > 1 ? await test(1) : null; let res = r; if (alt && (r.ro === null || alt.save > r.save - cost[2] * rows)) res = alt;
      if (alt && res !== alt) res.alt = { ro: -1, pl: 1, save: alt.save }; if (m.must && num) { const w = way[1] && way[1] < way[0] ? 1 : 0; res.key = { ro: -1, pl: w, save: 0 }; res.must = m.quickLook ? Math.max(0, (way[w] - way[0] * S.zr) / tried * rows) : Math.max(0, await now(w) - await old()); } return res;
    }
    async function finish(m, S) {
      const { col } = m, out = []; let bytes = 0; const get = getter(m, n => { bytes += n; }), res = { t: col.t, est: S.ests, mode: S.mode };
      // how unusual numbers were written (nz, tx): the reader wants each as a frame of its own, never in a shared one
      for (const k of ['nz', 'tx']) if (col[k]) { const u = get(col[k]).slice(); out.push({ key: k, raw: u.length, parts: [await pack(u, lvOf(m, u.length))] }); }
      const { ro, pl } = m.plan || { ro: null, pl: 0 }, ord = m.key && ro !== null && ro >= 0 ? ordOf(m.key) : null; res.ro = ro; if (ro !== null && S.t !== 'list') res.t = 'packed';
      if (S.t === 'list') { Object.assign(res, { t: 'list', lt: S.lt, W: S.W }); if (S.ty === 1) res.ty = 1; await emit(m, out, 'list', S.list); for await (const [u] of listFrames(m, S, ord)) await emit(m, out, 'f', u); return { res, out, bytes }; }
      for await (const [u, t] of ro !== null ? movedFrames(m, S, ord, pl) : plainFrames(m, S, get)) await emit(m, out, 'f', u, t);
      if (col.words) await emit(m, out, 'words', get(col.words)); return { res, out, bytes };
    }

    self.onmessage = async e => {
      const m = e.data;
      if (m.pause !== undefined) { paused = m.pause; if (!paused && wake) { const w = wake; wake = null; w(); } return; }
      if (m.taken !== undefined) { const r = reply; reply = null; r(m.taken); return; }
      try {
        if (m.mod) { m_cap = m.cap || 0; paused = !!m.paused; postMessage(await init(m)); return; }
        if (m.end) { if (h) { h.flush(); h.close(); h = null; } postMessage({ ok: 1, full, restMs, mem: X.memory.buffer.byteLength }); return; }
        if (m.unz) { const u = unz(m.unz, m.raw); postMessage({ u }, [u.buffer]); return; }
        if (m.crc) { let c = 0; for (const u of m.crc) { const v = u instanceof Blob ? read(u, 0, u.size) : u, p = put(v); c = X.crc32(p, v.length, c) >>> 0; X.free(p); } postMessage({ crc: c }); return; }
        if (m.unit) { postMessage(await pack(m.unit, m.lv, m.pt, m.mem)); return; }
        if (m.sams) { postMessage(await links(m)); return; }
        if (m.scan) { const r = await scan(m); postMessage(r, r.sam ? [r.sam.buffer] : []); return; }
        if (m.judge) { postMessage(await judge(m, m.S)); return; }
        if (m.col) { const r = await finish(m, m.S); postMessage(r, r.out.filter(x => x.u && x.u.byteLength === x.u.buffer.byteLength).map(x => x.u.buffer)); return; }
      } catch (err) { if (h) { try { h.truncate(0); h.close(); } catch (_) { } h = null; } postMessage({ err: String(err && err.stack || err) }); }
    };
  }

  // ---- page side
  const TD = new TextDecoder('utf-8', { ignoreBOM: true }), TE = new TextEncoder(); let seq = 0, CT;
  const crc32 = u => { if (!CT) CT = Uint32Array.from({ length: 256 }, (_, c) => { for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }); let c = -1; for (let i = 0; i < u.length; i++) c = (c >>> 8) ^ CT[(c ^ u[i]) & 255]; return ~c >>> 0; };
  root.F4Squeeze = function (file, opt) {
    opt = opt || {}; const base0 = opt.base || '', id = ++seq % 2, tag = opt.f4 && opt.f4.tag ? opt.f4.tag + '-' : '', all = [], idle = [], tasks = [], gifts = new Map(), wantWorkers = Math.max(1, opt.workers || 2), small = root.navigator && navigator.deviceMemory < 8, most = Math.max(wantWorkers, opt.most || Math.min(small ? 4 : 8, (root.navigator && navigator.hardwareConcurrency) || 4));      // a strong squeeze needs about 130 MB per worker
    const P = { level: opt.level || 19, bigLevel: opt.bigLevel || 17, bigRaw: opt.bigRaw || (1 << 20), small: opt.small === undefined ? 262144 : opt.small, frame: opt.frame || (4 << 20), part: opt.part || (4 << 20), whole: opt.whole || (8 << 20), lap: opt.lap === undefined ? 4 << 20 : opt.lap, textFrame: opt.textFrame || (16 << 20), probe: opt.probe || 9, noLists: !!opt.noLists, noBytes: !!opt.noBytes };
    let nt = 0, resting = 0, stop, over = false, held = 0, busy = 0, timer = 0, zmod = null, hdr = null, src0 = 0, doneW = 0, allW = 1, extra = 0, rush = false; const stopped = new Promise((_, r) => { stop = r; }); stopped.catch(() => {});
    const tell = () => { const p = !!(held || busy || timer || resting); for (const w of all) if (w.p !== p) { w.p = p; w.postMessage({ pause: p }); } };
    // the table's helpers go first: rest from the moment they get work until 40 ms after the last answer
    const off = []; const watch = f4 => { for (const w of f4.ws) { const pm = w.postMessage; w.postMessage = function (...a) { busy++; if (timer) { clearTimeout(timer); timer = 0; } tell(); return pm.apply(w, a); }; const on = () => { if (busy && !--busy) { timer = setTimeout(() => { timer = 0; tell(); }, opt.settle || 40); } }; w.addEventListener('message', on); off.push(() => { w.postMessage = pm; w.removeEventListener('message', on); }); } };
    if (opt.f4) watch(opt.f4);
    // a press, a key or the wheel comes some 50 ms or more before the work it asks for: be asleep by then
    const nudge = () => { if (nt) clearTimeout(nt); nt = setTimeout(() => { nt = 0; resting = 0; tell(); }, 250); if (!resting) { resting = 1; tell(); } };
    if (opt.f4 && root.addEventListener) for (const k of ['pointerdown', 'keydown', 'wheel']) { root.addEventListener(k, nudge, { capture: true, passive: true }); off.push(() => root.removeEventListener(k, nudge, { capture: true })); }
    const ask = (w, m, tr) => new Promise((res, rej) => { w.onerror = e => rej(Error(e.message || 'squeeze worker failed')); w.done1 = [res, rej]; w.postMessage(m, tr || []); });
    async function add1() {
      const k = all.length, w = opt.pool && opt.pool.pop() || new Worker(base0 + 'f4-squeeze.js'); w.k = k; w.p = !!(held || busy || timer || resting); all.push(w);
      w.onmessage = e => { const m = e.data;
        if (m.offer !== undefined) { const t = idle.length && !tasks.length ? idle.shift() : null; if (t) { w.for = t; } w.postMessage({ taken: !!t }); return; }
        if (m.give !== undefined) { const t = w.for; w.for = null; const dn = m.u.length - (m.pt ? m.pt.pre : 0), dc = +m.give.split('/')[0]; gifts.set(m.give, ask(t, { unit: m.u, lv: m.lv, pt: m.pt }, [m.u.buffer]).then(r => { r.k = t.k; did(dc, dn); free(t); return r; })); gifts.get(m.give).catch(() => {}); return; }
        if (m.did) { did(m.id, m.did); return; }
        const d = w.done1; w.done1 = null; if (m.err) d[1](Error(m.err)); else d[0](m); };
      const r = await ask(w, { mod: zmod, name: opt.toDisk ? 'f4-small-' + tag + id + '-' + k + '.bin' : null, cap: opt.outCap ? opt.outCap * 1048576 : 0, noRest: opt.noRest || opt.now, now: opt.now, paused: w.p }); w.jspi = r.jspi; w.ready = true; return w;
    }
    // all processors; a hurry asked for before the module is ready is carried out as soon as it is
    const hire = () => { const more = zmod && rush ? most - Math.max(all.length, wantWorkers) - extra : 0; for (let i = 0; !over && i < more; i++) { extra++; add1().finally(() => extra--).then(free, stop); } };
    const free = w => { const t = tasks.shift(); if (t) t(w); else idle.push(w); };
    const run = make => new Promise((res, rej) => { const go = w => make(w).then(r => { free(w); res(r); }, rej); if (idle.length) go(idle.shift()); else tasks.push(go); });   // next free worker takes the oldest task
    const cols = [];      // finished columns: {res, out}, every part squeezed or small
    const about = c => ({ col: hdr.cols[c], groups: hdr.groups, rows: hdr.rows, blob: file, base: src0, id: c, order: ord, quickLook: opt.quickLook || 0, gain: opt.gain ?? 0.04, tie: opt.tie ?? 4096, rp, ...P }); let rp = null, ord = false; const scans = [], keyOf = new Map(), musts = new Set();
    const plans = [], keyFor = k => k === null || k === undefined || k < 0 ? null : { c: k, W: scans[k].W, codes: scans[k].codes };
    async function oneCol(c) {
      const S = scans[c]; scans[c] = { W: S.W, codes: S.codes }; const r = await run(w => ask(w, { ...about(c), S, plan: plans[c], key: keyFor(plans[c] ? plans[c].ro : -1) }).then(r => { r.k = w.k; return r; }));
      for (const x of r.out) if (x.parts) for (let i = 0; i < x.parts.length; i++) { const p = x.parts[i]; if (p.away !== undefined) { x.parts[i] = await gifts.get(p.away); gifts.delete(p.away); } else p.k = r.k; }
      cols[c] = r; did(c, cost[c]);
    }
    let cost = []; const part = [], did = (c, n) => { const a = part[c] || 0, b = Math.min(cost[c], a + n); part[c] = b; tick(b - a); }; const tick = n => { doneW += n; if (opt.onProgress) opt.onProgress(Math.min(1, doneW / allW)); };
    async function files() { if (!opt.toDisk) return []; let d; try { d = await navigator.storage.getDirectory(); } catch (_) { return []; } return Promise.all(all.map(w => d.getFileHandle('f4-small-' + tag + id + '-' + w.k + '.bin').then(f => f.getFile(), () => null))); }
    // the file from what is ready: finished columns small, the others copied as they are
    // a recipe and the columns it reads sit side by side in the shared groups, so opening one of them unzips one group, not three
    const near = C => { const up = C.map((_, i) => i), f = x => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; }; C.forEach((c, i) => { if (c.rc) for (const x of c.rc.a) { const k = Array.isArray(x) ? x[0] : x; if (typeof k === 'number') { const a = f(i), b = f(k); up[Math.max(a, b)] = Math.min(a, b); } } }); const m = new Map(); C.forEach((_, i) => { const k = f(i); if (!m.has(k)) m.set(k, []); m.get(k).push(i); }); return [...m.values()].flat(); };
    async function build(groupOf, fs, crcOf) {
      const parts = []; let at = 0; const bytes = p => p.z || fs[p.k].slice(p.fo, p.fo + p.n);
      const put = async (ps, raw) => { const r = [at, 0, raw, 0]; for (const p of ps) { parts.push(bytes(p)); r[1] += p.n; } at += r[1]; r[3] = ps.length === 1 ? ps[0].crc : await crcOf(ps.map(bytes)); return r; };
      const G = [], oldG = new Map(), copy = r => { parts.push(file.slice(src0 + r[0], src0 + r[0] + r[1])); const x = r.slice(); x[0] = at; at += r[1]; return x; };
      if (groupOf) for (const g of groupOf.list) G.push(await put([g.z], g.raw));
      const old = r => { if (!r || r[0] !== 'g') return r && copy(r); let k = oldG.get(r[1]); if (k === undefined) { k = G.length; oldG.set(r[1], k); G.push(copy(hdr.groups[r[1]])); } const x = r.slice(); x[1] = k; return x; };
      const out = { ...hdr, cols: [], groups: G }; delete out.crc; delete out.more; if (cols.some(r => r && r.res.ro !== null && r.res.ro !== undefined)) { out.need = [...(hdr.need || []), 'ro']; out.rp = rp; }
      for (let c = 0; c < hdr.cols.length; c++) {
        const o = hdr.cols[c], n = { ...o }, R = cols[c], ready = R && R.out.every(x => x.parts || groupOf); 
        if (!ready) { for (const k of ['nz', 'tx']) if (o[k]) n[k] = old(o[k]); n.f = []; for (const r of o.f) n.f.push(old(r)); if (o.list) n.list = old(o.list); if (o.words) n.words = old(o.words); out.cols.push(n); continue; }
        for (const k of ['f', 'fk', 'list', 'words', 'segs', 'W', 'lt']) delete n[k]; Object.assign(n, { t: R.res.t }); if (R.res.ro !== null && R.res.ro !== undefined) n.ro = R.res.ro; if (R.res.t === 'list') { n.lt = R.res.lt || o.lt; n.W = R.res.W || o.W; if (R.res.ty) n.ty = R.res.ty; } else { n.segs = []; n.fk = []; } n.f = [];
        for (const x of R.out) { const r = x.parts ? await put(x.parts, x.raw) : groupOf.ref.get(x); if (x.key === 'f') { n.f.push(r); if (x.meta) { n.segs.push(...x.meta); n.fk.push(x.meta.length); } } else n[x.key] = r; }
        out.cols.push(n);
      }
      if (hdr.ed) { const ed = out.ed = { ...hdr.ed, end: at }; for (const k of ['patch', 'hist']) if (ed[k]) ed[k] = copy(ed[k]); }   // edits and undo history go along as they are
      return { out, parts };
    }
    const finish = async (b, packIt) => { const h0 = JSON.stringify(b.out).slice(0, -1), oj = TE.encode(h0 + ',"crc":' + crc32(TE.encode(h0)) + '}'), oz = await packIt(oj), head = new Uint8Array(12), v = new DataView(head.buffer); head.set([70, 52, 68, 49]); v.setUint32(4, oz.length, true); v.setUint32(8, oj.length, true); return new Blob([head, oz, ...b.parts], { type: 'application/octet-stream' }); };

    let fine = false; const main = (async () => {
      const t0 = performance.now(), hb = new Uint8Array(await file.slice(0, 12).arrayBuffer()), dv = new DataView(hb.buffer); if (TD.decode(hb.subarray(0, 4)) !== 'F4D1') throw Error('not an LFCP format 4 file');
      const hz = dv.getUint32(4, true), hj = dv.getUint32(8, true); src0 = 12 + hz; zmod = opt.zmodule || await WebAssembly.compileStreaming(fetch(base0 + 'f4-shrink.wasm'));
      const w0 = await add1(); hdr = JSON.parse(TD.decode((await ask(w0, { unz: new Uint8Array(await file.slice(12, src0).arrayBuffer()), raw: hj })).u));
      if ((hdr.need || []).includes('ro') || Object.keys(hdr.more || {}).some(k => k !== 'at' && k !== 'ans')) return { blob: file, kept: true, tried: file.size, ms: performance.now() - t0, frames: 0, groups: 0, workers: all.length, restMs: 0, memMB: [], kinds: '', est: [], modes: '' };      // already as small as it gets, or it holds extra parts (map shapes) that a shrink would lose
      if (hdr.f4 !== 1) throw Error('NEWER_FILE version ' + hdr.f4); for (const k of hdr.need || []) if (k !== 'ed' && k !== 'rc') throw Error('NEWER_FILE ' + k); for (const c of hdr.cols) if (c.t !== 'packed' && c.t !== 'list') throw Error('NEWER_FILE column kind ' + c.t);
      const wt = r => !r ? 0 : r[0] === 'g' ? r[3] : r[2]; cost = hdr.cols.map(c => c.f.reduce((a, r) => a + wt(r), 0) + wt(c.nz) + wt(c.tx) + wt(c.list) + wt(c.words)); allW = cost.reduce((a, b) => a + b, 0) * 1.05 || 1;
      free(w0); for (let i = 1; i < wantWorkers; i++) add1().then(free, stop); hire();
      const NC = hdr.cols.length, byCost = cost.map((_, c) => c).sort((a, b) => cost[b] - cost[a]);      // biggest columns first
      // pieces of rows: from the columns that have them, else as the reader cuts a file of lists only
      { const pc = hdr.cols.find(c => c.t === 'packed'); if (pc) rp = pc.segs.map(x => x[0]); else { const n = Math.max(65536, Math.ceil(hdr.rows / 16 / 1024) * 1024); rp = []; for (let a = 0; a < hdr.rows; a += n) rp.push(Math.min(n, hdr.rows - a)); } ord = !opt.noOrder && hdr.rows >= 1000; }
      let unit = null; if (ord) { let p = rp.length >> 1, a = 0; while (p && rp[p] < 65536 && rp[p] < rp[0]) p--; for (let i = 0; i < p; i++) a += rp[i]; unit = [a, Math.min(65536, rp[p]), p, 0]; }
      await Promise.all(byCost.map(async c => { scans[c] = await run(w => ask(w, { ...about(c), scan: 1, where: unit })); }));
      const tm = [Math.round(performance.now() - t0)]; if (ord) {   // who is stored in whose order: the biggest savings first, no loops, chains of at most 4
        const all = []; let at = 0; const ps = []; for (let c = 0; c < NC; c++) { const S = scans[c]; if (S.sam) { all[c] = { t: S.t, W: S.W, at, len: S.sam.length }; at += S.sam.length; ps.push(S.sam); S.sam = null; } }
        const sams = new Blob(ps), todo = byCost.filter(c => all[c] && scans[c].est > 3000).map(c => [c, scans[c].est]); let nx = 0; const E = [];
        await Promise.all(Array.from({ length: Math.min(all.length ? wantWorkers : 0, todo.length) }, async (_, k) => { const mine = todo.filter((_, i) => i % wantWorkers === k); if (mine.length) E.push(...(await run(w => ask(w, { sams, n: unit[1], all, mine }))).links); }));
        const up = k => { const r = [k]; while (keyOf.has(k)) r.push(k = keyOf.get(k)); return r; }, below = c => { let d = 0; for (const [x, k] of keyOf) if (k === c) d = Math.max(d, 1 + below(x)); return d; };
        for (const [, c, k] of E.sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2] - b[2])) { if (keyOf.has(c)) continue; const p = up(k); if (p.includes(c) || p.length + below(c) > 4) continue; keyOf.set(c, k); musts.add(k); }
        // each column alone, then each key: sorting a key is work too (one round for up to two bytes, else one per byte), so the columns that lean on it must save enough together
        await Promise.all(byCost.map(async c => { const S = scans[c]; if (S.codes && (keyOf.has(c) || musts.has(c) || S.t === 'num' && S.W > 1)) plans[c] = await run(w => ask(w, { ...about(c), judge: 1, S: { ...S, list: null }, must: musts.has(c), key: keyFor(keyOf.get(c)) })); }));
        for (let again = true; again;) { again = false; for (const k of musts) { let gain = 0; const on = plans.map((p, c) => c).filter(c => plans[c] && plans[c].ro === k); if (!on.length) continue; for (const c of on) gain += plans[c].save - (plans[c].alt ? plans[c].alt.save : 0); const p = plans[k]; if (gain < (opt.keyGain ?? 0.08) * (scans[k].W < 3 ? 1 : scans[k].W) * hdr.rows + (p && p.ro === null && p.must ? p.must : 0)) { for (const c of on) plans[c] = { ...plans[c], ...(plans[c].alt || { ro: null, pl: 0, save: 0 }), alt: null }; again = true; } } }
        for (const k of musts) if (plans[k] && plans[k].ro === null && plans[k].key && plans.some(p => p && p.ro === k)) plans[k] = plans[k].key;
      }
      tm.push(Math.round(performance.now() - t0)); await Promise.all(byCost.map(oneCol)); tm.push(Math.round(performance.now() - t0));
      const moved = new Set(); cols.forEach((r, c) => { if (r.res.ro !== null && r.res.ro !== undefined) { moved.add(c); if (r.res.ro >= 0) moved.add(r.res.ro); } });
      // small columns share squeezes with their neighbors, up to 1 MB
      const side = near(hdr.cols), groupOf = { list: [], ref: new Map() }; { let acc = [], n = 0; const close = () => { if (!n) return; const u = new Uint8Array(n); let o = 0; for (const x of acc) { groupOf.ref.set(x, ['g', groupOf.list.length, o, x.u.length]); u.set(x.u, o); o += x.u.length; } groupOf.list.push({ u, raw: n }); acc = []; n = 0; }; for (const go of [0, 1]) { for (const c of side) for (const x of cols[c].out) if (x.u && (x.key === 'f' && moved.has(c) ? 1 : 0) === go) { if (n + x.u.length > (opt.group || 1 << 20)) close(); acc.push(x); n += x.u.length; } close(); } }      // cells that are stored in another order never share a frame with others
      await Promise.all(groupOf.list.map(g => run(w => ask(w, { unit: g.u, lv: P.level }).then(r => { r.k = w.k; g.z = r; g.u = null; }))));
      const ready = all.filter(w => w.ready && idle.includes(w)); const ends = await Promise.all(ready.map(w => ask(w, { end: 1 })));      // output files closed; the workers stay for the last bits
      over = true; const fs = await files(), b = await build(groupOf, fs, ps => run(w => ask(w, { crc: ps })).then(r => r.crc)), blob = await finish(b, u => run(w => ask(w, { unit: u, lv: 19, mem: true })).then(r => r.z));
      fine = true; tick(allW); const grew = blob.size >= file.size;      // never hand back a bigger file
      return { blob: grew ? file : blob, kept: grew, tried: blob.size, ms: performance.now() - t0, frames: b.out.cols.reduce((a, c) => a + c.f.length, 0), groups: b.out.groups.length, workers: all.length, storageFull: ends.some(e => e.full), restMs: Math.max(...ends.map(e => e.restMs)), memMB: ends.map(e => Math.round(e.mem / 1048576)), jspi: all[0].jspi, kinds: b.out.cols.map(c => c.t[0]).join(''), est: cols.map(r => r.res.est || 0), ro: cols.map(r => r.res.ro === undefined ? null : r.res.ro), tm, modes: cols.map(r => r.res.mode === undefined ? '-' : r.res.mode).join('') };
    })();
    const done = Promise.race([main, stopped]).finally(() => { over = true; clearTimeout(timer); clearTimeout(nt); off.forEach(f => f()); const well = opt.pool && fine && opt.pool.length < 8; all.forEach(w => { if (well && w.ready && !w.done1) opt.pool.push(w); else w.terminate(); }); }); done.catch(() => {}); main.catch(() => {});
    return { done, nudge, cancel: () => stop(Error('squeeze: stopped')), pause: () => { held++; tell(); }, resume: () => { held = Math.max(0, held - 1); tell(); }, get progress() { return doneW / allW; },
      hurry() { rush = true; hire(); return done; },
      watch };
  };
})(typeof self !== 'undefined' ? self : this);
