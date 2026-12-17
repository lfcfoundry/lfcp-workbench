// LFCP Workbench rebuild: coordinator worker. Keeps only shard metadata; owners keep the rows.
const PWS = !/nopwshare/.test(location.hash);   /* page-load warm-up of the count module, shared with the helpers (WebKitGTK grants count 34.5 -> 23 ms, Arrow 27) */
'use strict';
/* Firefox 158 can freeze a worker for good inside new Worker() when that worker starts its own helpers (about 1 load in 40-60 here; a 10-line page with no Workbench code does it too). A page that loads rb/host.js (RbHost.attach) starts the helpers itself and hands this worker a port to each: mkW gives back a Worker-like object over that port. Other browsers, or no host page, or #nohost: plain nested workers as before. */
const FFX = /Firefox\//.test((self.navigator || {}).userAgent || '') && !/nohost/.test(location.hash); let HOST = false, HOST2 = false, hostId = 0;
self.addEventListener('message', (e) => { if (e.data && e.data.type === 'rbHost') { HOST = true; HOST2 = e.data.v >= 2; e.stopImmediatePropagation(); } });
function mkW(url, attach) { if (!(HOST && FFX)) return new Worker(url); const ch = new MessageChannel(), hid = ++hostId, p = ch.port1; let om = null; self.postMessage({ type: 'rbSpawn', hid, url: new URL(url, self.location.href).href, port: ch.port2, attach: !!attach }, [ch.port2]);
  return { postMessage: (m, t) => p.postMessage(m, t), get onmessage() { return om; }, set onmessage(f) { om = f; p.onmessage = f; }, addEventListener: (k, f, o) => { if (k === 'message') { p.addEventListener(k, f, o); p.start(); } }, removeEventListener: (k, f, o) => { if (k === 'message') p.removeEventListener(k, f, o); }, terminate: () => { p.onmessage = null; p.close(); self.postMessage({ type: 'rbKill', hid }); } }; }
importScripts('../vendor/lfcp/' + (/t18/.test(location.hash) ? '1.8.0d' : (/savetier/.test(location.hash) ? '1.7.2t' : /lib172/.test(location.hash) ? '1.7.2' : /lib181/.test(location.hash) ? '1.8.1' : '1.8.3') + (/zprof/.test(location.hash) ? 'p' : '')) + '/lfc-pack-format1.js', 'save.js', 'parse.js', 'unpack.js', 'pq.js'); const WBOOTMS = performance.now();   /* how long the coordinator took to load its scripts (timing lines only) */
// lfc-pack's WebAssembly compiled once here at page load and shared with every owner (LfcPack.modules; #noshmod turns it off). LfcPack.warmShared then warms it
// once here (about 50 ms of this thread). It was off in Firefox (12.5: whole job 789 vs 650 ms e-commerce); Dec 10, Firefox 158, 6 rounds with copies: whole job now 11-22% faster with it
// (e-commerce 362 vs 469 ms, taxi 744 vs 831, SEC 302 vs 383, grants 495 vs 575), so it is on everywhere. #noswarm turns it off
// e-commerce Save, warm before the file is picked: Chromium 160 vs 192 ms plain (DuckDB 168-197), WebKitGTK 250 vs 346 (DuckDB 378), Firefox 136 vs 128
const SWARM = !/noswarm/.test(location.hash);
const LMODS = /noshmod/.test(location.hash) ? null : LfcPack.modules();   /* the helpers get the modules at once; the warm-up below never holds them */
if (SWARM && LfcPack.warmShared) setTimeout(() => { if (impId == null && !headers || /swarmnow/.test(location.hash)) Promise.resolve(LMODS).then(() => LfcPack.warmShared(16384)).catch(() => {}); if (impId == null && !headers && !/noownwarm/.test(location.hash)) ownWarm(); }, /swarmnow/.test(location.hash) ? 0 : 400);   /* only when no file was picked in the first 0.4 s (a person picking a file takes longer): warming while a file is read made the table usable later (WebKitGTK e-commerce 510 vs 283 ms, lead 3 race 12.5) */
// The read-in WebAssembly reader is compiled once here and handed to every owner (rb/parse.js, rbparse.wasm; read-in thread).
const modP = fetch(new URL('rbparse.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)); modP.catch(() => {});
let pinfP = null;   // rb/pinf.wasm: the zip unpacker for pieces in parallel, compiled on the first zip
let PACKERS = null; let tsLen = [], owners = [], shardOwner = [], shardRows = [], headers = null, plan = null, srcName = '', srcSize = 0, srcFmt = 'csv';
const send = (type, id, d) => self.postMessage(Object.assign({ type, id }, d));
const tmark = (k) => self.postMessage({ type: 'tmark', k, t: Math.round(performance.now()) });
const nThreads = () => { const h = location.hash.match(/threads=(\d+)/); return h ? +h[1] : (self.navigator.hardwareConcurrency || 4); };
const NUM = /^-?(\d+\.?\d*|\.\d+)$/;
function detect(text) { const nl = text.indexOf('\n'); const line = text.slice(0, nl); const c = [',', '\t', ';', '|'].map((d) => line.split(d).length); const i = c.indexOf(Math.max(...c)); return [',', '\t', ';', '|'][i]; }
let legacyHold = null; let impId = null, impTok = null;   /* the import running now and its own token: Cancel clears the token, so a cancelled import that wakes later (after a new import began) stops instead of taking the new import's helpers */
/* Chromium (and Chrome, Edge, Android Chrome) lets one tab hold at most 124 WebAssembly memories, whatever the machine's memory (each one reserves a large address range). Every helper holds up to MEMPER of them and this thread about 10, so helpers plus spare helpers are kept to what fits; over the limit a helper cannot start and the import fails. #nomemcap = old way (no limit). */
const V8MEM = /Chrome\/|Chromium\//.test((self.navigator || {}).userAgent || '') && !/nomemcap/.test(location.hash), MEMCAP = 124, MEMBASE = 16, MEMPER = 12;
const memRoom = () => (V8MEM ? Math.floor((MEMCAP - MEMBASE) / MEMPER) : Infinity);   // helper threads (working plus spare) that fit in one tab
const ownerCap = () => Math.max(1, Math.min(ownerCap0(), memRoom()));
const ownerCap0 = () => { const nav = self.navigator || {}, mem = nav.deviceMemory, mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || ''); let n = Math.max(2, Math.min(nThreads() - 1, 12)); const cap = location.hash.match(/owners=(\d+)/); if (cap) return Math.max(1, Math.min(n, +cap[1])); /* tester switch #owners=N: at most N helpers (owner tester runs only; no automatic cap) */ if (/threads=/.test(location.hash)) return n; if (mem && mem < 8) return 2; if (mobile) n = Math.min(n, 4); return n; };   /* the current engine's device rules: 2 helpers under 8 GB, at most 4 on phones; desktops use their threads (up to 12) */
const readSrc = (rd, src) => rd.read().catch(() => { throw new Error(src.zcrc != null ? RbUnpack.ZIP_BAD : 'This .gz file is damaged or cut short.'); });   // a broken compressed stream reads as a damaged file
async function readPqFooter(file) {   // Parquet footer: columns and row groups (rb/pq.js)
  let n = Math.min(file.size, 1048576), tail = new Uint8Array(await file.slice(file.size - n).arrayBuffer());
  const fl = new DataView(tail.buffer, tail.byteLength - 8, 4).getUint32(0, true); if (fl + 8 > n && fl + 8 <= file.size) tail = new Uint8Array(await file.slice(file.size - fl - 8).arrayBuffer());
  return RbPq.PQ.readFooter(tail);
}
const pqOk = (ft) => ft.cols.length && ft.groups.length && ft.cols.every((c) => !c.nested && c.kind !== 'other' && c.kind !== 'decimal' && !c.tz);
const pqWidest = (a, b) => (!a ? b : a.kind === 'date' && b.kind === 'date' && (a.fmt & 15) === (b.fmt & 15) ? ((a.fmt >> 8) & 15) >= ((b.fmt >> 8) & 15) ? a : b : RbParse.widest(a, b));   // Parquet dates are the same epoch ms in every group: only the shown fraction can differ
let B0 = null, B0tok = 0;   /* block 0's columns, kept after a lazy open: page rows in block 0 come from here, not from a helper decoding the whole wide block again (#nob0rows = old way) */
async function doImport(m, src, qs) { tsNeg = null; B0 = null; B0tok++; IMP0 = true; if (/pwnow/.test(location.hash)) setTimeout(() => warmMerge().catch(() => {}), 0);   /* qs: quote state at each range start, known after a first pass found a cut inside quotes */   // src: an unpacked zip entry or .gz (RbUnpack.open), streamed to the owners range by range; else a plain CSV the owners read themselves
  impId = m.id; const tImp0 = performance.now(), tok = impTok = {}; const cut = () => impTok !== tok;
  let file = m.file, rd = null, acc = null; const pq = src && src.pq ? src.pq : null, lfc = !!(pq && pq.lfc); let lazy = lfc && LAZY() && !m.eager; lzOpen = lazy; if (pq) src = null; srcFmt = lfc ? 'lfcp' : pq ? 'parquet' : 'csv'; if (src) { srcName = src.name; rd = src.stream.getReader(); acc = new RbUnpack.Acc(); } else { srcName = file.name; srcSize = file.size; } tmark('boot');
  let head; if (pq) head = new Uint8Array(0); else if (src) { while (acc.n < 65536) { const { done, value } = await readSrc(rd, src); if (done) { acc.done = true; break; } acc.push(value); } head = acc.bytes(0, Math.min(acc.n, 65536)); } else head = new Uint8Array(await file.slice(0, 65536).arrayBuffer()); if (cut()) return;
  colEmpty = pq ? null : [];
  const S = pq ? { found: true, headers: pq.cols.map((c) => c.name), plan: pq.cols.map(() => ({ kind: 'text', fmt: 0 })), delim: ',', hdrEnd: 0, enc: 'utf-8' } : RbParse.sample(head, src ? acc.done && acc.n <= 65536 : file.size <= 65536, m.delimiter); if (!S.found) { legacyOpen = '(import)'; return toLegacy(m); }   /* no delimiter found (fixed-width text, one column): the current engine reads it */ headers = S.headers; plan = S.plan; const d = S.delim, dataStart = S.hdrEnd; let enc = S.enc; tmark('plan'); if (!parseFilter) import('../src/query/query.mjs').then((q) => { parseFilter ||= q.parseFilter; }, () => {});   // load the filter reader while the owners parse, so the first step does not wait for it
  if (lazy && !m.quiet) { pgServed = false; let tot = 0; for (const g of pq.groups) tot += g.rows; lzEarly = { R: pq.R, cols: pq.cols, total: tot, base: pq.groups.map((g, i, a) => a.slice(0, i).reduce((x, y) => x + y.rows, 0)) }; { const k = Math.min(128, pq.R.blocks[0].rows); const q0 = performance.now(); lzEarly.pre0 = pq.b0p || pq.R.columns(0, { text: 'bytes' }); if (/lzlog/.test(location.hash)) lzEarly.pre0.then(() => fetch('/post', { method: 'POST', body: JSON.stringify({ pre0: Math.round(performance.now() - q0), at: Math.round(performance.now() - tImp0) }) })); lzEarly.pre = lzEarly.pre0.then((b) => b, () => null); { const cols0 = pq.cols, n0 = pq.R.blocks[0].rows, tk = B0tok; lzEarly.pre.then((b) => { if (b && tk === B0tok) B0 = { b, cols: cols0, n: n0 }; }); } lzEarly.preN = k; } earlySent = true; lzEarly.entryColumns = pq.entryColumns; if (pq.pick) pickDone(m, pq, tot, tImp0, lzEarly.pre); else send('opened', m.id, { name: srcName, total: tot, columns: pq.entryColumns, rebuild: true, early: true, ms: Math.round(performance.now() - tImp0) }); }   /* a saved file shows at once: the first page comes from block 0 here while the owners start */
  if (lazy && earlySent && !pgServed && !/noownlate/.test(location.hash)) { await new Promise((r) => { firstPg = r; setTimeout(r, 40); }); firstPg = null; if (cut()) return; }   /* a saved file: the helpers start after the page has its first rows (or 40 ms); starting them first held the first page 10-30 ms in Firefox (#noownlate = old way) */
  const mod = await modP; if (cut()) return;
  const body = Math.max(1, (src ? (src.size != null ? src.size : file.size * 6) : file.size) - dataStart), N0 = ownerCap(), RANGE = Math.max(1 << 20, Math.min(+((/wrange=(\d+)/.exec(location.hash) || [])[1] || 4) << 20, Math.ceil(body / (N0 * 3)))) /* #wrange=N: pieces up to N MB (default 4; 16 made wide saves reopen faster but a fresh grants import 22% slower in Chromium) */, N = pq ? Math.max(1, Math.min(N0, pq.groups.length)) : Math.max(1, Math.min(N0, Math.ceil(body / RANGE)));   owners.forEach((w) => w.terminate()); owners = [];   // every owner gets about 3 ranges of 1-4 MB; never an owner with nothing
  for (let i = 0; i < N; i++) owners.push(SPARE.length ? SPARE.pop() : mkW('owner.js' + location.hash)); if (PWS && PMOD) { const pm = PMOD; owners.forEach((w) => w.postMessage({ t: 'pairsmod', mod: pm })); }   /* only a module the page-load warm-up already compiled: no compile on the import's path */ if (LMODS) LMODS.then((mods) => owners.forEach((w) => w.postMessage({ t: 'lfcmods', mods })));
  /* Giant files in WebKitGTK (it closes a tab above 8 GB on machines with 16 GB or less): a small memory budget per helper (set-aside columns packed again, owner.js deepShard) and separate
     Save packers (their own small heaps, so WebKitGTK collects Save's per-batch garbage). Only when the file would parse to more than about 2 GB; #forcegiant / #nogiant to test. */
  const GIANT = !/nogiant/.test(location.hash) && (/forcegiant/.test(location.hash) || (!(self.navigator && self.navigator.deviceMemory) && !/Firefox\//.test((self.navigator && self.navigator.userAgent) || '') && body > +((/giantmb=(\d+)/.exec(location.hash) || [])[1] || 1800) * 1048576));
  if (/dpack/.test(location.hash) || GIANT) { if (PACKERS) PACKERS.forEach((w) => w.terminate()); PACKERS = owners.map(() => new Worker('packer.js' + location.hash)); if (LMODS) LMODS.then((mods) => PACKERS.forEach((w) => w.postMessage({ t: 'lfcmods', mods }))); }
  else if (PACKERS) { PACKERS.forEach((w) => w.terminate()); PACKERS = null; }
  RbSave.wirePorts(owners, PACKERS);   // direct owner-to-owner ports for Save of a sorted view
  const per = owners.map(() => []); shardOwner = []; let id = 0;
  if (pq) for (; id < pq.groups.length; id++) { const o = lazy ? Math.floor(id * N / pq.groups.length) : id % N; per[o].push({ id, g: pq.groups[id] }); shardOwner[id] = o; }
  else if (!src) for (let b = dataStart; b < file.size; b += RANGE, id++) { const o = id % N; per[o].push(qs ? [b, Math.min(file.size, b + RANGE), id, qs[id], qs[id + 1] | 0] : [b, Math.min(file.size, b + RANGE), id]); shardOwner[id] = o; }
  shardRows = new Array(id).fill(0); let left = N, qnl = false; const qpar = []; const stats = [], shardPlans = [], rcrc = [], badBy = []; let headCrc = 0, zipDone = false; const zd = new Map(), ZD = (k) => { let d = zd.get(k); if (!d) { d = {}; d.p = new Promise((r) => { d.res = r; }); zd.set(k, d); } return d; };
  const done = new Promise((res, rej) => {
    let progDone = 0, progAt = performance.now();   // progress for the page's bar and status line, at most every 100 ms
    LC = new Map();
    owners.forEach((w, o) => { w.onmessage = (e) => { const x = e.data; if (x.t === 'labcount') return labIn(x); if (x.t === 'meta') { if (x.meta) noteTsNeg(x.meta, x.plan); if (x.meta && colEmpty) { for (let c = 0; c < x.meta.length; c++) if (!x.meta[c] || x.meta[c].empty === undefined) { colEmpty = null; break; } else if (x.meta[c].empty) colEmpty[c] = 1; } else colEmpty = null; shardRows[x.id] = x.n; if (x.qh != null) qpar[x.id] = [x.qh, x.qb]; progDone++; const now = performance.now(); if (now - progAt > 100) { progAt = now; let rr = 0; for (const v of shardRows) rr += v || 0; send('progress', m.id, { rows: rr, bytes: Math.min(body, progDone * RANGE), total: body }); } if (x.plan) shardPlans.push(x.plan); if (x.bad != null) badBy[x.id] = x.bad; if (x.enc && x.enc !== enc) enc = 'windows-1252'; if (x.crc != null) rcrc[x.id] = [x.crc, x.len]; } else if (x.t && x.t[0] === 'z') ZD(x.t + x.i).res(x); else if (x.t === 'parsed') { stats.push(x); if (--left === 0) res(); } else if (x.t === 'pqerr') rej(Object.assign(new Error(x.message), { pqFallback: x.message === 'pqfallback' })); };
      w.postMessage({ t: 'parse', nOwners: N, giant: GIANT, stream: !!src, pq: !!pq && !lfc, lfc, lazy, foot: lazy ? pq.foot : null, cols: pq ? pq.cols : null, groups: pq ? per[o] : null, file, ranges: pq ? [] : per[o], noPrepack: lfc || /noprepack/.test(location.hash), mod, headers, plan, delim: d, enc, dataStart, popts: { level: 3, blockBytes: 2097152, share: false } }); });
  });
  if (lazy) { let plan0; try { const b0 = await (lzEarly ? lzEarly.pre0 : pq.R.columns(0, { text: 'bytes' })); await new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });   /* a first page waiting on block 0 is answered before the plan is worked out */ if (earlySent && !pgServed && !/noplanlate/.test(location.hash)) await new Promise((r) => { firstPg = r; setTimeout(r, 40); });   /* the plan waits until the page has its first rows (or 40 ms): open, first query and first page come first (#noplanlate = old way) */ firstPg = null; const pl0 = performance.now(); if (/noplanyield/.test(location.hash)) plan0 = RbParse.lfcPlan(b0, pq.cols, pq.R); else { plan0 = []; for (const col of pq.cols) { plan0.push(RbParse.lfcPlan(b0, [col], pq.R)[0]); await new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); }); } }   /* one column at a time: the page's open, first query and first page are answered between columns instead of waiting 10-15 ms for the whole plan (#noplanyield = old way) */ if (/lzlog/.test(location.hash)) fetch('/post', { method: 'POST', body: JSON.stringify({ planMs: Math.round(performance.now() - pl0) }) }); } catch (e) { plan0 = null; }   /* the plan from block 0, made once here while the owners open the file, then handed to all of them */
    if (!plan0) { owners.forEach((w) => w.terminate()); owners = []; lzOpen = false; return doImport(Object.assign({}, m, { eager: true, quiet: m.quiet || earlySent }), { pq }); }
    owners.forEach((w) => w.postMessage({ t: 'lzplan', plan: plan0 })); }
  if (src && src.comp && src.size != null && /zippieces/.test(location.hash)) {   // OFF by default: on the 4-core test machine pieces were slower (unpacking and reading share the cores); meant for 8+ thread devices, unmeasured there yet   // zip (deflate): every owner unpacks one piece of the compressed entry at once (rb/pinf.c), resolves it with the previous piece's last 32 KiB, and parses its own lines
    rd.cancel().catch(() => {}); const pmod = await (pinfP ||= fetch(new URL('pinf.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b))), K = N, csz = src.csz;
    owners.forEach((w, i) => w.postMessage({ t: 'zpiece', i, comp: src.comp, csz, from: Math.floor(csz * i / K) * 8, stop: i + 1 < K ? Math.floor(csz * (i + 1) / K) * 8 : 0xffffffff, est: Math.ceil(src.size / K * 1.6) + (4 << 20), pmod, dataStart, RANGE }));
    const dec = await Promise.all(owners.map((w, i) => ZD('zdec' + i).p)); let T = 0; const Ts = [];
    for (let i = 0; i < K; i++) { const x = dec[i]; if (x.err || (i + 1 < K ? x.end !== dec[i + 1].start : !x.fin)) throw new Error('rbzip: pieces did not join (' + i + ')'); Ts.push(T); T += x.n; }
    if (T !== src.size) throw new Error('The zip entry did not unpack to its recorded size.');
    tmark('unpacked'); let prev = null; for (let i = 0; i < K; i++) { owners[i].postMessage({ t: 'zwin', prev, T: Ts[i] }); prev = (await ZD('ztail' + i).p).tail; }
    const cuts = await Promise.all(owners.map((w, i) => ZD('zcuts' + i).p)); let c = 0; for (const x of cuts) c = RbUnpack.combine(c, x.crc, x.len); if (c !== src.zcrc) throw new Error(RbUnpack.ZIP_BAD);
    let base = 0; for (let i = 0; i < K; i++) { owners[i].postMessage({ t: 'zgo', base, next: i + 1 < K ? cuts[i + 1].head : null }); for (let k = 0; k < cuts[i].m; k++) { shardOwner[base + k] = i; shardRows[base + k] = 0; } base += cuts[i].m; }
    id = base; srcSize = src.size; zipDone = true; owners.forEach((w) => w.postMessage({ t: 'end' }));
  } else if (src) {   // same ranges and line cuts as a plain CSV of the unpacked text (range k: from the line after dataStart + k*RANGE to the line end at/after the next boundary)
    headCrc = src.crc != null ? RbUnpack.crc32(acc.bytes(0, dataStart)) : 0;
    let s = dataStart, b1 = dataStart + RANGE; let lastYield = -1;
    const yieldTask = () => new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); });
    const emit = (e, last) => { e = Math.max(e, s); const o = id % N, bytes = acc.bytes(s, e); shardOwner[id] = o; shardRows[id] = 0; owners[o].postMessage({ t: 'bytes', id, bytes, crc: src.crc != null, range: [b1 - RANGE, last ? Math.min(b1, acc.n) : b1] }, [bytes.buffer]); id++; s = e; b1 += RANGE; acc.drop(s); };
    for (;;) {
      let e; while (s < acc.n && (e = acc.lineEnd(b1)) >= 0) emit(e, false);
      if (id !== lastYield) { lastYield = id; await yieldTask(); }   // let this thread's task queue run: the owners only start (and take their ranges) when it does; without this they started after the whole unpack (taxi zip: +0.3 s)
      if (acc.done) { if (s < acc.n) emit(acc.n, true); break; }
      const { done: dn, value } = await readSrc(rd, src); if (dn) { acc.done = true; continue; } acc.push(value);
    }
    srcSize = acc.n; if (src.size != null && acc.n !== src.size) throw new Error('The zip entry did not unpack to its recorded size.');
    owners.forEach((w) => w.postMessage({ t: 'end' }));
  }
  await done; if (lfc && PH) PH.parsed = performance.now() - PH.t0;
  if (!src && !qs && qpar.length) { let P = 0, bad = false; for (let k = 0; k < qpar.length; k++) { const q = qpar[k]; if (!q) { bad = true; break; } if (k && (P ^ q[0])) { bad = true; break; } P ^= q[1]; }   /* a cut inside a quoted cell (a line break inside quotes): this file is read by the current engine, whole */
    if (bad) { const st = [0]; let Q = 0; for (let k = 0; k < qpar.length; k++) { if (!qpar[k]) { owners.forEach((w) => w.terminate()); owners = []; legacyOpen = '(import)'; return toLegacy(m); } Q ^= qpar[k][1]; st.push(Q); }   /* read again with each cut moved to the first line end outside quotes */
      owners.forEach((w) => w.terminate()); owners = []; return doImport(m, src, st); } }
  if (src && src.crc != null && !zipDone) { let c = headCrc; for (let k = 0; k < id; k++) { const r = rcrc[k] || [0, 0]; c = RbUnpack.combine(c, r[0], r[1]); } if (c !== src.crc) throw new Error(RbUnpack.ZIP_BAD); }   // the zip entry's CRC-32 from the owners' ranges
  let final = pq ? null : plan; for (const sp of shardPlans) final = pq ? (final ? final.map((p, c) => pqWidest(p, sp[c])) : sp) : final.map((p, c) => RbParse.widest(p, sp[c]));
  if (lfc && shardPlans.some((sp) => sp.some((p, c) => p.kind === 'date' && (final[c].kind !== 'date' || final[c].fmt !== p.fmt)))) throw Object.assign(new Error('pqfallback'), { pqFallback: true });   // a saved file whose dates read differently in different blocks: the current engine opens it
  if (!pq) { let bad = 0, nr = 0; for (const b of badBy) bad += b || 0; for (const v of shardRows) nr += v || 0;
    if (nr >= 20 && bad > 0.3 * nr) throw new Error(await firstBadLine(src ? null : file, S));   // mostly rows of the wrong width: not a table to tidy (as the current engine decides); name the first such line
  }
  if (pq) srcSize = file.size;
  if (lazy) plan = final; else { plan = final; let wait = N; await new Promise((res) => owners.forEach((w) => { const prev = w.onmessage; w.onmessage = (e) => { if (e.data.t === 'replanned') { w.onmessage = prev; if (--wait === 0) res(); } else if (prev) prev(e); }; w.postMessage({ t: 'replan', plan, enc }); })); }
  if (lfc && PH) PH.replan = performance.now() - PH.t0; lastFk = null; lastGroup = null; hookOwners(); columns = headers.map((h, c) => ({ name: h, type: colType(c), kind: plan[c].kind })); viewCount = 0; filtered = false; order = null; if (/pqwarm/.test(location.hash)) setTimeout(() => askAll({ op: 'pqwarm' }).catch(() => {}), 0);
  importGen++; storeUrgent = false; const gen = importGen; storeDone = null; if (lfc) { storeDone = { name: srcName, file: async () => file }; storeP = Promise.resolve(storeDone); } else storeP = /nostore/.test(location.hash) ? null : storeTable(gen).catch(() => null).then((r) => { if (gen === importGen) storeDone = r; return r; }); if (storeP) { const src0 = srcName, p0 = storeP, st = ALIAS.get(src0) || []; const it = { p: p0 }; st.push(it); ALIAS.set(src0, st); p0.then((r) => { if (r && r.name) it.name = r.name; else { const k = st.indexOf(it); if (k >= 0) st.splice(k, 1); if (!st.length && ALIAS.get(src0) === st) ALIAS.delete(src0); } }); }   /* the page knows this table by its file name until storing gives it the stored name */
  tmark('parsed'); const rows = shardRows.reduce((a, b) => a + b, 0);
  if (lfc && /lzlog/.test(location.hash)) fetch('/post', { method: 'POST', body: JSON.stringify({ ready: Math.round(performance.now() - tImp0), ph: PH && Object.fromEntries(Object.entries(PH).filter(([k]) => k !== 't0').map(([k, v]) => [k, Math.round(v)])), lag: stats.map((s) => s.at0 ? Math.round(s.at0 - performance.timeOrigin - tImp0) : null), fin: stats.map((s) => s.at1 ? Math.round(s.at1 - performance.timeOrigin - tImp0) : null) }) });
  if (lfc) { impId = null; if (m.quiet || earlySent) { earlySent = false; return; } if (pq.pick) return pickDone(m, pq, rows, tImp0, pq.b0p); return send('opened', m.id, { name: srcName, total: rows, columns: pq.entryColumns, rebuild: true, ms: Math.round(performance.now() - tImp0), timing: { lag: stats.map((s) => s.at0 ? Math.round(s.at0 - performance.timeOrigin - PH.t0) : null), fin: stats.map((s) => s.at1 ? Math.round(s.at1 - performance.timeOrigin - PH.t0) : null), ph: PH && Object.fromEntries(Object.entries(PH).filter(([k]) => k !== 't0').map(([k, v]) => [k, Math.round(v)])), owners: N, shards: id, parse: stats.map((s) => Math.round(s.parseMs)), read: stats.map((s) => Math.round(s.readMs)) } }); }   // a saved file opened: answer as the current engine does
  send('live', null, { name: srcName, rows });
  if (cut()) return; impId = null;
  const sample = await viewSlice(0, 20).then((v) => v.rows.map((r) => Object.fromEntries(headers.map((h, c) => [h, r[c]])))).catch(() => []);
  if (enc === 'windows-1252') send('notice', m.id, { text: 'This file is not UTF-8, so it was read as Windows-1252.' });   // as the current engine says it
  send('done', m.id, { dataset: { name: srcName, source: srcName, rows, bytes: 0, storage: 'this tab (written to browser storage when the page is idle)', delimiter: S.delim === '\t' ? 'TAB' : S.delim, columns: headers.map((h, c) => Object.assign({ name: h, type: oldType(c), nullable: colNullable(c), kind: plan[c].kind }, plan[c].kind === 'number' && plan[c].fmt ? { decimals: plan[c].fmt } : {})), sample, validation: { ok: true, level: 'the rebuilt reader (cells kept in memory)' }, ms: Math.round(performance.now() - tImp0), plan: plan.map((p) => p.kind === 'whole' || p.kind === 'number'), parallel: N > 1, segmented: id > 1, redos: 0, rebuild: true, timing: { lag: stats.map((s) => s.at0 ? Math.round(s.at0 - performance.timeOrigin - tImp0) : null), fin: stats.map((s) => s.at1 ? Math.round(s.at1 - performance.timeOrigin - tImp0) : null), born: stats.map((s) => s.born ? Math.round(s.born - performance.timeOrigin - tImp0) : null), boot: stats.map((s) => s.boot != null ? Math.round(s.boot) : null), coord: [Math.round(WBOOTMS), Math.round(tImp0)], ph: PH && Object.fromEntries(Object.entries(PH).filter(([k]) => k !== 't0').map(([k, v]) => [k, Math.round(v)])), owners: N, shards: id, parse: stats.map((s) => Math.round(s.parseMs)), read: stats.map((s) => Math.round(s.readMs)) } } });   // the answer the page waits for ('done', as the current engine sends); the table is usable now
}
// Storing: at idle the owners' pre-packed pieces are written, in file order, to browser storage as an ordinary stored dataset (the same folder and catalog as the current engine),
// so the saved-datasets list and reopening work as before. A later Save of the whole table (no derived columns) hands over the stored file: nothing is packed twice.
const DIR = 'lfcfoundry-workbench', CATALOG = 'catalog.json'; let storeP = null, stored = null;
// Saved files kept in this tab when the browser has no storage (WebKitGTK here): name -> { file, entry }. They join the saved-datasets list and open like stored ones.
const MEMF = new Map();
function memKeep(name, blob, entry) {   /* a save kept in this tab (no browser storage, as in WebKitGTK): a moment later, while nothing else runs, its footer and first block are read, so opening it later shows rows at once (#nopreopen turns this off) */
  const ent = { file: new File([blob], name), entry: Object.assign(entry, { storage: 'memory, this tab only' }) }; for (const v of MEMF.values()) { v.pre = null; v.bytes = null; } MEMF.set(name, ent);
  if (!LAZY() || /nopreopen/.test(location.hash)) return;
  setTimeout(() => { if (MEMF.get(name) !== ent) return; ent.pre = (async () => { await LfcPack.init(); const seen = [], rdc = (o, n) => ent.file.slice(o, o + n).arrayBuffer().then((b) => { const u = new Uint8Array(b); seen.push([o, u]); return u; }); rdc.size = ent.file.size;
    const R = await LfcPack.open(rdc); const b0 = R.columns(0, { text: 'bytes' }); await b0; if (!/nospareopen/.test(location.hash)) sparePre({ t: 'lzpre', name, file: ent.file, foot: seen });   /* the spare helpers read the footer now too, so opening this save later does not wait for them (WebKitGTK: 11-30 ms per helper); #nospareopen = off */
    if (!/noonep|nomembytes/.test(location.hash) && entry.columns && entry.columns.length > 24 && ent.file.size <= 67108864) ent.bytes = new Uint8Array(await ent.file.arrayBuffer());   /* wide save: its bytes are kept here too, so a summary after opening it reads nothing (see onePlace); reading it during the open slowed the filter step in WebKitGTK; #nomembytes = off */
    return { R, seen, b0 }; })(); ent.pre.catch(() => {}); }, 300); }
