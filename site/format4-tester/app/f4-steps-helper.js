// LFCP format 4 build: table steps in a helper (filter, group, sort order, computed column, cells) on the packed pieces it holds.
// Copyright (c) 2026 LFC Foundry. MIT License. Loaded by f4-helper.js; the page side is f4-steps.js.
(function () {
  const pow = e => 10n ** BigInt(e);
  // where a column of a piece lives now: {o: address of its blocks, kind, scale}. A piece kept in browser storage is read one column at a time, each into its own slot.
  function colOf(pc, c, slot) {
    const ex = S.ex;
    if (typeof c === 'string') { const x = pc.x && pc.x[c]; if (!x) throw Error('STEP_NO_COLUMN ' + c); return { o: x, kind: 0, scale: 0 }; }
    if (pc.ty[c] === 3 || pc.p1) {
      const P = pc.ty[c] === 3 ? pc.pW : pc.p1, cc = pc.ty[c] === 3 ? pc.wi[c] : c; const v = new DataView(ex.memory.buffer, P, 4 + 8 * (cc + 1));
      return { o: P + ex.colOff(P, cc), kind: v.getUint8(4 + 8 * cc), scale: v.getUint8(5 + 8 * cc) };
    }
    const h = new DataView(pc.dk.hdr.buffer), n = h.getUint32(0, true); let off = 4 + 8 * n; for (let k = 0; k < c; k++) off += h.getUint32(8 + 8 * k, true);
    const sz = h.getUint32(8 + 8 * c, true), kind = h.getUint8(4 + 8 * c), scale = h.getUint8(5 + 8 * c); const o = grab('slot' + slot, sz + 32);
    S.disk.h.read(new Uint8Array(ex.memory.buffer, o, sz), { at: pc.dk.off + off }); S.stepRead += sz; return { o, kind, scale };
  }
  // work room kept between steps (grown only when too small)
  function grab(k, n) { S.srm = S.srm || {}; const b = S.srm[k]; if (b && b.size >= n) return b.ptr; const size = Math.ceil(n * 1.15) + 64, ptr = S.ex.alloc(size) >>> 0; if (!ptr) throw Error('STEP_MEMORY'); S.srm[k] = { ptr, size }; return ptr; }
  const pieces = () => S.pieces.filter(Boolean).sort((a, b) => a.idx - b.idx);
  const bytes = pc => pc.dk ? new DataView(pc.dk.hdr.buffer) : null;
  // reserve every slot first: a later request for memory may move the buffer, and a computed column is written at the end of memory
  function room(cols) { let mx = 0; for (const pc of S.pieces) { if (!pc || !pc.dk) continue; const h = bytes(pc); for (const c of cols) if (typeof c === 'number' && pc.ty[c] !== 3) mx = Math.max(mx, h.getUint32(8 + 8 * c, true)); } if (mx) cols.forEach((c, k) => { if (typeof c === 'number') grab('slot' + k, mx + 32); }); grab('args', 4096); }
  // cursors and filters for one piece; m.cols = columns used, m.sc = table-wide scale of each, m.where = [{k: place in cols, lo, hi}] in table-wide whole numbers (BigInt)
  function setup(pc, m) {
    const ex = S.ex, A = grab('args', 4096), F = A + 256; const cs = m.cols.map((c, k) => colOf(pc, c, k)); const v = new DataView(ex.memory.buffer);
    const num = m.num || []; const f = cs.map((x, k) => { if (x.kind > 1 && !(x.kind === 2 && num[k])) throw Error('STEP_KIND ' + m.cols[k] + ' ' + x.kind); return num[k] ? 1n : pow(m.sc[k] - x.scale); });
    cs.forEach((x, k) => { v.setUint32(A + 16 * k, x.o, true); v.setUint32(A + 16 * k + 4, !num[k] ? 0 : x.kind === 2 ? 99 : 1 + x.scale, true); v.setBigInt64(A + 16 * k + 8, f[k], true); });
    m.where.forEach((w, i) => { if (num[w.k]) { v.setUint32(F + 24 * i, w.k, true); v.setFloat64(F + 24 * i + 8, w.dl, true); v.setFloat64(F + 24 * i + 16, w.dh, true); return; } const d = f[w.k]; let lo = w.lo, hi = w.hi; if (d !== 1n) { lo = lo >= 0n ? (lo + d - 1n) / d : lo / d; hi = hi >= 0n ? hi / d : (hi - d + 1n) / d; } v.setUint32(F + 24 * i, w.k, true); v.setBigInt64(F + 24 * i + 8, lo, true); v.setBigInt64(F + 24 * i + 16, hi, true); });
    ex.qMask(pc.mask ? S.srm['mask' + pc.idx].ptr : 0); return { A, F, nc: cs.length, nf: m.where.length, cs };
  }
  const bad = () => { const e = S.ex.qErr(); if (e) throw Error(e & 4 ? 'STEP_SUM_TOO_BIG' : e & 1 ? 'STEP_WIDE' : 'STEP_RANGE'); };
  self.F4STEP = function (m) {
    const ex = S.ex, t0 = performance.now(); S.stepRead = 0; ex.qReset(); const cols = m.cols || []; room(m.text ? cols.concat([m.text.c]) : cols); if (m.text) grab('text', 4 * m.text.eq.length + 16); let r = {}, tr = [];
    // rows touched by edits, per piece: skipped by every later step
    if (m.op === 'mask') { for (const pc of pieces()) { const L = m.rows[pc.idx]; pc.mask = false; if (!L) continue; const n = (pc.rows >> 3) + 256, p = grab('mask' + pc.idx, n), b = new Uint8Array(ex.memory.buffer, p, n); b.fill(0); for (const q of L) b[q >> 3] |= 1 << (q & 7); pc.mask = true; } }
    else if (m.op === 'info') {
      // largest value a column with more than 6 decimals can hold: times the table-wide scale it may not fit a whole number, then it is worked on as plain numbers
      r.mag = cols.map((c, k) => { let g = 0; if (typeof c !== 'number' || !pieces().some(pc => { if (pc.ty[c] !== 2) return false; const h = pc.p1 ? new DataView(ex.memory.buffer, pc.p1) : bytes(pc); return h.getUint8(5 + 8 * c) > 6; })) return 0; for (const pc of pieces()) { if (pc.ty[c] !== 2) continue; const x = colOf(pc, c, k); if (x.kind > 1) continue; const q = new BigInt64Array(ex.memory.buffer, ex.qRange(x.o, pc.rows), 2); if (q[0] <= q[1]) g = Math.max(g, Math.abs(Number(q[0])) / 10 ** x.scale, Math.abs(Number(q[1])) / 10 ** x.scale); } return g; });
      r.num = cols.map(c => typeof c === 'number' && pieces().some(pc => { if (pc.ty[c] !== 2) return false; const h = pc.p1 ? new DataView(ex.memory.buffer, pc.p1) : bytes(pc); return h.getUint8(4 + 8 * c) === 2; })); r.scale = cols.map((c) => { let s = 0; for (const pc of pieces()) { if (typeof c === 'string') continue; const [P, cc] = pc.ty[c] === 3 ? [pc.pW, pc.wi[c]] : pc.p1 ? [pc.p1, c] : [0, c]; const h = P ? new DataView(ex.memory.buffer, P) : bytes(pc); s = Math.max(s, h.getUint8(5 + 8 * cc)); } return s; }); }
    else if (m.op === 'range') { let a = null, z = null; for (const pc of pieces()) { const x = colOf(pc, cols[0], 0); if (x.kind > 1) throw Error('STEP_KIND ' + cols[0]); const q = new BigInt64Array(ex.memory.buffer, ex.qRange(x.o, pc.rows), 2), d = pow(m.sc[0] - x.scale); if (q[0] > q[1]) continue; const lo = q[0] * d, hi = q[1] * d; if (a === null || lo < a) a = lo; if (z === null || hi > z) z = hi; } bad(); r.lo = a; r.hi = z; }
    else if (m.op === 'count') { r.n = 0; r.first = []; let left = m.want || 0; const ids = grab('ids', 4 * (m.want || 0) + 16); for (const pc of pieces()) { const q = setup(pc, m); let n; if (m.text) { const x = colOf(pc, m.text.c, m.cols.length); if (x.kind !== 3) throw Error('STEP_KIND ' + m.text.c); const u = TE.encode(m.text.eq), tp = grab('text', u.length + 16); new Uint8Array(ex.memory.buffer, tp, u.length).set(u); n = ex.qCountText(q.A, q.nc, q.F, q.nf, pc.rows, x.o, tp, u.length, left, ids); } else n = ex.qCount(q.A, q.nc, q.F, q.nf, pc.rows, left, ids); bad(); if (left && n) { const k = Math.min(n, left); r.first.push([pc.idx, new Uint32Array(ex.memory.buffer, ids, k).slice()]); left -= k; } r.n += n; if (m.stop && !left) break; } }
    else if (m.op === 'group') { const G = grab('groups', 32 * (m.kn + 2)); ex.qGroupInit(G, m.kn); r.n = 0; for (const pc of pieces()) { const q = setup(pc, m); if (q.cs[m.key].scale) throw Error('STEP_KEY_DECIMAL'); r.n += ex.qGroup(q.A, q.nc, q.F, q.nf, pc.rows, m.key, BigInt(m.div || 1), m.kb, m.kn, m.val < 0 ? 255 : m.val, G); bad(); }
      const o = grab('gout', 40 * (m.kn + 2)); if (ex.qGroupOut(G, m.kn, o, m.num && m.val >= 0 && m.num[m.val] ? 1 : 0)) throw Error('STEP_SUM_TOO_BIG'); r.g = new Float64Array(ex.memory.buffer, o, 5 * (m.kn + 1)).slice(); tr.push(r.g.buffer); }
    else if (m.op === 'hist' || m.op === 'place') { const H = grab('hist', 4 * (m.nb + 2)); let rk = 0; if (m.rank) { rk = grab('rank', 4 * m.rank.length + 16); new Uint32Array(ex.memory.buffer, rk, m.rank.length).set(m.rank); }
      const pass = f => { let n = 0; for (const pc of pieces()) { const q = setup(pc, m); n += f(q, pc); bad(); } return n; }; const D = m.desc ? 1 : 0;
      if (m.op === 'hist') { new Uint32Array(ex.memory.buffer, H, m.nb + 1).fill(0); r.n = pass((q, pc) => ex.qHist(q.A, q.nc, q.F, q.nf, pc.rows, m.val, m.base, m.nb, D, rk, H)); r.h = new Uint32Array(ex.memory.buffer, H, m.nb + 1).slice(); S.sortH = { id: m.id, n: r.n, h: r.h.slice() }; tr.push(r.h.buffer); }
      else { let h = S.sortH; if (!h || h.id !== m.id) { new Uint32Array(ex.memory.buffer, H, m.nb + 1).fill(0); const n = pass((q, pc) => ex.qHist(q.A, q.nc, q.F, q.nf, pc.rows, m.val, m.base, m.nb, D, rk, H)); h = S.sortH = { id: m.id, n, h: new Uint32Array(ex.memory.buffer, H, m.nb + 1).slice() }; }
        r.n = h.n; const out = grab('order', 4 * r.n + 16); const P = new Uint32Array(ex.memory.buffer, H, m.nb + 1); let a = 0; for (let i = 0; i <= m.nb; i++) { P[i] = a; a += h.h[i]; } pass((q, pc) => ex.qPlace(q.A, q.nc, q.F, q.nf, pc.rows, m.val, m.base, m.nb, D, rk, H, out, m.rowBase[pc.idx])); } }
    // sort by a column with a wide range or raw decimals: sorted keys and row numbers stay here until the next sort
    else if (m.op === 'keys') { let tot = 0; for (const pc of pieces()) tot += pc.rows; const W = m.wide ? 8 : 4; const ka = grab('ka', W * tot + 16), ia = grab('ia', 4 * tot + 16); let n = 0; for (const pc of pieces()) { const q = setup(pc, m); n = ex.qKeys(q.A, q.nc, q.F, q.nf, pc.rows, m.val, m.base, m.desc ? 1 : 0, m.rowBase[pc.idx], m.wide ? 1 : 0, ka, ia, n); bad(); }
      const kb = grab('kb', W * n + 16), ib = grab('ib', 4 * n + 16); const s = (m.wide ? ex.qSort8 : ex.qSort4)(ka, ia, kb, ib, n); S.sk = { id: m.id, n, W, k: s ? kb : ka, i: s ? ib : ia }; r.n = n; }
    else if (m.op === 'below') { const k = S.sk; if (!k || k.id !== m.id) throw Error('STEP_SORT_GONE'); const K = k.W === 8 ? new BigUint64Array(ex.memory.buffer, k.k, k.n) : new Uint32Array(ex.memory.buffer, k.k, k.n); const x = k.W === 8 ? m.key : Number(m.key); const lb = v => { let a = 0, b = k.n; while (a < b) { const q = (a + b) >>> 1; if (K[q] < v) a = q + 1; else b = q; } return a; }; r.lo = lb(x); let a = r.lo, b = k.n; while (a < b) { const q = (a + b) >>> 1; if (K[q] <= x) a = q + 1; else b = q; } r.hi = a; }
    else if (m.op === 'part') { const k = S.sk; if (!k || k.id !== m.id) throw Error('STEP_SORT_GONE'); const e = Math.min(k.n, m.from + m.n); r.i = new Uint32Array(ex.memory.buffer, k.i + 4 * m.from, e - m.from).slice(); r.k = k.W === 8 ? new BigUint64Array(ex.memory.buffer, k.k + 8 * m.from, e - m.from).slice() : new Uint32Array(ex.memory.buffer, k.k + 4 * m.from, e - m.from).slice(); }
    else if (m.op === 'ids') { const b = S.srm.order; r.ids = m.at.map(([a, n]) => new Uint32Array(ex.memory.buffer, b.ptr + 4 * a, n).slice()); }
    else if (m.op === 'derive') { r.bytes = 0; for (const pc of pieces()) { const x = colOf(pc, cols[0], 0); if (x.kind > 1 || x.scale) throw Error('STEP_KIND ' + cols[0]); const d = ex.alloc(4 * pc.rows + 24 * (pc.rows / 1024 + 2) + 64) >>> 0; if (!d) throw Error('STEP_MEMORY'); const L = ex.qDiv(x.o, pc.rows, BigInt(m.div), d); bad(); ex.setBrk((d + L + 15) & ~15); pc.x = pc.x || Object.create(null); pc.x[m.name] = d; r.bytes += L; } }
    else if (m.op === 'codes') { r.bytes = 0; const c = m.c, nm = '#\0' + c; for (const pc of pieces()) { if (pc.x && pc.x[nm]) continue; const cp = S.codes(pc, c); const d = ex.alloc(4 * pc.rows + 24 * (pc.rows / 1024 + 2) + 64) >>> 0; if (!d) throw Error('STEP_MEMORY'); const L = ex.qPackCodes(cp, pc.rows, d); ex.setBrk((d + L + 15) & ~15); pc.x = pc.x || Object.create(null); pc.x[nm] = d; r.bytes += L; } }
    else if (m.op === 'cells') { r.v = m.cells.map(([idx, rows]) => { const pc = S.pieces[idx]; return cols.map(c => { let lastB = -1, B; return rows.map(q => { const b = q >>> 10; if (b !== lastB) { B = block(pc, c, b); lastB = b; } return B(q & 1023); }); }); }); }
    else throw Error('STEP? ' + m.op);
    r.ms = performance.now() - t0; r.read = S.stepRead; r.skipped = ex.qSkipped(); r.opened = ex.qOpened(); r.brk = ex.getBrk() >>> 0; postMessage(r, tr);
  };
  // one block of 1,024 rows of a column as a cell reader; a piece in browser storage is read for just that block
  function block(pc, c, b) {
    const ex = S.ex, m = Math.min(1024, pc.rows - b * 1024), nb = Math.ceil(pc.rows / 1024) || 1; let o, kind = 0, scale = 0, get;
    if (typeof c === 'string' || pc.ty[c] === 3) { const x = colOf(pc, c, 0); o = x.o; const W = pc.wx = pc.wx || {}; let ix = W[c]; if (!ix) { const ip = grab('ix', 4 * nb + 16); ex.qIndex(o, 0, pc.rows, ip); ix = W[c] = new Uint32Array(ex.memory.buffer, ip, nb).slice(); } const p = o + ix[b]; return q => cell(p, m, q, 0); }
    const at = pc.bx[nb * c + b];
    if (pc.p1) { const v = new DataView(ex.memory.buffer); kind = v.getUint8(pc.p1 + 4 + 8 * c); scale = v.getUint8(pc.p1 + 5 + 8 * c); o = pc.p1 + ex.colOff(pc.p1, c); get = (a, n) => new Uint8Array(ex.memory.buffer, o + a, n); }
    else { const h = bytes(pc), n = h.getUint32(0, true); let off = pc.dk.off + 4 + 8 * n; for (let k = 0; k < c; k++) off += h.getUint32(8 + 8 * k, true); kind = h.getUint8(4 + 8 * c); scale = h.getUint8(5 + 8 * c); get = (a, n) => { const u = new Uint8Array(n); S.disk.h.read(u, { at: off + a }); S.stepRead += n; return u; }; }
    if (kind === 3) { const L = new Uint32Array(get(4 * 1024 * b, 4 * m).slice().buffer); let tot = 0; const st = new Uint32Array(m); for (let i = 0; i < m; i++) { st[i] = tot; if (L[i] !== 0xffffffff) tot += L[i]; } const tx = get(4 * pc.rows + at, tot).slice(); return q => L[q] === 0xffffffff ? null : f4text(tx.subarray(st[q], st[q] + L[q])); }
    if (kind === 2) { const D = new Float64Array(get(8 * 1024 * b, 8 * m).slice().buffer); return q => D[q] === D[q] ? D[q] : null; }
    if (pc.p1) return q => cell(o + at, m, q, scale);
    const p = grab('cell', 8 * 1024 + 64), w = get(at, 16); const size = 16 + Math.ceil(m * w[8] / 32) * 4; const u = get(at, size), keep = u.slice(); return q => { new Uint8Array(ex.memory.buffer, p, size).set(keep); return cell(p, m, q, scale); };
  }
  function cell(p, m, q, scale) { const ex = S.ex; if (!ex.qCell(p, m, q)) return null; const n = Number(new BigInt64Array(ex.memory.buffer, ex.qRangePtr(), 1)[0]); return scale ? n / 10 ** scale : n; }
})();
