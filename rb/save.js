/* Label columns handed to packBlock carry only the labels their rows use. A helper's label table covers its whole shard, and lfc-pack writes every label it is given, so each
   block of a filtered or batched Save repeated the whole list (lfc-pack also copies a call's whole list into every block it cuts the call into) (e-commerce Save: 1.07 MB vs live 0.96 MB, InvoiceNo and InvoiceDate 12,808 labels in a 2,034-row block). #allabels: old way. */
(function () { if (typeof LfcPack === 'undefined' || !LfcPack.packBlock || /allabels/.test(self.location.hash)) return; const pb = LfcPack.packBlock;
  const fit = (v) => { const L = v.labels, ids = v.ids, K = L.start.length, n = ids.length; if (K <= 256 || K <= n >> 4) return v; if (K > n >> 3 && !/fitdict/.test(self.location.hash)) { const st = new Int32Array(n), en = new Int32Array(n), S = L.start, E = L.end; for (let j = 0; j < n; j++) { const t = ids[j]; st[j] = S[t]; en[j] = E[t]; } return { bytes: L.bytes, start: st, end: en }; }   /* nearly one label per row group (invoice numbers, times): plain text, as live stores them; lfc-pack would copy the whole label list into each block it cuts */ const re = new Int32Array(K).fill(-1); let u = 0;
    for (let j = 0; j < n; j++) { const t = ids[j]; if (re[t] < 0) re[t] = u++; } if (u === K) return v;
    const st = new Int32Array(u), en = new Int32Array(u); for (let t = 0; t < K; t++) { const g = re[t]; if (g >= 0) { st[g] = L.start[t]; en[g] = L.end[t]; } }
    const o = u <= 256 ? new Uint8Array(n) : u <= 65536 ? new Uint16Array(n) : new Uint32Array(n); for (let j = 0; j < n; j++) o[j] = re[ids[j]];
    return Object.assign({}, v, { labels: { bytes: L.bytes, start: st, end: en }, ids: o }); };
  LfcPack.packBlock = function (cols, opts) { let out = cols; for (const k in cols) { const v = cols[k]; if (v && v.kind === 'dict' && v.labels && v.labels.start && v.ids) { const f = fit(v); if (f !== v) { if (out === cols) { out = Object.create(null); for (const k2 in cols) out[k2] = cols[k2]; } out[k] = f; } } } return pb.call(this, out, opts); };
})();
// LFCP Workbench rebuild: Save of a filtered or sorted view (rb-pack). No shared memory, the same path in every browser.
// Owners gather their own rows of every 16,384-row output batch into a small piece (values plus positions in the batch) and
// hand it straight to that batch's packer owner (batch b -> owner b mod N) over direct owner-to-owner ports; the packer
// fills in the batch and runs packBlock; the coordinator only stitches the packed batches in order.
// Prototype (4-core cloud, Save step alone, cells checked): taxi 200,293 rows Chromium 178-226 ms, Firefox 135-165, WebKitGTK 160-206;
// e-commerce 129,330 rows 118-138 / 91-99 / 100-151. Owners must be warm: run RbSave.warm at idle after parsing (cold: 320-370 ms).
'use strict';
const RbSave = (() => {
  const BATCH = 131072, TD = new TextDecoder('latin1'); const NORAW = /noraw/.test((self.location && self.location.hash) || ''), NOSEEN = /noseen/.test((self.location && self.location.hash) || ''); const NOCREF = /nocref/.test((self.location && self.location.hash) || ''); const NOROUND = /noround/.test((self.location && self.location.hash) || ''); const NOWIN = /nowin/.test((self.location && self.location.hash) || '');
  // ---- column access (shard column -> value kind) ----
  const kindOf = (col) => ArrayBuffer.isView(col) ? 'n' : col && col.values ? 'd' : col && col.codes ? 'c' : 't';
  // ---- owner side ----
  let me = -1, N = 0, ports = [], parts = new Map(), packing = Promise.resolve(), job = null;
  function ownerPorts(m, onDone) { me = m.me; N = m.n; ports = m.ports; ports.forEach((p) => { if (p) p.onmessage = (e) => onPiece(e.data); }); if (m.dports) { dports = m.dports; dports.forEach((p) => { p.onmessage = (e) => onPiece(e.data); }); } }
  let dports = null;
  // dedicated packer worker (#dpack): small heap, so WebKitGTK collects Save's per-batch garbage; the owners only gather
  function packerJob(m, post) { job = { np: m.np, GS: (performance.timeOrigin + performance.now()), sid: m.sid, names: m.names, kinds: m.kinds, ts: m.ts, opts: m.opts, post, nb: m.nb, mine: Infinity, sent: 0 }; parts = new Map(); packing = Promise.resolve(LfcPack.init()); for (const p of early.splice(0)) if (p.sid === job.sid) onPiece(p); }
  // one owner's piece of batch b: a..z index the owner's plan (sh = shard id, row = row in shard), P = positions in the batch
  // per column, the owner's shard arrays indexed by shard id, built once per Save: the loops below then never look a shard up per row
  // A non-ISO date layout as lfc-pack layout tokens (a ts holder with fmt 'M/D/YYYY H:MM' writes the same text from the values), or null when it is not one of these.
  // Save then moves 8-byte numbers instead of building a label table of formatted dates (e-commerce InvoiceDate). #nolay: old way.
  function layoutOf(f) { const t = f & 15; if (t === 1 || t === 2) return null; let o = ((f >> 4) & 1 ? 'MM' : 'M') + '/' + ((f >> 5) & 1 ? 'DD' : 'D') + '/YYYY'; if ((f >> 6) & 1) { o += ' ' + ((f >> 7) & 1 ? 'HH' : 'H') + ':MM'; if ((f >> 8) & 1) o += ':SS'; } return o; }
  const GSTEP = +((/gstep=(\d+)/.exec(self.location.hash) || [])[1] ?? 2);
  function colArrays(shards, nc, raw) { const ids = [...shards.keys()], CA = [];
    for (let c = 0; c < nc; c++) {
      if (raw && ids.length && isNumText(ids, raw, c)) { CA.push(exactText(ids, raw, c)); continue; }
      if (raw && ids.length && !NORAW && !NOCREF && self.__coldRef) { const e = coldEntry(shards, ids, raw, c); if (e) { CA.push(e); continue; } }
      // straight from the parsed shard when it can: whole numbers stay Int32 (no Float64 copy; lfc-pack packs Int32 faster), dictionary columns stay codes (the packer gets the labels, no rebuilt dictionary)
      if (raw && ids.length && !NORAW) { const R = ids.map((id) => raw(id)), pk = (x) => x.plan && x.plan[c] && x.plan[c].kind;
        const noNull = (nb) => { if (!nb) return true; for (let i = 0; i < nb.length; i++) if (nb[i]) return false; return true; };
        if (R.every((x) => pk(x) === 'whole' && noNull(x.cols[c].nullBits))) { const A = []; ids.forEach((id, i) => { A[id] = R[i].cols[c].v; }); CA.push({ k: 'i', A }); continue; }
        // columns the query view turns into text by formatting every row of the shard (dates in a non-ISO layout, ...): format only the rows this Save keeps (e-commerce InvoiceDate: colArrays 100-140 ms -> 0)
        if (R.every((x) => { const k = pk(x); return k === 'date'; }) && ids.every((id) => { const q = shards.get(id); return q.kind && q.kind[c] === 'text'; })) { const S = []; ids.forEach((id, i) => { S[id] = R[i]; }); const lay = layoutOf(R[0].plan[c].fmt); if (lay && R.every((x) => (x.plan[c].fmt | 0) === (R[0].plan[c].fmt | 0)) && !/nolay/.test(self.location.hash)) { const A = []; ids.forEach((id, i) => { A[id] = R[i].cols[c]; }); CA.push({ k: 'L', A, lay }); continue; } CA.push({ k: 'x', S, c }); continue; }
        if (R.every((x) => pk(x) === 'dict')) { const CD = [], DB = [], DO = []; ids.forEach((id, i) => { const x = R[i].cols[c]; CD[id] = x.codes; DB[id] = x.dict.bytes; DO[id] = x.dict.off; }); CA.push({ k: 'c', CD, DB, DO, nd: Math.max(...ids.map((id) => DO[id].length)) }); continue; } }
      const first = ids.length ? shards.get(ids[0]).cols[c] : null, k = kindOf(first);
      if (k === 'n' || k === 'd') { const A = []; for (const id of ids) { const x = shards.get(id).cols[c]; A[id] = k === 'd' ? x.values : x; } CA.push({ k: 'n', A }); }
      else { const TB = [], TS = [], TE = []; for (const id of ids) { let x = shards.get(id).cols[c]; if (x.codes) { const d = x.dict, n = x.codes.length, st = new Int32Array(n), en = new Int32Array(n); for (let r = 0; r < n; r++) { const v = x.codes[r]; st[r] = d.off[v]; en[r] = d.off[v + 1]; } x = { bytes: d.bytes, start: st, end: en }; } TB[id] = x.bytes; TS[id] = x.start; TE[id] = x.end; } CA.push({ k: 't', TB, TS, TE }); } }
    return CA; }
  /* (Dec 23) a numText column is exact text that only LOOKS like numbers (whole numbers too long for Float64, 12.50 next to 12.5): the query view reads it as numbers
     for filters and sorts, but a Save writes the cells as they are. Saving those numbers rounded long whole numbers (90000000000000042 became ...050) */
  function isNumText(ids, raw, c) { for (const id of ids) { const p = raw(id).plan; if (p && p[c] && p[c].numText) return true; } return false; }
  function exactText(ids, raw, c) { const TB = [], TS = [], TE = [];
    for (const id of ids) { const sh = raw(id), p = sh.plan[c];
      if (p.kind === 'text') { const x = sh.cols[c]; TB[id] = x.bytes; TS[id] = x.off.subarray(0, sh.n); TE[id] = x.off.subarray(1, sh.n + 1); continue; }
      const enc = new TextEncoder(), t = [], st = new Int32Array(sh.n), en = new Int32Array(sh.n); let L = 0; for (let r = 0; r < sh.n; r++) { const s = self.RbParse.cellText(sh, sh.plan, c, r); t.push(s); st[r] = L; L += s.length; en[r] = L; }   /* a range that kept the column as numbers */
      TB[id] = enc.encode(t.join('')); TS[id] = st; TE[id] = en; }
    return { k: 't', TB, TS, TE }; }
  // a column some shard of which is cold (owner.js keeps it compact): read the compact form in place, never unpack whole columns (memory grows with the batch, not the table)
  function coldEntry(shards, ids, raw, c) { const Z = ids.map((id) => self.__coldRef(id, c, true)), KF = Z.some((z) => z && z.kept); if (!Z.some(Boolean)) return null;
    const R = ids.map((id) => raw(id)), pk = R.map((x, i) => (x.plan && x.plan[c] && x.plan[c].kind) || (c >= x.plan.length && x.kind[c] === 'num' ? 'number' : undefined)), hotCol = (i) => R[i].cols[c];
    if (pk.every((k) => k === 'dict')) { const CD = [], CB = [], DB = [], DO = []; ids.forEach((id, i) => { const z = Z[i], d = z ? z.keep.dict : hotCol(i).dict; CD[id] = z ? z.u : hotCol(i).codes; CB[id] = z ? z.b : 0; DB[id] = d.bytes; DO[id] = d.off; }); return { k: 'c', CD, CB, DB, DO, nd: Math.max(...ids.map((id) => DO[id].length)), kf: KF }; }
    if (!ids.every((id) => { const q = shards.get(id); return q && q.kind && (q.kind[c] === 'num' || q.kind[c] === 'ts'); })) return null;
    if (!pk.every((k) => k === 'number' || k === 'date' || k === 'whole')) return null;
    const U = [], B = [], S = [], NB = []; let ints = pk.every((k) => k === 'whole');
    ids.forEach((id, i) => { const z = Z[i]; if (z) { U[id] = z.u; B[id] = z.b; S[id] = z.S; NB[id] = z.nb; } else { const x = hotCol(i); if (pk[i] === 'whole') { U[id] = x.v; B[id] = 0; S[id] = 1; NB[id] = x.nullBits || null; } else { U[id] = ArrayBuffer.isView(x) ? x : x.values; B[id] = 0; S[id] = 0; NB[id] = null; } }
      if (NB[id]) { const nb = NB[id]; for (let t = 0; t < nb.length; t++) if (nb[t]) { ints = false; break; } } });
    return ints ? { k: 'ib', U, B, kf: KF } : { k: 'nz', U, B, S, NB, kf: KF }; }
  // Buffer reuse during a Save: the packer hands each piece's buffers back to the owner that gathered it, and keeps its own batch arrays for the next batch.
  // WebKitGTK did not collect Save's per-batch arrays while Save ran (30x taxi: +3.2 GB in 5 s); reused buffers keep Save's memory flat. #nopool turns it off.
  const NOPOOL = /nopool/.test((self.location && self.location.hash) || ''), POOL = [];
  function NA(T, n) { if (NOPOOL) return new T(n); const need = n * T.BYTES_PER_ELEMENT; for (let i = POOL.length - 1; i >= 0; i--) { const b = POOL[i]; if (b.byteLength >= need && b.byteLength <= need * 2 + 65536) { POOL[i] = POOL[POOL.length - 1]; POOL.pop(); new Uint8Array(b, 0, need).fill(0); return new T(b, 0, n); } } return new T(n); }
  function recycle(b) { if (NOPOOL || !b || !b.byteLength || b.byteLength < 4096) return; if (POOL.length >= 96) POOL.shift(); POOL.push(b); }
  function bufsOf(x, out) { if (!x) return out; if (ArrayBuffer.isView(x)) { out.push(x.buffer); return out; } if (typeof x === 'object') for (const k in x) { const v = x[k]; if (ArrayBuffer.isView(v)) out.push(v.buffer); else if (v && typeof v === 'object' && !Array.isArray(v)) bufsOf(v, out); } return out; }
  /* Save's row loops in WebAssembly (rb/savew.c; build line there): dictionary pieces (owner side) and the batch label join (packer side).
     Plain JS ran them uncompiled on a page's first Save (e-commerce put-together 35-58 ms first vs 10-19 ms third in Chromium 156); WebAssembly is compiled at load.
     Same output as the JS loops, byte for byte. #nowsave: the JS loops. A column too big for the module's memory (over WMAX bytes) keeps the JS loop. */
  const SW64 = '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BSAEQQRqIgRHDQALCyADRQ0AIAIgBGohASAAIARBAnRqIQYDQCABIAYoAgA6AAAgBkEEaiEGIAFBAWohASADQX9qIgMNAAsLC8gBAQR/AkAgAUUNACABQQNxIQNBACEEAkAgAUEESQ0AIAFBfHEhBUEAIQQgAiEBIAAhBgNAIAEgBigCADsBACABQQJqIAZBBGooAgA7AQAgAUEEaiAGQQhqKAIAOwEAIAFBBmogBkEMaigCADsBACABQQhqIQEgBkEQaiEGIAUgBEEEaiIERw0ACwsgA0UNACAAIARBAnRqIQEgAiAEQQF0aiEGA0AgBiABKAIAOwEAIAFBBGohASAGQQJqIQYgA0F/aiIDDQALCwu4AQEEfwJAIAFFDQAgAUEDcSEDQQAhBAJAIAFBBEkNACABQXxxIQVBACEEIAAhAQNAIAEgASgCACACajYCACABQQRqIgYgBigCACACajYCACABQQhqIgYgBigCACACajYCACABQQxqIgYgBigCACACajYCACABQRBqIQEgBSAEQQRqIgRHDQALCyADRQ0AIAAgBEECdGohAQNAIAEgASgCACACajYCACABQQRqIQEgA0F/aiIDDQALCwvJAQEHfwJAIAFFDQAgAUEBcSEFQQAhBgJAIAFBAUYNACABQX5xIQdBACEBQQAhBgNAIAMgAWoiCCAAIAFqIgkoAgAgAmo2AgAgBCABaiIKIAlBBGoiCygCACACajYCACAIQQRqIAsoAgAgAmo2AgAgCkEEaiAJQQhqKAIAIAJqNgIAIAFBCGohASAHIAZBAmoiBkcNAAsLIAVFDQAgAyAGQQJ0IgFqIAAgAWoiCSgCACACajYCACAEIAFqIAlBBGooAgAgAmo2AgALC94CAQR/AkACQCAFRQ0AQQAhCANAAkACQCACIAAgASADKAIAQQJ0aigCAEECdGogBCgCAEECdGooAgAiCUECdGoiCigCACILQX9MDQAgCCEJDAELIAogCDYCACAHIAhBAnRqIAk2AgAgCCELIAhBAWoiCSEICyAGIAs2AgAgA0EEaiEDIARBBGohBCAGQQRqIQYgBUF/aiIFDQALIAlFDQAgCUEDcSEEQQAhAwJAIAlBBEkNACAJQXxxIQhBACEDIAchBgNAIAIgBigCAEECdGpBfzYCACACIAZBBGooAgBBAnRqQX82AgAgAiAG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';
  const WMAX = 268435456, al16 = (x) => (x + 15) & ~15;
  /* made on a helper's first Save (a 3.4 KB module: under a millisecond in Chromium 156 and Firefox 158), not at load: compiled at load, Firefox compiled it again in the
     background while the file was read in (taxi, file picked after 1.5 s: read-in 20-40 ms later). The module starts with 1 MB of memory and doubles it when a Save needs more (a few grows per helper): 64 MB held from the start made Firefox's later
     taxi Save 246-252 vs 208-217 ms whenever a helper had started the module. */
  let SX = null, SXT = false; const SW = { base: 0, top: 0, plan: null, shP: 0, rowP: 0 };
  /* not in WebKitGTK: there a new module's first calls run in a slow first tier and its start lands in the first Save (e-commerce and taxi, file picked at once: Save level or
     5-12% slower); #wsave turns it on */
  const WOFF = /nowsave/.test((self.location && self.location.hash) || '') || (!/wsave|wall/.test((self.location && self.location.hash) || '') && /AppleWebKit/.test((self.navigator || {}).userAgent || '') && !/Chrome|Chromium/.test((self.navigator || {}).userAgent || ''));
  function wInit() { if (SXT) return; SXT = true; try { if (!WOFF) { SX = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(SW64), (ch) => ch.charCodeAt(0))), {}).exports; SW.base = SW.top = al16(SX.__heap_base.value); } } catch (e) { SX = null; } }
  /* the module is used only where its set-up pays: an owner places a column's whole shards (codes, labels, dates) in its memory on each Save, so a column takes the
     WebAssembly path only when the rows saved from this helper (WM) are large next to that copy: WM * WK >= shard rows + labels + label bytes / 4 (dates: 8 per row, so they take it only when about half the rows or more are saved: taxi date columns never gained and Firefox taxi Save was 254-272 vs 205-224 ms with 2).
     A packer joins in WebAssembly only from WJ rows per batch. Both only for columns with many labels (WL or more): a column with a few hundred labels or fewer
     (codes, flags, zones) gains nothing there (Firefox taxi Save 246-260 vs 218-225 ms with them in WebAssembly; level with them in JS). Small Saves (a few hundred rows) then run today's JS loops and never start the module. */
  const WH = (self.location && self.location.hash) || '', WK = +((WH.match(/wk=(\d+)/) || [])[1] || 16), WJ = +((WH.match(/wj=(\d+)/) || [])[1] || 2048), WL = +((WH.match(/wl=(\d+)/) || [])[1] || 1024); let WM = 0, WF = false;
  function wGet() { if (!SXT) wInit(); if (SX && WF) { wNew(); WF = false; } return SX; }
  function wSave(m) { WM = m; WF = true; }   /* warm() never takes the WebAssembly path: the module starts only when a Save big enough to use it is asked for, so nothing new runs at page load,
     at idle or during the user's first steps (lead 3's two-copy checks: idle warm-up on the real table copied whole columns during the filter; the page-load
     warm-up's module start slowed Chromium's add-column step 31 vs 26-27 ms) */
  function wroom(end) { const b = SX.memory.buffer.byteLength; if (end > b) SX.memory.grow(Math.ceil((Math.max(end, 2 * b) - b) / 65536)); }   // doubles: a few grows per helper, and no memory held that a Save never used
  function wNew() { SW.top = SW.base; SW.plan = null; }   // a new Save: the per-Save area starts again
  function wPlan(sh, row) { if (SW.plan === sh) return; const n = sh.length, p = SW.top, q = al16(p + n * 4); wroom(q + n * 4 + 16); new Int32Array(SX.memory.buffer, p, n).set(sh); new Int32Array(SX.memory.buffer, q, n).set(row); SW.shP = p; SW.rowP = q; SW.top = al16(q + n * 4); SW.plan = sh; }
  // one dictionary column's shards, placed once per Save: codes (offset per shard), label starts and ends, label bytes, a cleared seen table
  function wDictCol(C) { const ids = Object.keys(C.CD).map(Number); let rows = 0, nl = 0, nb = 0, mx = 0; for (const s of ids) { rows += C.CD[s].length; nl += C.DO[s].length - 1; nb += C.DB[s].length; if (s > mx) mx = s; }
    const need = (mx + 1) * 4 + rows * 4 + nl * 12 + nb + 256; if (need > WMAX) return false;
    const rbP = al16(SW.top), cP = al16(rbP + (mx + 1) * 4), sP = al16(cP + rows * 4), gsP = al16(sP + nl * 4), geP = al16(gsP + nl * 4), bP = al16(geP + nl * 4), end = al16(bP + nb); let mo = 0; for (const s of ids) mo = Math.max(mo, C.DO[s].length * 4); wroom(end + mo + 16);
    const buf = SX.memory.buffer, rb = new Uint32Array(buf, rbP, mx + 1); let r = 0, d = 0, b = 0;
    for (const s of ids) { const cd = C.CD[s], o = C.DO[s], k = o.length - 1; rb[s] = r; new Uint32Array(buf, cP + r * 4, cd.length).set(cd); if (d) SX.addbase(cP + r * 4, cd.length, d);
      new Int32Array(buf, end, o.length).set(o); SX.starts(end, k, bP + b, gsP + d * 4, geP + d * 4); new Uint8Array(buf, bP + b, C.DB[s].length).set(C.DB[s]); r += cd.length; d += k; b += C.DB[s].length; }
    new Int32Array(buf, sP, nl).fill(-1); SW.top = end; return { rbP, cP, sP, gsP, geP }; }
  function wDictWorth(C) { let u = 0, nl = 0; for (const s in C.CD) { u += C.CD[s].length + C.DO[s].length + (C.DB[s].length >> 2); nl += C.DO[s].length - 1; } return nl >= WL && WM * WK >= u; }
  function wLabels(L, c) { let k = 0; for (const p of L) { const q = p.cols[c]; if (q && q.off) k += q.off.length - 1; } return k; }
  function gDictW(C, w, sh, row, a, z) { wPlan(sh, row); const n = z - a, iP = al16(SW.top), lP = al16(iP + n * 4); wroom(lP + n * 4 + 16);
    const k = SX.drows(w.cP, w.rbP, w.sP, SW.shP + a * 4, SW.rowP + a * 4, n, iP, lP), cap = SX.dbytes(lP, k, w.gsP, w.geP), bP = al16(lP + k * 4), oP = al16(bP + cap); wroom(oP + (k + 1) * 4 + 16);
    SX.dlabels(lP, k, w.gsP, w.geP, bP, oP); const buf = SX.memory.buffer, ids = NA(Uint32Array, n), bytes = NA(Uint8Array, cap), off = NA(Int32Array, k + 1);
    ids.set(new Uint32Array(buf, iP, n)); bytes.set(new Uint8Array(buf, bP, cap)); off.set(new Int32Array(buf, oP, k + 1)); return { dict: 1, ids, bytes, off }; }
  // packer side: one batch's dictionary column, the pieces' labels joined (same order and bytes as joinLabels + scatterIds below)
  function joinW(L, c, n) { const np = L.length; let nl = 0, mxl = 0, sz = 0; const V = !!L[0].cols[c].vals;
    for (const p of L) { const q = p.cols[c]; if (!!q.vals !== V) return null; const k = q.off.length - 1; nl += k; if (k > mxl) mxl = k; sz += al16(q.bytes.length) + al16(q.off.length * 4) + al16(q.ids.length * 4) + al16(p.P.length * 4) + (V ? al16(k * 8) : 0); }
    let cap = 16; while (cap < 2 * nl + 2) cap *= 2;
    const dP = al16(SW.top), oP = al16(dP + np * 28), qP = al16(oP + n * 4), tP = al16(qP + sz), uP = al16(tP + cap * 4), uL = al16(uP + nl * 4), uV = al16(uL + nl * 4), reP = al16(uV + nl * 8), totP = al16(reP + mxl * 4), eB = al16(totP + 16);
    if (eB + sz + nl * 8 + n * 4 > WMAX) return null; wroom(eB + 16); let buf = SX.memory.buffer; const D = new Uint32Array(buf, dP, np * 7); let at = qP;
    const put = (T, v) => { const p = at; new T(buf, p, v.length).set(v); at = al16(p + v.length * T.BYTES_PER_ELEMENT); return p; };
    L.forEach((p, i) => { const q = p.cols[c]; D[7 * i] = put(Uint8Array, q.bytes); D[7 * i + 1] = put(Int32Array, q.off); D[7 * i + 2] = q.off.length - 1; D[7 * i + 3] = put(Uint32Array, q.ids); D[7 * i + 4] = put(Int32Array, p.P); D[7 * i + 5] = p.P.length; D[7 * i + 6] = V ? put(Float64Array, q.vals) : 0; });
    const k2 = SX.join(dP, np, oP, tP, cap, uP, uL, uV, reP, totP), tot = new Uint32Array(SX.memory.buffer, totP, 1)[0], sP = eB + al16(tot), enP = al16(sP + k2 * 4), nP = al16(enP + k2 * 4); wroom(nP + n * 4 + 16);
    SX.emit(k2, uP, uL, eB, sP, enP); buf = SX.memory.buffer; const bytes = NA(Uint8Array, tot), start = NA(Int32Array, k2), end = NA(Int32Array, k2); bytes.set(new Uint8Array(buf, eB, tot)); start.set(new Int32Array(buf, sP, k2)); end.set(new Int32Array(buf, enP, k2));
    let ids; if (k2 <= 256) { SX.narrow8(oP, n, nP); ids = NA(Uint8Array, n); ids.set(new Uint8Array(SX.memory.buffer, nP, n)); } else if (k2 <= 65536) { SX.narrow16(oP, n, nP); ids = NA(Uint16Array, n); ids.set(new Uint16Array(SX.memory.buffer, nP, n)); } else { ids = NA(Uint32Array, n); ids.set(new Uint32Array(SX.memory.buffer, oP, n)); }
    return { kind: 'dict', labels: { bytes, start, end }, ids }; }

  /* 12.11 stage 1b (#wall): the rest of Save's row loops in WebAssembly (number and text gathers, put-together scatters and text copies), and the page-load
     made-up warm-up runs them, so a first Save runs no cold JS row loop (WebAssembly warms the same way whatever the file's shape). Same output byte for byte. */
  const WALL = /wall/.test(WH) || (!/nowall/.test(WH) && /Chrome|Chromium/.test((self.navigator || {}).userAgent || '') && !/Firefox\//.test((self.navigator || {}).userAgent || ''));   // on by default in Chromium only (12.11 race: Chromium Save 5-10% faster; Firefox level, WebKitGTK ~10% slower)
  function wNumCol(C, w) { const ids = []; C.A.forEach((x, id) => ids.push(id)); let rows = 0, mx = 0; for (const s of ids) { rows += C.A[s].length; if (s > mx) mx = s; }
    const rbP = al16(SW.top), vP = al16(rbP + (mx + 1) * 4), end = al16(vP + rows * w); if (end > WMAX) return false; wroom(end + 16); const buf = SX.memory.buffer, rb = new Uint32Array(buf, rbP, mx + 1), T = w === 4 ? Int32Array : Float64Array; let r = 0;
    for (const s of ids) { const v = C.A[s]; if (!(v instanceof T)) return false; rb[s] = r; new T(buf, vP + r * w, v.length).set(v); r += v.length; } SW.top = end; return { rbP, vP }; }
  function wNumWorth(C) { let u = 0; C.A.forEach((x) => { u += x.length; }); return WM * WK >= u; }
  function gNumW(C, w, sh, row, a, z) { if (!WALL || WOFF) return null; if (C.w === undefined) C.w = wNumWorth(C) && wGet() ? wNumCol(C, w) : false; if (!C.w) return null;
    wPlan(sh, row); const n = z - a, vP = al16(SW.top), T = w === 4 ? Int32Array : Float64Array; wroom(vP + n * w + 16); (w === 4 ? SX.g32 : SX.g64)(C.w.vP, C.w.rbP, SW.shP + a * 4, SW.rowP + a * 4, n, vP);
    const v = NA(T, n); v.set(new T(SX.memory.buffer, vP, n)); return v; }
  function wTextCol(C) { const ids = []; C.TB.forEach((x, id) => ids.push(id)); let rows = 0, nb = 0, mx = 0; for (const s of ids) { rows += C.TS[s].length; nb += C.TB[s].length; if (s > mx) mx = s; }
    const rbP = al16(SW.top), gsP = al16(rbP + (mx + 1) * 4), geP = al16(gsP + rows * 4), bP = al16(geP + rows * 4), end = al16(bP + nb); if (end > WMAX) return false; wroom(end + 16);
    const buf = SX.memory.buffer, rb = new Uint32Array(buf, rbP, mx + 1); let r = 0, b = 0;
    for (const s of ids) { const n = C.TS[s].length; rb[s] = r; new Int32Array(buf, gsP + r * 4, n).set(C.TS[s]); new Int32Array(buf, geP + r * 4, n).set(C.TE[s].length === n ? C.TE[s] : C.TE[s].subarray(0, n)); SX.addbase(gsP + r * 4, n, bP + b); SX.addbase(geP + r * 4, n, bP + b);
      new Uint8Array(buf, bP + b, C.TB[s].length).set(C.TB[s]); r += n; b += C.TB[s].length; } SW.top = end; return { rbP, gsP, geP }; }
  function wTextWorth(C) { let u = 0; C.TB.forEach((x, id) => { u += 2 * C.TS[id].length + (x.length >> 2); }); return WM * WK >= u; }
  function gTextW(C, sh, row, a, z) { if (!WALL || WOFF) return null; if (C.w === undefined) C.w = wTextWorth(C) && wGet() ? wTextCol(C) : false; if (!C.w) return null;
    wPlan(sh, row); const n = z - a, w = C.w, cap = SX.gtcap(w.gsP, w.geP, w.rbP, SW.shP + a * 4, SW.rowP + a * 4, n), bP = al16(SW.top), lP = al16(bP + cap); wroom(lP + n * 4 + 16);
    SX.gtext(w.gsP, w.geP, w.rbP, SW.shP + a * 4, SW.rowP + a * 4, n, bP, lP); const buf = SX.memory.buffer, bytes = NA(Uint8Array, cap), len = NA(Int32Array, n); bytes.set(new Uint8Array(buf, bP, cap)); len.set(new Int32Array(buf, lP, n)); return { bytes, len }; }
  // put-together (packer side) in WebAssembly: from WJ rows, only while a Save (or the page-load made-up warm-up) set WM
  function asmOn(n) { return WALL && !WOFF && WM > 0 && n >= WJ && wGet(); }
  function asmNumW(L, c, n, T, f) { const w = T.BYTES_PER_ELEMENT; let mx = 0; for (const p of L) { if (!(p.cols[c] instanceof T)) return null; mx = Math.max(mx, p.P.length); }
    const vP = al16(SW.top), qP = al16(vP + n * w), pP = al16(qP + mx * w); wroom(pP + mx * 4 + 16); const buf = SX.memory.buffer;
    for (const p of L) { const m = p.P.length; new T(buf, qP, m).set(p.cols[c]); new Int32Array(buf, pP, m).set(p.P); f(vP, qP, pP, m); }
    const v = NA(T, n); v.set(new T(SX.memory.buffer, vP, n)); return v; }
  function asmTextW(L, c, n) { const lnP = al16(SW.top), stP = al16(lnP + n * 4), enP = al16(stP + n * 4); let at = al16(enP + n * 4), cap = 0; const D = [];
    for (const p of L) { const q = p.cols[c], m = p.P.length, d = { m, l: at, P: al16(at + m * 4) }; d.b = al16(d.P + m * 4); at = al16(d.b + q.bytes.length); cap += q.bytes.length; D.push(d); }
    const bP = at; wroom(bP + cap + 16); const buf = SX.memory.buffer;
    L.forEach((p, i) => { const q = p.cols[c], d = D[i]; new Int32Array(buf, d.l, d.m).set(q.len); new Int32Array(buf, d.P, d.m).set(p.P); new Uint8Array(buf, d.b, q.bytes.length).set(q.bytes); SX.sct32(lnP, d.l, d.P, d.m); });
    SX.prefix(stP, enP, lnP, n); for (const d of D) SX.ctext(bP, d.b, d.l, stP, d.P, d.m);
    const start = NA(Int32Array, n), end = NA(Int32Array, n), bytes = NA(Uint8Array, cap); start.set(new Int32Array(buf, stP, n)); end.set(new Int32Array(buf, enP, n)); bytes.set(new Uint8Array(buf, bP, cap)); return { bytes, start, end }; }
  function gI32b(C, sh, row, a, z) { const v = NA(Int32Array, z - a), U = C.U, B = C.B; for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i]; v[j] = B[s] + U[s][row[i]]; } return v; }
  function gF64z(C, sh, row, a, z) { const v = NA(Float64Array, z - a), U = C.U, B = C.B, S = C.S, NB = C.NB;
    for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], r = row[i], q = S[s], nb = NB[s]; v[j] = nb !== null && (nb[r >> 3] >> (r & 7)) & 1 ? NaN : q === 0 ? U[s][r] : q === 1 ? B[s] + U[s][r] : (B[s] + U[s][r]) / q; } return v; }
  // number columns go through their own small functions that only ever see Float64Arrays, so the engines keep them on the fast path
  function gF64(A, sh, row, a, z) { const v = NA(Float64Array, z - a); for (let i = a, j = 0; i < z; i++, j++) v[j] = A[sh[i]][row[i]]; return v; }
  function gI32(A, sh, row, a, z) { const v = NA(Int32Array, z - a); for (let i = a, j = 0; i < z; i++, j++) v[j] = A[sh[i]][row[i]]; return v; }
  function sI32(v, q, P) { for (let j = 0; j < P.length; j++) v[P[j]] = q[j]; }
  // dictionary piece: codes into a label table of only the labels this piece uses (each shard has its own dictionary)
  // The code -> piece-label tables are kept on the column for the whole Save and only the entries a piece used are reset after it:
  // a sorted view touches every shard in every piece, and a fresh table per shard per piece was garbage that WebKitGTK did not collect during Save (30x taxi: +3.2 GB)
  /* the dictionary row loop in one copy per code array type: one shared loop saw Uint8, Uint16 and Uint32 codes from different columns and was thrown away and rebuilt
     on a first Save (Chromium 156 e-commerce: 17 'wrong map' restarts in gDict). Same work, same output; mixed types (or cold columns) keep the shared loop. */
  function dRowsU8(CD, DO, seen, sh, row, a, z, ids, lb, st) { let k = 0, cap = 0; for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], v = CD[s][row[i]]; let m = seen[s]; if (m === undefined) { m = seen[s] = new Int32Array(DO[s].length).fill(-1); } let t = m[v]; if (t < 0) { t = m[v] = k++; const o = DO[s]; lb.push(s, o[v], o[v + 1], v); cap += o[v + 1] - o[v]; } ids[j] = t; } st.k = k; st.cap = cap; }
  function dRowsU16(CD, DO, seen, sh, row, a, z, ids, lb, st) { let k = 0, cap = 0; for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], v = CD[s][row[i]]; let m = seen[s]; if (m === undefined) { m = seen[s] = new Int32Array(DO[s].length).fill(-1); } let t = m[v]; if (t < 0) { t = m[v] = k++; const o = DO[s]; lb.push(s, o[v], o[v + 1], v); cap += o[v + 1] - o[v]; } ids[j] = t; } st.k = k; st.cap = cap; }
  function dRowsU32(CD, DO, seen, sh, row, a, z, ids, lb, st) { let k = 0, cap = 0; for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], v = CD[s][row[i]]; let m = seen[s]; if (m === undefined) { m = seen[s] = new Int32Array(DO[s].length).fill(-1); } let t = m[v]; if (t < 0) { t = m[v] = k++; const o = DO[s]; lb.push(s, o[v], o[v + 1], v); cap += o[v + 1] - o[v]; } ids[j] = t; } st.k = k; st.cap = cap; }
  function dRowsFor(C) { const ids = Object.keys(C.CD); if (!ids.length) return null; const T = C.CD[ids[0]].constructor; for (const id of ids) if (C.CD[id].constructor !== T) return null; return T === Uint8Array ? dRowsU8 : T === Uint16Array ? dRowsU16 : T === Uint32Array ? dRowsU32 : null; }
  function gDict(C, sh, row, a, z) { if (!C.CB && !WOFF) { const w = C.w !== undefined ? C.w : (C.w = wDictWorth(C) && wGet() ? wDictCol(C) : false); if (w) return gDictW(C, w, sh, row, a, z); }
    const n = z - a, ids = NA(Uint32Array, n), seen = NOSEEN ? [] : (C.seen ||= []), lb = []; let cap = 0, k = 0;   // per shard, a dense code -> piece-label table (no Map per row)
    const R = C.CB ? null : C.dR !== undefined ? C.dR : (C.dR = dRowsFor(C)); if (R) { const st = { k: 0, cap: 0 }; R(C.CD, C.DO, seen, sh, row, a, z, ids, lb, st); k = st.k; cap = st.cap; } else
    for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], v = C.CB ? C.CB[s] + C.CD[s][row[i]] : C.CD[s][row[i]]; let m = seen[s]; if (m === undefined) { m = seen[s] = new Int32Array(C.DO[s].length).fill(-1); } let t = m[v]; if (t < 0) { t = m[v] = k++; const o = C.DO[s]; lb.push(s, o[v], o[v + 1], v); cap += o[v + 1] - o[v]; } ids[j] = t; }
    if (!NOSEEN) for (let t = 0; t < k; t++) seen[lb[4 * t]][lb[4 * t + 3]] = -1;
    const bytes = NA(Uint8Array, cap), off = NA(Int32Array, k + 1); let o = 0; for (let t = 0; t < k; t++) { const B = C.DB[lb[4 * t]], st = lb[4 * t + 1], en = lb[4 * t + 2]; bytes.set(B.subarray(st, en), o); o += en - st; off[t + 1] = o; }
    return { dict: 1, ids, bytes, off }; }
  // formatted text of the kept rows only, same bytes as the query view's text (TextEncoder of RbParse.cellText)
  const TE8 = new TextEncoder();
  // formatted dates: every shard's values placed once per Save; each piece finds its distinct values in WebAssembly and formats only those (same labels and order as gFmt)
  function wFmtCol(C) { const ids = Object.keys(C.S).map(Number); let rows = 0, mx = 0; for (const s of ids) { const v = C.S[s].cols[C.c]; if (!(v instanceof Float64Array)) return false; rows += v.length; if (s > mx) mx = s; }
    if ((mx + 1) * 4 + rows * 8 + 64 > WMAX) return false; const rbP = al16(SW.top), vP = (rbP + (mx + 1) * 4 + 7) & ~7, end = al16(vP + rows * 8); wroom(end + 16);
    const buf = SX.memory.buffer, rb = new Uint32Array(buf, rbP, mx + 1); let r = 0; for (const s of ids) { const v = C.S[s].cols[C.c]; rb[s] = r; new Float64Array(buf, vP + r * 8, v.length).set(v); r += v.length; } SW.top = end; return { rbP, vP }; }
  function wFmtWorth(C) { let u = 0; for (const s in C.S) { const v = C.S[s].cols[C.c]; u += 8 * (v ? v.length : 0); } return WM * WK >= u; }
  function gFmtW(C, w, sh, row, a, z) { wPlan(sh, row); const n = z - a; let cap = 16; while (cap < 2 * n + 2) cap *= 2; const iP = al16(SW.top), tP = al16(iP + n * 4), fP = al16(tP + cap * 4); wroom(fP + n * 4 + 16);
    const k = SX.fdedup(w.vP, w.rbP, SW.shP + a * 4, SW.rowP + a * 4, n, iP, tP, cap, fP), buf = SX.memory.buffer, ids = new Uint32Array(n), first = new Uint32Array(buf, fP, k), lab = new Array(k), vals = new Float64Array(k);
    ids.set(new Uint32Array(buf, iP, n)); for (let t = 0; t < k; t++) { const i = a + first[t], X = C.S[sh[i]], r = row[i]; const v = X.cols[C.c][r]; vals[t] = v === 0 ? 0 : v; lab[t] = self.RbParse.cellText(X, X.plan, C.c, r); }
    return fmtPiece(ids, lab, vals); }
  function gFmt(C, sh, row, a, z) {   // as a dictionary piece: each distinct value formatted once (e-commerce InvoiceDate: about 1 label per 15 rows)
    if (!WOFF) { const w = C.w !== undefined ? C.w : (C.w = wFmtWorth(C) && wGet() ? wFmtCol(C) : false); if (w) return gFmtW(C, w, sh, row, a, z); }
    const n = z - a, ids = new Uint32Array(n), map = new Map(), lab = []; let k = 0;
    for (let i = a, j = 0; i < z; i++, j++) { const X = C.S[sh[i]], v = X.cols[C.c][row[i]]; let t = map.get(v); if (t === undefined) { t = k++; map.set(v, t); lab.push(self.RbParse.cellText(X, X.plan, C.c, row[i])); } ids[j] = t; }
    const vals = new Float64Array(k); for (const [v, t] of map) vals[t] = v; return fmtPiece(ids, lab, vals); }
  function fmtPiece(ids, lab, vals) { const k = lab.length, s = lab.join(''), off = new Int32Array(k + 1); let bytes = TE8.encode(s), o = 0;
    if (bytes.length === s.length) { for (let t = 0; t < k; t++) { o += lab[t].length; off[t + 1] = o; } } else { const parts = lab.map((x) => TE8.encode(x)); bytes = new Uint8Array(parts.reduce((m, x) => m + x.length, 0)); parts.forEach((x, t) => { bytes.set(x, o); o += x.length; off[t + 1] = o; }); }
    return { dict: 1, ids, bytes, off, vals }; }
  function sF64(v, q, P) { for (let j = 0; j < P.length; j++) v[P[j]] = q[j]; }
  function gText(C, sh, row, a, z) { const n = z - a, { TB, TS, TE } = C; let cap = 0; for (let i = a; i < z; i++) { const s = sh[i], r = row[i]; cap += TE[s][r] - TS[s][r]; }
    const bytes = NA(Uint8Array, cap), len = NA(Int32Array, n); let o = 0;
    for (let i = a, j = 0; i < z; i++, j++) { const s = sh[i], r = row[i], B = TB[s], st = TS[s][r], l = TE[s][r] - st; if (l < 32) { for (let y = 0; y < l; y++) bytes[o + y] = B[st + y]; } else bytes.set(B.subarray(st, st + l), o); o += l; len[j] = l; }
    return { bytes, len }; }
  // one owner's piece of batch b: a..z index the owner's plan (sh = shard id, row = row in shard), P = positions in the batch
  function copyP(pos, a, z) { const v = NA(Int32Array, z - a); v.set(pos.subarray(a, z)); return v; }
  // giant tables: a deep shard's columns hold only the rows this Save keeps, so its rows are looked up by their place among the kept rows (kept rows are in file order)
  let R2 = null; function keptRowsOf(sh, row, a, z) { if (!R2 || R2.length < z) R2 = new Int32Array(Math.max(z, 65536)); const KR = new Map();
    for (let i = a; i < z; i++) { const s = sh[i], r = row[i]; let k = KR.get(s); if (k === undefined) { k = self.__keptRows ? self.__keptRows(s) : null; KR.set(s, k); }
      if (!k) { R2[i] = r; continue; } let lo = 0, hi = k.length; while (lo < hi) { const m = (lo + hi) >> 1; if (k[m] < r) lo = m + 1; else hi = m; } R2[i] = lo; } return R2; }
  function gatherPart(b, a, z, P, sh, row0, CA) { const cols = [], tr = [P.buffer], ZP = /zprof/.test(self.location.hash), tc = []; const rowK = CA.some((C) => C.kf) ? keptRowsOf(sh, row0, a, z) : null;
    for (const C of CA) { const row = C.kf ? rowK : row0; if (ZP) tc.push(C.k + ':' + Math.round(performance.now())); if (C.k === 'i') { const v = gNumW(C, 4, sh, row, a, z) || gI32(C.A, sh, row, a, z); cols.push(v); tr.push(v.buffer); continue; } if (C.k === 'ib') { const v = gI32b(C, sh, row, a, z); cols.push(v); tr.push(v.buffer); continue; } if (C.k === 'nz') { const v = gF64z(C, sh, row, a, z); cols.push(v); tr.push(v.buffer); continue; } if (C.k === 'c') { const d = gDict(C, sh, row, a, z); cols.push(d); tr.push(d.ids.buffer, d.bytes.buffer, d.off.buffer); continue; } if (C.k === 'L') { const v = gF64(C.A, sh, row, a, z); cols.push({ lay: C.lay, v }); tr.push(v.buffer); continue; } if (C.k === 'x') { const d = gFmt(C, sh, row, a, z); cols.push(d); tr.push(d.ids.buffer, d.bytes.buffer, d.off.buffer, d.vals.buffer); continue; } if (C.k === 't') { const t = gTextW(C, sh, row, a, z) || gText(C, sh, row, a, z); cols.push(t); tr.push(t.bytes.buffer, t.len.buffer); } else { const v = gNumW(C, 8, sh, row, a, z) || gF64(C.A, sh, row, a, z); cols.push(v); tr.push(v.buffer); } }
    if (ZP && job) { tc.push('end:' + Math.round(performance.now())); fetch('/post', { method: 'POST', body: JSON.stringify({ gprof: 1, me, b, n: z - a, tc: tc.join(' ') }) }); }
    return { piece: { sid: job ? job.sid : 0, b, P, cols, from: me }, tr };
  }
  // per-piece column facts for the rebuilt packer's Save tier (lfc-pack draft 2:19 AM): min, max, empty cells, all whole numbers; one pass per number column
  function factsOf(v) { let mn = Infinity, mx = -Infinity, nl = 0, ints = true; for (let i = 0; i < v.length; i++) { const x = v[i]; if (x !== x) { nl++; continue; } if (x < mn) mn = x; if (x > mx) mx = x; if (ints && x !== Math.floor(x)) ints = false; }
    return nl === v.length ? { nulls: nl } : { min: mn, max: mx, nulls: nl, ints }; }
  function factsI32(v) { let mn = 2147483647, mx = -2147483648; for (let i = 0; i < v.length; i++) { const x = v[i]; if (x < mn) mn = x; if (x > mx) mx = x; } return { min: mn, max: mx, nulls: 0, ints: true }; }
  function packOpts(opts, o) { if (!opts.tier || opts.tier === 'quick' || /t18/.test(self.location.hash)) return opts; const facts = {}; for (const k in o) { const v = o[k]; if (v instanceof Int32Array) facts[k] = factsI32(v); else if (v instanceof Float64Array) facts[k] = factsOf(v); else if (v && v.values) { const f = factsOf(v.values); facts[k] = f; } } globalThis.__TIER = 'save'; globalThis.__FACTS = facts; return Object.assign({}, opts, { facts }); }
  // a label of up to 6 bytes as one exact number (bytes plus length, under 2^53, negative): no text decode for short labels such as invoice numbers; longer labels keep text keys, so the two never collide
  // longer labels: a positive 52-bit hash (two FNV-1a lanes); a hash hit is checked byte by byte, and a real collision falls back to a text key
  function longKey(b) { let h1 = 0x811c9dc5, h2 = 0x01000193 ^ b.length; for (let i = 0; i < b.length; i++) { h1 = Math.imul(h1 ^ b[i], 16777619); h2 = Math.imul(h2 ^ b[i], 2246822519); } return 1 + (h1 >>> 0) * 1048576 + ((h2 >>> 12) & 1048575); }
  function sameBytes(x, y) { if (x.length !== y.length) return false; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; }
  function shortKey(b) { let k = b.length; for (let i = 0; i < b.length; i++) k = k * 256 + b[i]; return -1 - k; }
  function narrow(T, ids) { const v = NA(T, ids.length); for (let i = 0; i < ids.length; i++) v[i] = ids[i]; recycle(ids.buffer); return v; }
  // a date-time column with a value before 1970 in the table: written as the dates' own text (each distinct value printed once), as the stored copy does
  function tsTextCol(v, f) { const n = v.length, start = new Int32Array(n), end = new Int32Array(n), seen = new Map(), parts = []; let len = 0;
    for (let r = 0; r < n; r++) { const x = v[r]; let at = seen.get(x); if (at === undefined) { const t = x !== x ? '' : self.RbParse.dateText(x, f); parts.push(t); at = [len, len + t.length]; len += t.length; seen.set(x, at); } start[r] = at[0]; end[r] = at[1]; }
    return { bytes: new TextEncoder().encode(parts.join('')), start, end }; }
  /* put-together loops as small one-loop functions: one big function with many loops was compiled again for each loop on the first Save
     (Chromium 156 e-commerce: 'exit from OSR'd inner loop' deopts in assemble, 57 in one page), so a first Save ran mostly uncompiled code. */
  function scatterIds(ids, re, qi, P) { for (let j = 0; j < P.length; j++) ids[P[j]] = re[qi[j]]; }
  function joinLabels(q, lab, parts, st) { const off = q.off, B = q.bytes, vals = q.vals, nl = off.length - 1, re = new Uint32Array(nl);
    for (let t = 0; t < nl; t++) { const sub = B.subarray(off[t], off[t + 1]), key = vals ? vals[t] : sub.length <= 6 ? shortKey(sub) : longKey(sub); let g = lab.get(key);
      if (g !== undefined && typeof key === 'number' && key > 0 && !sameBytes(parts[g], sub)) { const tk = TD.decode(sub); g = lab.get(tk); if (g === undefined) { g = st.k2++; lab.set(tk, g); parts.push(sub); st.cap += sub.length; } }
      else if (g === undefined) { g = st.k2++; lab.set(key, g); parts.push(sub); st.cap += sub.length; } re[t] = g; }
    return re; }
  function prefixLen(start, end, len, n) { let s = 0; for (let i = 0; i < n; i++) { start[i] = s; s += len[i]; end[i] = s; } }
  function copyShort(dst, d, src, x, l) { for (let y = 0; y < l; y++) dst[d + y] = src[x + y]; }
  function copyText(bytes, QB, ql, start, P) { let x = 0; for (let j = 0; j < P.length; j++) { const l = ql[j], d = start[P[j]]; if (l < 32) copyShort(bytes, d, QB, x, l); else bytes.set(QB.subarray(x, x + l), d); x += l; } }
  function narrow8(ids) { const v = NA(Uint8Array, ids.length); for (let i = 0; i < ids.length; i++) v[i] = ids[i]; recycle(ids.buffer); return v; }
  function narrow16(ids) { const v = NA(Uint16Array, ids.length); for (let i = 0; i < ids.length; i++) v[i] = ids[i]; recycle(ids.buffer); return v; }
  function assemble(L, names, kinds, ts) { let n = 0; for (const p of L) n += p.P.length; const o = {}, ZP = /zprof/.test(self.location.hash), at = [];
    for (let c = 0; c < names.length; c++) { if (ZP) at.push(Math.round(performance.now())); const k = kinds[c], q0 = L[0].cols[c]; if (q0 && q0.lay) { const v = NA(Float64Array, n); for (const p of L) sF64(v, p.cols[c].v, p.P); o[names[c]] = ts && ts[c] && ts[c].text ? tsTextCol(v, ts[c].pfmt) : { kind: 'ts', unit: 'ms', fmt: q0.lay, values: v }; continue; }
      if (q0 instanceof Int32Array && asmOn(n)) { const v = asmNumW(L, c, n, Int32Array, SX.sct32); if (v) { o[names[c]] = v; continue; } }
      if (q0 instanceof Int32Array) { const v = NA(Int32Array, n); for (const p of L) sI32(v, p.cols[c], p.P); o[names[c]] = v; continue; }
      if (q0 && q0.dict && n >= WJ && !WOFF && wLabels(L, c) >= WL && wGet()) { const w = joinW(L, c, n); if (w) { o[names[c]] = w; continue; } }
      if (q0 && q0.dict) { const ids = NA(Uint32Array, n), lab = new Map(), parts = [], st = { cap: 0, k2: 0 };   // one label table for the batch: the pieces' labels joined by their text
        for (const p of L) { const q = p.cols[c]; scatterIds(ids, joinLabels(q, lab, parts, st), q.ids, p.P); }
        const k2 = st.k2, bytes = NA(Uint8Array, st.cap), start = NA(Int32Array, k2), end = NA(Int32Array, k2); let at = 0; parts.forEach((b, t) => { bytes.set(b, at); start[t] = at; at += b.length; end[t] = at; });
        o[names[c]] = { kind: 'dict', labels: { bytes, start, end }, ids: k2 <= 256 ? narrow8(ids) : k2 <= 65536 ? narrow16(ids) : ids }; continue; }
      if ((k === 't' || k === 'c') && asmOn(n)) { o[names[c]] = asmTextW(L, c, n); continue; }
      if (k === 't' || k === 'c') { const len = NA(Int32Array, n); let cap = 0; for (const p of L) { const q = p.cols[c]; sI32(len, q.len, p.P); cap += q.bytes.length; }
        const start = NA(Int32Array, n), end = NA(Int32Array, n); prefixLen(start, end, len, n);
        const bytes = NA(Uint8Array, cap); for (const p of L) { const q = p.cols[c]; copyText(bytes, q.bytes, q.len, start, p.P); }
        o[names[c]] = { bytes, start, end }; }
      else { let v = asmOn(n) ? asmNumW(L, c, n, Float64Array, SX.sct64) : null; if (!v) { v = NA(Float64Array, n); for (const p of L) sF64(v, p.cols[c], p.P); } o[names[c]] = k === 'd' ? (ts[c].text ? tsTextCol(v, ts[c].pfmt) : Object.assign({}, ts[c], { values: v })) : v; } }
    if (ZP) { at.push(Math.round(performance.now())); fetch('/post', { method: 'POST', body: JSON.stringify({ aprof: 1, me, ms: at.slice(1).map((t, i) => t - at[i]).join(' ') }) }); }
    return o;
  }
  // {t:'saveView', sid, nb, plan:{pb,pos,sh,row}, names, kinds, ts, opts} on an owner: gather, send pieces, pack own batches
  function ownerSave(m, shards, post, raw) { if (stopped.has(m.sid)) return Promise.resolve(); const GS = (performance.timeOrigin + performance.now()); job = { np: m.np || N, GS, sid: m.sid, names: m.names, kinds: m.kinds, ts: m.ts, opts: m.opts, post, nb: m.nb, ahead: rushed.has(m.sid) ? 0 : m.ahead }; parts = new Map();
    const { pb, pos, sh, row } = m.plan, nc = m.names.length; wSave(sh.length); const CA = colArrays(shards, nc, raw); if (/zprof/.test(self.location.hash)) fetch('/post', { method: 'POST', body: JSON.stringify({ gprof: 2, me, colArraysMs: Math.round(performance.timeOrigin + performance.now() - GS), kinds: CA.map((C) => C.k).join('') }) });
    const one = (b) => { const a = pb[b], z = pb[b + 1]; const { piece, tr } = gatherPart(b, a, z, copyP(pos, a, z), sh, row, CA); const dst = b % job.np; if (m.dp && dports) dports[dst].postMessage(piece, tr); else if (dst === me) onPiece(piece); else ports[dst].postMessage(piece, tr); };
    if (NOROUND) { for (let b = 0; b < m.nb; b++) one(b); job.GE = (performance.timeOrigin + performance.now()); for (const p of early.splice(0)) if (p.sid === job.sid) onPiece(p);
      let mine = 0; if (!m.dp) for (let b = me; b < m.nb; b += job.np) mine++; job.mine = mine; job.sent = 0; return new Promise((res) => { job.done = res; if (!mine) res(); }); }
    // collect one round of batches (one per packing helper), then let this owner pack what is complete before collecting more: Save holds about a round of pieces, not the whole view
    // (30x taxi Chromium: memory Save adds 1.26 -> 0.78 GB with the compact-shard read; time level)
    const jb = job; jb.sent = 0;
    return (async () => { const W = 2 * jb.np; for (let b = 0; b < m.nb; b++) { if (jb.ahead) await yieldNow(); if (jb.stop) return; while (!NOWIN && !jb.stop && (jb.acks || 0) < b + 1 - W) await new Promise((r) => { jb.wake = r; }); if (jb.stop) return; one(b); if ((b + 1) % jb.np === 0 && b + 1 < m.nb) { await new Promise((r) => setTimeout(r, 0)); await packing; } }
      jb.GE = (performance.timeOrigin + performance.now()); for (const p of early.splice(0)) if (p.sid === jb.sid) onPiece(p);
      let mine = 0; if (!m.dp) for (let b = me; b < m.nb; b += jb.np) mine++; jb.mine = mine; if (jb.stop) return; return new Promise((res) => { jb.done = res; if (!mine || jb.sent === mine) res(); }); })();   // resolves once this owner's own batches are packed and sent
  }
  const early = [];
  /* a yield without the 4 ms a repeated setTimeout costs; and once Save is tapped (rushJob) the Save made ahead no longer yields */
  let YC = null; const YQ = []; function yieldNow() { if (!YC) { YC = new MessageChannel(); YC.port1.onmessage = () => YQ.shift()(); } return new Promise((r) => { YQ.push(r); YC.port2.postMessage(0); }); }
  const rushed = new Set(); function rushJob(sid) { rushed.add(sid); if (job && job.sid === sid) job.ahead = 0; }
  const stopped = new Set();   /* a stopped Save's pieces can still arrive from the other helpers */
  function stopJob(sid) { stopped.add(sid); for (let i = early.length; i--;) if (early[i].sid === sid) early.splice(i, 1); const j = job; if (!j || j.sid !== sid) return; j.stop = true; parts = new Map(); const w = j.wake; if (w) { j.wake = null; w(); } if (j.done) j.done(); }
  function onAck(sid) { if (!job || job.sid !== sid) return; job.acks = (job.acks || 0) + 1; const w = job.wake; if (w) { job.wake = null; w(); } }
  function onPiece(p) { if (p.ack) { onAck(p.sid); return; } if (p.ret) { for (const b of p.ret) recycle(b); return; } if (stopped.has(p.sid)) return; if (!job || p.sid !== job.sid) { early.push(p); return; } let L = parts.get(p.b); if (!L) parts.set(p.b, L = []); L.push(p);
    if (L.length === N) { parts.delete(p.b); const j = job; packing = packing.then(async () => { if (j.stop) return; const t0 = performance.now(), z0 = globalThis.__ZT || 0; L.sort((x, y) => (x.from ?? 0) - (y.from ?? 0)); const o = assemble(L, j.names, j.kinds, j.ts); if (!NOPOOL) for (const p of L) { const bs = bufsOf(p.cols, [p.P.buffer]); if (p.from === me || p.from == null) bs.forEach(recycle); else if (ports[p.from]) ports[p.from].postMessage({ ret: bs }, bs); }   /* pieces in owner order, not arrival order: a batch's label table (and so the file) is the same on every run */ const t1 = performance.now(); let r; try { r = await LfcPack.packBlock(o, packOpts(j.opts, o)); if (!NOPOOL) bufsOf(o, []).forEach(recycle); if (/zprof/.test(self.location.hash)) { const t2 = performance.now(); fetch('/post', { method: 'POST', body: JSON.stringify({ zprof: 1, me, gs: j.GS, ge: j.GE, ps: performance.timeOrigin + t0, pe: performance.timeOrigin + t2, b: p.b, asm: Math.round(t1 - t0), pack: Math.round(t2 - t1), zstd: Math.round((globalThis.__ZT || 0) - z0) }) }); } } finally { globalThis.__TIER = undefined; globalThis.__FACTS = undefined; } j.post({ t: 'svPacked', sid: j.sid, b: p.b, r }, [r.buffer]); for (const q of ports) if (q) q.postMessage({ ack: 1, sid: j.sid, b: p.b }); onAck(j.sid); if (++j.sent === j.mine && j.done) j.done(); }).catch((err) => { j.post({ t: 'svError', sid: j.sid, message: String(err && err.message || err) }); }); } }   /* a failed pack is a failed Save at once (it waited 30 s for a block that never came) */
  // idle warm-up after parsing: gather, assemble and pack real batches of this owner's own rows (makes Save's code hot; ~3 batches)
  async function warm(shards, names, opts, k = 3, raw) { const bz = (m) => { if (typeof bzAt === 'function') bzAt(m); }; const ids = [...shards.keys()]; if (!ids.length) return; const nc = names.length;
    for (let r = 0; r < k; r++) { const s = ids[r % ids.length], sh0 = shards.get(s), n = Math.min(sh0.n, self.__WN || BATCH), shv = new Int32Array(n).fill(s), row = new Int32Array(n), P = new Int32Array(n);
      for (let i = 0; i < n; i++) { row[i] = (i * 7919) % sh0.n; P[i] = i; }
      const lazy = (c) => { const d = Object.getOwnPropertyDescriptor(sh0.cols, c); return !!(d && d.get); };   // a lazy query-view column is not built here (it would copy or format the whole shard at idle)
      const kinds = names.map((_, c) => raw && isNumText(ids, raw, c) ? 't' : lazy(c) ? (sh0.kind && sh0.kind[c] === 'num' ? 'n' : 't') : kindOf(sh0.cols[c])), ts = names.map((_, c) => { if (lazy(c)) return null; const x = sh0.cols[c]; return x && x.values ? { kind: 'ts', unit: x.unit, fmt: x.fmt } : null; });
      bz('sv gather'); const gap = self.__WG; let piece; { const sv = job; job = null; wSave(self.__WN && WALL ? 1e9 : 0); var CA = colArrays(shards, nc, raw); job = sv; } bz('sv colArrays done');
      if (gap && GSTEP > 0) { const cols = []; for (let a = 0; a < CA.length; a += GSTEP) { if (a && !(await gap())) return; const sv = job; job = null; wSave(self.__WN && WALL ? 1e9 : 0); const r = gatherPart(0, 0, n, P, shv, row, CA.slice(a, a + GSTEP)); job = sv; cols.push(...r.piece.cols); piece = r.piece; bz('sv gathered ' + a); } piece.cols = cols; }   /* Dec 23 (lead 11): the practice gathers a few columns at a time, a tapped step goes first in between: gathering all columns at once held a helper 30-60 ms on the first practice (Chromium taxi, Add Column 0.35 s after a summary waited for it). #gstep=0 = old way */
      else { const sv = job; job = null; wSave(self.__WN && WALL ? 1e9 : 0); piece = gatherPart(0, 0, n, P, shv, row, CA).piece; job = sv; } bz('sv gathered'); if (gap && !(await gap())) return; bz('sv assemble'); const wo = assemble([piece], names, kinds, ts); try { if (gap && nc > 4) { /* a few columns per pack, a step goes first in between (Dec 22, lead 10): the first practice pack of all columns held the helper 0.1 s and more */ for (let a = 0; a < nc; a += 4) { if (!(await gap())) return; const w4 = Object.create(null); for (const k of names.slice(a, a + 4)) w4[k] = wo[k]; bz('sv pack ' + a); await LfcPack.packBlock(w4, packOpts(opts, w4)); } } else await LfcPack.packBlock(wo, packOpts(opts, wo)); bz('sv packed'); } finally { globalThis.__TIER = undefined; globalThis.__FACTS = undefined; } if (self.__WN) await new Promise((r) => setTimeout(r, 0)); } }
  // ---- coordinator side ----
  // order: { O: owner per output row, S: shard id, R: row in shard } (the view's rows in output order); n rows
  // returns the packed batches in order through onBlock(b, r); resolves when all are in
  // batches: about 16,384 rows, their count a multiple of the owners so each owner packs the same number (taxi Save -5 to -9% in all 3 browsers)
  // packers: at most one per MIN_PACK rows of the view (at least 2, at most the owners). More owners than that only gather and send their pieces:
  // with many owners on few cores, every extra packer split the work into more, smaller, colder packBlock calls (WebKitGTK taxi Save 530 ms at 4 threads, 1742 at 16)
  // Packers = clamp(ceil(rows / 65,536), 2, about half the cores): one per 65,536 rows of the view, at least 2, and at most half of the reported threads (the rest collect rows, run the page and the coordinator).
  // Measured on a 4-core cloud machine only (taxi, 4 threads: 2 packers WebKitGTK 333 vs 425 ms with 3, Chromium 209 vs 229; 1 packer slower). With faked 8/16 threads on 4 real cores this rule gives 4-8 packers,
  // which is slower there; on real 8/16-thread machines it is not measured yet. The tester sweeps it with #packers=N (2, 3, 4, 6, ...): confirm the count on the owner's device before shipping.
  const MIN_PACK = /packrows(\d+)/.test(self.location.hash) ? +/packrows(\d+)/.exec(self.location.hash)[1] : 65536;
  const PFIX = /packers=(\d+)/.test(self.location.hash) ? +/packers=(\d+)/.exec(self.location.hash)[1] : 0;
  // Big views (every owner would pack at least 4 full batches): every owner packs. 30x taxi (6.0M rows, 3 owners on 4 cores), 2 rounds each: Save Chromium 6.6 -> 6.1 s,
  // Firefox 10.2 -> 8.8 s, WebKitGTK 7.3 -> 7.0 s. There the per-batch work is long, so the cold-call and split costs above do not matter. #packers=N still overrides.
  function packersFor(n, N) { if (PFIX) return Math.max(1, Math.min(N, PFIX)); if (!/nobigpack/.test(self.location.hash) && Math.ceil(n / BATCH) >= 4 * N) return N; if (PACKQ && !/oldpack/.test(self.location.hash) && n <= QUICK_PACK_MAX) return Math.max(1, Math.min(N, Math.max(2, Math.ceil(n / PACK_ROWS))));   /* quick tier, small views: one packing helper per 32,768 rows, up to every helper (Dec 10, 4 cores, quick Save + date change: e-com Save WebKitGTK 116 vs 164/140, Chromium 182 vs 198/198, Firefox 110 vs 116/130 ms; no gain with the default tier or at 10x) */
    const half = Math.max(2, (N + 1) >> 1); return Math.max(1, Math.min(N, Math.max(2, Math.min(Math.ceil(n / MIN_PACK), half)))); }
  let PACKQ = false; const PACK_ROWS = /packrows2=(\d+)/.test(self.location.hash) ? +/packrows2=(\d+)/.exec(self.location.hash)[1] : 32768, QUICK_PACK_MAX = 1 << 20;
  // each packer's first batch of a big view is small (Firefox 158, 10x taxi: the first packBlock call on a 131K-row batch took 0.65-1.4 s, Save 3.1 -> 2.7 s; Chromium and WebKitGTK level)
  const FS = /nofirstsmall/.test(self.location.hash) ? 0 : /firstsmall=(\d+)/.test(self.location.hash) ? +/firstsmall=(\d+)/.exec(self.location.hash)[1] : 16384;
  function plans(order, n, N) { const NP = packersFor(n, N); let bnd;
    if (FS && n >= 4 * NP * BATCH) { const rest = n - NP * FS, nr = NP * Math.ceil(rest / (NP * BATCH)), B = Math.ceil(rest / nr); bnd = [0]; for (let k = 1; k <= NP; k++) bnd.push(k * FS); for (let k = 1; k <= nr; k++) bnd.push(Math.min(n, NP * FS + k * B)); }
    else { const nb0 = NP * Math.ceil(n / (NP * BATCH)), B = Math.ceil(n / nb0); bnd = []; for (let k = 0; k <= nb0; k++) bnd.push(Math.min(n, k * B)); }
    const nb = bnd.length - 1, cnt = Array.from({ length: N }, () => new Int32Array(nb));
    for (let j = 0, b = 0; j < n; j++) { while (j >= bnd[b + 1]) b++; cnt[order.O[j]][b]++; }
    const P = cnt.map((c) => { const pb = new Int32Array(nb + 1); for (let b = 0; b < nb; b++) pb[b + 1] = pb[b] + c[b]; const m = pb[nb]; return { pb, at: pb.slice(0, nb), pos: new Int32Array(m), sh: order.PS ? null : new Int32Array(m), row: order.PR ? null : new Int32Array(m) }; });
    if (order.PS) { P.forEach((p, o) => { p.sh = order.PS[o].slice(); p.row = order.PR[o].slice(); }); for (let j = 0, b = 0; j < n; j++) { while (j >= bnd[b + 1]) b++; const p = P[order.O[j]]; p.pos[p.at[b]++] = j - bnd[b]; } return { nb, P }; }   /* compact sort order: each helper's rows in its own sorted order are exactly its lists */
    for (let j = 0, b = 0; j < n; j++) { while (j >= bnd[b + 1]) b++; const p = P[order.O[j]], i = p.at[b]++; p.pos[i] = j - bnd[b]; p.sh[i] = order.S[j]; p.row[i] = order.R[j]; }
    return { nb, P };
  }
  // owners: Worker[]; ports must already be wired (wirePorts); colInfo: { names, kinds, ts } from the shard plan
  function saveView(owners, order, n, colInfo, opts, onBlock, packers, ctl) { PACKQ = !!(opts && opts.tier === 'quick'); const sid = Math.random(), { nb, P } = plans(order, n, owners.length), np = packersFor(n, owners.length); let left = nb, dead = false;
    return new Promise((res, rej) => { if (!nb) return res(0);
      /* the Save made ahead stops when a step comes in (ctl.stop): helpers drop what they have not packed yet, and blocks still on their way are ignored */
      if (ctl) ctl.rush = () => { if (!dead && left) owners.forEach((w) => w.postMessage({ t: 'svRush', sid })); };
      const halt = (why) => { if (dead || left === 0) return; dead = true; owners.forEach((w) => { if (w.onmessage === w.__svOn) w.onmessage = w.__prevOn; }); owners.concat(packers || []).forEach((w) => w.postMessage({ t: 'svStop', sid })); rej(new Error(why)); };
      if (ctl) ctl.stop = () => halt('stopped');   /* a failed pack halts the same way: the other helpers used to go on waiting for its blocks, and the next Save (a second try for dates before 1970) never ended in about 1 of 4 (Dec 23) */
      if (packers) packers.slice(0, np).forEach((w) => { w.onmessage = (e) => { const d = e.data; if (d && d.t === 'svPacked' && d.sid === sid) { if (dead) return; onBlock(d.b, d.r); if (--left === 0) { owners.forEach((x) => { x.onmessage = x.__prevOn; }); res(nb); } } else if (d && d.t === 'svError') { if (d.sid == null || d.sid === sid) halt(d.message); } }; w.postMessage({ t: 'pkJob', sid, nb, np, names: colInfo.names, kinds: colInfo.kinds, ts: colInfo.ts, opts }); });
      owners.forEach((w, o) => { const prev = w.onmessage; w.onmessage = (e) => { const d = e.data; if (d && d.t === 'svPacked' && d.sid === sid) { if (dead) return; onBlock(d.b, d.r); if (--left === 0) { owners.forEach((x) => { x.onmessage = x.__prevOn; }); res(nb); } } else if (d && d.t === 'svError') { if (d.sid == null || d.sid === sid) halt(d.message); } else if (prev) prev(e); }; w.__prevOn = prev; w.__svOn = w.onmessage;
        const p = P[o]; w.postMessage({ t: 'saveView', sid, nb, np, dp: packers ? 1 : 0, plan: { pb: p.pb, pos: p.pos, sh: p.sh, row: p.row }, names: colInfo.names, kinds: colInfo.kinds, ts: colInfo.ts, opts, ahead: ctl ? 1 : 0 }, [p.pb.buffer, p.pos.buffer, p.sh.buffer, p.row.buffer]); }); });
  }
  // direct owner-to-owner ports, once after the owners start
  function wirePorts(owners, packers) { const N = owners.length, pt = Array.from({ length: N }, () => new Array(N).fill(null)), P = packers ? packers.length : 0, dp = owners.map(() => []), pk = Array.from({ length: P }, () => []);
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) { const ch = new MessageChannel(); pt[a][b] = ch.port1; pt[b][a] = ch.port2; }
    for (let a = 0; a < N; a++) for (let j = 0; j < P; j++) { const ch = new MessageChannel(); dp[a][j] = ch.port1; pk[j][a] = ch.port2; }
    owners.forEach((w, k) => w.postMessage({ t: 'svPorts', me: k, n: N, ports: pt[k], dports: P ? dp[k] : null }, pt[k].filter(Boolean).concat(dp[k])));
    for (let j = 0; j < P; j++) packers[j].postMessage({ t: 'svPorts', me: -1, n: N, ports: pk[j] }, pk[j]); }
  return { stopJob, rushJob, BATCH, tsTextCol, kindOf, ownerPorts, packerJob, ownerSave, warm, saveView, wirePorts, plans, gatherPart, assemble };
})();
if (typeof self !== 'undefined') self.RbSave = RbSave;