function spareFoot(name, blob) {   /* a save kept in browser storage: a moment later its footer is read from the saved bytes and handed to the spare helpers, so opening it later does not wait for each helper to read it (#nospareopen = off) */
  if (!LAZY() || /nospareopen|nopreopen/.test(location.hash)) return;
  setTimeout(async () => { try { if (!SPARE.length && !(headers && headers.length > 24 && !/nosavepre/.test(location.hash))) return; await LfcPack.init(); const file = new File([blob], name), seen = [], rdc = (o, n) => file.slice(o, o + n).arrayBuffer().then((b) => { const u = new Uint8Array(b); seen.push([o, u]); return u; }); rdc.size = file.size; const R = await LfcPack.open(rdc);
    if (SPARE.length) sparePre({ t: 'lzpre', name, file, foot: seen });
    if (!/nosavepre/.test(location.hash) && headers && headers.length > +((/savepremin=(\d+)/.exec(location.hash) || [])[1] || 0)) { const b0 = R.columns(0, { text: 'bytes' }); b0.catch(() => {}); SAVEPRE = { name, size: file.size, pre: b0.then(() => ({ R, seen: seen.slice(), b0 })) }; SAVEPRE.pre.catch(() => {}); }   /* the newest save's footer and first block, decoded at this quiet moment: opening it later starts its first rows and column plan at once (Dec 12: every table, not only wide ones (#savepremin=N = only above N columns, the old rule was 24): a reopen 1.5 s after Save showed its first rows in Chromium taxi 15 vs 69 ms, e-com 12 vs 39, with the reopen flow level); #nosavepre = off */
  } catch {} }, 300); }
let SAVEPRE = null;
let spareQ = null; function sparePre(msg) { spareQ = msg; if (idleOn) spareFlush(); }   /* handed to the spare helpers only once the page is idle, so they never compete with a running step (the newest save only) */
function spareFlush() { const msg = spareQ; if (!msg || !idleOn || !SPARE.length) return; spareQ = null; for (const w of SPARE) w.postMessage(msg); }
async function findSaved(name) {
  const mf = MEMF.get(name); if (mf) return mf;
  const cc = CATC.get(name); if (cc && !/nocatc/.test(location.hash)) { try { return { file: await (await cc.dir.getFileHandle(name)).getFile(), entry: cc.entry }; } catch { CATC.delete(name); } }   /* saved in this tab: its catalog entry is already known, so the saved-files list is not read again (Chromium e-com first rows 4-5 ms; #nocatc = old way) */
  try { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR), cat = JSON.parse(await (await (await dir.getFileHandle(CATALOG)).getFile()).text()), entry = cat.find((c) => c.name === name);
    return entry ? { file: await (await dir.getFileHandle(name)).getFile(), entry } : null; } catch { return null; }
}
// Open a saved LFCP file in the rebuild: each flat block becomes one shard in an owner (owner.js lfcShard), like Parquet row groups; anything else (nested or exact-mode blocks, more than one table, dates it cannot read back exactly) throws, and the current engine opens it
let PH = null, lzOpen = false, lzEarly = null, earlySent = false, lzWait = null, lzQueued = 0;
const noFilter = (f) => Object.values(f || {}).every((v) => v == null || String(v).trim() === '');
const earlyOk = (m) => lzEarly && !lzQueued && ((m.type === 'query' && !m.allRows && !(m.sort && m.sort.col != null) && (noFilter(m.filters) || earlyAllPass(m.filters))) || m.type === 'page');
function earlyAllPass(f) {   /* (saved files) a number filter that every row passes by the file's own block ranges (each block full, its lowest and highest inside the filter): answered at once like no filter, as the current engine does, instead of waiting for the owners to finish opening; #noearlyfil = wait */
  const E = lzEarly; if (/noearlyfil/.test(location.hash) || !parseFilter || !E || !E.R.zone) return false;
  for (const [name, text] of Object.entries(f || {})) { const c = E.cols.find((x) => x.name === name); if (!c || (c.type !== 'integer' && c.type !== 'number')) return false;
    const r = parseFilter(text, 'number'); if (!r || r.error || !r.filter) return false; const q = r.filter, op = q.op, v = q.value; if (q.kind !== 'num' || (op !== 'gt' && op !== 'gte' && op !== 'lt' && op !== 'lte') || typeof v !== 'number' || v !== v) return false;
    const s = c.decimals ? 10 ** c.decimals : 1;
    for (let i = 0; i < E.R.blocks.length; i++) { const z = E.R.zone(i, name); if (!z || z.count !== E.R.blocks[i].rows) return false; const lo = z.min / s, hi = z.max / s; if (!(op === 'gt' ? lo > v : op === 'gte' ? lo >= v : op === 'lt' ? hi < v : hi <= v)) return false; } }
  return true; }
let firstPg = null, pgServed = false;
async function earlyDo(m) {   /* before the owners are ready: the whole table in file order; a page is read from the blocks here (only its rows), shown as the owners would show it */
  const E = lzEarly, t0 = performance.now();
  if (m.type === 'query') return send('queried', m.id, { count: E.total, total: E.total, errors: [], ms: Math.round(performance.now() - t0), decodedAll: false });
  const a = Math.max(0, m.start | 0), b = Math.min(E.total, a + (m.count | 0)), rows = new Array(Math.max(0, b - a)), jobs = [];
  for (let i = 0; i < E.base.length; i++) { const lo = Math.max(a, E.base[i]), hi = Math.min(b, E.base[i] + E.R.blocks[i].rows); if (lo >= hi) continue; const pos = []; for (let g = lo; g < hi; g++) pos.push(g - E.base[i]);
    jobs.push((i === 0 ? E.pre.then((b) => (b ? earlyFromCols(b, E.cols, lo, hi) : E.R.block(i, { rows: pos }))) : E.R.block(i, { rows: pos })).then((objs) => { objs.forEach((o, j) => { rows[lo - a + j] = E.cols.map((c) => earlyCell(c, o[c.name])); }); })); }
  await Promise.all(jobs); if (/lzlog/.test(location.hash)) fetch('/post', { method: 'POST', body: JSON.stringify({ earlyPage: Math.round(performance.now() - t0) }) }); send('paged', m.id, { start: a, rows, numbers: Array.from(rows, (_, i) => a + i + 1) }); pgServed = true; if (firstPg) firstPg();
}
const earlyDec = new TextDecoder();
function earlyFromCols(b, cols, lo, hi) {   /* rows lo..hi of block 0 from its columns (one columnar read of the block is quicker than making row objects: Chromium taxi 11-24 ms against 40) */
  const out = []; for (let r = lo; r < hi; r++) { const o = {}; for (const c of cols) { const v = b.cols[c.name]; let x = null;
    if (v == null) x = null; else if (ArrayBuffer.isView(v) || Array.isArray(v)) x = v[r]; else if (v.ids && v.labels) { const k = v.ids[r], L = v.labels; x = earlyDec.decode(L.bytes.subarray(L.start[k], L.end[k])); } else if (v.bytes) x = v.end[r] > v.start[r] || !v.nulls ? earlyDec.decode(v.bytes.subarray(v.start[r], v.end[r])) : null;
    o[c.name] = x; } out.push(o); } return out; }
function earlyCell(c, v) { if (v == null) return ''; if (typeof v === 'number') { if (v !== v) return ''; const x = c.decimals ? v / 10 ** c.decimals : v, show = c.decimals || c.fmt || 0; return show && c.type === 'number' ? x.toFixed(show) : String(x); } return String(v); }
const LAZY = () => !/nolazyopen/.test(location.hash);   /* saved files open lazily by default (Dec 11; was #lazyopen): #nolazyopen = read every block at open */
/* A lazily opened file whose later blocks do not fit the plan made from block 0 (dates written another way): the file is read again whole (each block its own plan, as before), then the step runs again */
async function lzRedo(m, f) { lzOpen = false; const name = srcName; owners.forEach((w) => w.terminate()); owners = []; await openSaved({ id: m.id, name, eager: true, quiet: true }); return f(m); }
async function openSaved(m) {
  const p0 = performance.now(); const got = await findSaved(m.name); if (!got) throw new Error('not here'); PH = { find: performance.now() - p0 };
  const sp = !got.pre && SAVEPRE && SAVEPRE.name === m.name && got.file && got.file.size === SAVEPRE.size ? SAVEPRE.pre : null; if (sp) SAVEPRE = null;
  const pre = got.pre ? await got.pre.catch(() => null) : sp ? await sp.catch(() => null) : null; got.pre = null;   // read ahead after the save (memKeep): used once
  let seen = [], R, b0p = null; if (pre) { seen = pre.seen; R = pre.R; b0p = pre.b0; } else { const rdc = (o, n) => got.file.slice(o, o + n).arrayBuffer().then((b) => { const u = new Uint8Array(b); seen.push([o, u]); return u; }); rdc.size = got.file.size;
  await LfcPack.init(); R = await LfcPack.open(rdc); } PH.foot = performance.now() - p0; PH.t0 = p0;
  if (!R.blocks.length || R.blocks.some((b) => b.kind !== 'f' || b.table)) throw new Error('not flat');
  const cols = got.entry.columns.map((c) => ({ name: c.name, type: c.type, decimals: c.decimals || 0, fmt: c.fmt || 0 }));
  const file = got.file instanceof File && got.file.name === m.name ? got.file : new File([got.file], m.name);
  await doImport({ id: m.id, type: 'import', file, eager: m.eager, quiet: m.quiet }, { pq: { lfc: true, R, b0p, foot: seen, cols, entryColumns: got.entry.columns, groups: R.blocks.map((b, i) => ({ blk: i, rows: b.rows, off: b.offset, len: b.length })) } });
  OPF = { gen: importGen, file, cols, bytes: got.bytes || null }; if (!/opidle/.test(location.hash)) opPrefetch();   // wide files: the file read starts at once (off this thread); #opidle = wait for a quiet moment   // one place: this saved file can be summarized here from the file itself (see onePlace)
}
// A .lfcp file picked from disk (Dec 11): opened in the rebuild the way a saved file is (lazily, each flat block one shard), not read by the current engine. The file carries no column types
// (the rebuild writes none), so they come from block 0: numbers saved as whole numbers within 32 bits are 'integer', numbers saved as floating point (as the rebuild saves every 'number' column, whole-looking or not) 'number' (shown shortest, as a reopened save shows them), text that reads as a date 'date'
// (the owners check every date and hand the file to the current engine if one does not print back the same), other text 'string'. #nolfcpick = the current engine reads it
function pickCols(b, R) {
  const dec = new TextDecoder(), cols = [], zc = R && R.zone && !/nozonecols/.test(location.hash);
  for (const name of Object.keys(b.cols)) { const v = b.cols[name]; let type = 'string', fmt = 0;
    const z = zc && ArrayBuffer.isView(v) && !(v instanceof BigInt64Array || v instanceof BigUint64Array) ? R.zone(0, name) : null;   /* a typed number column: its kind from the array type and its range and empty count from the footer, no scan of 32,768 cold values (4-6 ms on a first open; #nozonecols = old way) */
    if (z && typeof z.min === 'number' && typeof z.max === 'number' && typeof z.count === 'number') { const flt = v instanceof Float64Array || v instanceof Float32Array; cols.push({ name, type: !flt && z.min >= -2147483648 && z.max <= 2147483647 ? 'integer' : 'number', decimals: 0, fmt: 0, nul: flt ? z.count < v.length : false }); continue; }
    if (ArrayBuffer.isView(v) || Array.isArray(v)) { if (v instanceof BigInt64Array || v instanceof BigUint64Array) throw new Error('64-bit numbers');
      let whole = true, mn = Infinity, mx = -Infinity;
      for (let i = 0; i < v.length; i++) { const x = v[i]; if (x == null || x !== x) continue; if (typeof x !== 'number') { if (typeof x === 'string') { type = 'string'; whole = null; break; } throw new Error('cell kind'); } if (x < mn) mn = x; if (x > mx) mx = x; if (whole && !Number.isInteger(x)) whole = false; }
      if (whole !== null) type = whole && !(v instanceof Float64Array || v instanceof Float32Array) && mn >= -2147483648 && mx <= 2147483647 ? 'integer' : 'number'; fmt = 0; }
    else { let first = ''; if (v && v.ids && v.labels) { const L = v.labels; for (let k = 0; k < L.start.length && !first; k++) first = dec.decode(L.bytes.subarray(L.start[k], L.end[k])); } else if (v && v.bytes) { for (let i = 0; i < v.start.length && !first; i++) first = dec.decode(v.bytes.subarray(v.start[i], v.end[i])); }
      if (first && RbParse.guessDate([first])) type = 'date'; }
    let nul = false; if (ArrayBuffer.isView(v)) { if (v instanceof Float64Array || v instanceof Float32Array) for (let i = 0; i < v.length && !nul; i++) nul = v[i] !== v[i]; } else if (Array.isArray(v)) nul = v.some((x) => x == null || x !== x || x === ''); else if (v && v.ids && v.labels) { const L = v.labels; for (let k = 0; k < L.start.length && !nul; k++) nul = L.end[k] === L.start[k]; } else if (v && v.bytes) { for (let i = 0; i < v.start.length && !nul; i++) nul = v.end[i] === v.start[i]; } else nul = true;
    cols.push({ name, type, decimals: 0, fmt, nul }); }
  return cols; }
function pickDone(m, pq, rows, tImp0, pre) {   /* a picked .lfcp answers as an import ('done' with the dataset): the first 20 rows from block 0 */
  const go = (b) => { const n = Math.min(20, pq.R.blocks[0].rows), sample = b ? earlyFromCols(b, pq.cols, 0, n).map((o) => Object.fromEntries(pq.cols.map((c) => [c.name, earlyCell(c, o[c.name])]))) : [];
    send('done', m.id, { dataset: { name: srcName, source: srcName, rows, bytes: srcSize || 0, storage: 'this tab (the picked file is read as steps need it)', delimiter: ',', columns: pq.entryColumns.map((c) => Object.assign({ name: c.name, type: c.type, nullable: c.nullable, kind: c.type === 'integer' ? 'whole' : c.type === 'string' ? 'text' : c.type }, c.fmt ? { decimals: c.fmt } : {})), sample, validation: { ok: true, level: 'the rebuilt reader (saved LFCP file)' }, ms: Math.round(performance.now() - tImp0), rebuild: true, lfcp: true, early: !!lzEarly } }); }; return pq.b0 && !/nopickb0/.test(location.hash) ? go(pq.b0) : pre.then(go); }   /* block 0 in hand: 'done' goes now, before the helpers start, not a few promise turns later behind them (#nopickb0 = old way) */
