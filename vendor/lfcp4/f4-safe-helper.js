// LFCP format 4: keep an import safe in browser storage, helper side. Copyright (c) 2026 LFC Foundry. MIT License.
// Each helper has two files per table: pages (packed pieces, as they are in memory) and an index of checksummed records.
// A piece counts once its pages are flushed and then its index record is written and flushed. Record: u32 length, u32 kind, u32 checksum, bytes.
// Kinds: 1 table facts, 2 piece read during the import, 3 finished, 4 piece written after the import.
const JT = [...Array(4)].map(() => new Uint32Array(256));
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; JT[0][n] = c >>> 0; }
for (let n = 0; n < 256; n++) for (let k = 1; k < 4; k++) JT[k][n] = (JT[k - 1][n] >>> 8) ^ JT[0][JT[k - 1][n] & 255];
function jcrc(u, c) { const [A, B, C, D] = JT; c = ~c; let i = 0; const n = u.length; for (; i + 4 <= n; i += 4) { c ^= u[i] | u[i + 1] << 8 | u[i + 2] << 16 | u[i + 3] << 24; c = D[c & 255] ^ C[c >>> 8 & 255] ^ B[c >>> 16 & 255] ^ A[c >>> 24]; } for (; i < n; i++) c = A[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
const JTE = new TextEncoder(), JTD = new TextDecoder('utf-8', { ignoreBOM: true });
let JS = { P: null, X: null, xa: 0, seq: 0, lost: null };
function jrec(kind, j, bin, wait) {                   // json plus raw bytes, one write; wait = the caller flushes after a few of these
  if (JS.lost) return; const a = JTE.encode(JSON.stringify(j, (k, v) => ArrayBuffer.isView(v) ? Array.from(v) : v)), b = bin || new Uint8Array(0), u = new Uint8Array(16 + a.length + b.length), dv = new DataView(u.buffer);
  dv.setUint32(0, 4 + a.length + b.length, true); dv.setUint32(4, kind, true); dv.setUint32(12, a.length, true); u.set(a, 16); u.set(b, 16 + a.length); dv.setUint32(8, jcrc(u.subarray(12), (Math.imul(++JS.seq, 0x9e3779b1) ^ kind) >>> 0), true);
  try { if (JS.X.write(u, { at: JS.xa }) !== u.length) throw new Error('short write'); JS.xa += u.length; if (!wait) JS.X.flush(); } catch (e) { JS.lost = String(e && e.name || e); try { JS.X.truncate(JS.xa); } catch (_) {} }
}
function jclose() { for (const k of ['P', 'X']) if (JS[k]) { try { JS[k].close(); } catch (_) {} JS[k] = null; } if (S.diskH) { try { S.diskH.close(); } catch (_) {} S.diskH = null; } }
async function jopen(key, hid, fresh) {
  jclose(); const d = await navigator.storage.getDirectory(), f = async x => (await d.getFileHandle('f4-imp-' + key + '-' + hid + x, { create: true })).createSyncAccessHandle();
  JS.P = await f('.pages'); JS.X = await f('.index'); JS.lost = null; if (fresh) { JS.X.truncate(0); JS.X.flush(); JS.P.truncate(0); JS.xa = 0; JS.seq = 0; } S.diskH = JS.P;
}
// words of column c from number n0 on, as text (same cleaning as S.finish)
function jwords(c, n0, n) {
  const ex = S.ex, mk = ex.getBrk(), p = ex.alloc(ex.wordBytes(c) + 8); ex.words(c, p); const m = new Uint8Array(ex.memory.buffer), L = new Uint32Array(ex.memory.buffer, p, n), out = [], raw = []; let q = p + 4 * n;
  for (let i = 0; i < n; i++) { if (i >= n0) { const u = m.subarray(q, q + L[i]); let w = F4TD.decode(u); const bd = f4bad(u, w); if (bd) w = F4T1.decode(u); const qt = w.charCodeAt(0) === 34; if (qt) w = w.slice(1, -1).replace(/""/g, '"');
      if (bd) { const b = []; if (qt) for (let k = 1; k < u.length - 1; k++) { b.push(u[k]); if (u[k] === 34 && u[k + 1] === 34) k++; } else b.push(...u); raw.push([i, b]); } out.push(w); } q += L[i]; }
  ex.setBrk(mk); return [out, raw];
}
// the browser makes the pages permanent, then the notes of those pieces are written: about once a second, not once per piece
function jsync() {
  const Q = JS.wait || []; JS.wait = []; JS.last = performance.now(); if (JS.lost || !Q.length) return;
  try { JS.P.flush(); } catch (e) { JS.lost = String(e && e.name || e); return; } Q.forEach(([j, bin], i) => jrec(2, j, bin, i < Q.length - 1)); if (!JS.lost) JS.kept += Q.length;
}
// right after a piece was read and packed: its pages are already written, now note the piece
function jpiece(r) { const t0 = performance.now(); jpiece1(r); r.kept = JS.kept; if (S.jr) S.jr.t1 = (S.jr.t1 || 0) + performance.now() - t0; }
function jpiece1(r) {
  const J = S.jr; if (!J || JS.lost) return; const pc = r.overrun ? null : S.pieces.find(p => p && p.start === r.start && p.rows === r.rows && p.end === r.end); if (!pc) return;
  const D = S.disk, off = pc.dk ? [pc.dk.off, pc.wd] : pc.jk; if (D.full || !off) { JS.lost = 'STORAGE_FULL ' + D.full; return; }
  const nw = new Uint32Array(S.ex.memory.buffer, S.ex.nw(), S.NC).slice(), words = {}, raw = {}; for (const c of S.wordCols) if (nw[c] > (J.seen[c] || 0)) { const w = jwords(c, J.seen[c] || 0, nw[c]); words[c] = w[0]; if (w[1].length) raw[c] = w[1]; J.seen[c] = nw[c]; }
  r.fr = Array.from(new Uint32Array(S.ex.memory.buffer, S.ex.fracs(), S.NC));   // how dates were written, known up to this piece
  const hdr = pc.dk ? pc.dk.hdr : new Uint8Array(S.ex.memory.buffer, pc.p1, 4 + 8 * S.NC).slice(), bx = new Uint8Array(pc.bx.buffer, pc.bx.byteOffset, pc.bx.byteLength), bin = new Uint8Array(hdr.length + bx.length); bin.set(hdr); bin.set(bx, hdr.length); pc.jk = null;
  JS.wait.push([{ idx: pc.idx, ty: pc.ty, off: off[0], wd: off[1], L: pc.L1, hl: hdr.length, end: D.at, gen: J.gen, words, raw, r: Object.assign({}, r, { tm: null }) }, bin]);
  if (performance.now() - JS.last >= JS.every) jsync();
}
async function SAFE(m) {
  if (m.t === 'jstart') {                             // a new import that keeps every piece as it goes
    await jopen(m.key, m.hid, true); S.start(m.ty); S.inplace = !!m.inplace; S.mapOf = null; S.disk = { h: JS.P, budget: m.budget * 1048576, used: 0, at: 0, spilled: 0, bytes: 0, full: false, cap: (m.cap || 0) * 1048576 }; S.jr = { gen: 0, seen: {} }; JS.wait = []; JS.kept = 0; JS.every = m.every; JS.last = performance.now();
    jrec(1, m.meta); postMessage({ ok: 1, lost: JS.lost }); return;
  }
  if (m.t === 'jload') {                              // pick up what a stopped import (or a finished table) left behind
    let u, n; if (m.peek) { const d = await navigator.storage.getDirectory(); u = new Uint8Array(await (await (await d.getFileHandle('f4-imp-' + m.key + '-' + m.hid + '.index')).getFile()).arrayBuffer()); n = u.length; } else { await jopen(m.key, m.hid, false); n = JS.X.getSize(); u = new Uint8Array(n); JS.X.read(u, { at: 0 }); } const dv = new DataView(u.buffer); let o = 0, meta = null, done = null, at = 0, gen = 0, sq = 0; const ps = new Map(), olds = [];
    while (o + 16 <= n) { const L = dv.getUint32(o, true), kind = dv.getUint32(o + 4, true); if (o + 12 + L > n || jcrc(u.subarray(o + 12, o + 12 + L), (Math.imul(sq + 1, 0x9e3779b1) ^ kind) >>> 0) !== dv.getUint32(o + 8, true)) break; sq++;
      const jl = dv.getUint32(o + 12, true), j = JSON.parse(JTD.decode(u.subarray(o + 16, o + 16 + jl))), bin = u.subarray(o + 16 + jl, o + 12 + L); o += 12 + L;
      if (kind === 1) meta = j; else if (kind === 3) done = j; else { ps.set(j.idx, [kind, j, bin]); at = Math.max(at, j.end); if (kind === 2) { gen = Math.max(gen, j.gen + 1); const w = olds[j.gen] = olds[j.gen] || { words: {}, raw: {} }; for (const c in j.words) { const t = w.words[c] = w.words[c] || []; for (const x of j.words[c]) t.push(x); } for (const c in j.raw || {}) { const t = w.raw[c] = w.raw[c] || []; for (const x of j.raw[c]) t.push(x); } } } }
    if (m.peek) { postMessage({ meta, done: done && { rows: done.rows }, pieces: ps.size }); return; } JS.xa = o; JS.seq = sq; if (o < n) { JS.X.truncate(o); JS.X.flush(); }
    S.start(meta.g.ty); S.inplace = true; S.mapOf = null; S.jr = null; const pieces = [], ex = S.ex, rd = (len, a) => { const p = ex.alloc(len + 8); if (JS.P.read(new Uint8Array(ex.memory.buffer, p, len), { at: a }) !== len) throw new Error('page file too short'); return p; };
    if (JS.P.getSize() < at) throw new Error('page file too short'); let post = false; S.disk = { h: JS.P, budget: 0, used: 0, at, spilled: ps.size, bytes: at, full: false, cap: 0 };
    for (const [idx, [kind, j, bin]] of ps) {
      const nb = Math.ceil(j.r.rows / 1024) || 1, b = bin.slice(j.hl), pc = { idx, ty: j.ty, wid: j.r.wid, bd: j.r.bd, rows: j.r.rows, start: j.r.start, end: j.r.end, L1: j.L, w: {}, bx: new Uint32Array(b.buffer, 0, nb * S.NC) };
      if (kind === 2) { pc.dk = { off: j.off, hdr: bin.slice(0, j.hl) }; pc.wd = j.wd || {}; pc.p1 = 0; pc.gen = j.gen; } else { post = true; pc.p1 = rd(j.L, j.off); if (j.LW) { pc.pW = rd(j.LW, j.offW); pc.LW = j.LW; } pc.wi = j.wi; }
      S.pieces[idx] = pc; pieces.push([idx, j.r]);
    }
    if (post) S.disk = null; else { S.jr = { gen, seen: {} }; JS.wait = []; JS.kept = ps.size; JS.every = m.every === undefined ? 1000 : m.every; JS.last = performance.now(); } postMessage({ meta, done, pieces, olds: Array.from(olds, w => w || { words: {}, raw: {} }) }); return;
  }
  if (m.t === 'jmaps') { S.mapOf = (pc, maps, c) => pc.gen === undefined || !m.maps[pc.gen] ? maps && maps[c] : m.maps[pc.gen][c]; postMessage({ ok: 1 }); return; }   // pieces from before the stop have their own word numbers
  if (m.t === 'jdone') { const tm = S.jr && [S.jr.t1, S.jr.wt]; if (m.close) S.jr = null; if (m.sync) jsync(); if (m.j) jrec(3, m.j); postMessage({ lost: JS.lost, tm }); return; }
  // after a small import: this helper only hands out copies of its packed pieces, 256 KB per message; another worker (f4-safe-writer.js) does the slow storage work
  if (m.t === 'jnew') { if (S.disk) { if (S.disk.spilled) throw new Error('jnew is for tables held in memory'); S.disk = null; } if (JS.P || JS.X) jclose(); postMessage({ idx: S.pieces.filter(Boolean).map(p => p.idx) }); return; }
  if (m.t === 'jput') {
    const pc = S.pieces[m.idx], LW = pc.pW ? pc.LW : 0, all = pc.L1 + LW, o = m.o || 0, second = o >= pc.L1, n = Math.min(262144, (second ? all : pc.L1) - o), u = new Uint8Array(S.ex.memory.buffer, second ? pc.pW + o - pc.L1 : pc.p1 + o, n).slice(), more = o + n < all && o + n;
    const rec = more ? undefined : [{ idx: pc.idx, ty: pc.ty, L: pc.L1, LW, wi: pc.wi, hl: 0, r: { rows: pc.rows, start: pc.start, end: pc.end } }, new Uint8Array(pc.bx.buffer, pc.bx.byteOffset, pc.bx.byteLength).slice()]; postMessage({ u, more, rec }, [u.buffer]); return;
  }
  if (m.t === 'jclose') { jclose(); S.disk = null; S.jr = null; postMessage({ ok: 1 }); return; }
}
