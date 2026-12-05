// LFCP Workbench rebuild: Save of a filtered or sorted view (rb-pack). No shared memory, the same path in every browser.
// Owners gather their own rows of every 16,384-row output batch into a small piece (values plus positions in the batch) and
// hand it straight to that batch's packer owner (batch b -> owner b mod N) over direct owner-to-owner ports; the packer
// fills in the batch and runs packBlock; the coordinator only stitches the packed batches in order.
// Prototype (4-core cloud, Save step alone, cells checked): taxi 200,293 rows Chromium 178-226 ms, Firefox 135-165, WebKitGTK 160-206;
// e-commerce 129,330 rows 118-138 / 91-99 / 100-151. Owners must be warm: run RbSave.warm at idle after parsing (cold: 320-370 ms).
'use strict';
const RbSave = (() => {
  const BATCH = 16384;
  // ---- column access (shard column -> value kind) ----
  const kindOf = (col) => ArrayBuffer.isView(col) ? 'n' : col && col.values ? 'd' : col && col.codes ? 'c' : 't';
  // ---- owner side ----
  let me = -1, N = 0, ports = [], parts = new Map(), packing = Promise.resolve(), job = null;
  function ownerPorts(m, onDone) { me = m.me; N = m.n; ports = m.ports; ports.forEach((p) => { if (p) p.onmessage = (e) => onPiece(e.data); }); }
  // one owner's piece of batch b: a..z index the owner's plan (sh = shard id, row = row in shard), P = positions in the batch
  // per column, the owner's shard arrays indexed by shard id, built once per Save: the loops below then never look a shard up per row
  function colArrays(shards, nc) { const ids = [...shards.keys()], CA = [];
    for (let c = 0; c < nc; c++) { const first = ids.length ? shards.get(ids[0]).cols[c] : null, k = kindOf(first);
      if (k === 'n' || k === 'd') { const A = []; for (const id of ids) { const x = shards.get(id).cols[c]; A[id] = k === 'd' ? x.values : x; } CA.push({ k: 'n', A }); }
      else { const TB = [], TS = [], TE = []; for (const id of ids) { let x = shards.get(id).cols[c]; if (x.codes) { const d = x.dict, n = x.codes.length, st = new Int32Array(n), en = new Int32Array(n); for (let r = 0; r < n; r++) { const v = x.codes[r]; st[r] = d.off[v]; en[r] = d.off[v + 1]; } x = { bytes: d.bytes, start: st, end: en }; } TB[id] = x.bytes; TS[id] = x.start; TE[id] = x.end; } CA.push({ k: 't', TB, TS, TE }); } }
    return CA; }
  // number columns go through their own small functions that only ever see Float64Arrays, so the engines keep them on the fast path
  function gF64(A, sh, row, a, z) { const v = new Float64Array(z - a); for (let i = a, j = 0; i < z; i++, j++) v[j] = A[sh[i]][row[i]]; return v; }
  function sF64(v, q, P) { for (let j = 0; j < P.length; j++) v[P[j]] = q[j]; }
  function gText(C, sh, row, a, z) { const n = z - a, { TB, TS, TE } = C; let cap = 0; for (let i = a; i < z; i++) { const s = sh[i], r = row[i]; cap += TE[s][r] - TS[s][r]; }
    const bytes = new Uint8Array(cap), len = new Int32Array(n); let o = 0;
    for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], r = row[i], B = TB[s], st = TS[s][r], l = TE[s][r] - st; if (l < 32) { for (let y = 0; y < l; y++) bytes[o + y] = B[st + y]; } else bytes.set(B.subarray(st, st + l), o); o += l; len[j] = l; }
    return { bytes, len }; }
  // one owner's piece of batch b: a..z index the owner's plan (sh = shard id, row = row in shard), P = positions in the batch
  function gatherPart(b, a, z, P, sh, row, CA) { const cols = [], tr = [P.buffer];
    for (const C of CA) { if (C.k === 't') { const t = gText(C, sh, row, a, z); cols.push(t); tr.push(t.bytes.buffer, t.len.buffer); } else { const v = gF64(C.A, sh, row, a, z); cols.push(v); tr.push(v.buffer); } }
    return { piece: { sid: job ? job.sid : 0, b, P, cols }, tr };
  }
  function assemble(L, names, kinds, ts) { let n = 0; for (const p of L) n += p.P.length; const o = {};
    for (let c = 0; c < names.length; c++) { const k = kinds[c];
      if (k === 't' || k === 'c') { const len = new Int32Array(n); let cap = 0; for (const p of L) { const q = p.cols[c]; for (let j = 0; j < p.P.length; j++) len[p.P[j]] = q.len[j]; cap += q.bytes.length; }
        const start = new Int32Array(n), end = new Int32Array(n); let s = 0; for (let i = 0; i < n; i++) { start[i] = s; s += len[i]; end[i] = s; }
        const bytes = new Uint8Array(cap); for (const p of L) { const q = p.cols[c], QB = q.bytes; let x = 0; for (let j = 0; j < p.P.length; j++) { const l = q.len[j], d = start[p.P[j]]; if (l < 32) { for (let y = 0; y < l; y++) bytes[d + y] = QB[x + y]; } else bytes.set(QB.subarray(x, x + l), d); x += l; } }
        o[names[c]] = { bytes, start, end }; }
      else { const v = new Float64Array(n); for (const p of L) sF64(v, p.cols[c], p.P); o[names[c]] = k === 'd' ? Object.assign({}, ts[c], { values: v }) : v; } }
    return o;
  }
  // {t:'saveView', sid, nb, plan:{pb,pos,sh,row}, names, kinds, ts, opts} on an owner: gather, send pieces, pack own batches
  function ownerSave(m, shards, post) { job = { sid: m.sid, names: m.names, kinds: m.kinds, ts: m.ts, opts: m.opts, post, nb: m.nb }; parts = new Map();
    const { pb, pos, sh, row } = m.plan, nc = m.names.length, CA = colArrays(shards, nc);
    for (let b = 0; b < m.nb; b++) { const a = pb[b], z = pb[b + 1]; const { piece, tr } = gatherPart(b, a, z, pos.subarray(a, z).slice(), sh, row, CA); const dst = b % N; if (dst === me) onPiece(piece); else ports[dst].postMessage(piece, tr); }
    for (const p of early.splice(0)) if (p.sid === job.sid) onPiece(p);
    let mine = 0; for (let b = me; b < m.nb; b += N) mine++; job.mine = mine; job.sent = 0;
    return new Promise((res) => { job.done = res; if (!mine) res(); });   // resolves once this owner's own batches are packed and sent
  }
  const early = [];
  function onPiece(p) { if (!job || p.sid !== job.sid) { early.push(p); return; } let L = parts.get(p.b); if (!L) parts.set(p.b, L = []); L.push(p);
    if (L.length === N) { parts.delete(p.b); const j = job; packing = packing.then(async () => { const o = assemble(L, j.names, j.kinds, j.ts); const r = await LfcPack.packBlock(o, j.opts); j.post({ t: 'svPacked', sid: j.sid, b: p.b, r }, [r.buffer]); if (++j.sent === j.mine && j.done) j.done(); }); } }
  // idle warm-up after parsing: gather, assemble and pack real batches of this owner's own rows (makes Save's code hot; ~3 batches)
  async function warm(shards, names, opts, k = 3) { const ids = [...shards.keys()]; if (!ids.length) return; const nc = names.length;
    for (let r = 0; r < k; r++) { const s = ids[r % ids.length], sh0 = shards.get(s), n = Math.min(sh0.n, BATCH), shv = new Int32Array(n).fill(s), row = new Int32Array(n), P = new Int32Array(n);
      for (let i = 0; i < n; i++) { row[i] = (i * 7919) % sh0.n; P[i] = i; }
      const kinds = sh0.cols.map(kindOf), ts = sh0.cols.map((x) => (x && x.values ? { kind: 'ts', unit: x.unit, fmt: x.fmt } : null));
      const sv = job; job = null; const { piece } = gatherPart(0, 0, n, P, shv, row, colArrays(shards, nc)); job = sv; await LfcPack.packBlock(assemble([piece], names, kinds, ts), opts); } }
  // ---- coordinator side ----
  // order: { O: owner per output row, S: shard id, R: row in shard } (the view's rows in output order); n rows
  // returns the packed batches in order through onBlock(b, r); resolves when all are in
  // batches: about 16,384 rows, their count a multiple of the owners so each owner packs the same number (taxi Save -5 to -9% in all 3 browsers)
  function plans(order, n, N) { const nb = N * Math.ceil(n / (N * BATCH)), B = Math.ceil(n / nb), cnt = Array.from({ length: N }, () => new Int32Array(nb));
    for (let j = 0; j < n; j++) cnt[order.O[j]][(j / B) | 0]++;
    const P = cnt.map((c) => { const pb = new Int32Array(nb + 1); for (let b = 0; b < nb; b++) pb[b + 1] = pb[b] + c[b]; const m = pb[nb]; return { pb, at: pb.slice(0, nb), pos: new Int32Array(m), sh: new Int32Array(m), row: new Int32Array(m) }; });
    for (let j = 0; j < n; j++) { const p = P[order.O[j]], b = (j / B) | 0, i = p.at[b]++; p.pos[i] = j - b * B; p.sh[i] = order.S[j]; p.row[i] = order.R[j]; }
    return { nb, P };
  }
  // owners: Worker[]; ports must already be wired (wirePorts); colInfo: { names, kinds, ts } from the shard plan
  function saveView(owners, order, n, colInfo, opts, onBlock) { const sid = Math.random(), { nb, P } = plans(order, n, owners.length); let left = nb;
    return new Promise((res, rej) => { if (!nb) return res(0);
      owners.forEach((w, o) => { const prev = w.onmessage; w.onmessage = (e) => { const d = e.data; if (d && d.t === 'svPacked' && d.sid === sid) { onBlock(d.b, d.r); if (--left === 0) { owners.forEach((x) => { x.onmessage = x.__prevOn; }); res(nb); } } else if (d && d.t === 'svError') rej(new Error(d.message)); else if (prev) prev(e); }; w.__prevOn = prev;
        const p = P[o]; w.postMessage({ t: 'saveView', sid, nb, plan: { pb: p.pb, pos: p.pos, sh: p.sh, row: p.row }, names: colInfo.names, kinds: colInfo.kinds, ts: colInfo.ts, opts }, [p.pb.buffer, p.pos.buffer, p.sh.buffer, p.row.buffer]); }); });
  }
  // direct owner-to-owner ports, once after the owners start
  function wirePorts(owners) { const N = owners.length, pt = Array.from({ length: N }, () => new Array(N).fill(null));
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) { const ch = new MessageChannel(); pt[a][b] = ch.port1; pt[b][a] = ch.port2; }
    owners.forEach((w, k) => w.postMessage({ t: 'svPorts', me: k, n: N, ports: pt[k] }, pt[k].filter(Boolean))); }
  return { BATCH, kindOf, ownerPorts, ownerSave, warm, saveView, wirePorts, plans, gatherPart, assemble };
})();
if (typeof self !== 'undefined') self.RbSave = RbSave;