async function pickLfc(m) {
  const p0 = performance.now(), f = m.file, seen = []; PH = { find: 0 };
  const rdc = (o, n) => f.slice(o, o + n).arrayBuffer().then((b) => { const u = new Uint8Array(b); seen.push([o, u]); return u; }); rdc.size = f.size;
  const tail = new Uint8Array(await f.slice(Math.max(0, f.size - 4)).arrayBuffer()); if (String.fromCharCode(...tail) !== 'LFC1') throw new Error('not LFC1');
  await LfcPack.init(); const R = await LfcPack.open(rdc); PH.foot = performance.now() - p0; PH.t0 = p0;
  if (!R.blocks.length || R.blocks.some((b) => b.kind !== 'f' || b.table)) throw new Error('not flat');
  const b0 = await R.columns(0, { text: 'bytes' }); PH.b0 = performance.now() - p0; const cols = pickCols(b0, R);
  const saidCols = new Map(((R.meta && R.meta.tables && R.meta.tables[0] && R.meta.tables[0].columns) || []).map((c) => [c.name, c])); const entryColumns = cols.map((c) => { const k = saidCols.get(c.name); return k && k.type ? Object.assign({ name: c.name, type: k.type, nullable: !!k.nullable }, k.fmt ? { fmt: k.fmt } : {}) : Object.assign({ name: c.name, type: c.type, nullable: c.nul }, c.fmt ? { fmt: c.fmt } : {}); });   /* a file saved with its types (piece 2) shows those; older files keep the guess from block 0 */   // empty cells: as seen in block 0 (the file has no count of them for text; the page shows this flag only)
  await doImport({ id: m.id, type: 'import', file: f }, { pq: { lfc: true, pick: true, R, b0p: Promise.resolve(b0), b0, foot: seen, cols, entryColumns, groups: R.blocks.map((b, i) => ({ blk: i, rows: b.rows, off: b.offset, len: b.length })) } });
  OPF = { gen: importGen, file: f, cols, bytes: null }; if (!/opidle/.test(location.hash)) opPrefetch();
}
// The first data row whose cell count differs from the header's, with its line number, in the current engine's words (read from the first 4 MB; blank lines skipped)
async function firstBadLine(file, S) {
  const generic = 'Most rows have a different number of cells than the header, so this file cannot be read as a table.'; if (!file) return generic;
  const text = new TextDecoder(S.enc || 'utf-8').decode(new Uint8Array(await file.slice(0, 4 << 20).arrayBuffer())).replace(/^﻿/, ''), rows = RbParse.splitLines(text, S.delim), H = rows[0] ? rows[0].length : 0;
  let line = 1; for (let i = 0; i < rows.length - 1; i++) { const r = rows[i]; if (i > 0 && !(r.length === 1 && r[0] === '') && r.length !== H) return 'Line ' + line + ': Row has ' + r.length + ' fields but the header has ' + H + '.'; line += 1; for (const c of r) for (let k = c.indexOf('\n'); k >= 0; k = c.indexOf('\n', k + 1)) line++; }
  return generic;
}
// One catalog writer at a time: the stored copy, a Save and a saved summary can finish together, and each reads the list, adds itself and writes it back
let catQ = Promise.resolve(); const CATC = new Map();   /* this tab's own saves: name -> catalog entry */
const catAdd = (dir, entry) => (catQ = catQ.then(async () => { let cat = []; try { cat = JSON.parse(await (await (await dir.getFileHandle(CATALOG)).getFile()).text()); } catch {} cat.push(entry);
  const ch = await (await dir.getFileHandle(CATALOG, { create: true })).createWritable(); await ch.write(JSON.stringify(cat)); await ch.close(); if (entry && entry.name) CATC.set(entry.name, { dir, entry: JSON.parse(JSON.stringify(entry)) }); }).catch(() => {}));
// Save answers like the current engine ('exportedLfcp' with the file's name and row count; the page names the download from it), then keeps the file in browser storage after answering, so Save is not slowed
/* Honest storage state (foundations piece 1, Dec 17): every Save and every import copy tells the page where its file ended up, once the write has really finished or failed:
   'browser' = written to this browser's storage and listed; 'tab' = kept in this tab only (gone when the tab closes); 'unlisted' = written whole but missing from the saved list (recoverable); 'none' = not kept.
   why: 'nostorage' (no browser storage here), 'full' (the browser's space for this site ran out), 'big' (too big to keep in the tab), or the browser's own error name. */
function whyNot(e) { const n = e && e.name; return n === 'QuotaExceededError' ? 'full' : n === 'SecurityError' || n === 'NotAllowedError' || n === 'TypeError' || n === 'InvalidStateError' && !self.navigator.storage ? 'nostorage' : n || 'error'; }
function keepNote(name, where, why) { send('stored', null, Object.assign({ name, where }, why ? { why } : {})); }
/* Recover a saved file that was written whole but never made the saved list (a tab closed or the list write failed between the two steps): its own footer gives the rows and columns. */
async function doRecover(m) {
  try { if (!/^[\w.-]+\.json\.lfc$/.test(m.name || '')) throw new Error('Invalid dataset name.');
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR), file = await (await dir.getFileHandle(m.name)).getFile();
    const rdc = (o, n) => file.slice(o, o + n).arrayBuffer().then((b) => new Uint8Array(b)); rdc.size = file.size;
    await LfcPack.init(); const R = await LfcPack.open(rdc); if (!R.blocks.length) throw new Error('This file has no rows to recover.');
    const cols = R.blocks.every((b) => b.kind === 'f' && !b.table) ? pickCols(await R.columns(0, { text: 'bytes' }), R) : [];
    const entry = { name: m.name, source: (R.meta && R.meta.sourceName) || m.name, rows: R.blocks.reduce((a, b) => a + (b.rows || 0), 0), bytes: file.size, columns: cols.map((c) => Object.assign({ name: c.name, type: c.type, nullable: c.nul }, c.fmt ? { fmt: c.fmt } : {})), created: file.lastModified || Date.now(), storage: 'browser storage (OPFS)', engine: 'rebuild', recovered: true };
    await catAdd(dir, entry); send('recovered', m.id, { name: m.name, rows: entry.rows });
  } catch (err) { send('error', m.id, { message: 'Could not recover ' + m.name + ': ' + String(err && err.message || err) }); } }
function saved(id, r) {
  r.name = r.stored || String(srcName || 'dataset').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) + '-view-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)) + '.json.lfc';
  if (r.rows == null) r.rows = filtered || order ? viewCount : totalRows(); send('exportedLfcp', id, r); if (r.stored) return;
  const entry = { name: r.name, source: srcName, rows: r.rows, bytes: r.bytes, columns: catColumns(), created: Date.now(), storage: 'browser storage (OPFS)', engine: 'rebuild' };
  (async () => { try { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true }), w = await (await dir.getFileHandle(r.name, { create: true })).createWritable(); await w.write(r.blob); await w.close();
    await catAdd(dir, entry); keepNote(r.name, 'browser'); spareFoot(r.name, r.blob); } catch (e) { memKeep(r.name, r.blob, entry); keepNote(r.name, 'tab', whyNot(e)); } })();   // no browser storage: kept in this tab (the download still works)
}
// colEmpty[c]: some range of the import had an empty cell in column c (null when a range did not say: then every column may have empties, as before)
let colEmpty = null; const colNullable = (c) => !colEmpty || !!colEmpty[c] || !!(plan[c] && plan[c].derived);
/* Type contract (foundations piece 2, Dec 17): every Save writes each column's type, empty-cell flag and decimals into the file (meta tables[0].columns, the same shape a saved summary already uses), so a file opened from disk shows the types it was saved with instead of guessing from its first block (#notypedcols = old way) */
const typedCols = () => (/notypedcols/.test(location.hash) || !headers ? [] : catColumns().map((c, i) => Object.assign({ id: 'field-' + (i + 1) }, c)));
const catColumns = () => headers.map((h, c) => Object.assign({ name: h, type: oldType(c), nullable: colNullable(c) }, plan[c].kind === 'number' && plan[c].fmt ? { fmt: plan[c].fmt } : {}));   // fmt: decimals shown (the current engine's 'decimals' means scaled whole numbers, so the rebuild uses its own name)
const oldType = (c) => (plan[c].kind === 'whole' || (plan[c].derived && plan[c].kind === 'number') ? 'integer' : plan[c].kind === 'number' ? 'number' : plan[c].kind === 'date' ? 'date' : 'string');   // the type names the page and the current engine use (added number columns: hour, day, length... are whole numbers, as the current engine calls them)
async function storeTable(gen) {
  let dir = null; try { dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true }); } catch { if (/nomemstore/.test(location.hash) || srcSize > 1e9) {   /* files over 1 GB: no copy in the tab (WebKitGTK closes a tab above 8 GB) */ if (gen === importGen && !/keepprepack/.test(location.hash)) owners.forEach((w) => w.postMessage({ t: 'nostore' })); keepNote(null, 'none', 'big'); return null; } }   /* no browser storage here (WebKitGTK): the packed file is kept in this tab, as the current engine does, so the table can be opened again after another import (#nomemstore: old way, table in memory only until the next import) */
  const name = String(srcName || 'dataset').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) + '-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)) + '.json.lfc';
  const memParts = dir ? null : [], h = dir ? await dir.getFileHandle(name, { create: true }) : null, w = dir ? await h.createWritable() : { write: async (p) => { memParts.push(p); }, close: async () => {}, abort: async () => {} }; let bytes = 0;
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: srcFmt, sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: typedCols() }] };
  await LfcPack.init(); const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, meta });
  try {
    const got = new Map(), ws = new Map(), own = owners.slice(), nS = shardOwner.length; let errS = null;   /* every owner packs its own pieces at once (all owners in parallel); they are written in file order */
    let dead = false; own.forEach((w2) => { const prev = w2.onmessage; w2.onmessage = (e) => { const x = e.data; if (!dead && x.t === 'packed' && x.rid === 'st' && !got.has(x.ids[0])) { if (x.err) errS = x.err; got.set(x.ids[0], x.err ? [] : x.blocks[0]); const r = ws.get(x.ids[0]); if (r) { ws.delete(x.ids[0]); r(); } } else if (prev) prev(e); }; });   /* left in place, idle once done: later hooks wrap this one */
    const AHEAD = /storeahead=(\d+)/.test(location.hash) ? +/storeahead=(\d+)/.exec(location.hash)[1] : 2 * own.length; let asked = 0; const ask = (upto) => { for (; asked < Math.min(nS, upto); asked++) own[shardOwner[asked]].postMessage({ t: 'pack', rid: 'st', ids: [asked], idleOnly: !storeUrgent }); };   /* at most AHEAD pieces asked ahead of the one being written: pieces that come back out of order wait here, so asking for all at once held most of the packed table in memory (WebKitGTK 100x: +4 GB in 14 s after import) */
    try { ask(AHEAD);
      for (let id = 0; id < nS; id++) { ask(id + AHEAD);
        if (gen !== importGen) throw new Error('stale');
        if (!got.has(id)) await new Promise((r) => ws.set(id, r)); if (errS) throw new Error(errS);
        for (const b of got.get(id)) for (const p of packer.pushPacked(b)) { await w.write(p); bytes += p.byteLength; } got.delete(id);
      } } finally { dead = true; }
    for (const p of packer.finish()) { await w.write(p); bytes += p.byteLength; }
    await w.close();
  } catch (e) { try { await w.abort(); } catch {} try { if (dir) await dir.removeEntry(name); } catch {} if (!(e && e.message === 'stale')) keepNote(name, 'none', whyNot(e)); return null; }
  if (!dir) { const file = new File(memParts, name); MEMF.set(name, { file, entry: { name, source: srcName, rows: totalRows(), bytes, columns: catColumns().slice(0, plan.length), created: Date.now(), storage: 'memory, this tab only', engine: 'rebuild' } }); tmark('stored'); send('stored', null, { name, bytes, where: 'tab', why: 'nostorage' }); return { name, file: async () => file, bytes }; }
  try { await catAdd(dir, { name, source: srcName, rows: totalRows(), bytes, columns: catColumns().slice(0, plan.length), created: Date.now(), storage: 'browser storage (OPFS)', engine: 'rebuild' }); } catch (e) { keepNote(name, 'unlisted', whyNot(e)); throw e; }   /* the file is whole but missing from the list: the saved-files list offers to recover it */
  tmark('stored'); send('stored', null, { name, bytes, where: 'browser' }); return { name, file: () => h.getFile(), bytes };
}
let importGen = 0, storeUrgent = false, storeDone = null;   // a whole-table Save waits on storing: owners then pack without waiting for idle
/* Save made ahead (bigger change 3, Dec 10): once a filter or sort is done and nothing is asked for 300 ms, the owners pack that view at idle,
   as the stored copy already does for the whole table; Save then hands over that file if the view has not changed since. #noprepack: old way. */
let PRE = null, viewGen = 0;
function viewOpts() { return Object.assign({ level: 3, blockBytes: 2097152, share: false, numberTrial: false }, /savetier/.test(location.hash) ? { tier: 'save' } : !/noquick/.test(location.hash) ? { tier: 'quick' } : {}); }
function prePack() { if (/noprepack/.test(location.hash) || PRE || srcSize > +((/prepackmb=(\d+)/.exec(location.hash) || [])[1] || 300) * 1048576 || !headers || !(filtered || order) || /oldview/.test(location.hash)) return; const g = viewGen;
  PRE = { g, p: (async () => { await LfcPack.init(); const ord = order || await fileOrder(); if (g !== viewGen) return null; const names = headers.slice(), kinds = headers.map((h, c) => (qk(c) === 'num' ? 'n' : qk(c) === 'ts' ? 'd' : 't')), ts = headers.map((h, c) => (qk(c) === 'ts' ? tsDesc(c) : null));
    const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: srcFmt, sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: typedCols() }] };
    const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, numberTrial: false, meta }), parts = [], got = new Map(); let nx = 0; const rows = viewCount;
    await RbSave.saveView(owners, ord, viewCount, { names, kinds, ts }, viewOpts(), (b, r) => { got.set(b, r); while (got.has(nx)) { for (const q of packer.pushPacked(got.get(nx))) parts.push(q); got.delete(nx); nx++; } }, PACKERS);
    for (const q of packer.finish()) parts.push(q); if (g !== viewGen) return null; const blob = new Blob(parts); return { blob, bytes: blob.size, rows }; })().catch(() => null) }; }
async function doSave(m) {
  if (PRE && PRE.g === viewGen && (filtered || order)) { const t0 = performance.now(), g = viewGen, r = await PRE.p; if (r && g === viewGen) return saved(m.id, Object.assign({}, r, { prepacked: 1, ms: Math.round(performance.now() - t0) })); }
  if (!filtered && !order && !derivedN && storeDone && !/nostoredsave/.test(location.hash))   /* stored already: hand over that file. Not stored yet: the owners pack the table now (faster than finishing the store first, e-commerce 0.52-0.58 vs 0.62-0.72 s) */
 { const t0 = performance.now(); storeUrgent = true; owners.forEach((w) => w.postMessage({ t: 'idle', on: true })); const st = await storeP; if (st) { const blob = await st.file(); return saved(m.id, { blob, bytes: blob.size, rows: totalRows(), stored: st.name, ms: Math.round(performance.now() - t0) }); } }
  await LfcPack.init(); const t0 = performance.now(); const N = owners.length; const per = owners.map(() => []); shardOwner.forEach((o, id) => per[o].push(id));
  const got = new Map(); let wake = null, next = 0, perr = null; const parts = [];
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: srcFmt, sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: typedCols() }] };
  const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, numberTrial: false, meta });
  if (order && order.ready) await order.ready(Infinity); if (order && order.need) order.need(viewCount); if ((filtered || order) && !/oldview/.test(location.hash)) { const ord = order || await fileOrder(); const names = headers.slice(), kinds = headers.map((h, c) => (qk(c) === 'num' ? 'n' : qk(c) === 'ts' ? 'd' : 't')), ts = headers.map((h, c) => (qk(c) === 'ts' ? tsDesc(c) : null));
    if (/zprof/.test(location.hash)) fetch('/post', { method: 'POST', body: JSON.stringify({ zprof: 1, coord: 1, ss: performance.timeOrigin + performance.now() }) }); let nx = 0; const got = new Map(); await RbSave.saveView(owners, ord, viewCount, { names, kinds, ts }, Object.assign({ level: 3, blockBytes: 2097152, share: false, numberTrial: false }, /savetier/.test(location.hash) ? { tier: 'save' } : !/noquick/.test(location.hash) ? { tier: 'quick' } : {}), (b, r) => { got.set(b, r); while (got.has(nx)) { for (const p of packer.pushPacked(got.get(nx))) parts.push(p); got.delete(nx); nx++; } }, PACKERS);
    for (const p of packer.finish()) parts.push(p); const blob = new Blob(parts); return saved(m.id, { blob, bytes: blob.size, rows: viewCount, ms: Math.round(performance.now() - t0) }); }
  fileOrd = null;
  if (filtered || order) { await saveView(packer, parts); for (const p of packer.finish()) parts.push(p); const blob = new Blob(parts); return saved(m.id, { blob, bytes: blob.size, rows: viewCount, ms: Math.round(performance.now() - t0) }); }
  owners.forEach((w, o) => { const prev = w.onmessage; w.onmessage = (e) => { const x = e.data; if (x.t !== 'packed' || x.rid === 'st') return prev && prev(e); if (x.t === 'packed') { if (x.err) perr = x.err; x.ids.forEach((id, k) => got.set(id, x.err ? [] : x.blocks[k])); if (wake) { const r = wake; wake = null; r(); } } };
    for (const id of per[o]) w.postMessage({ t: 'pack', ids: [id] }); });
  while (next < shardOwner.length) { while (!got.has(next)) await new Promise((r) => { wake = r; }); if (perr) throw new Error(perr); for (const blk of got.get(next)) for (const p of packer.pushPacked(blk)) parts.push(p); got.delete(next); next++; }
  for (const p of packer.finish()) parts.push(p);
  const blob = new Blob(parts, { type: 'application/octet-stream' });
  saved(m.id, { blob, bytes: blob.size, ms: Math.round(performance.now() - t0) });
}
// ---- queries: every owner answers for its own shards; the coordinator merges small partials
let lastFk = null, derivedN = 0; let qseq = 0; const qwait = new Map(); let parseFilter = null, order = null, viewCount = 0, filtered = false;
function hookOwners() { owners.forEach((w) => { const prev = w.onmessage; w.onmessage = (e) => { const x = e.data; if (x.t === 'part') { const g = qwait.get(x.qid); if (g) g(x); } else if (prev) prev(e); }; }); }
const ask = (o, msg, tr) => new Promise((res, rej) => { const qid = ++qseq; qwait.set(qid, (x) => { qwait.delete(qid); x.error ? rej(new Error(x.error)) : res(x.part); }); owners[o].postMessage(Object.assign({ t: 'q', qid }, msg), tr || []); });
const askAll = (msg) => Promise.all(owners.map((w, o) => ask(o, msg)));
let columns = [];
const isoTs = (p) => p.kind === 'date' && (p.fmt & 15) === 2 && (p.fmt & 32) && !(p.fmt & 4096) && [0, 3, 6].includes((p.fmt >> 8) & 15);
const qk = (c) => { const p = plan[c]; return p.kind === 'number' || p.kind === 'whole' ? 'num' : isoTs(p) ? 'ts' : 'text'; };   // the kind the owners' query view gives
function noteTsNeg(meta, pl) { let add = false; for (let c = 0; c < meta.length; c++) { const p = (pl && pl[c]) || (plan && plan[c]); if (p && isoTs(p) && meta[c] && meta[c].min < 0 && !(tsNeg && tsNeg.has(c))) { (tsNeg ||= new Set()).add(c); add = true; } }
  if (add) { const cols = [...tsNeg]; owners.forEach((w) => w.postMessage({ t: 'tsNeg', cols })); } }   /* told to every owner at once: pieces they packed before are packed again, and the stored copy and every Save keep one kind per column */
let tsNeg = null;   // date-time columns with a value before 1970 in this table (owners' read-in lowest values): saved as dates in text (lfc-pack time columns start at 1970)
const tsDesc = (c) => { const p = plan[c], fw = (p.fmt >> 8) & 15; if (tsNeg && tsNeg.has(c)) return { text: 1, pfmt: p.fmt }; return { kind: 'ts', unit: 'ms', fmt: 'YYYY-MM-DD' + (p.fmt & 16 ? 'T' : ' ') + 'HH:MM:SS' + (fw ? '.' + 'f'.repeat(fw) : '') }; };
const colType = (c) => (qk(c) === 'num' ? 'number' : plan[c].kind === 'date' ? 'date' : 'text');
const pfP = import('../src/query/query.mjs').then((q) => { parseFilter = q.parseFilter; matchF = q.matches; }, () => {});
/* Label counts from the helpers (fresh imports): column -> per shard { labels (bytes, offsets), rows per label }. A filter on one such column is counted here, without
   asking the helpers and waiting; they are still asked, and make their row lists before any later step reaches them (they answer in order). */
let LC = new Map(), matchF = null; const lcDec = new TextDecoder(), lcEnc = new TextEncoder();
function labIn(x) { const { ix, B, O, C, drop } = x; for (const id of drop) for (const m of LC.values()) m.delete(id);
  for (let w = 0; w < ix.length; w += 5) { const c = ix[w + 1]; let m = LC.get(c); if (!m) LC.set(c, (m = new Map())); m.set(ix[w], { B, O, C, o: ix[w + 2], L: ix[w + 3], k: ix[w + 4], s: null }); } }
function quickCount(out) {
  if (/nolabcount/.test(location.hash) || lzOpen || out.length !== 1 || !matchF) return -1; const [c, f] = out[0], m = LC.get(c); if (!m || m.size !== shardRows.length) return -1; let k = 0;
  if ((f.op === 'eq' || f.op === 'ne') && typeof f.value === 'string' && !/[\uD800-\uDFFF]/.test(f.value)) {   /* equal / not equal: label bytes compared with the value's bytes, no texts made */
    const v = lcEnc.encode(f.value), n = v.length, eq = f.op === 'eq';
    for (const [, e] of m) { const B = e.B, O = e.O, o = e.o, C = e.C, k0 = e.k; for (let j = 0; j < e.L; j++) { const a = O[o + j]; let same = O[o + j + 1] - a === n; for (let q = 0; same && q < n; q++) same = B[a + q] === v[q]; if (same === eq) k += C[k0 + j]; } }
    return k; }
  for (const [, e] of m) { const L = e.L, O = e.O, o = e.o, C = e.C, k0 = e.k; if (!e.s) { e.s = new Array(L); for (let j = 0; j < L; j++) e.s[j] = lcDec.decode(e.B.subarray(O[o + j], O[o + j + 1])); } for (let j = 0; j < L; j++) if (C[k0 + j] && matchF(f, e.s[j], 0)) k += C[k0 + j]; }
  return k;
}
async function filtersOf(f) { if (!parseFilter) await pfP; const out = [], errors = {}; for (const [name, text] of Object.entries(f || {})) { const c = headers.indexOf(name); if (c < 0) { errors[name] = 'No such column'; continue; } const r = parseFilter(text, colType(c)); if (r.error) errors[name] = r.error; else if (r.filter) out.push([c, r.filter]); } return { out, errors }; }
/* Label columns sorted by the helpers come back as each helper's sorted entries (uq) and a rank per row (K): one global order of the entries turns the
   ranks into numbers that compare the same as the strings (empty = NaN, last), so the merge compares numbers and no string per row is copied (Dec 10).
   A helper that sent strings (a shard that is not a label column) gets the others' rows as strings instead. */
function uqRanks(ps) {
  if (!ps.every((p) => p.uq || !p.text)) { for (const p of ps) if (p.uq) { const u = p.uq; p.text = Array.from(p.K, (k) => (k !== k ? '' : u[k])); p.uq = null; } return; }
  const all = new Set(); for (const p of ps) if (p.uq) for (const t of p.uq) all.add(t);
  const G = [...all].sort(), gi = new Map();   /* the browser's own string order: the same as < */ G.forEach((t, j) => gi.set(t, t ? j : NaN));
  for (const p of ps) { if (!p.uq) continue; const map = Float64Array.from(p.uq, (t) => gi.get(t)), K = p.K; for (let i = 0; i < K.length; i++) { const k = K[i]; K[i] = k !== k ? NaN : map[k]; } p.uq = null; p.text = null; } }
/* The compact sorted order (see doQuery) from the helpers' sorted lists */
function mkOrder(ps, n, sign, txt) {
  /* compact order: 1 byte a row (which helper) plus each helper's own sorted shard/row lists; no 8-byte-a-row merged copy (WebKitGTK 100x ran out of memory in Save) */
      const NO = ps.length, O1 = new Uint8Array(n), CP = new Int32Array((Math.ceil(n / 65536) + 1) * NO), at1 = new Int32Array(NO); let dn = 0;
      const need1 = /oldmerge/.test(location.hash) ? (upto) => { upto = Math.min(n, upto); for (let k = dn; k < upto; k++) { if ((k & 65535) === 0) for (let o = 0; o < NO; o++) CP[(k >> 16) * NO + o] = at1[o]; let best = -1; for (let o = 0; o < NO; o++) if (at1[o] < ps[o].S.length && (best < 0 || better1(o, best))) best = o; at1[best]++; O1[k] = best; } if (upto > dn) dn = upto; if (dn >= n) for (const p of ps) { p.K = null; p.text = null; } }
        : (upto) => { upto = Math.min(n, upto); let k = dn;   /* (Dec 12) runs: the helper in front keeps giving rows while its next row still beats the runner-up's, one comparison a row (#oldmerge = all helpers compared every row) */
          while (k < upto) { let best = -1, sec = -1; for (let o = 0; o < NO; o++) { if (at1[o] >= ps[o].S.length) continue; if (best < 0 || better1(o, best)) { sec = best; best = o; } else if (sec < 0 || better1(o, sec)) sec = o; }
            const len = ps[best].S.length; do { if ((k & 65535) === 0) for (let o = 0; o < NO; o++) CP[(k >> 16) * NO + o] = at1[o]; at1[best]++; O1[k++] = best; } while (k < upto && at1[best] < len && (sec < 0 || better1(best, sec))); }
          if (upto > dn) dn = upto; if (dn >= n) for (const p of ps) { p.K = null; p.text = null; } };
      const better1 = (a, b) => { const pa = ps[a], pb = ps[b], i = at1[a], j = at1[b];
        if (txt) { const x = pa.text[i], y = pb.text[j]; if (!x !== !y) return !!x; if (x !== y) return sign > 0 ? x < y : x > y; }
        else { const x = pa.K[i], y = pb.K[j], ex = x !== x, ey = y !== y; if (ex !== ey) return ey; if (!ex && x !== y) return sign > 0 ? x < y : x > y; }
        return pa.S[i] < pb.S[j] || (pa.S[i] === pb.S[j] && pa.R[i] < pb.R[j]); };
      const range = (a, b) => { need1(b); const c0 = a >> 16, cur = new Int32Array(NO); for (let o = 0; o < NO; o++) cur[o] = CP[c0 * NO + o]; for (let k = c0 << 16; k < a; k++) cur[O1[k]]++; const S1 = new Int32Array(b - a), R1 = new Int32Array(b - a); for (let k = a; k < b; k++) { const o = O1[k], c = cur[o]++; S1[k - a] = ps[o].S[c]; R1[k - a] = ps[o].R[c]; } return { O: O1.subarray(a, b), S: S1, R: R1 }; };
      let full = null; const mat = () => { if (!full) { need1(n); full = range(0, n); } return full; };   /* only for rare paths (export, #oldview): the old full lists */
      need1(/fullmerge/.test(location.hash) ? n : 256);
      return { O: O1, need: need1, range, PS: ps.map((p) => p.S), PR: ps.map((p) => p.R), get S() { return mat().S; }, get R() { return mat().R; } };
}
const FPAGE = !/oldfpage/.test(location.hash);   /* a filtered view's first page: the helpers' per-shard counts place the 60 rows, so no file order of every kept row is built first (e-com filter: the page fetch after the query took 22-29 ms in all 3 browsers; Arrow JS 0-1 ms), as saved-file views already did. #oldfpage = old way (hidden test switch, no setting) (12.17) */
async function doQuery(m) {
  const t0 = performance.now(); const { out, errors } = await filtersOf(m.filters);
  const fk = JSON.stringify(m.filters || {}) + '|' + derivedN; if (fk !== lastFk) { const qc = quickCount(out); if (qc >= 0) { FPEND = askAll({ op: 'filter', filters: out, per: false }).catch(() => { lastFk = null; }); viewCount = qc; selCnt = null; lastFk = fk; } } if (fk !== lastFk) { const parts = await askAll({ op: 'filter', filters: out, per: lzOpen || FPAGE }); viewCount = parts.reduce((a, p) => a + p.count, 0); selCnt = null; if (lzOpen || FPAGE) { selCnt = new Int32Array(shardRows.length); for (const p of parts) if (p.per) for (const [id, c] of p.per) selCnt[id] = c; else selCnt = null; } lastFk = fk; } filtered = out.length > 0; order = null; fileOrd = null; const tf = performance.now();
  if (m.sort && m.sort.col != null) {
    const TOPN = /nosorttop|oldorder|fullmerge/.test(location.hash) || viewCount < +((/sorttopmin=(\d+)/.exec(location.hash) || [])[1] || 200000) ? 0 : +((/sorttop=(\d+)/.exec(location.hash) || [])[1] || 1024);   /* the first page needs only the first rows: each helper sends its first TOPN (Dec 12; #nosorttop = whole lists at once). Views under 200,000 rows sort whole as before (#sorttopmin=N): there the first pass plus the whole sort cost more than the sort alone (health records, 70k rows, all rows: Firefox 58-60 vs 34.5 ms, Chromium 41-46 vs 34-40, Dec 12) */
    const ps = await askAll({ op: 'sort', col: m.sort.col, dir: m.sort.dir, top: TOPN || undefined });   // k-way merge of the owners' sorted lists
    const n = viewCount, at = ps.map(() => 0), sign = m.sort.dir === 'desc' ? -1 : 1;
    if (ps.some((p) => p.uq)) uqRanks(ps);
    const txt = ps[0] && ps[0].text;
    const better = (a, b) => { const pa = ps[a], pb = ps[b], i = at[a], j = at[b];
      if (txt) { const x = pa.text[i], y = pb.text[j]; if (!x !== !y) return !!x; if (x !== y) return sign > 0 ? x < y : x > y; }
      else { const x = pa.K[i], y = pb.K[j], ex = x !== x, ey = y !== y; if (ex !== ey) return ey; if (!ex && x !== y) return sign > 0 ? x < y : x > y; }
      return pa.S[i] < pb.S[j] || (pa.S[i] === pb.S[j] && pa.R[i] < pb.R[j]); };
    if (!/oldorder/.test(location.hash)) {
      const SRT = { col: m.sort.col, dir: m.sort.dir };
      order = mkOrder(ps, n, sign, txt); tmark('sortMerge' + Math.round(performance.now() - tf));
      if (ps.some((p) => p.top)) { const me = order, T = Math.min(...ps.filter((p) => p.top).map((p) => p.top)); let full = null;   /* the helpers sent only their first rows: the whole order is fetched the first time a step needs more */
        me.ready = (upto) => (upto <= T || order !== me ? Promise.resolve() : (full ||= askAll({ op: 'sort', col: SRT.col, dir: SRT.dir }).then((p2) => { if (order !== me) return; if (p2.some((p) => p.uq)) uqRanks(p2); order = mkOrder(p2, viewCount, sign, p2[0] && p2[0].text); }))); }
    } else {
      const O = new Uint8Array(n), S = new Int32Array(n), R = new Int32Array(n);
    let done = 0; const need = (upto) => { upto = Math.min(n, upto); for (let k = done; k < upto; k++) { let best = -1; for (let o = 0; o < ps.length; o++) if (at[o] < ps[o].S.length && (best < 0 || better(o, best))) best = o; const i = at[best]++; O[k] = best; S[k] = ps[best].S[i]; R[k] = ps[best].R[i]; } if (upto > done) done = upto; if (done >= n && !/keepsortparts/.test(location.hash)) ps.length = 0; };   /* fully merged: the helpers' lists (16 bytes a row) are no longer needed */   /* merged as far as a step needs: the first page now, the rest when a later page, Save or export asks (or at the next quiet moment) */
    if (/fullmerge/.test(location.hash)) need(n); else need(256);
    order = { O, S, R, need }; tmark('sortMerge' + Math.round(performance.now() - tf));
    }
  }
  if (m.allRows) { const firstMs = performance.now() - t0; if (FPEND) await FPEND; if (order && order.ready) await order.ready(Infinity); if (order && order.need) order.need(viewCount);   /* allRows (rule sheet F1/S1 "all rows"): the reply waits until every matching row is chosen in the owners and the whole sorted order is merged */
    return send('queried', m.id, { count: viewCount, total: totalRows(), errors, ms: Math.round(performance.now() - t0), firstMs: Math.round(firstMs), allMs: Math.round(performance.now() - t0), decodedAll: false }); }
  send('queried', m.id, { count: viewCount, total: totalRows(), errors, ms: Math.round(performance.now() - t0), decodedAll: false });
}
let FPEND = null;   // the owners' filter still running after a count known at once (quickCount)
const totalRows = () => shardRows.reduce((a, b) => a + b, 0);
/* One place for wide saved files (more than 24 columns): a one-key summary with no filter reads the file once here with LfcPack.unpackColumns (all rows, only the columns asked)
   and groups in one Map. The columns read stay here for the next summary. The helpers read the same columns block by block and part by part, which on wide files cost
   3x more per row (grants 60,000 x 116: 25-40 ms per helper to read 20,000 rows here vs about 37 ms for all 60,000 in one place). #noonep = off */
let OPF = null, OPC = null, OPT = null;
function opPrefetch() {   // at a quiet moment the whole wide saved file is read into memory here (the read runs off this thread: 15-20 ms in WebKitGTK at summary time); #noopfetch = off
  if (/noonep|noopfetch/.test(location.hash) || !lzOpen || !OPF || OPF.gen !== importGen || !headers || headers.length <= 24 || OPF.file.size > 67108864) return;
  if (!OPC || OPC.gen !== importGen) OPC = { gen: importGen, bytes: null, cols: new Map() }; if (OPC.bytes || OPC.bp) return; if (OPF.bytes) { OPC.bytes = OPF.bytes; return; } const c = OPC, f = OPF.file;
  c.bp = /opchunk/.test(location.hash) ? (async () => { const u = new Uint8Array(f.size); for (let o = 0; o < f.size; o += 1048576) { if (c.bytes) return c.bytes; u.set(new Uint8Array(await f.slice(o, Math.min(f.size, o + 1048576)).arrayBuffer()), o); await new Promise((r) => setTimeout(r, 0)); } if (!c.bytes) c.bytes = u; return c.bytes; })()   // #opchunk: 1 MB at a time
    : f.arrayBuffer().then((b) => { if (!c.bytes) c.bytes = new Uint8Array(b); return c.bytes; }); c.bp.catch(() => {});
}
async function onePlace(m, aggs) {
  if (/noonep/.test(location.hash) || !lzOpen || !OPF || OPF.gen !== importGen || m.key2 || m.practice || headers.length <= 24 || OPF.file.size > 67108864) return null;
  const okFn = { count: 1, sum: 1, avg: 1, min: 1, max: 1 }; if (!aggs.every((a) => okFn[a.fn])) return null;
  const kc = headers.indexOf(m.key); if (kc < 0 || !(plan[kc].kind === 'text' || plan[kc].kind === 'dict')) return null;
  const acs = aggs.map((a) => (a.col != null ? headers.indexOf(a.col) : -1)); if (acs.some((c, q) => aggs[q].col != null && (c < 0 || !(plan[c].kind === 'number' || plan[c].kind === 'whole')))) return null;
  if (!OPC || OPC.gen !== importGen) OPC = { gen: importGen, bytes: null, cols: new Map() };
  const names = [m.key, ...aggs.filter((a) => a.col != null).map((a) => a.col)], need = names.filter((c, i) => names.indexOf(c) === i && !OPC.cols.has(c));
  OPT = { t0: performance.now() };
  if (need.length) { if (!OPC.bytes) OPC.bytes = OPC.bp ? await OPC.bp : new Uint8Array(await OPF.file.arrayBuffer()); OPT.rd = performance.now() - OPT.t0; await LfcPack.init(); const got = need.map(() => []);
    for (const e of LfcPack.unpackColumns(OPC.bytes, { keys: need })) need.forEach((c, k) => { const v = e.cols[c]; got[k].push(v == null ? new Array(e.n).fill(null) : v); });
    need.forEach((c, k) => { const cd = OPF.cols.find((x) => x.name === c), sc = cd && cd.decimals ? 10 ** cd.decimals : 1, parts = got[k], n = parts.reduce((a, v) => a + v.length, 0);
      if (c === m.key && plan[headers.indexOf(c)].kind !== 'number' && plan[headers.indexOf(c)].kind !== 'whole' || names.indexOf(c) === 0) { const t = new Array(n); let o = 0; for (const v of parts) for (let i = 0; i < v.length; i++) { const x = v[i]; t[o++] = x == null ? '' : typeof x === 'string' ? x : earlyCell(cd || {}, x); } OPC.cols.set(c, { t }); }
      else { const f = new Float64Array(n); let o = 0; for (const v of parts) for (let i = 0; i < v.length; i++) { const x = v[i]; f[o++] = x == null || typeof x === 'string' ? NaN : sc > 1 ? x / sc : +x; } OPC.cols.set(c, { f }); } }); }
  OPT.un = performance.now() - OPT.t0;
  const K = OPC.cols.get(m.key).t; if (!K) return null; const n = K.length, NA = aggs.length, W = 1 + NA * 4, AV = aggs.map((a) => (a.col != null ? OPC.cols.get(a.col).f : null)); if (AV.some((v, q) => aggs[q].col != null && !v)) return null;
  const PD = aggs.map((a) => (a.fn === 'sum' || a.fn === 'avg' ? decP(plan[headers.indexOf(a.col)]) : 0)), OP = aggs.map((a) => (a.fn === 'count' ? 0 : a.fn === 'min' ? 1 : a.fn === 'max' ? 2 : 3));
  const at = new Map(), keys = []; let F = new Float64Array(Math.min(n, 65536) * W + W);
  for (let r = 0; r < n; r++) { const k = K[r]; let g = at.get(k);
    if (g === undefined) { g = keys.length; at.set(k, g); keys.push(k); if ((g + 1) * W > F.length) { const a2 = new Float64Array(F.length * 2); a2.set(F); F = a2; } for (let q = 0; q < NA; q++) { if (OP[q] === 1) F[g * W + 1 + q * 4] = Infinity; else if (OP[q] === 2) F[g * W + 1 + q * 4] = -Infinity; } }
    const o = g * W; F[o]++;
    for (let q = 0; q < NA; q++) { const op = OP[q]; if (!op) continue; const x = AV[q][r]; if (x !== x) continue; const s = o + 1 + q * 4; if (PD[q]) { addDec(F, s, x, PD[q]); continue; } if (op === 1) { if (x < F[s]) F[s] = x; } else if (op === 2) { if (x > F[s]) F[s] = x; } else { F[s] += x; F[s + 1]++; } } }
  OPT.g = performance.now() - OPT.t0; return { keys, F };
}
let lastGroup = null; const groupCache = new Map();   // the same summary asked again (same key, totals, filters, columns) answers from here
// rb/pairs.c built to WebAssembly (3.1 KB; the same build as rb/owner.js: owners use pairs and agg, the coordinator merge, and pairs and agg for one-place summaries): clang --target=wasm32 -O3 -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=pairs -Wl,--export=merge -Wl,--export=agg -Wl,--export=base -Wl,--export=wrange -Wl,--export=wseen -Wl,--strip-all pairs.c -o pairs.wasm
const PAIRS64 = 'AGFzbQEAAAABSAZgAAF/YA5/f39/f39/f39/f39/fwF/YA9/f39/f39/f39/f39/f38Bf2ALf39/f39/f39/f3wAYAN/f38AYAZ/f39/f38BfwMHBgABAgMEBQUGAQEQgIAEBggBfwFBgIgECwc4BwZtZW1vcnkCAARiYXNlAAAFcGFpcnMAAQVtZXJnZQACA2FnZwADBndyYW5nZQAEBXdzZWVuAAUKjyQGCABBgIiEgAALlwgBBX8CQCAHQQFIDQACQCABQQJHDQAgCCEOIAIhDyANIRADQAJAAkAgCEUNACAOLQAARQ0BCyAEIAAvAQBBAnRqKAIAIAZsIRECQAJAAkACQCADDgMDAQABCyACLwEAIQEMAQsgDygCACEBCyAFIAFBAnRqKAIAIBFqIRELAkACQCAJIBFBAnRqIhIoAgAiAUEASA0AIAsgAUECdGooAgAhESAMIRIMAQsgEiAMNgIAIAogDEECdCIBaiARNgIAQQAhESALIAFqQQA2AgAgDEEBaiESIAwhAQsgCyABQQJ0aiARQQFqNgIAAkAgDUUNACAQIAE2AgALIBIhDAsgDkEBaiEOIABBAmohACACQQJqIQIgD0EEaiEPIBBBBGohECAHQX9qIgcNAAwCCwsCQCAIDQAgAiEOIA0hESAMIQEDQCAEIAAoAgBBAnRqKAIAIAZsIQwCQAJAAkACQCADDgMDAQABCyACLwEAIQgMAQsgDigCACEICyAFIAhBAnRqKAIAIAxqIQwLAkACQCAJIAxBAnRqIhAoAgAiCEEASA0AIAsgCEECdGooAgAhECABIQwMAQsgECABNgIAIAogAUECdCIIaiAMNgIAQQAhECALIAhqQQA2AgAgAUEBaiEMIAEhCAsgCyAIQQJ0aiAQQQFqNgIAAkAgDUUNACARIAg2AgALIABBBGohACACQQJqIQIgDkEEaiEOIBFBBGohESAMIQEgB0F/aiIHDQAMAgsLAkAgDUUNACACIQ4DQAJAIAgtAABFDQAgBCAAKAIAQQJ0aigCACAGbCERAkACQAJAAkAgAw4DAwEAAQsgAi8BACEBDAELIA4oAgAhAQsgBSABQQJ0aigCACARaiERCwJAAkAgCSARQQJ0aiIQKAIAIgFBAEgNACALIAFBAnRqKAIAIREMAQsgECAMNgIAIAogDEECdCIBaiARNgIAQQAhESALIAFqQQA2AgAgDCEBIAxBAWohDAsgCyABQQJ0aiARQQFqNgIAIA0gATYCAAsgCEEBaiEIIAJBAmohAiAOQQRqIQ4gAEEEaiEAIA1BBGohDSAHQX9qIgcNAAwCCwsgAiERA0ACQCAILQAARQ0AIAQgACgCAEECdGooAgAgBmwhAQJAAkACQAJAIAMOAwMBAAELIAIvAQAhDgwBCyARKAIAIQ4LIAUgDkECdGooAgAgAWohAQsCQAJAIAkgAUECdGoiECgCACIOQQBIDQAgCyAOQQJ0aigCACEBDAELIBAgDDYCACAKIAxBAnQiDmogATYCAEEAIQEgCyAOakEANgIAIAwhDiAMQQFqIQwLIAsgDkECdGogAUEBajYCAAsgCEEBaiEIIABBBGohACACQQJqIQIgEUEEaiERIAdBf2oiBw0ACwsgDAuJDAQMfwR8AX8CfAJAIAVBAUgNAAJAIAlBAUgNACAHQQN0IQ8gB0H8////B3EhECAHQQNxIREgB0EESSESIAYhE0EAIRQDQAJAAkAgCiACIAAgFEECdCIVaigCAEECdGooAgAiFiAEbEECdGogAyABIBVqKAIAQQJ0aigCACIXQQJ0aiIYKAIAIhVBAEgNACALIBUgB2xBA3RqIhkgBiAUIAdsQQN0aiIaKwMAIBkrAwCgOQMAQQAhFgNAIBZBAnQiF0EBciEYAkACQAJAAkAgCCAXaigCACIVQX9qDgIBAAILIBogGEEDdCIVaisDACIbIBkgFWoiFSsDAGRFDQIgFSAbOQMADAILIBogGEEDdCIVaisDACIbIBkgFWoiFSsDAGNFDQEgFSAbOQMADAELAkAgFUECSg0AIBkgGEEDdCIVaiIYIBogFWorAwAgGCsDAKA5AwAgGSAXQQN0QRByIhVqIhcgGiAVaisDACAXKwMAoDkDAAwBC0QAAAAAAADwPyEbAkAgFUENSQ0AIBVBfWpBCm5BAWohFUQAAAAAAADwPyEbA0AgG0QAAAAAAAAkQKIhGyAVQX9qIhVBAUsNAAsLIBkgGEEDdCIYaiIVIBogGGorAwAiHCAVKwMAIh2gIh45AwAgFSAVKwMQIBwgHSAeoaAgHSAcIB6hoCAdmSAcmWYboCIcOQMQIBkgF0EDdCIXQRhyIhhqIBogGGorAwAgHKAiHTkDACAZIBdBEHIiGGoiHyAaIBhqKwMAIB8rAwCgOQMAAkAgGSAXQSBqIhdqIhgrAwAiICAaIBdqIhcrAwAiIaAiHJlEAAAAAAAAMENjDQAgFSAeICEgG6OdIhygIiE5AwAgFSAcIB4gIaGgIB4gHCAhoaAgHpkgHJlmGyAdoDkDECAgIBcrAwAgHCAboqGgIRwLIBggHDkDAAsgFkEBaiIWIAlHDQAMAgsLIBggDjYCACAMIA5BAnQiFWogFjYCACANIBVqIBc2AgAgDkEBaiEaAkAgB0EBSA0AIAsgDiAHbEEDdGohGEEAIRkCQCASDQBBACEVQQAhGQNAIBggFWoiFiATIBVqIhcrAwA5AwAgFkEIaiAXQQhqKwMAOQMAIBZBEGogF0EQaisDADkDACAWQRhqIBdBGGorAwA5AwAgFUEgaiEVIBAgGUEEaiIZRw0ACwsgEUUNACAZQQN0IRUgESEWA0AgGCAVaiATIBVqKwMAOQMAIBVBCGohFSAWQX9qIhYNAAsLIBohDgsgEyAPaiETIBRBAWoiFCAFRw0ADAILCwJAIAdBAEoNACAHQQN0IRkDQAJAAkAgCiACIAAoAgBBAnRqKAIAIhYgBGxBAnRqIAMgASgCAEECdGooAgAiF0ECdGoiGCgCACIVQX9KDQAgGCAONgIAIAwgDkECdCIVaiAWNgIAIA0gFWogFzYCACAOQQFqIQ4MAQsgCyAVIAdsQQN0aiIVIAYrAwAgFSsDAKA5AwALIABBBGohACABQQRqIQEgBiAZaiEGIAVBf2oiBQ0ADAILCyAHQQN0IRMgB0H8////B3EhCSAHQQNxIR8gB0EESSEQIAYhGEEAIQgDQAJAAkAgCiACIAAgCEECdCIVaigCAEECdGooAgAiFiAEbEECdGogAyABIBVqKAIAQQJ0aigCACIXQQJ0aiIZKAIAIhVBAEgNACALIBUgB2xBA3RqIhUgBiAIIAdsQQN0aisDACAVKwMAoDkDAAwBCyAZIA42AgAgDCAOQQJ0IhVqIBY2AgAgDSAVaiAXNgIAIAsgDiAHbEEDdGohGUEAIRoCQCAQDQBBACEVQQAhGgNAIBkgFWoiFiAYIBVqIhcrAwA5AwAgFkEIaiAXQQhqKwMAOQMAIBZBEGogF0EQaisDADkDACAWQRhqIBdBGGorAwA5AwAgFUEgaiEVIAkgGkEEaiIaRw0ACwsCQCAfRQ0AIBpBA3QhFSAfIRYDQCAZIBVqIBggFWorAwA5AwAgFUEIaiEVIBZBf2oiFg0ACwsgDkEBaiEOCyAYIBNqIRggCEEBaiIIIAVHDQALCyAOC5EKBQF8A38BfAJ/A3xEAAAAAAAA8D8hCwJAIAZBDUgNACAGQX1qQQpuQQFqIQxEAAAAAAAA8D8hCwNAIAtEAAAAAAAAJECiIQsgDEF/aiIMQQFLDQALCwJAAkAgA0UNACAGQQNIDQAgAUEBSA0BAkACQAJAAkAgAkUNACABQQFxIQ0gAUEBRw0BQQAhDkQAAAAAAAAAACEPDAILIAFBAXEhEAJAAkAgAUEBRw0AQQAhDkQAAAAAAAAAACEPDAELIAFB/v///wdxIRFBACEORAAAAAAAAAAAIQ8gAyEMA0AgDyAMKwMAIhKZIhMgDyATIA9kGyASIBJiGyIPIAxBCGorAwAiEpkiEyAPIBMgD2QbIBIgEmIbIQ8gDEEQaiEMIBEgDkECaiIORw0ACwsgEEUNAiAPIAMgDkEDdGorAwAiEpkiEyAPIBMgD2QbIBIgEmIbIQ8MAgsgAUH+////B3EhEEEAIQ5EAAAAAAAAAAAhDyADIQwDQAJAIAIgDmoiES0AAEUNACAPIAwrAwAiEpkiEyAPIBMgD2QbIBIgEmIbIQ8LAkAgEUEBai0AAEUNACAPIAxBCGorAwAiEpkiEyAPIBMgD2QbIBIgEmIbIQ8LIAxBEGohDCAQIA5BAmoiDkcNAAsLIA1FDQAgAiAOai0AAEUNACAPIAMgDkEDdGorAwAiEpkiEyAPIBMgD2QbIBIgEmIbIQ8LIAsgD6IgCqJEAAAAAAAAIENjRQ0AIAFBAUgNASAHIAlBA3RqIQ4CQCACRQ0AA0ACQCACLQAARQ0AIAMrAwAiDyAPYg0AIA4gACgCACAIbEEDdGoiDCALIA+iRAAAAAAAADhDoEQAAAAAAAA4w6AgDCsDGKA5AxggDCAMKwMIRAAAAAAAAPA/oDkDCAsgAkEBaiECIANBCGohAyAAQQRqIQAgAUF/aiIBDQAMAwsLA0ACQCADKwMAIg8gD2INACAOIAAoAgAgCGxBA3RqIgwgCyAPokQAAAAAAAA4Q6BEAAAAAAAAOMOgIAwrAxigOQMYIAwgDCsDCEQAAAAAAADwP6A5AwgLIANBCGohAyAAQQRqIQAgAUF/aiIBDQAMAgsLIAFBAUgNACAHIAlBA3RqIRBBACEMIAZBf2ohCSAEIREDQAJAAkAgAkUNACACIAxqLQAARQ0BCwJAAkAgBEUNAAJAIAVFDQAgBSAMQQN2ai0AACAMQQdxdkEBcQ0DCyARKAIAtyEPDAELIAMrAwAiDyAPYg0BCyAQIAAoAgAgCGxBA3RqIQ4CQAJAAkACQCAJDgIAAQILIA8gDisDAGNFDQIgDiAPOQMADAILIA8gDisDAGRFDQEgDiAPOQMADAELAkAgBkEDSA0AIA4rAxghEgJAIAsgD6IiE0QAAAAAAADgP0QAAAAAAADgvyATRAAAAAAAAAAAZhugnSITmUQAAAAAAAAgQ2NFDQAgEplEAAAAAAAAIENjRQ0AIA4gEyASoDkDGAwCCyAOIA+dIhMgDisDACIKoCIUOQMAIA4gDisDECATIAogFKGgIAogEyAUoaAgCpkgE5lmG6A5AxAgDiALIA8gE6GiIg9EAAAAAAAA4D9EAAAAAAAA4L8gD0QAAAAAAAAAAGYboJ0gEqA5AxgMAQsgDiAPIA4rAwCgOQMACyAOIA4rAwhEAAAAAAAA8D+gOQMICyARQQRqIREgAEEEaiEAIANBCGohAyABIAxBAWoiDEcNAAsLC8QCAQl/AkACQCABQQFODQBB/////wchAUGAgICAeCEDDAELIAFBA3EhBAJAAkAgAUEETw0AQYCAgIB4IQNBACEFQf////8HIQEMAQsgAUH8////B3EhBkGAgICAeCEDQQAhBUH/////ByEBIAAhBwNAIAdBDGooAgAiCCAHQQhqKAIAIgkgB0EEaigCACIKIAcoAgAiCyADIAsgA0obIgMgCiADShsiAyAJIANKGyIDIAggA0obIQMgCCAJIAogCyABIAsgAUgbIgEgCiABSBsiASAJIAFIGyIBIAggAUgbIQEgB0EQaiEHIAYgBUEEaiIFRw0ACwsgBEUNACAAIAVBAnRqIQgDQCAIKAIAIgcgAyAHIANKGyEDIAcgASAHIAFIGyEBIAhBBGohCCAEQX9qIgQNAAsLIAIgAzYCBCACIAE2AgALhgMBA38CQCABQQFIDQAgAUEDcSEGQQAhBwJAIAFBBEkNACABQfz///8HcSEIQQAhByAAIQEDQCADIAEoAgAgAmtqQQE6AAAgAyABQQRqKAIAIAJrakEBOgAAIAMgAUEIaigCACACa2pBAToAACADIAFBDGooAgAgAmtqQQE6AAAgAUEQaiEBIAggB0EEaiIHRw0ACwsgBkUNACAAIAdBAnRqIQEDQCADIAEoAgAgAmtqQQE6AAAgAUEEaiEBIAZBf2oiBg0ACwsCQCAEQQFODQBBAA8LIARBAXEhCAJAAkAgBEEBRw0AQQAhAUEAIQIMAQsgBEH+////B3EhB0EAIQFBACECA0ACQCADIAFqIgYtAABFDQAgBSACQQJ0aiABNgIAIAJBAWohAgsCQCAGQQFqLQAARQ0AIAUgAkECdGogAUEBajYCACACQQFqIQILIAcgAUECaiIBRw0ACwsCQCAIRQ0AIAMgAWotAABFDQAgBSACQQJ0aiABNgIAIAJBAWohAgsgAgs=';
/* PWS (Dec 10, default on; #nopwshare = off): one compiled summary module made here and handed to every helper (browsers share compiled code between copies of one module); this thread
   runs every summary loop at import start, so the helpers' first two-key count runs compiled code with no warm-up work of their own between the user's steps */
let PMOD = null; const pairsMod = () => PMOD ||= new WebAssembly.Module(Uint8Array.from(atob(PAIRS64), (c) => c.charCodeAt(0)));
let PX = null; const pairsWasm = () => PX ||= new WebAssembly.Instance(PWS ? pairsMod() : new WebAssembly.Module(Uint8Array.from(atob(PAIRS64), (c) => c.charCodeAt(0))), {}).exports;
let cWarm = false, IMP0 = false; async function warmPairsCoord() { const X = pairsWasm(); if (cWarm || /nowasmwarm/.test(location.hash)) return; cWarm = true;
  const m = 4096, hb = (X.base() + 7) & ~7, need = hb + 64 + m * 26 + 4096; if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
  const pSlot = hb, pGk = hb + 16, pCnt = hb + 32, pR = hb + 48, pC = hb + 64, pG = pC + m * 4, pV = (pG + m * 4 + 7) & ~7, pM = pV + m * 8, pN = pM + m, pAcc = (pN + m + 7) & ~7;
  const gap = () => new Promise((r) => setTimeout(r, 0)), clear = () => { const b = X.memory.buffer; new Uint8Array(b, hb, pAcc + 64 - hb).fill(0); new Uint8Array(b, pM, m).fill(1); };
  for (const w of [2, 4]) for (const mk of [0, pM]) { await gap(); if (IMP0) { cWarm = false; return; } clear(); for (let k = 0; k < 12; k++) { new Int32Array(X.memory.buffer, pSlot, 1)[0] = -1; X.pairs(pC, w, pC, w, pR, pR, 1, m, mk, pSlot, pGk, pCnt, 0, k & 1 ? pG : 0); } }
  if (X.wseen) { await gap(); if (IMP0) { cWarm = false; return; } clear(); for (let k = 0; k < 24; k++) { X.wrange(pC, m, pSlot); X.wseen(pC, m, 0, pM, 1, pGk); } }   /* whole-number key passes */
  for (const op of [0, 1, 2, 23]) for (const mk of [0, pM]) { await gap(); if (IMP0) { cWarm = false; return; } clear(); for (let k = 0; k < 12; k++) { X.agg(pG, m, mk, pV, 0, 0, op, pAcc, 1, 0, m); X.agg(pG, m, mk, 0, pC, k & 1 ? pN : 0, op, pAcc, 1, 0, m); } } }

// WebKitGTK runs WebAssembly in a slow interpreter until a loop has run a while: run the two-key join (rb/pairs.c merge) on small made-up groups once at idle,
// in short pieces, so the first real join runs compiled. The real join clears what it uses and runs whole between two pieces.
// One practice two-column count at the first idle after an import (the first two label columns; the answer is thrown away, nothing is cached or shown): the user's
// first summary then finds the query code compiled in the owners and here. Only with #practice: in the whole-job race it slowed Save 7-11% (Chromium, WebKitGTK taxi).
let practiceGen = -1; function practiceGroup() { if (practiceGen === importGen || !plan || !/(^|[^o])practice/.test(location.hash)) return; const d = []; for (let c = 0; c < plan.length && d.length < 2; c++) if (plan[c].kind === 'dict' && !plan[c].derived) d.push(headers[c]); if (d.length < 2) return; practiceGen = importGen;
  setTimeout(() => { if (!idleOn) { practiceGen = -1; return; } doGroup({ practice: 1, key: d[0], key2: d[1], aggs: [{ fn: 'count' }], filters: {} }).catch(() => {}); }, 0); }
/* Exact decimal totals (sum, avg of a number column with fixed decimals): each value as whole hundredths, thousandths, ... goes to 'scaled' while that stays below 2^51; past that the whole part goes to 'value' with its rounding error kept in 'carry' (two-sum of whole numbers: exact). Slots per total: value, seen, carry, scaled; total = (value + carry) * 10^decimals + scaled (rb/pairs.c op 3 + 10 * decimals). #inexact = old way */
const decP = (p) => (!/inexact/.test(location.hash) && p && p.kind === 'number' && p.fmt > 0 ? 10 ** p.fmt : 0);
function addDec(g, s, x, P) { g[s + 1]++; const y = Math.round(x * P); if (Math.abs(y) < 2 ** 51 && Math.abs(g[s + 3]) < 2 ** 51) { g[s + 3] += y; return; } const ip = Math.trunc(x), a = g[s], t = a + ip; g[s + 2] += Math.abs(a) >= Math.abs(ip) ? (a - t) + ip : (ip - t) + a; g[s] = t; g[s + 3] += Math.round((x - ip) * P); }
function decText(v, P) { const neg = v < 0n, a = neg ? -v : v, Pb = BigInt(P), w = a / Pb, f = String(a % Pb).padStart(String(P).length - 1, '0'); return (neg ? '-' : '') + w + (P > 1 ? '.' + f : ''); }
function exactDec(g, s, P, avg) { const sc = (BigInt(g[s]) + BigInt(g[s + 2])) * BigInt(P) + BigInt(g[s + 3]); if (!avg) return Number(decText(sc, P));   /* avg: rounded at 4 decimals, half up, as the shown text (Math.round(x * 10000) / 10000) */
  const num = sc * 10000n, den = BigInt(g[s + 1]) * BigInt(P), two = 2n * num + den, q = two >= 0n ? two / (2n * den) : -((-two + 2n * den - 1n) / (2n * den)); return Number(decText(q, 10000)); }
function exactText(g, s, P, avg) { const sc = (BigInt(g[s]) + BigInt(g[s + 2])) * BigInt(P) + BigInt(g[s + 3]); let t;   /* the shown text straight from the exact total: a number past 2^53 / 10^4 loses its last decimal on the way through a double */
  if (!avg) t = decText(sc, P); else { const num = sc * 10000n, den = BigInt(g[s + 1]) * BigInt(P), two = 2n * num + den, q = two >= 0n ? two / (2n * den) : -((-two + 2n * den - 1n) / (2n * den)); t = decText(q, 10000); }
  if (t.includes('.')) t = t.replace(/0+$/, '').replace(/\.$/, ''); return t === '-0' ? '0' : t; }
function sum2J(F, o, y) { const a = F[o], t = a + y; F[o + 2] += Math.abs(a) >= Math.abs(y) ? (a - t) + y : (y - t) + a; F[o] = t; }
function mergeDec(F, o, v, b, P) { sum2J(F, o, v[b]); F[o + 2] += v[b + 2]; F[o + 1] += v[b + 1]; const u = F[o + 3] + v[b + 3]; if (Math.abs(u) < 2 ** 52) { F[o + 3] = u; return; } const w = Math.trunc(v[b + 3] / P); sum2J(F, o, w); F[o + 3] += v[b + 3] - w * P; }
const decOp = (P) => 3 + 10 * (String(P).length - 1);   /* rb/pairs.c op code: 3 + 10 * decimals */
let mergeWarm = false; async function warmMerge() { if (mergeWarm || /nowasmwarm/.test(location.hash)) return; mergeWarm = true; const X = pairsWasm(), n = 4096, hb = (X.base() + 7) & ~7;
  for (const W of [1, 5, 9]) { await new Promise((r) => setTimeout(r, 0)); if (!idleOn && !/pwnow/.test(location.hash) && !(PWS && !IMP0)) { mergeWarm = false; return; } const A = (W - 1) / 4, pA = hb, pG = pA + n * 4, pOps = pG + 64, pTab = pOps + 64, pF = (pTab + 64 * 4 + 7) & ~7, pK1 = pF + n * W * 8, pK2 = pK1 + n * 4, pFl = (pK2 + n * 4 + 7) & ~7, end = pFl + n * W * 8;
    if (end > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((end - X.memory.buffer.byteLength) / 65536)); const buf = X.memory.buffer; new Uint8Array(buf, hb, end - hb).fill(0); const a = new Int32Array(buf, pA, n); for (let i = 0; i < n; i++) a[i] = i & 63;
    const ops = new Int32Array(buf, pOps, 2); ops[1] = 1; for (let k = 0; k < 12; k++) { ops[0] = k & 1 ? 23 : 0; new Int32Array(buf, pTab, 64).fill(-1); X.merge(pA, pA, pG, pG, 1, n, pFl, W, pOps, A, pTab, pF, pK1, pK2, 0); } } }
// One-place summaries (owners: gatherAll): a small table's label and number columns are copied here once at idle, so a summary of it without filters runs in one pass here
// with no hand-offs between threads (WebKitGTK: each owner answer takes ~4 ms to arrive; three owners plus the join cost more than one pass). Big tables still fan out. #nolocal turns it off.
// LOCAL_WAIT: copied only after the app has been quiet this long (ms), so back-to-back steps (Save after a summary) never wait behind the copy
const LOCAL_CELLS = 12e6, LOCAL_WAIT = 400; let LOC = null, locGen = -1, locBusy = null;
function gatherLocal() { if (locGen === importGen || locBusy || /nolocal/.test(location.hash) || !plan || !owners.length) return; const rows = totalRows(); if (!(rows > 0) || rows * headers.length > LOCAL_CELLS) return; const gen = importGen, hn = headers.length;
  locBusy = askAll({ op: 'gatherAll' }).then(async (ps) => { if (!idleOn && !/locnoyield/.test(location.hash)) return; if (gen !== importGen || headers.length !== hn || ps.some((p) => !p.cols)) return; const n = ps.reduce((a, p) => a + p.n, 0), cols = [];
    // the columns live in their own WebAssembly memory, placed once: a summary then copies nothing (label codes as 2 or 4 bytes, numbers as 8)
    const X = LX || (LX = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(PAIRS64), (c) => c.charCodeAt(0))), {}).exports); let at = (X.base() + 15) & ~15;
    const room = (b) => { const p = at; at = (at + b + 15) & ~15; if (at > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((at - X.memory.buffer.byteLength) / 65536) + 16); return p; };
    for (let c = 0; c < hn; c++) { if (!/locnoyield/.test(location.hash)) { await new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = r; ch.port2.postMessage(0); }); if (!idleOn || gen !== importGen) return; }   /* one column at a time, and dropped (tried again at the next idle) once the user asks for anything: in WebKitGTK the whole copy held a Save made after a 1 s pause at 0.3-0.5 s instead of 0.1 */
      if (ps.some((p) => !p.cols[c])) { cols.push(null); continue; } const parts = ps.flatMap((p) => p.cols[c]);
      if (parts[0] && parts[0].codes) { if (!parts.every((x) => x.codes)) { cols.push(null); continue; } const ids = new Map(), labels = [], all = new Int32Array(n); let o = 0;
        for (const x of parts) { const g = Int32Array.from(x.labels, (t) => { let v = ids.get(t); if (v === undefined) { v = labels.length; labels.push(t); ids.set(t, v); } return v; }); const cd = x.codes; for (let r = 0; r < cd.length; r++) all[o + r] = g[cd[r]]; o += cd.length; }
        const w = labels.length <= 65536 ? 2 : 4, p = room(n * w); (w === 2 ? new Uint16Array(X.memory.buffer, p, n) : new Int32Array(X.memory.buffer, p, n)).set(all); cols.push({ p, w, labels, ids }); continue; }
      if (!parts.every((x) => x.v)) { cols.push(null); continue; } const p = room(n * 8), v = new Float64Array(X.memory.buffer, p, n); let o = 0; for (const x of parts) { v.set(x.v, o); o += x.v.length; } let int = true; for (let r = 0; r < n; r++) { const y = v[r]; if (y === y && (y !== Math.trunc(y) || Math.abs(y) > 2 ** 52 / n)) { int = false; break; } } cols.push({ p, v: 1, int }); }   // int: sums are exact in any order
    const base = at; room(n * 52 + (4 << 20)); LOC = { gen, n, cols, base }; locGen = gen;   // working room grown now, at idle: WebKitGTK takes 10-17 ms to grow a memory this size, so a summary must not
    if (!locWarm) { locWarm = true; const m0 = 65536, pS = at, pGk = pS + 64, pCnt = pGk + 64, pR = pCnt + 64, pC = pR + 64, pG = pC + m0 * 4, pV = pG + m0 * 4, pA = pV + m0 * 8; room(m0 * 16 + 1024); const b = X.memory.buffer;   // the loops compiled before the first real summary (WebKitGTK starts WebAssembly in an interpreter): made-up rows in free room, never the columns
      new Uint8Array(b, pS, pA + 64 - pS).fill(0); for (let k = 0; k < 12; k++) for (const w of [2, 4]) { new Int32Array(b, pS, 1)[0] = -1; X.pairs(pC, w, pC, w, pR, pR, 1, m0, 0, pS, pGk, pCnt, 0, pG); } for (let k = 0; k < 6; k++) for (const op of [0, 1, 2, 23]) X.agg(pG, m0, 0, pV, 0, 0, op, pA, 1, 0, m0); } }).catch(() => {}).finally(() => { locBusy = null; }); }
let LX = null, locWarm = false;
function localPart(m, aggs) {   // the owners' two-key answer, made here in one pass over the resident columns: groups come out once each, so no join is needed
  const L = LOC, X = LX, kc = headers.indexOf(m.key), kc2 = m.key2 ? headers.indexOf(m.key2) : -1, K1 = L.cols[kc], K2 = kc2 >= 0 ? L.cols[kc2] : null; if (!K1 || !K1.w || (kc2 >= 0 && (!K2 || !K2.w))) return null;
  const vals = aggs.map((a) => (a.fn === 'count' ? null : L.cols[headers.indexOf(a.col)])); if (aggs.some((a, q) => a.fn === 'rate' || (a.fn !== 'count' && (!vals[q] || !vals[q].v || ((a.fn === 'sum' || a.fn === 'avg') && !vals[q].int))))) return null;   // decimal sums stay with the owners: added in another order they can differ in the last digit, and answers must not depend on table size
  const A = aggs.length, W = 1 + A * 4, n = L.n, N1 = K1.labels.length, N2 = K2 ? K2.labels.length : 1, cells = N1 * N2; if (cells > 1 << 22) return null;
  const maxG = Math.min(cells, n) + 1, pSlot = L.base, pGk = pSlot + cells * 4, pCnt = pGk + maxG * 4, pAcc = (pCnt + maxG * 4 + 15) & ~7, pR = pAcc + maxG * W * 8, pG = (pR + Math.max(N1, N2) * 4 + 15) & ~7, end = pG + n * 4 + 64;
  if (end > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((end - X.memory.buffer.byteLength) / 65536) + 256); const buf = X.memory.buffer;
  new Int32Array(buf, pSlot, cells).fill(-1); const idn = new Int32Array(buf, pR, Math.max(N1, N2)); for (let i = 0; i < idn.length; i++) idn[i] = i; const needG = vals.some((v) => v);
  const G = X.pairs(K1.p, K1.w, K2 ? K2.p : 0, K2 ? K2.w : 0, pR, pR, N2, n, 0, pSlot, pGk, pCnt, 0, needG ? pG : 0), acc = new Float64Array(buf, pAcc, G * W); acc.fill(0);
  const ops = aggs.map((a) => (a.fn === 'min' ? 1 : a.fn === 'max' ? 2 : 0)); for (let q = 0; q < A; q++) if (ops[q]) { const v0 = ops[q] === 1 ? Infinity : -Infinity; for (let gi = 0; gi < G; gi++) acc[gi * W + 1 + q * 4] = v0; }
  vals.forEach((y, q) => { if (y) X.agg(pG, n, 0, y.p, 0, 0, ops[q], pAcc, W, 1 + q * 4, n); });
  const cnt = new Int32Array(buf, pCnt, G), gk = new Int32Array(buf, pGk, G), a1 = new Int32Array(G), a2 = new Int32Array(G); for (let gi = 0; gi < G; gi++) { acc[gi * W] = cnt[gi]; const k = gk[gi]; a1[gi] = (k / N2) | 0; a2[gi] = k - a1[gi] * N2; }
  return { a1, a2, flat: acc.slice(0, G * W), C1: K1.ids, C2: K2.ids }; }
function topN(a, cmp, k) {   // the first k of a in cmp order, sorted: a bounded heap when a is much longer than k (60,000 one-row groups: 25-32 ms of sorting in WebKitGTK); #notopn = sort all
  if (a.length <= k * 3 || /notopn/.test(location.hash)) return a.sort(cmp).slice(0, k);
  const h = a.slice(0, k).sort((x, y) => cmp(y, x));   // h[0] is the worst kept
  const down = () => { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let w = i; if (l < k && cmp(h[l], h[w]) > 0) w = l; if (r < k && cmp(h[r], h[w]) > 0) w = r; if (w === i) return; const t = h[i]; h[i] = h[w]; h[w] = t; i = w; } };
  for (let i = k; i < a.length; i++) { const x = a[i]; if (cmp(x, h[0]) < 0) { h[0] = x; down(); } }
  return h.sort(cmp); }
/* Count by one plain-text column (Dec 11, part 3): each helper sends its distinct keys as one byte buffer with offsets and hashes; they join here in one
   hash table (bytes compared only on equal hashes). Key texts are made only when asked (the rows shown, a summary Save); ASCII byte order is text order. */
/* page load, no file yet (Dec 11): the byte-key join of a count by one text column runs once on made-up keys, so the first real one runs compiled code */
function warmByteKeys() { try { const mk = (seed) => { const n = 2048, W = 5, kb = new Uint8Array(n * 12), ko = new Int32Array(n + 1), kh = new Int32Array(n), flat = new Float64Array(n * W); let o = 0;
    for (let g = 0; g < n; g++) { ko[g] = o; let h = 2166136261; const v = (Math.imul(g + seed, 2654435761) >>> 0).toString(16).padStart(12, '0'); for (let i = 0; i < 12; i++) { const y = v.charCodeAt(i); kb[o++] = y; h = Math.imul(h ^ y, 16777619); } kh[g] = h; flat[g * W] = 1; } ko[n] = o; return { kb, ko, kh, flat, W, n }; };
  for (let k = 0; k < 2; k++) { const B = byteKeysMerge([mk(1), mk(1000), mk(3000)]), c = new Float64Array(B.n).fill(1); bkTop(B, c, 1000).forEach((i) => B.keyAt(i)); } for (let k = 0; k < 2; k++) { const mkn = (s) => { const n = 2048, W = 5, nk = new Float64Array(n), flat = new Float64Array(n * W); for (let g = 0; g < n; g++) { nk[g] = s + g * 3; flat[g * W] = 1; } return { nk, flat, W, n }; }, B = numKeysMerge([mkn(1), mkn(2000), mkn(5000)]), c = new Float64Array(B.n).fill(1); bnTop(B, c, 1000).forEach((i) => B.keyAt(i)); } } catch (e) {} }
/* Count by one whole-number column (Dec 11, part 3): the helpers' distinct numbers join here through one index array over their range (a map past 8 million);
   key texts (as String(n), the order the text way used) are made only when compared or shown. */
function numKeysMerge(ps) {
  const W = ps[0].W; let tot = 0, lo = Infinity, hi = -Infinity; for (const p of ps) { tot += p.n; const a = p.nk; for (let g = 0; g < p.n; g++) { const v = a[g]; if (v < lo) lo = v; if (v > hi) hi = v; } }
  const vals = new Float64Array(tot), F = new Float64Array(tot * W); let n = 0, nanAt = -1; const small = hi - lo < 8388608, ix = small ? new Int32Array(Math.max(1, hi - lo + 1)).fill(-1) : null, mp = small ? null : new Map();
  for (const p of ps) { const a = p.nk, fl = p.flat; for (let g = 0; g < p.n; g++) { const v = a[g]; let t;
      if (v !== v) { if (nanAt < 0) { nanAt = n; vals[n] = NaN; for (let k = 0; k < W; k++) F[n * W + k] = fl[g * W + k]; n++; continue; } t = nanAt; }
      else { t = small ? ix[v - lo] : mp.get(v); if (t === undefined || t < 0) { if (small) ix[v - lo] = n; else mp.set(v, n); vals[n] = v; for (let k = 0; k < W; k++) F[n * W + k] = fl[g * W + k]; n++; continue; } }
      for (let k = 0; k < W; k++) F[t * W + k] += fl[g * W + k]; } }
  const S = { vals, n, txt: new Array(n), F: F.subarray(0, n * W) }; S.keyAt = (i) => nkText(S, i); return S;
}
function nkText(S, i) { let t = S.txt[i]; if (t === undefined) { const v = S.vals[i]; t = S.txt[i] = v !== v ? '' : String(v); } return t; }
function bnCmp(S, cnt, x, y) { const d = cnt[y] - cnt[x]; if (d) return d; const a = nkText(S, x), b = nkText(S, y); return a < b ? -1 : a > b ? 1 : 0; }
function bnTop(S, cnt, k) { const n = S.n, H = new Int32Array(Math.min(k, n)); let h = 0;
  const down = (i) => { for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h && bnCmp(S, cnt, H[l], H[m]) > 0) m = l; if (r < h && bnCmp(S, cnt, H[r], H[m]) > 0) m = r; if (m === i) return; const t = H[i]; H[i] = H[m]; H[m] = t; i = m; } };
  for (let i = 0; i < n; i++) { if (h < H.length) { let j = h++; H[j] = i; while (j > 0) { const p = (j - 1) >> 1; if (bnCmp(S, cnt, H[j], H[p]) <= 0) break; const t = H[j]; H[j] = H[p]; H[p] = t; j = p; } continue; }
    if (bnCmp(S, cnt, i, H[0]) >= 0) continue; H[0] = i; down(0); }
  return Array.from(H.subarray(0, h)).sort((x, y) => bnCmp(S, cnt, x, y)); }
function byteKeysMerge(ps) {
  const W = ps[0].W; let tot = 0; for (const p of ps) tot += p.n; let cap = 1024; while (cap < tot * 2) cap <<= 1; const tab = new Int32Array(cap).fill(-1), msk = cap - 1;
  const gp = new Int32Array(tot), gg = new Int32Array(tot), F = new Float64Array(tot * W); let n = 0;
  for (let pi = 0; pi < ps.length; pi++) { const p = ps[pi], kb = p.kb, ko = p.ko, kh = p.kh, fl = p.flat;
    for (let g = 0; g < p.n; g++) { const h = kh[g], a = ko[g], L = ko[g + 1] - a; let s = h & msk;
      for (;;) { const t = tab[s]; if (t < 0) { tab[s] = n; gp[n] = pi; gg[n] = g; for (let k = 0; k < W; k++) F[n * W + k] = fl[g * W + k]; n++; break; }
        const q = ps[gp[t]], g2 = gg[t]; if (q.kh[g2] === h) { const a2 = q.ko[g2]; if (q.ko[g2 + 1] - a2 === L) { const K = q.kb; let same = true; for (let i = 0; i < L; i++) if (K[a2 + i] !== kb[a + i]) { same = false; break; } if (same) { for (let k = 0; k < W; k++) F[t * W + k] += fl[g * W + k]; break; } } }
        s = (s + 1) & msk; } } }
  const dec = new TextDecoder(), cache = new Array(n), keyAt = (i) => { let t = cache[i]; if (t === undefined) { const q = ps[gp[i]], g = gg[i]; t = cache[i] = dec.decode(q.kb.subarray(q.ko[g], q.ko[g + 1])); } return t; };
  const bc = (x, y) => { const p = ps[gp[x]], q = ps[gp[y]], A = p.kb, B = q.kb, a = p.ko[gg[x]], la = p.ko[gg[x] + 1] - a, b = q.ko[gg[y]], lb = q.ko[gg[y] + 1] - b, m = la < lb ? la : lb; for (let i = 0; i < m; i++) { const d = A[a + i] - B[b + i]; if (d) return d; } return la - lb; };
  return { F: F.subarray(0, n * W), n, keyAt, bc, ps, gp, gg };
}
/* count first, then key bytes (ASCII: same order as the text); plain functions, so the page-load practice compiles the very code the real count runs */
function bkCmp(S, cnt, x, y) { const d = cnt[y] - cnt[x]; if (d) return d; const p = S.ps[S.gp[x]], q = S.ps[S.gp[y]], A = p.kb, B = q.kb, gx = S.gg[x], gy = S.gg[y], a = p.ko[gx], la = p.ko[gx + 1] - a, b = q.ko[gy], lb = q.ko[gy + 1] - b, m = la < lb ? la : lb;
  for (let i = 0; i < m; i++) { const e = A[a + i] - B[b + i]; if (e) return e; } return la - lb; }
function bkTop(S, cnt, k) { const n = S.n, H = new Int32Array(Math.min(k, n)); let h = 0;
  const down = (i) => { for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h && bkCmp(S, cnt, H[l], H[m]) > 0) m = l; if (r < h && bkCmp(S, cnt, H[r], H[m]) > 0) m = r; if (m === i) return; const t = H[i]; H[i] = H[m]; H[m] = t; i = m; } };
  for (let i = 0; i < n; i++) { if (h < H.length) { let j = h++; H[j] = i; while (j > 0) { const p = (j - 1) >> 1; if (bkCmp(S, cnt, H[j], H[p]) <= 0) break; const t = H[j]; H[j] = H[p]; H[p] = t; j = p; } continue; }
    if (bkCmp(S, cnt, i, H[0]) >= 0) continue; H[0] = i; down(0); }
  return Array.from(H.subarray(0, h)).sort((x, y) => bkCmp(S, cnt, x, y)); }
async function doGroup(m) {
  const t0 = performance.now(); const usesDerived = [m.key, ...(m.key2 ? [m.key2] : []), ...(m.aggs || []).map((x) => x.col), ...Object.keys(m.filters || {})].some((n) => { const c = headers.indexOf(n); return c >= 0 && plan[c].derived; }); const ck = importGen + '|' + (usesDerived ? derivedN : '') + '|' + JSON.stringify([m.key, m.key2 || null, m.aggs, m.filters || {}]);  /* an added column changes no existing summary */ const hit = /nogcache/.test(location.hash) || m.practice ? null : groupCache.get(ck); if (hit) { lastGroup = hit.lg; return send('grouped', m.id, Object.assign({}, hit.res, { ms: Math.round(performance.now() - t0) })); } const aggs = m.aggs || [{ fn: 'count' }];
  const { out } = await filtersOf(m.filters || {});
  let C1 = new Map(), C2 = new Map(); const lab = (C, t) => { let v = C.get(t); if (v === undefined) C.set(t, (v = C.size)); return v; }, GL = [];   // label numbers are made as each owner's answer arrives, while the others still work (their order never shows: ties sort by text)
  const lp = !m.practice && LOC && LOC.gen === importGen && m.key2 && !(out && out.length) && !usesDerived ? localPart(m, aggs) : null; if (lp) { C1 = lp.C1; C2 = lp.C2; }
  const op1 = !lp && !(out && out.length) && !usesDerived ? await onePlace(m, aggs) : null;
  const tA = performance.now(), hr = [];   /* timing only (no behavior change): when each helper's part came back, and the merge after, so a device run shows where a slow summary waits */
  const ps = lp || op1 ? [] : await Promise.all(owners.map((w, o) => ask(o, { op: 'group', key: m.key, key2: m.key2 || undefined, aggs, filters: out }).then((p) => { hr[o] = Math.round(performance.now() - tA); GL[o] = p.two ? [p.n1.map((t) => lab(C1, t)), p.n2.map((t) => lab(C2, t))] : null; return p; }))); const tM = performance.now(); const map = new Map();
  if (!m.key2 && ps.some((p) => p.two) && !ps.every((p) => p.two)) ps.forEach((p, pi) => { if (p.two) { ps[pi] = { keys: Array.from(p.a1, (i) => p.n1[i]), flat: p.flat, W: p.W }; GL[pi] = null; } });   // one key, some owners answered with texts: all go the text way
  const at2 = new Map(), at1 = new Map(), K2 = []; let F2 = null; const PDc = aggs.map((a) => (a.fn === 'sum' || a.fn === 'avg' ? decP(plan[headers.indexOf(a.col)]) : 0));   // two keys: owners send label lists and pair numbers; texts are joined once per group here
  const NC2 = C2.size, tab = !lp && ps.some((p) => p.two) && C1.size * NC2 <= 1 << 22 ? new Int32Array(C1.size * NC2).fill(-1) : null;   // labels first: then pairs merge through one table
  let K1 = null, K2b = null, NK = 0;   // two keys through the table: the join runs in WebAssembly (rb/pairs.c merge), and the joined key texts are made only for rows that are shown or saved
  if (ps.some((p) => p.nk) && !ps.every((p) => p.nk)) for (const p of ps) if (p.nk) { p.keys = Array.from(p.nk, (v) => (v !== v ? '' : String(v))); p.nk = null; }   /* whole numbers in some helpers only: all go the text way */
  const BN = !lp && !m.key2 && ps.length && ps.every((p) => p.nk) ? numKeysMerge(ps) : null;
  if (ps.some((p) => p.kb) && !ps.every((p) => p.kb)) { const d = new TextDecoder(); for (const p of ps) if (p.kb) { p.keys = Array.from({ length: p.n }, (_, g) => d.decode(p.kb.subarray(p.ko[g], p.ko[g + 1]))); p.kb = null; } }   /* some helper sent texts (not plain ASCII): all go the text way */
  const BK = BN || (!lp && !m.key2 && ps.length && ps.every((p) => p.kb) ? byteKeysMerge(ps) : null);   /* count by one plain-text column (Dec 11): the helpers' key bytes join here by hash; texts only for rows shown or saved */
  if (BK) { F2 = BK.F; NK = BK.n; }
  else if (lp) { K1 = lp.a1; K2b = lp.a2; F2 = lp.flat; NK = lp.a1.length; }
  else if (tab) { const W = 1 + aggs.length * 4, X = pairsWasm(), hb = X.base(), cells = tab.length, nIn = ps.reduce((a, p) => a + (p.two ? p.a1.length : 0), 0), maxG = Math.min(cells, nIn);
    const lab0 = ps.reduce((a, p, pi) => a + (p.two ? GL[pi][0].length + GL[pi][1].length : 0), 0), need = hb + cells * 4 + maxG * (W * 8 + 8) + nIn * (8 + W * 8) + lab0 * 4 + 4096;
    if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
    const buf = X.memory.buffer, pTab = hb, pF = (pTab + cells * 4 + 7) & ~7, pK1 = pF + maxG * W * 8, pK2 = pK1 + maxG * 4, ops = Int32Array.from(aggs, (a, q) => (a.fn === 'min' ? 1 : a.fn === 'max' ? 2 : PDc[q] ? decOp(PDc[q]) : 0)); let o = pK2 + maxG * 4;
    const put = (a) => { const at = (o + 7) & ~7; new Uint8Array(buf, at, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); o = at + a.byteLength; return at; };
    new Int32Array(buf, pTab, cells).fill(-1); const pOps = put(ops), mark = o;
    ps.forEach((p, pi) => { if (!p.two) return; o = mark; const [g1, g2] = GL[pi]; NK = X.merge(put(p.a1), put(p.a2), put(Int32Array.from(g1)), put(Int32Array.from(g2)), NC2, p.a1.length, put(p.flat), W, pOps, aggs.length, pTab, pF, pK1, pK2, NK); });
    F2 = new Float64Array(buf.slice(pF, pF + NK * W * 8)); K1 = new Int32Array(buf.slice(pK1, pK1 + NK * 4)); K2b = new Int32Array(buf.slice(pK2, pK2 + NK * 4)); }
  else for (const [pi, p] of ps.entries()) { if (p.two && !tab) { const W = p.W, [g1, g2] = GL[pi];
      for (let i = 0; i < p.a1.length; i++) { const y1 = g1[p.a1[i]], y2 = g2[p.a2[i]], b = i * W; let in1 = at2.get(y1); if (!in1) at2.set(y1, (in1 = new Map())); let o = in1.get(y2);
        if (o === undefined) { o = K2.length; in1.set(y2, o); K2.push(p.n1[p.a1[i]] + '\u0000' + p.n2[p.a2[i]]); if (!F2 || (o + 1) * W > F2.length) { const a2 = new Float64Array(Math.max(4096, (o + 1) * W * 2)); if (F2) a2.set(F2); F2 = a2; } for (let k = 0; k < W; k++) F2[o * W + k] = p.flat[b + k]; continue; }
        o *= W; F2[o] += p.flat[b]; for (let q = 0; q < aggs.length; q++) { const s = 1 + q * 4, fn = aggs[q].fn; if (PDc[q]) { mergeDec(F2, o + s, p.flat, b + s, PDc[q]); continue; } if (fn === 'min') F2[o + s] = Math.min(F2[o + s], p.flat[b + s]); else if (fn === 'max') F2[o + s] = Math.max(F2[o + s], p.flat[b + s]); else { F2[o + s] += p.flat[b + s]; F2[o + s + 1] += p.flat[b + s + 1]; } } }
      continue; }
    if (!/oldjoin/.test(location.hash)) { const K = p.keys, fl = p.flat, PW = p.W, NA = aggs.length, W = 1 + NA * 4, OP = Int8Array.from(aggs, (a) => (a.fn === 'min' ? 1 : a.fn === 'max' ? 2 : 0));   // text keys: one number per key and totals in the flat F2 (no small array per group: 60,000 one-row groups took 53-59 ms here in WebKitGTK); #oldjoin = old way
      for (let i = 0; i < K.length; i++) { const k = K[i], v = fl || p.vals[i], vb = fl ? i * PW : 0;   /* no view per key: 60,000 subarrays were a third of the join */ let o = at1.get(k);
        if (o === undefined) { o = K2.length; at1.set(k, o); K2.push(k); if (!F2 || (o + 1) * W > F2.length) { const a2 = new Float64Array(Math.max(4096, (o + 1) * W * 2, ps.reduce((x, q) => x + (q.keys ? q.keys.length : 0), 0) * W)); if (F2) a2.set(F2); F2 = a2; } for (let w = 0; w < W; w++) F2[o * W + w] = v[vb + w]; continue; }
        o *= W; F2[o] += v[vb]; for (let q = 0; q < NA; q++) { const s = 1 + q * 4, op = OP[q]; if (PDc[q]) { mergeDec(F2, o + s, v, vb + s, PDc[q]); continue; } if (op === 1) { if (v[vb + s] < F2[o + s]) F2[o + s] = v[vb + s]; } else if (op === 2) { if (v[vb + s] > F2[o + s]) F2[o + s] = v[vb + s]; } else { F2[o + s] += v[vb + s]; F2[o + s + 1] += v[vb + s + 1]; } } }
      continue; }
    { const K = p.keys, fl = p.flat, PW = p.W, NA = aggs.length, OP = Int8Array.from(aggs, (a) => (a.fn === 'min' ? 1 : a.fn === 'max' ? 2 : 0));   // plain loops: no callback per key (WebKitGTK)
      for (let i = 0; i < K.length; i++) { const k = K[i], v = fl ? fl.subarray(i * PW, i * PW + PW) : p.vals[i], g = map.get(k); if (g === undefined) { map.set(k, Float64Array.from(v)); continue; } g[0] += v[0];
        for (let q = 0; q < NA; q++) { const s = 1 + q * 4, op = OP[q]; if (PDc[q]) { mergeDec(g, s, v, s, PDc[q]); continue; } if (op === 1) { if (v[s] < g[s]) g[s] = v[s]; } else if (op === 2) { if (v[s] > g[s]) g[s] = v[s]; } else { g[s] += v[s]; g[s + 1] += v[s + 1]; } } } } }
  if (op1) { for (const k of op1.keys) K2.push(k); F2 = op1.F; }
  const N1s = [...C1.keys()], N2s = [...C2.keys()], KS = K1 ? new Array(NK) : null, keyAt0 = BK ? BK.keyAt : K1 ? (m.key2 ? (i) => KS[i] ??= N1s[K1[i]] + '\u0000' + N2s[K2b[i]] : (i) => N1s[K1[i]]) : null;   // C1/C2 keep insertion order: index = label number
  const W0 = 1 + aggs.length * 4, two0 = K2.length > 0 || NK > 0, keys0 = BK || K1 ? { length: NK } : two0 ? K2 : [...map.keys()], gs0 = two0 ? null : [...map.values()], G = two0 ? (i) => F2.subarray(i * W0, i * W0 + W0) : (i) => gs0[i];   // two keys stay in one flat array
  const keyAt = keyAt0 || ((i) => keys0[i]);
  const cnt = two0 ? Float64Array.from({ length: keys0.length }, (_, i) => F2[i * W0]) : Float64Array.from(gs0, (g) => g[0]), idx = Uint32Array.from(keys0, (_, i) => i);   // sort by count, then text: no lookups inside the sort
  const cmp = BN ? (a, b) => bnCmp(BN, cnt, a, b) : BK ? (a, b) => bkCmp(BK, cnt, a, b) : K1 ? (a, b) => cnt[b] - cnt[a] || (K1[a] !== K1[b] ? (N1s[K1[a]] < N1s[K1[b]] ? -1 : 1) : K2b[a] === K2b[b] ? 0 : N2s[K2b[a]] < N2s[K2b[b]] ? -1 : 1) : (a, b) => cnt[b] - cnt[a] || (keys0[a] < keys0[b] ? -1 : keys0[a] > keys0[b] ? 1 : 0), TOP = 1000;   // two keys: label by label (the same order as the joined text: no label holds U+0000)
  let cand = null; if (!BK && keys0.length > TOP * 4) { let mx = 0; for (let i = 0; i < cnt.length; i++) if (cnt[i] > mx) mx = cnt[i]; if (mx <= 1048576) { const h = new Uint32Array(mx + 2); for (let i = 0; i < cnt.length; i++) h[cnt[i]]++; let thr = mx, acc = 0; for (; thr > 0; thr--) { acc += h[thr]; if (acc >= TOP) break; } cand = []; for (let i = 0; i < cnt.length; i++) if (cnt[i] >= thr) cand.push(i); } }   // only the groups that can be in the first 1,000 are sorted now (as the current engine does); a summary Save sorts all
  const top = BN ? bnTop(BN, cnt, TOP) : BK ? bkTop(BK, cnt, TOP) : topN(cand || Array.from(idx), cmp, TOP), allIdx = () => Array.from(idx).sort(cmp);
  const two = !!m.key2, head = (two ? [m.key, m.key2] : [m.key]).concat(aggs.map((a) => (a.fn === 'count' ? 'count' : a.fn + '_' + a.col)));
  const valOf = (g, a, q) => { const s = 1 + q * 4; if (a.fn === 'count') return g[0]; if (PDc[q]) return g[s + 1] ? exactDec(g, s, PDc[q], a.fn === 'avg') : NaN; if (a.fn === 'rate') return g[s] / g[0]; if (a.fn === 'avg' || a.fn === 'sum') return g[s + 1] ? (a.fn === 'avg' ? g[s] / g[s + 1] : g[s]) : NaN; return isFinite(g[s]) ? g[s] : NaN; };
  const keyCells = (k) => (two ? k.split('\u0000') : [k]);
  const rows = top.map((i) => { const g = G(i); return keyCells(keyAt(i)).concat(aggs.map((a, q) => { const x = valOf(g, a, q); if (PDc[q] && x === x) return exactText(g, 1 + q * 4, PDc[q], a.fn === 'avg'); return x !== x ? '' : a.fn === 'avg' || a.fn === 'rate' ? String(Math.round(x * 10000) / 10000) : String(x); })); });   // the same text the current engine gives
  if (m.practice) return; lastGroup = { allIdx, keys0, keyAt, G, aggs, head, two, valOf, keyCells };
  const res = { headers: head, rows, groups: keys0.length, rowsUsed: cnt.reduce((a, x) => a + x, 0) }; if (groupCache.size > 50) groupCache.clear(); groupCache.set(ck, { res, lg: lastGroup });
  send('grouped', m.id, Object.assign({}, res, { ms: Math.round(performance.now() - t0), ph: op1 ? OPT : 'helpers', tm: { before: Math.round(tA - t0), helpers: hr, merge: Math.round(performance.now() - tM), owners: owners.length } }));
}
async function doDerive(m) { const t0 = performance.now(); derivedN++; await askAll({ op: 'derive', source: m.source, fn: m.fn, name: m.name }); headers.push(m.name); plan.push({ kind: ['upper', 'lower', 'trim', 'first'].includes(m.fn) ? 'text' : 'number', fmt: 0, derived: true }); columns = headers.map((h, c) => ({ name: h, type: colType(c), kind: plan[c].kind })); send('derived', m.id, { columns: headers.map((h, c) => ({ name: h, type: oldType(c), nullable: true, kind: plan[c].kind })), ms: Math.round(performance.now() - t0) }); }
// Save of a filtered or sorted view (interim; the Save thread's direct-port version replaces it): owners gather their rows per 64K batch, this thread joins each batch, an owner packs it.
async function fileOrder() { const n = viewCount, O = new Uint8Array(n), S = new Int32Array(n), R = new Int32Array(n); const ps = await askAll({ op: 'sort', col: headers[0], dir: 'none' });
  if (lzOpen && !/oldford/.test(location.hash)) {   /* (saved files opened lazily only: a fresh import keeps the old way, which measured faster there) each owner sends its rows shard by shard: the runs are put in shard order and copied whole (400,000 kept rows: one small array per row and a sort cost 100-130 ms); #oldford = old way */
    const runs = []; ps.forEach((p, o) => { const s = p.S; let i = 0; while (i < s.length) { let j = i + 1; while (j < s.length && s[j] === s[i]) j++; runs.push([s[i], o, i, j]); i = j; } }); runs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    let k = 0; for (const [sid, o, i, j] of runs) { const p = ps[o]; S.fill(sid, k, k + j - i); O.fill(o, k, k + j - i); for (let q = i; q < j; q++) R[k++] = p.R[q]; }
    let ok = k === n; for (let q = 1; ok && q < n; q++) if (S[q] < S[q - 1] || (S[q] === S[q - 1] && R[q] <= R[q - 1])) ok = false;
    if (ok) return { O, S, R }; }
  const all = []; ps.forEach((p, o) => { for (let i = 0; i < p.S.length; i++) all.push([p.S[i], p.R[i], o]); }); all.sort((a, b) => a[0] - b[0] || a[1] - b[1]); all.forEach((x, k) => { S[k] = x[0]; R[k] = x[1]; O[k] = x[2]; }); return { O, S, R }; }
async function saveView(packer, parts) {
  const N = owners.length, n = viewCount, B = 65536, kinds = headers.map((h, c) => qk(c));
  if (order && order.ready) await order.ready(Infinity); let O, S, R; if (order) { if (order.need) order.need(viewCount); ({ O, S, R } = order); } else { O = new Uint8Array(n); S = new Int32Array(n); R = new Int32Array(n); /* filtered, file order: owners list their kept rows */ const ps = await askAll({ op: 'sort', col: headers[0], dir: 'none' }); const all = []; ps.forEach((p, o) => { for (let i = 0; i < p.S.length; i++) all.push([p.S[i], p.R[i], o]); }); all.sort((a, b) => a[0] - b[0] || a[1] - b[1]); all.forEach((x, k) => { S[k] = x[0]; R[k] = x[1]; O[k] = x[2]; }); }
  const popts = { level: 3, blockBytes: 2097152, share: false }; const done = new Map(); let next = 0;
  const jobs = [];
  for (let b0 = 0, bi = 0; b0 < n; b0 += B, bi++) {
    const b1 = Math.min(n, b0 + B), m = b1 - b0;
    jobs.push((async () => {
      const per = owners.map(() => []); for (let k = b0; k < b1; k++) per[O[k]].push(k - b0);
      const gs = await Promise.all(owners.map((w, o) => { const pos = Int32Array.from(per[o]), s = new Int32Array(pos.length), r = new Int32Array(pos.length); for (let i = 0; i < pos.length; i++) { s[i] = S[b0 + pos[i]]; r[i] = R[b0 + pos[i]]; } return ask(o, { op: 'gather', pos, S: s, R: r, kinds }, [s.buffer, r.buffer]); }));
      const cols = Object.create(null), tr = [];
      for (let c = 0; c < headers.length; c++) {
        if (kinds[c] === 'text') { let tb = 0; for (const g of gs) tb += g.cols[c].bytes.length; const bytes = new Uint8Array(tb), start = new Int32Array(m), end = new Int32Array(m); let at = 0;
          for (const g of gs) { const x = g.cols[c]; bytes.set(x.bytes, at); for (let i = 0; i < g.pos.length; i++) { start[g.pos[i]] = x.off[i] + at; end[g.pos[i]] = x.off[i + 1] + at; } at += x.bytes.length; }
          cols[headers[c]] = { bytes, start, end }; tr.push(bytes.buffer, start.buffer, end.buffer);
        } else { const a = new Float64Array(m); for (const g of gs) { const x = g.cols[c]; for (let i = 0; i < g.pos.length; i++) a[g.pos[i]] = x[i]; } cols[headers[c]] = qk(c) === 'ts' ? (tsNeg && tsNeg.has(c) ? RbSave.tsTextCol(a, plan[c].fmt) : Object.assign(tsDesc(c), { values: a })) : a; tr.push(a.buffer); }
      }
      done.set(bi, await ask(bi % N, { op: 'packCols', cols, o: popts }, tr));
    })());
  }
  const nb = jobs.length; const all = Promise.all(jobs);
  while (next < nb) { while (!done.has(next)) await Promise.race([all, new Promise((r) => setTimeout(r, 1))]); for (const p of packer.pushPacked(done.get(next))) parts.push(p); done.delete(next); next++; }
}
// Grid rows: the view's rows [start, start+count) as cell text, with their 1-based row numbers in the file.
let fileOrd = null, selCnt = null;   /* kept rows per shard after the last filter: a page of the filtered view in file order is found from these counts, without the whole order (#oldford = old way) */
let PAGECOLS = null;   /* (page requests that name the columns on screen) helpers read and send only those cells; #noviscols = every cell */
async function viewSlice(a0, cnt) {   // rows a0.. of the current view (filter and sort applied), as the page shows them, and their file row numbers
  const tot = totalRows(), base = []; let acc = 0; for (let i = 0; i < shardRows.length; i++) { base.push(acc); acc += shardRows[i]; }
  let S, R, O;
  if ((lzOpen || FPAGE) && !order && filtered && selCnt && !fileOrd && !/oldford/.test(location.hash)) { const n = viewCount, a = Math.max(0, a0 | 0), b = Math.min(n, a + (cnt | 0)), k = Math.max(0, b - a), s = new Int32Array(k), I = new Int32Array(k), rr = new Int32Array(k), rows = new Array(k);
    let acc = 0, sh = 0; for (let i = 0; i < k; i++) { const g = a + i; while (sh < selCnt.length && acc + selCnt[sh] <= g) { acc += selCnt[sh]; sh++; } s[i] = sh; I[i] = g - acc; }
    const b0has = typeof B0 !== 'undefined' && B0 && lzOpen && !/nob0rows/.test(location.hash) && shardRows[0] === B0.n && headers.length === B0.cols.length, b0ok = b0has && selCnt[0] === B0.n;
    /* block 0 partly kept by the filter: its owner names the file rows (a short reply) and the rows come from block 0's columns held here, not from a row-by-row read of the block (Chromium taxi 13.5 ms). #nob0sel = old way */
    if (b0has && !b0ok && !/nob0sel/.test(location.hash)) { const z = []; for (let i = 0; i < k; i++) if (s[i] === 0) z.push(i); if (z.length) { const p = await ask(shardOwner[0], { op: 'selR', S: new Int32Array(z.length), R: Int32Array.from(z, (i) => I[i]) }); z.forEach((i, j) => { const o = earlyFromCols(B0.b, B0.cols, p.R[j], p.R[j] + 1)[0]; rows[i] = B0.cols.map((c) => earlyCell(c, o[c.name])); rr[i] = p.R[j]; s[i] = -1; }); } }
    const per = owners.map(() => []); for (let i = 0; i < k; i++) { if (s[i] === -1) { s[i] = 0; continue; } if (b0ok && s[i] === 0) { const o = earlyFromCols(B0.b, B0.cols, I[i], I[i] + 1)[0]; rows[i] = B0.cols.map((c) => earlyCell(c, o[c.name])); rr[i] = I[i]; } else per[shardOwner[s[i]]].push(i); }
    await Promise.all(owners.map(async (w, o) => { if (!per[o].length) return; const p = await ask(o, { op: 'rows', cols: PAGECOLS || undefined, S: Int32Array.from(per[o], (i) => s[i]), R: Int32Array.from(per[o], (i) => I[i]), sel: true }); per[o].forEach((i, j) => { rows[i] = p.rows[j]; rr[i] = p.R[j]; }); }));
    return { a, n, rows, numbers: () => Array.from({ length: k }, (_, i) => base[s[i]] + rr[i] + 1) }; }
  if (order && !order.range) ({ O, S, R } = order); else if (!order && filtered) { fileOrd ||= await fileOrder(); ({ O, S, R } = fileOrd); }
  const n = order || filtered ? viewCount : tot, a = Math.max(0, a0 | 0), b = Math.min(n, a + (cnt | 0)), k = Math.max(0, b - a); if (order && order.ready) await order.ready(b); if (order && order.need) order.need(b); if (order && order.range) { const w = order.range(a, b); S = w.S; R = w.R; a0 = -a; }
  const s = new Int32Array(k), r = new Int32Array(k);
  if (S && a0 < 0) { s.set(S); r.set(R); } else if (S) { s.set(S.subarray(a, b)); r.set(R.subarray(a, b)); }
  else { let sh = 0; for (let i = 0; i < k; i++) { const g = a + i; while (sh + 1 < base.length && base[sh + 1] <= g) sh++; s[i] = sh; r[i] = g - base[sh]; } }
  const per = owners.map(() => []); for (let i = 0; i < k; i++) per[shardOwner[s[i]]].push(i);
  const rows = new Array(k);
  if (B0 && lzOpen && !/nob0rows/.test(location.hash) && shardRows[0] === B0.n && headers.length === B0.cols.length) for (const pl of per) { const keep = []; for (const i of pl) if (s[i] === 0) { const o = earlyFromCols(B0.b, B0.cols, r[i], r[i] + 1)[0]; rows[i] = B0.cols.map((c) => earlyCell(c, o[c.name])); } else keep.push(i); pl.length = 0; pl.push(...keep); }
  await Promise.all(owners.map(async (w, o) => { if (!per[o].length) return; const S1 = Int32Array.from(per[o], (i) => s[i]), R1 = Int32Array.from(per[o], (i) => r[i]); const p = await ask(o, { op: 'rows', cols: PAGECOLS || undefined, S: S1, R: R1 }); per[o].forEach((i, j) => { rows[i] = p.rows[j]; }); }));
  return { a, n, rows, numbers: () => Array.from({ length: k }, (_, i) => base[s[i]] + r[i] + 1) };
}
async function doPage(m) { const nc = headers ? headers.length : 0, vc = !/noviscols/.test(location.hash) && Array.isArray(m.cols) && m.cols.length === 2 && nc ? [Math.max(0, m.cols[0] | 0), Math.min(nc, m.cols[1] | 0)] : null; PAGECOLS = vc && vc[1] > vc[0] && vc[1] - vc[0] < nc ? vc : null; let v; try { v = await viewSlice(m.start, m.count); } finally { PAGECOLS = null; } send('paged', m.id, { start: v.a, rows: v.rows, numbers: v.numbers() }); }
// Parquet of the rows now shown, written by the owners (rb/pqw.js): a row group per shard in file order; a sorted view is not built yet
let pqwP = null;
async function doExportParquet(m) {
  const t0 = performance.now(); await (pqwP ||= importScripts('pqw.js'));
  const codec = m.codec === 0 ? 0 : 1, tot = totalRows(); let groups;
  const types = plan.map((p, c) => p.kind === 'whole' ? 'i32' : p.kind === 'number' ? 'f64' : p.kind === 'date' ? (((p.fmt & 15) === 1 || ((p.fmt & 15) !== 2 && !((p.fmt >> 6) & 1))) ? 'date' : 'ts') : 'str');
  let res, n = tot, per = shardRows.map(() => null); const PH2 = { e: [], t0: performance.now(), A0: performance.timeOrigin + performance.now() };
  if (order) {   // sorted view: owners gather their rows of each batch, one owner per batch stitches and encodes the row group
if (order && order.ready) await order.ready(Infinity);     if (order.need) order.need(viewCount); const { S, R } = order; n = viewCount; const N = owners.length, BATCH = /pqbatch=(\d+)/.test(location.hash) ? +/pqbatch=(\d+)/.exec(location.hash)[1] : n <= 131072 ? n : 122880, nbat = Math.ceil(n / BATCH); res = [];
    await Promise.all(Array.from({ length: nbat }, async (_, b) => { const a = b * BATCH, z = Math.min(n, a + BATCH), nb = z - a, cnt = new Int32Array(N), tb = performance.now(), tbA = performance.timeOrigin + tb; for (let i = a; i < z; i++) cnt[shardOwner[S[i]]]++; const LP = [], LS = [], LR = [], fill = new Int32Array(N); for (let o = 0; o < N; o++) { LP.push(new Int32Array(cnt[o])); LS.push(new Int32Array(cnt[o])); LR.push(new Int32Array(cnt[o])); } for (let i = a; i < z; i++) { const o = shardOwner[S[i]], k = fill[o]++; LP[o][k] = i - a; LS[o][k] = S[i]; LR[o][k] = R[i]; }
      const pieces = (await Promise.all(LP.map((P, o) => P.length ? ask(o, { op: 'pqg', P, S: LS[o], R: LR[o], types }, [P.buffer, LS[o].buffer, LR[o].buffer]) : null))).filter(Boolean);
      // a batch of its own for every helper: one helper stitches and encodes it. Fewer batches than helpers: the columns of a batch are shared out between the helpers
      const NP = nbat >= N ? 1 : Math.min(N, types.length, /pqnp=(\d+)/.test(location.hash) ? +/pqnp=(\d+)/.exec(location.hash)[1] : 15), PCS = Array.from({ length: NP }, (_, p) => pieces.map((q) => ({ P: p === 0 ? q.P : q.P.slice(), cols: q.cols.map((x, c) => (c % NP === p ? x : null)) }))), outs = await Promise.all(Array.from({ length: NP }, (_, p) => { const cs = []; for (let c = p; c < types.length; c += NP) cs.push(c);
        const pcs = PCS[p];
        return ask((b + p) % N, { op: 'pqe', b, nb, pieces: pcs, types, codec, cs }, pcs.flatMap((q) => [q.P.buffer, ...q.cols.filter(Boolean).flatMap((x) => [x.v, x.nb, x.off, x.bytes].filter(Boolean).map((y) => y.buffer))])); }));
      if (NP === 1) res.push(outs[0]); else { const chunks = []; outs.forEach((o) => o.groups[0].cs.forEach((c, i) => { chunks[c] = o.groups[0].chunks[i]; })); res.push({ groups: [{ id: b, rows: nb, chunks }] }); }
      (PH2.tl ||= []).push({ b, g: pieces.map((p) => [Math.round(p.T[0] - PH2.A0), Math.round(p.T[1] - PH2.A0)]), enc: outs.map((o) => [Math.round(o.T[0] - PH2.A0), Math.round(o.T[1] - PH2.A0)]), done: Math.round(performance.now() + performance.timeOrigin - PH2.A0) }); }));
  } else {
  if (filtered) { fileOrd ||= await fileOrder(); const { S, R } = fileOrd; n = viewCount; const cnt = new Int32Array(shardRows.length); for (let i = 0; i < n; i++) cnt[S[i]]++; shardRows.forEach((k, id) => { per[id] = new Int32Array(cnt[id]); cnt[id] = 0; }); for (let i = 0; i < n; i++) { const s = S[i]; per[s][cnt[s]++] = R[i]; } }
  const byOwner = owners.map(() => []); shardRows.forEach((k, id) => { if (!filtered || per[id].length) byOwner[shardOwner[id]].push({ id, R: per[id] }); });
  res = (await Promise.all(byOwner.map((gs, o) => gs.length ? ask(o, { op: 'pq', groups: gs, types, codec }) : null)));
  }
  const all = []; for (const r of res) if (r) for (const g of r.groups) all.push(g); all.sort((a, b) => a.id - b.id);
  const parts = [RbPqw.MAGIC]; let at = 4; const gl = [];
  for (const g of all) { for (const ch of g.chunks) { ch.off = at; at += ch.bytes.length; parts.push(ch.bytes); } gl.push({ rows: g.rows, chunks: g.chunks }); }
  const cols = headers.map((h, c) => { const ty = types[c]; return ty === 'str' ? { name: h, type: 6, logical: 'string', ct: 0, opt: true } : ty === 'i32' ? { name: h, type: 1, opt: true } : ty === 'f64' ? { name: h, type: 5, opt: true } : ty === 'ts' ? { name: h, type: 2, logical: 'ts', ct: 9, opt: true } : { name: h, type: 1, logical: 'date', ct: 6, opt: true }; });
  const ft = RbPqw.footer(cols, gl, codec), len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, ft.length, true); parts.push(ft, len, RbPqw.MAGIC);
  const blob = new Blob(parts, { type: 'application/vnd.apache.parquet' }); send('exported', m.id, { blob, rows: n, bytes: blob.size, ms: Math.round(performance.now() - t0), groups: gl.length, ph: { pre: Math.round(PH2.t0 - t0), all: Math.round(performance.now() - PH2.t0), tl: PH2.tl } });
}
// CSV of the rows now shown (filter and sort applied), written from the cells as read from the file: same writer as the current engine
let csvP = null;
// rb/place.c built to WebAssembly (229 bytes; build line in place.c): places each owner's lines in view order with memory.copy.
// WebAssembly here because this runs once or twice per export: plain JS ran the same loop cold (50 ms for 11.5 MB in Chromium).
const PLACE64 = 'AGFzbQEAAAABEAJgAAF/YAd/f39/f39/AX8DAwIAAQUGAQEQgIAEBggBfwFBgIgECwcZAwZtZW1vcnkCAARiYXNlAAAFcGxhY2UAAQqWAQIIAEGAiISAAAuKAQEEfyAGIQcCQCABQQFIDQAgBiEHA0AgBCAALQAAQQJ0IghqIgkgCSgCACIKQQFqNgIAIAcgAyAIaigCACAFIAhqIgkoAgBqIAIgCGooAgAgCkECdGooAgAiCPwKAAAgCSAIIAkoAgBqNgIAIAcgCGohByAAQQFqIQAgAUF/aiIBDQALCyAHIAZrCw==';
let PLX = null; const placeWasm = () => PLX ||= new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(PLACE64), (c) => c.charCodeAt(0))), {}).exports;
function placeLinesW(own, ps) { const X = placeWasm(), NO = ps.length; let tot = 0, need = X.base() + own.length + 64 + NO * 32;
  for (const p of ps) if (p) { tot += p.bytes.length; need += p.bytes.length + p.lens.byteLength + 8; } need += tot;
  if (need > X.memory.buffer.byteLength) X.memory.grow(Math.ceil((need - X.memory.buffer.byteLength) / 65536));
  const mem = X.memory.buffer, U = new Uint8Array(mem), I = new Int32Array(mem); let at = X.base(); const al = () => { at = (at + 7) & ~7; };
  const pOwn = at; U.set(own, at); at += own.length; al(); const pL = at; at += NO * 4; const pS = at; at += NO * 4; const pC = at; at += NO * 4; const pO = at; at += NO * 4; al();
  for (let o = 0; o < NO; o++) { I[(pC >> 2) + o] = 0; I[(pO >> 2) + o] = 0; const p = ps[o]; if (!p) { I[(pL >> 2) + o] = 0; I[(pS >> 2) + o] = 0; continue; }
    I[(pL >> 2) + o] = at; U.set(new Uint8Array(p.lens.buffer, p.lens.byteOffset, p.lens.byteLength), at); at += p.lens.byteLength; al(); I[(pS >> 2) + o] = at; U.set(p.bytes, at); at += p.bytes.length; al(); }
  const pOut = at, w = X.place(pOwn, own.length, pL, pS, pC, pO, pOut) >>> 0; return U.slice(pOut, pOut + w); }
// Lines from each owner into view order: one byte loop, no views made per line
function placeLines(own, ps) { let tot = 0; const NO = ps.length, B = [], LN = [], cur = new Int32Array(NO), off = new Int32Array(NO); for (let o = 0; o < NO; o++) { B.push(ps[o] ? ps[o].bytes : null); LN.push(ps[o] ? ps[o].lens : null); if (ps[o]) tot += ps[o].bytes.length; }
  const out = new Uint8Array(tot), m = own.length; let at = 0;
  for (let i = 0; i < m; i++) { const o = own[i], L = LN[o][cur[o]++], src = B[o]; let s0 = off[o]; off[o] = s0 + L; const e = at + L; while (at < e) out[at++] = src[s0++]; }
  return out; }
async function doExport(m) {   // owners write the CSV lines of their own rows; rows in file order come back as one text per owner piece, a sorted view per row
  const t0 = performance.now(); const { csvHeader } = await (csvP ||= import('../src/export/csv.mjs')); const d = m.delim || ',';
  const parts = [...(m.bom ? ['\uFEFF'] : []), csvHeader(columns.map((c) => ({ name: c.name })), d)];
  if (order && order.ready) await order.ready(Infinity); const tot = totalRows(); let S, R; if (order) { if (order.need) order.need(viewCount); if (order.PS && !/oldcsv/.test(location.hash)) S = 1; else ({ S, R } = order); } else if (filtered) { fileOrd ||= await fileOrder(); ({ S, R } = fileOrd); }
  const n = order || filtered ? viewCount : tot;
  if (!/oldcsv/.test(location.hash)) {   // owners write bytes; every batch is asked at once (owners answer in turn), the coordinator only places lines in view order
    if (!S) { const res = await Promise.all(shardRows.map((k, id) => { const s = new Int32Array(k).fill(id), r = Int32Array.from({ length: k }, (_, i) => i); return ask(shardOwner[id], { op: 'csvb', d, S: s, R: r }, [s.buffer, r.buffer]); })); for (const p of res) parts.push(p.bytes); }
    else { const B = 65536, NO = owners.length, jobs = [], O = order && order.PS ? order.O : null, cur = new Int32Array(NO);   // a sorted view: each helper's rows of a batch are the next run of its own sorted lists
      for (let a = 0; a < n; a += B) { const b = Math.min(n, a + B); let own, SS = [], RR = [];
        if (O) { own = O.subarray(a, b); const cnt = new Int32Array(NO); for (let i = 0; i < own.length; i++) cnt[own[i]]++; for (let o = 0; o < NO; o++) { SS.push(order.PS[o].slice(cur[o], cur[o] + cnt[o])); RR.push(order.PR[o].slice(cur[o], cur[o] + cnt[o])); cur[o] += cnt[o]; } }
        else { own = new Uint8Array(b - a); const cnt = new Int32Array(NO); for (let i = a; i < b; i++) { const o = shardOwner[S[i]]; own[i - a] = o; cnt[o]++; }
          const fill = new Int32Array(NO); for (let o = 0; o < NO; o++) { SS.push(new Int32Array(cnt[o])); RR.push(new Int32Array(cnt[o])); }
          for (let i = a; i < b; i++) { const o = own[i - a], f = fill[o]++; SS[o][f] = S[i]; RR[o][f] = R[i]; } }
        jobs.push({ own, got: SS.map((s, o) => (s.length ? ask(o, { op: 'csvb', d, S: s, R: RR[o] }, [s.buffer, RR[o].buffer]) : null)) }); }
      for (const j of jobs) { const ps = await Promise.all(j.got), live = ps.filter(Boolean); if (live.length === 1) { parts.push(live[0].bytes); continue; }
        parts.push(/placejs/.test(location.hash) ? placeLines(j.own, ps) : placeLinesW(j.own, ps)); j.got = null; } }
    const blob = new Blob(parts, { type: 'text/csv' }); return send('exported', m.id, { blob, rows: n, bytes: blob.size, ms: Math.round(performance.now() - t0) }); }
  if (!S) { const res = await Promise.all(shardRows.map((k, id) => ask(shardOwner[id], { op: 'csv', d, S: new Int32Array(k).fill(id), R: Int32Array.from({ length: k }, (_, i) => i) }))); for (const p of res) parts.push(p.text); }
  else { const B = 65536; for (let a = 0; a < n; a += B) { const b = Math.min(n, a + B), per = owners.map(() => []); for (let i = a; i < b; i++) per[shardOwner[S[i]]].push(i);
      if (order || per.filter((x) => x.length).length > 1) { const lines = new Array(b - a); await Promise.all(owners.map(async (w, o) => { if (!per[o].length) return; for (const i of per[o]) { } const p = await ask(o, { op: 'csv', d: d, S: Int32Array.from(per[o], (i) => S[i]), R: Int32Array.from(per[o], (i) => R[i]), split: 1 }); const t = p.text.split('\r\n'); per[o].forEach((i, j) => { lines[i - a] = t[j]; }); })); parts.push(lines.join('\r\n') + '\r\n'); }
      else { const o = per.findIndex((x) => x.length); const p = await ask(o, { op: 'csv', d, S: S.slice(a, b), R: R.slice(a, b) }); parts.push(p.text); } } }
  const blob = new Blob(parts, { type: 'text/csv' }); send('exported', m.id, { blob, rows: n, bytes: blob.size, ms: Math.round(performance.now() - t0) });
}
// Save the last summary (every group, not only the first 1,000 shown) as LFCP, kept in browser storage like the current engine does
async function doExportSummary(m) {
  const lg = lastGroup; if (!lg) return send('error', m.id, { message: 'Run Summarize first.' });
  const t0 = performance.now(); await LfcPack.init(); const { keyAt, G, aggs, head, two, valOf, keyCells } = lg, ix = lg.ix ||= lg.allIdx(), n = ix.length, nk = two ? 2 : 1, cols = {};
  for (let k = 0; k < nk; k++) cols[head[k]] = ix.map((i) => keyCells(keyAt(i))[k]);
  aggs.forEach((a, q) => { cols[head[nk + q]] = ix.map((i) => { const v = valOf(G(i), a, q); return v !== v ? null : v; }); });
  const names = Object.keys(cols), colMeta = names.map((nm, i) => ({ id: 'field-' + (i + 1), name: nm.slice(0, 100), type: i < nk ? 'string' : nm === 'count' ? 'integer' : 'number', nullable: true }));
  const base = String((stored && stored.name) || srcName || 'dataset').replace(/-[0-9a-f-]{36}\.json\.lfc$/, '').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'dataset';
  const name = base + '-summary-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)) + '.json.lfc';
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.2.0', sourceFormat: 'lfcp', sourceName: 'summary of ' + String(srcName).slice(0, 150), sourceBytes: 0, tables: [{ name: 'rows', rows: n, columns: colMeta }] };
  const popts = { level: 3, blockBytes: 2097152, share: false, numberTrial: false }, packer = LfcPack.packStream(Object.assign({}, popts, { meta })), out = [];   /* Save fast, shrink when idle */
  for (let s0 = 0; s0 < n || (n === 0 && s0 === 0); s0 += 65536) { const o = {}; for (const nm of names) o[nm] = cols[nm].slice(s0, s0 + 65536); out.push(...packer.pushPacked(await LfcPack.packBlock(o, popts))); if (!n) break; }
  out.push(...packer.finish()); const blob = new Blob(out, { type: 'application/octet-stream' });
  const entry = { name, source: 'summary of ' + srcName, rows: n, bytes: blob.size, columns: colMeta.map((c) => ({ name: c.name, type: c.type, nullable: true })), created: Date.now(), storage: 'browser storage (OPFS)', engine: 'rebuild' };
  try { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true }); const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(blob); await w.close();
    await catAdd(dir, entry); } catch { memKeep(name, blob, entry); }   // no browser storage: kept in this tab (the download still works)
  send('exportedLfcp', m.id, { name, rows: n, bytes: blob.size, blob, ms: Math.round(performance.now() - t0) });
}
// Everything the rebuild does not answer yet (saved datasets list, delete, opening a stored file, exports, ...) goes to the current engine, which stays as it is.
let legacy = null; const legacyWait = new Map();
function toLegacy(m) { if (!legacy) { legacy = HOST2 && FFX && !/nolegacyhost/.test(location.hash) ? mkW('../app/worker.js', true) : new Worker('../app/worker.js');   /* Firefox: the page starts the current engine too and it talks over a port (its attachPort mode), so this worker never calls new Worker() itself; the saved-files list at page start made one here (#nolegacyhost = old way) */ legacy.onmessage = (e) => { let x = e.data || {}; if (x.id != null && legacyWait.has(x.id)) { const f = legacyWait.get(x.id); if (!['progress', 'preview', 'previewGrow', 'notice'].includes(x.type)) { legacyWait.delete(x.id); if (typeof f === 'function') x = f(x); } } self.postMessage(x); }; }
  legacyWait.set(m.id, m.type === 'list' && MEMF.size ? (x) => (Array.isArray(x.datasets) ? Object.assign({}, x, { datasets: x.datasets.concat([...MEMF.values()].map((v) => v.entry).filter((e) => !x.datasets.some((d) => d.name === e.name))) }) : x) : 1); legacy.postMessage(m); if (m.type === 'open') legacyOpen = m.name; }   // the list: saves the rebuild keeps in this tab join the current engine's
let legacyOpen = null;
const FMT = { 19: 'YYYY-MM-DD HH:MM:SS', 23: 'YYYY-MM-DD HH:MM:SS.fff', 26: 'YYYY-MM-DD HH:MM:SS.ffffff' };
let idleT = 0, idleOn = false, idleG = 0; const setIdle = (on) => { if (idleOn === on) return; idleOn = on; const ig = ++idleG, late = on ? +((/idle2=(\d+)/.exec(location.hash) || [])[1] || 0) : 0;   /* #idle2=MS holds the heavy quiet-time jobs back MS ms (tried 800/1200 as default: it only moved the slow-sort window later, 12.12) */ const ownE = /idle2own/.test(location.hash); if (!on || !late || ownE) owners.forEach((w) => w.postMessage({ t: 'idle', on })); if (!on && !/nohalt/.test(location.hash)) SPARE.forEach((w) => w.postMessage({ t: 'idle', on: false }));   /* a user step: spare helpers stop their practice so the step gets the cores (a sort clicked 0.3-0.7 s after a reopen waited 100-200 ms behind quiet-time work) */ if (on) { opPrefetch(); spareFlush(); if (order && order.ready) order.ready(Infinity).then(() => { if (order && order.need) order.need(viewCount); }).catch(() => {}); else if (order && order.need) order.need(viewCount); prePack(); const heavy = () => { if (!idleOn || ig !== idleG) return; if (late && !ownE) owners.forEach((w) => w.postMessage({ t: 'idle', on: true })); warmSummarySave(); warmMerge(); practiceGroup(); setTimeout(() => { if (idleOn) (PRE ? PRE.p : Promise.resolve()).then(() => { if (idleOn) gatherLocal(); }); }, LOCAL_WAIT); fillSpare(); }; if (late) setTimeout(heavy, late); else heavy();   /* the heavy quiet-time work (helpers' background reads, new spare helpers' practice, warm-ups, the row copy) can be held back with #idle2=MS (off: it only moved the slow-sort window) */   /* the row copy waits for the Save made ahead: in WebKitGTK a Save during the copy took 0.3-0.5 s instead of 0.1 */ if (/(^|[^o])pqwarm/.test(location.hash)) askAll({ op: 'pqwarm' }).catch(() => {}); } };
/* Spare owners: started (packer and query code loaded) at the first quiet moment, so the next open or import does not wait for new threads to start (Chromium taxi: about 150 ms of a 225 ms open) */
let earlyWarm = null;   /* the first page of a saved file is read here (rows of block 0): that reader is run once at a quiet moment on a small made-up block (Chromium taxi: 41 ms cold) */
function warmEarly() { if (earlyWarm || !LAZY()) return; if (!/nospairs/.test(location.hash)) setTimeout(() => warmMerge().catch(() => {}), 0); earlyWarm = (async () => { await LfcPack.init(); let n = 3000; const e8 = new TextEncoder(), tx = (f) => { const parts = [], st = new Int32Array(n), en = new Int32Array(n); let L = 0; for (let i = 0; i < n; i++) { const t = f(i); parts.push(t); st[i] = L; L += t.length; en[i] = L; } return { bytes: e8.encode(parts.join('')), start: st, end: en }; };
  for (let k = 0; k < 6; k++) { if (k >= 3) n = 16384; await new Promise((r) => setTimeout(r, 0)); const cols = { a: Int32Array.from({ length: n }, (_, i) => (i * 7919) % 263), h: Float64Array.from({ length: n }, (_, i) => (i % 17 === 0 ? NaN : i * 3)), g: tx((i) => 'item ' + ((i * 7) % 3900)), b: Float64Array.from({ length: n }, (_, i) => ((i * 31) % 9000) / 100), c: tx((i) => 'k' + (i % 13)), d: tx((i) => '2024-0' + (1 + (i % 9)) + '-1' + (i % 10) + ' 10:11:' + String(10 + (i % 50)) + '.000000'), e: tx((i) => 'free text ' + i * k) };
    const R = await LfcPack.open(await LfcPack.packBlock(cols, { level: 3, blockBytes: 2097152, share: false })); await R.block(0, { rows: Array.from({ length: 128 }, (_, i) => i) }); await R.columns(0, { text: 'bytes' }); } })().catch(() => {}); }
const SPARE = []; function ownWarm() {   /* No file picked in the first 0.4 s: the helpers the import will use are made now, and each warms lfc-pack and the Save loops in its own thread (compiled code is per thread;
   the shared modules only share WebAssembly). Same rule as the page-load warm-up above (now on in Firefox too). #noownwarm turns it off.
   Race 12.10 (4 cores, file picked 1.5 s after load, whole job): WebKitGTK e-commerce 0.69 vs 0.92 s, taxi 1.14 vs 1.21; Chromium 0.66-0.69 vs 0.78-0.84, taxi 1.05 vs 1.28; Save step not slower. */
  const n = ownerCap(); while (SPARE.length < n && owners.length + SPARE.length < memRoom()) { const w = mkW('owner.js' + location.hash); Promise.all([LMODS, modP.catch(() => null)]).then(([mods, mod]) => { if (mods) w.postMessage({ t: 'lfcmods', mods }); w.postMessage({ t: 'pwarmEarly', mod }); }); SPARE.push(w); } }
const WKG1 = /AppleWebKit\//.test((self.navigator || {}).userAgent || '') && !/Chrome\/|Chromium\//.test((self.navigator || {}).userAgent || ''); let spareBusy = null;
function fillSpare() { warmEarly(); if (!LAZY() || /nospare/.test(location.hash)) return; const n = ownerCap(); const one = WKG1 && headers && !/wkspare/.test(location.hash);   /* WebKitGTK after the first import: spare helpers are made and practice one at a time (the next starts when the last is done and the page is still quiet). Three at once beside the owners' quiet-time work crowded the 4 cores: a reopen or summary 1.5 s after Save waited 100-250 ms (12.12). #wkspare = old way (hidden test switch, no setting) */
  if (one && spareBusy && SPARE.includes(spareBusy)) return; spareBusy = null; while (SPARE.length < n && owners.length + SPARE.length < memRoom()) { const w = mkW('owner.js' + location.hash); if (LMODS) LMODS.then((mods) => w.postMessage({ t: 'lfcmods', mods })); w.postMessage({ t: 'warm' }); if (PWS && PMOD && !/nospmod/.test(location.hash)) w.postMessage({ t: 'pairsmod', mod: PMOD }); SPARE.push(w); if (one) { spareBusy = w; w.onmessage = (e) => { if (e.data && e.data.t === 'spareReady' && spareBusy === w) { spareBusy = null; if (idleOn) fillSpare(); } }; break; }   /* the count module is set up in the spare now, while nothing runs: set up when a saved file opens it held the helpers' start 13-75 ms in WebKitGTK (#nospmod = old way) */   /* spare owners get the shared modules now, or their idle warm-ups wait until the file opens and land on top of the first steps (WebKitGTK open flow 0.29 s -> 0.9 s) */ } }
// The summary Save packs in this thread, which packs nothing else: at the first idle the packer is started and run on small made-up summaries (text key + count + average),
// so the user's first summary Save does not pay for it (WebKitGTK: packer start 9-23 ms + first pack 14-31 ms, live 8-27 ms for the whole step).
let summaryWarm = null;
function warmSummarySave() { if (summaryWarm || /nowarm/.test(location.hash)) return; summaryWarm = (async () => { pairsWasm();   /* the two-key join, compiled now */ await LfcPack.init(); const popts = { level: 3, blockBytes: 2097152, share: false, numberTrial: false };
  for (let k = 0; k < 4; k++) { if (!idleOn) await new Promise((r) => setTimeout(r, IDLE_MS)); const n = 2000, o = { key: Array.from({ length: n }, (_, i) => 'k' + ((i * 7919) % 977)), count: Array.from({ length: n }, (_, i) => (i * 31) % 500), avg_x: Array.from({ length: n }, (_, i) => i % 9 ? i / 7 : null) }; const p = LfcPack.packStream(Object.assign({}, popts, { meta: { producer: 'warm', tables: [{ name: 'rows', rows: n, columns: [{ id: 'field-1', name: 'key', type: 'string', nullable: true }, { id: 'field-2', name: 'count', type: 'integer', nullable: true }, { id: 'field-3', name: 'avg_x', type: 'number', nullable: true }] }] } })); p.pushPacked(await LfcPack.packBlock(o, popts)); p.finish(); await new Promise((r) => setTimeout(r, 0)); } })().catch(() => {}); }
const IDLE_MS = 300; let lzbT = 0; const LZBGQ = /nolzbgq/.test(location.hash) ? -1 : +((/lzbgq=(\d+)/.exec(location.hash) || [])[1] || 100);   /* (Dec 12) after a step on a reopened saved file the helpers read the file's remaining blocks LZBGQ ms later (150; not at the quiet moment, 300 ms; 30 made a step taken at once in the timing flow slower): a sort clicked 0.3 s after a reopen no longer reads ~20 blocks for its first page. #nolzbgq = old way */   // storing waits until nothing was asked for this long: the user's steps never queue behind it
self.onmessage = (e) => { const m = e.data; if (m.type === 'ports' || m.type === 'attachPort') return;
  if (m.type === 'query' || m.type === 'derive' || m.type === 'import' || m.type === 'open' || m.type === 'cancel') { viewGen++; PRE = null; }
  if (m.type === 'cancel') { if (m.id != null && m.id === impId) { impTok = null; impId = null; owners.forEach((w) => w.terminate()); owners = []; headers = null; plan = null; shardRows = []; importGen++; storeP = null; send('cancelled', m.id, {}); } else if (legacy && legacyWait.has(m.id)) legacy.postMessage(m); return; } clearTimeout(idleT); setIdle(false);
  if (m.type === 'open' && m.name && (m.name !== srcName || !headers)) {   /* !headers: the table was dropped since (another file went to the current engine) */   // a saved dataset. The rebuild reads the saves it keeps in this tab (no browser storage, as in WebKitGTK here, where the current engine never saw them), and with #rbopen every saved file;
    // otherwise the current engine opens it: it reads only the blocks a step needs, so the table shows at once (measured Dec 5: reading every block first is 0.3-0.8 s before the first rows, and open + filter + sort + summary takes longer in total)
    if (legacyOpen === '(import)' || /oldopen/.test(location.hash) || (!MEMF.has(m.name) && /norbopen/.test(location.hash))) return toLegacy(m);
    clearTimeout(idleT); setIdle(false); legacyOpen = null; const op = openSaved(m); if (LAZY()) { lzWait = op.catch(() => {}).finally(() => { lzWait = null; lzEarly = null; }); } op.catch(() => { owners.forEach((w) => w.terminate()); owners = []; headers = null; plan = null; shardRows = []; srcName = null; toLegacy(m); }).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); }); return; }
  if (lzWait && m.type === 'open' && lzEarly && lzEarly.entryColumns && m.name === srcName) return send('opened', m.id, { name: srcName, total: lzEarly.total, columns: lzEarly.entryColumns, rebuild: true, early: true });   // the picked file opened by its name while the owners start
  if (lzWait && m.type !== 'import' && m.type !== 'open') { if (earlyOk(m)) { earlyDo(m).catch((err) => send('error', m.id, { message: String(err && err.message || err) })); return; } lzQueued++; lzWait.then(() => { lzQueued--; self.onmessage(e); }); return; }   /* other steps wait until the owners are ready */
  if (legacyOpen && m.type !== 'import' && m.type !== 'open') return toLegacy(m);
  if (m.type === 'import' && m.file && RbUnpack.packed(m.file)) { clearTimeout(idleT); setIdle(false); legacyOpen = null; RbUnpack.open(m.file, m.zipEntry, pinfP ||= fetch(new URL('pinf.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b))).then((src) => { if (src) return doImport(m, src); toLegacy(m); legacyOpen = '(import)'; }).catch((err) => send('error', m.id, { message: String(err && err.message || err) })).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); }); return; }   // zipped CSV / .csv.gz: unpacked as a stream straight into the rebuild reader
  if (m.type === 'import' && m.file && /\.parquet$/i.test(m.file.name || '') && !/oldpq/.test(location.hash)) { clearTimeout(idleT); setIdle(false); legacyOpen = null; const leg = () => { owners.forEach((w) => w.terminate()); owners = []; headers = null; plan = null; shardRows = []; toLegacy(m); legacyOpen = '(import)'; };   // Parquet: row groups straight into the owners' shards; kinds the new reader does not take yet (nested, decimal, time zones, 64-bit beyond 2^53) go to the current engine
    readPqFooter(m.file).then((ft) => (pqOk(ft) ? doImport(m, { pq: ft }) : leg())).catch((err) => (err && err.pqFallback ? leg() : send('error', m.id, { message: String(err && err.message || err) }))).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); }); return; }
  if (m.type === 'import' && (m.delimiter === 'fixed' || (m.widths && String(m.widths).trim()))) { toLegacy(m); legacyOpen = '(import)'; return; }   // fixed-width text: the current engine
  if (m.type === 'import' && m.file && /\.lfcp?$/i.test(m.file.name || '') && !/nolfcpick/.test(location.hash)) { clearTimeout(idleT); setIdle(false); legacyOpen = null; const op = pickLfc(m); if (LAZY()) { lzWait = op.catch(() => {}).finally(() => { lzWait = null; lzEarly = null; }); } op.catch(() => { owners.forEach((w) => w.terminate()); owners = []; headers = null; plan = null; shardRows = []; srcName = null; toLegacy(m); legacyOpen = '(import)'; }).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); }); return; }   // a .lfcp file picked from disk: the rebuild opens it (pickLfc)
  if (m.type === 'import' && m.file && !/\.(csv|tsv|tab|txt)$/i.test(m.file.name || '')) { toLegacy(m); legacyOpen = '(import)'; return; }   // other file kinds (zip, Parquet, JSON, spreadsheets, ...) still import through the current engine
  if (legacyHold && m.type !== 'import' && m.type !== 'open') return toLegacy(m);   /* while a rebuild import runs, the table the current engine shows keeps answering pages and steps (as one engine would) */
  legacyHold = m.type === 'import' ? (legacyOpen && legacyOpen !== '(import)' ? legacyOpen : null) : m.type === 'open' ? null : legacyHold;
  if (m.type === 'import' || m.type === 'open') legacyOpen = null;
  const f = m.type === 'import' ? doImport : m.type === 'page' ? doPage : m.type === 'exportLfcp' ? doSave : m.type === 'mem' ? async (m) => { const r = await Promise.all(owners.map((w, o) => ask(o, { op: 'mem' }))); send('mem', m.id, { owners: r }); } : m.type === 'export' ? doExport : m.type === 'exportParquet' ? doExportParquet : m.type === 'exportSummary' ? doExportSummary : m.type === 'query' ? doQuery : m.type === 'groupby' ? doGroup : m.type === 'derive' ? doDerive : m.type === 'open' ? async (m) => send('opened', m.id, { name: srcName, total: totalRows(), columns }) : null;
  if (!f) return toLegacy(m);
  clearTimeout(lzbT); f(m).finally(() => { if (m.type === 'import') legacyHold = null; }).catch((err) => (lzOpen && String(err && err.message) === 'pqfallback' ? lzRedo(m, f) : Promise.reject(err))).catch((err) => send('error', m.id, { message: String(err && err.message || err), stack: err && err.stack })).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); if (lzOpen && LZBGQ >= 0 && totalRows() >= +((/lzbgmin=(\d+)/.exec(location.hash) || [])[1] || 100000)) { clearTimeout(lzbT); lzbT = setTimeout(() => { if (!idleOn && lzOpen) owners.forEach((w) => w.postMessage({ t: 'lzbg' })); }, LZBGQ); } }); };

/* Back-to-back imports and stored names (app self-test crash, lead 3, 12.5):
   - a new import waits for the table before it to finish storing (owners pack at once), so a table the page was told would be stored is never lost when another file is imported right after it;
   - verify / delete / open of a table by the file name the page was given ('done' comes before storing) go to its stored name. */
const ALIAS = new Map();   /* file name -> list of { p: storing promise, name: stored name once known }, oldest first */
const rbMain = self.onmessage; let rbBusy = false, rbDone = null; const rbQ = [], rbCancelled = new Set();
const rbFlush = () => { if (!storeP || storeDone || !headers || rbDone === storeP) return null; const p = rbDone = storeP; storeUrgent = true; owners.forEach((w) => w.postMessage({ t: 'idle', on: true })); return Promise.race([p, new Promise((r) => setTimeout(r, 120000))]).catch(() => null); };
const rbHold = (p, e) => { rbBusy = true; rbQ.unshift(e); Promise.resolve(p).catch(() => null).then(() => { rbBusy = false; while (rbQ.length && !rbBusy) self.onmessage(rbQ.shift()); }); };
self.onmessage = (e) => { const m = e.data || {};
  if (m.type === 'recover') { doRecover(m); return; }
  if (m.type === 'cancel' && m.id != null && rbQ.some((x) => x.data && x.data.id === m.id)) { rbCancelled.add(m.id); send('cancelled', m.id, {}); return; }   /* an import still waiting behind the store */
  if (rbBusy && m.type !== 'cancel') { rbQ.push(e); return; }
  if (m.type === 'import' && rbCancelled.delete(m.id)) return;
  if (m.type === 'import' && !/noflush/.test(location.hash)) { const f = rbFlush(); if (f) return rbHold(f, e); }
  if ((m.type === 'verify' || m.type === 'delete' || m.type === 'open') && m.name && ALIAS.has(m.name) && !(m.type === 'open' && m.name === srcName && headers)) {
    const st = ALIAS.get(m.name), it = st[st.length - 1];   /* the newest import with this file name (a delete takes it off, so an older one with the same name is found again) */
    if (!it.name) return rbHold(rbFlush() || it.p, e);
    if (m.type === 'delete') { st.pop(); if (!st.length) ALIAS.delete(m.name); }
    return rbMain(Object.assign({}, e, { data: Object.assign({}, m, { name: it.name }) }));
  }
  if (m.type === 'delete' && m.name && MEMF.has(m.name)) { MEMF.delete(m.name); send('deleted', m.id, { name: m.name }); return; }   /* a table kept in this tab (no browser storage) */
  return rbMain(e); };
/* PWS (default on Dec 10; #nopwshare = off): the summary module is compiled and every loop run once at page load, before a file is picked (stops when an import starts): the helpers get it already compiled */
if (PWS) setTimeout(() => { if (impId != null || headers) return; warmPairsCoord().catch(() => {}).then(() => warmMerge()).catch(() => {}).then(() => { if (impId == null && !headers && /(^|[^a-z])cw([^a-z]|$)/.test(location.hash)) warmByteKeys(); }); }, 400);   /* Dec 10 (part 3): only when no file was picked in the first 0.4 s, as the other page-load warm-ups (a file picked at once: Firefox taxi sort 22.5 vs 20.5 ms with it, lead 3) */
