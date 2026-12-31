// LFCP format 4 build: page side. Import a CSV on helper workers, Save a download ("F4D1"), open it, check it.
// Copyright (c) 2026 LFC Foundry. MIT License.
// Needs guess.js (type guess from 4 spots of the file) loaded first.
// Use:  const f4 = await F4.start({helpers: 4});  const T = await f4.importCsv(file);  const s = await f4.save(T, {level: 3});
//       const back = await f4.check(T, s.blob);   // every value of the file against the working copy
(function (root) {
  'use strict';
  const TE = new TextEncoder();
  // text bytes -> string: UTF-8, or (bytes that are not valid UTF-8) windows-1252. A leading U+FEFF is kept. Same rule in the helpers
  const TU = new TextDecoder('utf-8', { ignoreBOM: true }), TF = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }), T1 = new TextDecoder('windows-1252');
  const TW = new TextDecoder(), textOf = b => { try { return TF.decode(b); } catch (_) { return T1.decode(b); } };
  // end of the first row in bytes (0 = not in here), a byte-order mark's length, and whether lines end in CR alone. Same quote rule as csvRows
  function headEnd(u) {
    const bom = u[0] === 239 && u[1] === 187 && u[2] === 191 ? 3 : 0; let q = false, n = 0, cr = -1;
    for (let i = bom; i < u.length; i++) { const x = u[i];
      if (q) { if (x === 34) { if (u[i + 1] === 34) { i++; n++; } else q = false; } else n++; continue; }
      if (x === 34 && !n) q = true; else if (x === 44) n = 0; else if (x === 10) return { end: i + 1, bom, cr: false }; else { if (x === 13 && cr < 0) cr = i; n++; } }
    return { end: 0, bom, cr: cr >= 0 && cr < u.length - 1 && u.indexOf(10) < 0 };
  }
  async function crToLf(f) { const out = []; let q = 0; for (let a = 0; a < f.size; a += 16777216) { const u = new Uint8Array(await f.slice(a, a + 16777216).arrayBuffer()); for (let i = 0; i < u.length; i++) { if (u[i] === 34) q ^= 1; else if (u[i] === 13 && !q) u[i] = 10; } out.push(new Blob([u])); } return new Blob(out); }
  // the first row gives the column names. Its length is counted in the file's own bytes: a byte-order mark or old Windows letters would shift a count made from the decoded text
  async function firstPart(file) {
    if (!file.size) throw Error('EMPTY_FILE');
    let hd, HB, cr = false; for (let n = 262144; ; n *= 4) { hd = new Uint8Array(await file.slice(0, n).arrayBuffer()); HB = headEnd(hd); if (HB.end || HB.cr || n >= file.size) break; }
    if (HB.cr) { cr = true; file = await crToLf(file); hd = new Uint8Array(await file.slice(0, hd.length).arrayBuffer()); HB = headEnd(hd); }   // line breaks written as CR alone (very old Mac files)
    const hdr = HB.end || hd.length, names = csvRows(textOf(hd.subarray(HB.bom, HB.end || hd[hdr - 1] !== 13 ? hdr : hdr - 1)), 1).rows; if (!names.length) names.push(['']);
    const N = names[0].map(x => typeof x === 'object' ? x.s : x); if (N.length > 16384) throw Error('TOO_MANY_COLUMNS ' + N.length + ' (most: 16384)');
    return { file, head: TW.decode(hd.subarray(HB.bom)), n: hd.length, names: N, hdr, cr };
  }
  function text(u) { const s = TU.decode(u); if (s.indexOf('\uFFFD') < 0) return s; try { TF.decode(u); return s; } catch (_) { return T1.decode(u); } }
  // are all words of a list good UTF-8, each one by itself? The whole text is, and no word starts inside a letter
  function words8(u, dv, n, at) { try { TF.decode(u.subarray(at)); } catch (_) { return false; } let o = at; for (let i = 0; i < n; i++) { const L = dv.getUint32(4 + 4 * i, true); if (L === 0xffffffff) continue; if (L && (u[o] & 0xc0) === 0x80) return false; o += L; } if (o > u.length) return false; return o === u.length || (u[o] & 0xc0) !== 0x80; }
  // a part of the table that is worked out when it is first read, then stays
  // a file read as n parts at once, which finishes sooner than one read. at(a, b): these bytes in a buffer of their own, as soon as their parts are here
  function parts(file, n) { const z = Math.ceil(file.size / n) || 1, P = Array.from({ length: n }, (_, i) => { const p = file.slice(i * z, (i + 1) * z).arrayBuffer(); p.catch(() => {}); return p; });
    return { at: async (a, b) => { const i = Math.floor(a / z), j = Math.max(i, Math.ceil(b / z) - 1), Q = await Promise.all(P.slice(i, j + 1)); if (i === j) return new Uint8Array(Q[0].slice(a - i * z, b - i * z)); const u = new Uint8Array(b - a); let o = 0; Q.forEach((q, k) => { const s = Math.max(a - (i + k) * z, 0), v = new Uint8Array(q, s, Math.max(0, Math.min(q.byteLength, b - (i + k) * z) - s)); u.set(v, o); o += v.length; }); if (o !== u.length) throw Error('READ_SHORT'); return u; } }; }
  function lazy(o, k, f) { Object.defineProperty(o, k, { configurable: true, enumerable: true, get() { const v = f(); Object.defineProperty(o, k, { configurable: true, enumerable: true, writable: true, value: v }); return v; }, set(v) { Object.defineProperty(o, k, { configurable: true, enumerable: true, writable: true, value: v }); } }); }
  // only plain letters (bytes under 128)? Four bytes at a time
  function ascii(u) { let i = 0, any = 0; for (; i < u.length && u.byteOffset + i & 3; i++) any |= u[i]; if (i >= u.length) return any < 128; const v = new Uint32Array(u.buffer, u.byteOffset + i, u.length - i >> 2), n = v.length; for (let j = 0; j < n;) { const e = Math.min(n, j + 4096); let x = 0; for (; j < e; j++) x |= v[j]; if (x & 0x80808080) return false; } for (i += 4 * n; i < u.length; i++) any |= u[i]; return any < 128; }
  function same(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
  let CT; function crc32(u) { if (!CT) { CT = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CT[i] = c; } } let c = -1; for (let i = 0; i < u.length; i++) c = (c >>> 8) ^ CT[(c ^ u[i]) & 255]; return ~c >>> 0; }
  // the shortest text of a number, with zeros added up to d decimals (never rounds)
  function fixed(a, d) { let t = String(a); if (t.indexOf('e') >= 0) return t; const k = t.indexOf('.'), h = k < 0 ? 0 : t.length - k - 1; return h >= d ? t : t + (k < 0 ? '.' : '') + '0'.repeat(d - h); }
  // one value per piece -> nothing, one value for the whole column, or [[first row, value], ...] where it changes. null = the piece says nothing
  function runs(vals, base) { const o = []; vals.forEach((v, i) => { if (v === null || (o.length && o[o.length - 1][1] === v)) return; o.push([o.length ? base[i] : 0, v]); }); return !o.length || o.every(x => !x[1]) ? undefined : o.length === 1 ? o[0][1] : o; }
  const PIECE_ROWS_SMALL = 65536;          // tables under this share 1 MB squeezes ("groups")

  // one message at a time per helper: a later call waits for the answer of the one before
  function call(w, m, transfer) {
    const go = () => new Promise((res, rej) => {
      w.onmessage = e => { if (e.data && e.data.err) rej(new Error(e.data.err)); else res(e.data); };
      w.postMessage(m, transfer || []);
    });
    const own = m.t && m.t[0] === 'j'; if (!own) w.f4use = Infinity;                 // f4use = when the table last used this helper; the safety copy waits for a pause
    const p = w.busy ? w.busy.then(go, go) : go(); w.busy = p; const free = () => { if (w.busy === p) w.busy = null; if (!own) { w.f4n--; if (!w.f4n) w.f4use = performance.now(); } }; if (!own) w.f4n = (w.f4n || 0) + 1; p.then(free, free); return p;
  }

  // a column whose guessed type turned out too narrow: next wider type (0 whole -> 2 decimal, 1 date -> 3 words, 2 decimal -> 3, 3 words -> 4 text)
  function widenTypes(ty, bads) {
    const W = [2, 3, 3, 4, 4]; let any = false;
    const t2 = ty.map((t, c) => { if (bads[c] > 0) { any = true; return W[t]; } return t; });
    return any ? t2 : null;
  }

  function mergeWords(fins, ty) {
    const maps = fins.map(() => ({})), glob = {}, raw = {};
    for (let c = 0; c < ty.length; c++) {
      if (ty[c] !== 3 && !fins.some(f => f.words[c])) continue;
      const g = new Map();
      fins.forEach((f, h) => {
        let ws = f.words[c] || []; if (ws.l) { const { t, l } = ws; ws = new Array(l.length); let o = 0; for (let i = 0; i < l.length; i++) { const w = t.slice(o, o += l[i]); ws[i] = w.charCodeAt(0) === 34 ? w.slice(1, -1).replace(/""/g, '"') : w; } }   // one text and its lengths
        const m = new Uint32Array(ws.length); const rb = new Map(f.raw && f.raw[c] || []);
        ws.forEach((wd, i) => { const key = rb.size && rb.has(i) ? '\u0000' + wd : wd; let k = g.get(key); if (k === undefined) { k = g.size; g.set(key, k); if (key !== wd) (raw[c] = raw[c] || new Map()).set(k, rb.get(i)); } m[i] = k; });
        maps[h][c] = m;
      });
      glob[c] = [...g.keys()]; if (raw[c]) for (const k of raw[c].keys()) glob[c][k] = glob[c][k].slice(1);
    }
    return { maps, glob, raw };
  }

  // tiny built-in table so the helpers' code is compiled before the person's file arrives
  function warmCsv(n) {
    const W = ['alpha', 'beta', 'gamma', 'delta', 'eps', 'zeta', 'eta', 'theta']; let x = 12345;
    const r = () => (x = (x * 1103515245 + 12345) & 0x7fffffff);
    let o = 'id,amount,when,kind,note,q,rate,long,mixed\n';
    for (let i = 0; i < n; i++) {
      const a = r() % 100000, b = r() % 1000, d = 1 + r() % 28, h = r() % 24, m = r() % 60;
      o += i + ',' + a + '.' + String(b).padStart(3, '0') + ',2024-01-' + String(d).padStart(2, '0') + ' ' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':00,' +
        W[r() & 7] + ',note ' + (r() % 100000) + ' text ' + W[r() & 7] + ',' + (r() % 5 ? '"q, ' + (r() % 999) + '"' : '') + ',' + (r() % 1000) / 100 + ',' + r() / 7e8 + ',' + (r() % 100000 / 1000).toFixed(1 + r() % 3) + '\n';
    }
    return new Blob([o]);
  }

  async function start(opt) {
    opt = opt || {};
    const base = opt.base || '';
    const H = opt.helpers || 4;
    const mod = opt.module || await WebAssembly.compileStreaming(fetch(base + (opt.wasm || 'f4.wasm')));
    const zmod = opt.zmodule || await WebAssembly.compileStreaming(fetch(base + (opt.zstd || 'zstd-full.wasm')));
    const ws = [...Array(H)].map(() => new Worker(base + (opt.helper || 'f4-helper.js')));
    await Promise.all(ws.map((w, i) => call(w, { t: 'init', mod, zmod, id: i })));
    const f4 = new F4(ws, opt); if (opt.sweep !== false) sweep().catch(() => {});
    f4.practice = opt.practice === undefined ? base + 'f4-practice.f4d' : opt.practice; if (opt.warm !== false) { f4.warmMs = await f4.warmUp(); if (opt.idleWarm !== false) f4.warming = f4.idleWarm(); }
    return f4;
  }

  // page files left behind by closed tabs
  async function sweep() {
    if (!navigator.locks || !navigator.storage || !navigator.storage.getDirectory) return; const root = await navigator.storage.getDirectory(), q = await navigator.locks.query(), held = new Set(q.held.concat(q.pending).map(l => l.name));
    const names = []; for await (const n of root.keys()) { const m = /^f4-(?:pages|out)-([^-]+)-/.exec(n); if (m && !held.has('f4-' + m[1])) names.push(n); } for (const n of names) await root.removeEntry(n).catch(() => {});
  }

  class F4 {
    constructor(ws, opt) {
      this.ws = ws;
      // files in browser storage carry this name, so two open tables (or tabs) never share one. The lock says "still in use"; files of closed tabs are removed at the next start
      this.tag = Array.from(crypto.getRandomValues(new Uint32Array(2)), x => x.toString(36)).join('');
      if (navigator.locks) navigator.locks.request('f4-' + this.tag, () => new Promise(res => { this.unlock = res; })).catch(() => {});
      this.piecesPerHelper = opt.piecesPerHelper || 4;   // 4 helpers x 4 = 16 pieces
      this.inPlace = opt.inPlace !== false;               // widen columns in place (no second read)
      this.byob = opt.byob !== false;                     // read the file through a stream into one kept buffer (quicker and less memory; browsers without it use the plain way)
      this.readAhead = opt.readAhead === true;            // fetch the next piece of the file while working on this one (no gain on 4 cores, +0.6 GB; off)
      this.lists = opt.lists !== false; this.idleLists = this.lists && opt.idleLists !== false; this.held = 0; this.ops = new Set(); this.gen = 0; this.taking = null;   // held: steps under way
      this.diskCapMB = opt.diskCapMB || 0;              // test only: act as if browser storage were full past this many MB
      this.diskMB = opt.diskMB || 0;                     // packed pieces past this many MB (all helpers) go to page files in browser storage
      this.pieceRows = opt.pieceRows === undefined ? 131072 : opt.pieceRows; this.maxPieceMB = opt.maxPieceMB || 16;            // big files use more, smaller pieces so each helper's work block stays small
      this.listRowsMax = opt.listRowsMax || Infinity;     // tables over this many rows skip value lists (pieces in storage work their list codes out again at Save)                  // value lists for columns with few distinct values
      this.smallPiece = (opt.smallKB || 256) << 10;      // pieces smaller than this share squeezes
      this.groupMax = (opt.groupKB || 1024) << 10;
      this.chunk = (opt.chunkKB || 16384) << 10;         // one frame holds up to 16 MB raw
      this.sampleLevel = 3;                              // list-or-packed sample squeezes at this level
      this.warmMs = 0; this.idleRounds = 0;
    }
    // one cell as it was written in the CSV (zeros in front, fixed decimals, zeros after the seconds). v = a value of column c at a table row
    static show(T, c, v, row) {
      if (v === null || v === undefined || v !== v) return ''; if (typeof v !== 'number') return v;
      const X = T.tx && T.tx[c]; if (X) { let a = 0, b = X.r.length - 1; while (a < b) { const m = (a + b) >> 1; if (X.r[m] < row) a = m + 1; else b = m; } if (X.r[a] === row && Object.is(Number(X.t[a]), v)) return X.t[a]; }   // an edited value is not the one that text was written for
      const o = T.fmt && T.fmt[c] || {}, at = x => { if (!Array.isArray(x)) return x; let y; for (const [r, k] of x) { if (r > row) break; y = k; } return y; };
      let p = 0; while (p + 1 < T.pr.length && row >= T.pr[p].at + T.pr[p].rows) p++;
      if (T.pty[p][c] === 1) { if (!Number.isInteger(v) || v < -62135596800 || v > 253402300799 || Object.is(v, -0)) return String(v);   // an edit can put a number here that is no date in years 1 to 9999
        const f = at(o.fs); return new Date(v * 1000).toISOString().slice(0, 19).replace('T', ' ') + (f ? '.' + '0'.repeat(f) : ''); }
      const neg = v < 0 || Object.is(v, -0), a = Math.abs(v), d = at(o.dp), w = at(o.pad); let t = d > 0 ? fixed(a, d) : String(a); if (w) t = t.padStart(w, '0'); return (neg ? '-' : '') + t;
    }
    // memory each helper holds now: its reader wasm and its zstd wasm (bytes)
    async memory() { return Promise.all(this.ws.map(w => call(w, { t: 'mem' }))); }
    terminate() { this.ws.forEach(w => w.terminate()); if (this.unlock) this.unlock(); }

    async warmUp() {
      const t = performance.now();
      const il = this.idleLists; this.idleLists = false; for (let k = 0; k < 3; k++) { const T = await this.importCsv(warmCsv(70000)); await this.save(T, { level: 3 }); } this.idleLists = il;
      return performance.now() - t;
    }

    // more warm-up in small rounds while nothing else is asked for: browsers finish the fast version of the code only after enough use. The first real call ends it (at most one round, about 30 ms, to wait for)
    async idleWarm() {
      const t = performance.now(), rest = () => new Promise(r => (globalThis.requestIdleCallback || (f => setTimeout(f, 1)))(r, { timeout: 200 })), csv = this.warmFile = warmCsv(20000);
      const WK = typeof navigator === 'object' && /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent);   // WebKit only: the recipe file every third round. Every round made the first opening of a 72 MB table 294 ms instead of 204 there, cause not found; Chromium is 7% quicker on recipe files with it every round
      let own = null; const pf = this.practice; if (pf instanceof Blob) own = pf; else if (pf) fetch(pf).then(r => r.ok ? r.blob() : null).then(b => { own = b; }).catch(() => {});   // a made-up file with recipes and reordered rows: without it their code runs for the first time in the person's own file. Missing or broken: practice goes on without it
      try { while (!this.stopWarm && performance.now() - t < 2500 && this.idleRounds < 40 ) { const T = await this.importCsv(csv); if (!this.stopWarm) { const s = await this.save(T, { level: 3 }); if (!this.stopWarm) { const U = await this.replace(() => this.loadNow(s.blob, { warm: true })); if (!this.stopWarm && root.F4Steps) await this.warmSteps(U); } if (own && !this.stopWarm && (!WK || this.idleRounds % 3 === 1)) await this.replace(() => this.loadNow(own, { warm: true })).catch(() => { own = null; }); } this.idleRounds++; await rest(); } } catch (_) {}
    }
    // every table step once on the practice table: the first real summary, filter or sort then runs the quick version of the code too
    async warmSteps(T) { const S = new root.F4Steps(this, T), go = () => !this.stopWarm, ids = Array.from({ length: 60 }, (_, i) => i * 7); await S.cells(ids); if (go()) await S.group({ by: 'kind', value: 'rate' }); if (go()) await S.group({ by: 'q', value: 'amount' }); if (go()) await S.filter([{ col: 'rate', lo: 9 }], { rows: 100 }); if (go()) await S.filter([{ col: 'kind', eq: 'zeta' }], { rows: 100 }); if (go()) await S.filter([{ col: 'note', eq: 'note 5 text eta' }], { rows: 100 });
      for (const c of ['rate', 'long']) if (go()) { const v = await S.sort({ col: c, desc: true }); await v.at(0, 60); if (go()) { await v.ready(); await v.at(v.count >> 2, 40); } } for (const c of ['rate', 'kind', 'note']) if (go()) await S.column(c); }
    async busyNow() { this.stopWarm = true; const w = this.warming; if (w) await w; this.warming = null; }

    // One read of the CSV on all helpers. Returns the working copy description T (the packed pieces stay in the helpers).
    // the helpers hold one table. A new import or open waits for steps and Saves under way, and imports wait for each other; after that every call with the old table stops with TABLE_REPLACED
    async takeOver() { const prev = this.taking; let free; this.taking = new Promise(r => { free = r; }); if (prev) await prev; while (this.ops.size) await Promise.allSettled([...this.ops]); this.gen++; this.touched = false; return free; }
    async replace(f) { const free = await this.takeOver(); try { return await f(); } catch (e) { if (!this.touched) this.gen--; throw e; } finally { free(); } }   // stopped before the helpers let go of the old table: it stays usable
    mine(T) { if (T && T.gen !== undefined && T.gen !== this.gen) throw Error('TABLE_REPLACED'); }
    during(p) { this.ops.add(p); const f = () => this.ops.delete(p); p.then(f, f); return p; }
    async importCsv(file, sf) { if (file && !file.size && !(sf && sf.have)) throw Error('EMPTY_FILE'); if (this.warming && file !== this.warmFile) await this.busyNow(); return this.replace(() => this.importNow(file, sf)); }
    async load(file, opt) { if (this.warming) await this.busyNow(); if (opt && opt.bytes) return this.loadNow(file, opt); return this.replace(() => this.loadNow(file, opt)); }
    async importNow(file, sf) {                  // sf: keep the import safe as it goes (f4-safe.js), or pick up a stopped one
      const R = sf && sf.have; if (R && !file) file = { size: R.size, slice() { throw new Error('PICK_FILE'); } };
      const ws = this.ws, H = ws.length, t0 = performance.now(); await this.calm(true);
      const F1 = R ? { file: R.g.cr && file instanceof Blob ? (await firstPart(file)).file : file, names: R.g.names, hdr: R.g.hdrBytes, cr: R.g.cr } : await firstPart(file), head = F1.head; file = F1.file;
      let g, rowB = 0;
      if (R) g = R.g;
      else if (file.size > F1.n) {
        const spots = await Promise.all([1, 2, 3].map(k => { const o = Math.floor(file.size * k / 4); return file.slice(o, Math.min(file.size, o + 262144)).text(); }));
        { let n = 0, l = 0; for (const t of spots) { l += t.length; for (let i = t.indexOf('\n'); i >= 0; i = t.indexOf('\n', i + 1)) n++; } rowB = l / (n || 1); }      // about how long a row is
        g = guessTypesMulti(head, false, spots, file.size, H, 65536);
      } else g = guessTypes(head, true);
      g.names = F1.names; g.hdrBytes = F1.hdr; g.cr = F1.cr;
      const ty = g.ty, hdr = g.hdrBytes, tGuess = performance.now() - t0;
      // pieces of 16 MB, so a helper's work blocks stay small; wide tables under 1 GB get enough rows in a piece (two units of 65,536) for the reordering of rows
      const most = Math.max(this.maxPieceMB * 1048576, file.size > 1073741824 ? 0 : rowB * this.pieceRows);
      let P = Math.max(H * this.piecesPerHelper, Math.ceil((file.size - hdr) / most)), sz = Math.ceil((file.size - hdr) / P);
      let par = null, seq = 0, tries = 0, pcs, redo = 0, pty;
      if (R) { P = R.P; sz = R.sz; par = R.par; seq = R.seq; }
      let first = R;
      for (;;) {
        tries++;
        if (seq) { P = 1; sz = file.size - hdr; }
        this.touched = true;
        if (!first) await (sf ? sf.begin(this, { ty, inplace: this.inPlace, g, P, sz, size: file.size, par, seq }) : Promise.all(ws.map(w => call(w, { t: 'start', ty, inplace: this.inPlace, disk: this.diskMB ? Math.ceil(this.diskMB / H) : 0, diskCap: this.diskCapMB ? Math.ceil(this.diskCapMB / H) : 0, hid: ws.indexOf(w), tag: this.tag }))));
        pcs = first ? first.pcs : new Array(P); first = null;
        const per = Math.ceil(P / H); let cur = null;      // cur: kinds found wider in the pieces read so far; pieces not started yet begin with them
        const wider = (a, b) => a === b ? a : a < 3 && b < 3 ? (a === 1 || b === 1 ? 3 : 2) : Math.max(a, b);
        await Promise.all(ws.map(async (w, h) => {
          for (let i = h * per; i < Math.min(P, (h + 1) * per); i++) {
            if (pcs[i]) continue;
            const a = hdr + i * sz, b = Math.min(file.size, hdr + (i + 1) * sz);
            pcs[i] = await call(w, { t: 'piece', rd: this.byob && file.size > 1073741824, blob: file, a, b, first: i === 0, idx: i, q0: par ? par[i] : 2, next: this.readAhead && i + 1 < Math.min(P, (h + 1) * per) ? { a: b, b: Math.min(file.size, hdr + (i + 2) * sz) } : undefined, tyO: cur ? cur.slice() : undefined });
            pcs[i].h = h; const t = pcs[i].ty; if (t && t.some((x, c) => x !== (cur || ty)[c])) cur = t.map((x, c) => wider(x, (cur || ty)[c]));
          }
        }));
        // pieces must chain: each starts where the one before ended (a line break inside quotes can fool the guess)
        let mism = 0; for (let i = 1; i < P; i++) if (pcs[i].start !== pcs[i - 1].end) mism++;
        if (mism) {
          if (par) { seq = 1; par = null; continue; }
          const cnt = new Array(P); let nx = 0;
          await Promise.all(ws.map(async w => { while (nx < P) { const i = nx++; const a = hdr + i * sz, b = Math.min(file.size, hdr + (i + 1) * sz); cnt[i] = (await call(w, { t: 'count', blob: file, a, b })).q; } }));
          par = []; let acc = 0; for (let i = 0; i < P; i++) { par.push(acc & 1); acc += cnt[i]; }
          continue;
        }
        // rows with more cells than there are names: the extra cells get columns of their own, and the file is read once more
        const xc = pcs.reduce((x, p) => Math.max(x, p.xc || 0), 0);
        if (xc) { if (ty.length + xc > 16384) throw Error('TOO_MANY_COLUMNS ' + (ty.length + xc) + ' (most: 16384)'); for (let k = 0; k < xc; k++) { let i = 1; while (g.names.includes('Extra ' + i)) i++; g.names.push('Extra ' + i); ty.push(3); } continue; }
        // values that still did not fit: that piece is read again with the wider type (rare once widening runs in place)
        pty = pcs.map(p => p.ty ? p.ty.slice() : ty.slice());
        for (let k = 0; k < 8; k++) {
          const todo = [];
          for (let i = 0; i < P; i++) { const pr = pcs[i]; if (!pr.bd) continue; const t2 = widenTypes(pty[i], ty.map((_, c) => pr.bd[c] || 0)); if (t2) { pty[i] = t2; todo.push(i); } }
          // a column that turned out text (or numbers) in some pieces only: the other pieces are read again as the wider kind, so steps can work on the whole column. Not over 1 GB, where reading again could run out of memory
          if (!todo.length && P > 1 && file.size < 1073741824 && !(R && R.done)) {
            const up = {}; for (let c = 0; c < ty.length; c++) { const t = pty.reduce((a, x) => wider(a, x[c]), pty[0][c]); if (pty.some(x => x[c] !== t)) up[c] = t; }
            if (Object.keys(up).length) for (let i = 0; i < P; i++) { let ch = false; const t2 = pty[i].slice(); for (const c in up) if (t2[c] !== up[c]) { t2[c] = up[c]; ch = true; } if (ch) { pty[i] = t2; todo.push(i); } }
          }
          if (!todo.length) break;
          redo += todo.length;
          await Promise.all(ws.map(async (w, h) => {
            for (const i of todo) {
              if (pcs[i].h !== h) continue;
              const a = hdr + i * sz, b = Math.min(file.size, hdr + (i + 1) * sz);
              const r = await call(w, { t: 'piece', rd: this.byob && file.size > 1073741824, blob: file, a, b, first: i === 0, idx: i, q0: par ? par[i] : 2, tyO: pty[i] });
              r.h = h; pcs[i] = r; if (r.ty) pty[i] = r.ty.slice();
            }
          }));
        }
        break;
      }
      const fins = await Promise.all(ws.map(w => call(w, { t: 'finish' })));
      const tParsed = performance.now() - t0;
      const ptm = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; for (const p of pcs) if (p.tm) p.tm.forEach((v, i) => ptm[i] += v);
      if (sf) await sf.parsed(this, pcs); const nf = fins.length; if (R) fins.push(...R.olds);
      const { maps, glob, raw } = mergeWords(fins, ty); if (R) await sf.oldMaps(this, maps.slice(nf));
      const NC = ty.length, rows = pcs.reduce((a, p) => a + p.rows, 0);
      // how numbers and dates were written, so the original text can be given back: zeros in front (pad = width), at least this many decimals (dp), rows whose own text is kept (tx), zeros after the seconds (fs), rows holding minus zero (nz)
      const fmt = {}, nz = {}, tx = {}; { const base = []; let a = 0; for (const p of pcs) { base.push(a); a += p.rows; }
        for (let c = 0; c < NC; c++) { const o = {}, pick = f => runs(pcs.map(f), base); const F = p => p.form && p.form[c];
          if (pty.some(t => t[c] === 2)) { o.pad = pick((p, i) => pty[i][c] === 2 && F(p) && F(p)[1] ? F(p)[0] : null); o.dp = pick((p, i) => pty[i][c] === 2 && F(p) && F(p)[1] ? F(p)[1] - 1 : null); }
          if (pty.some(t => t[c] === 1)) o.fs = pick((p, i) => { const fr = p.fr || fins[p.h].fr; return pty[i][c] === 1 && fr[c] ? fr[c] - 1 : null; });
          if (o.pad !== undefined || o.dp !== undefined || o.fs !== undefined) fmt[c] = o;
          const z = []; pcs.forEach((p, i) => { const L = p.form && p.form.nz && p.form.nz[c]; if (L && pty[i][c] === 2) for (const r of L) z.push(base[i] + r); }); if (z.length) nz[c] = Uint32Array.from(z);
          const xr = [], xt = []; pcs.forEach((p, i) => { const L = p.form && p.form.tx && p.form.tx[c]; if (L && pty[i][c] === 2) { const b = base[i], R = L[0], t = L[1].split('\n'); for (let k = 0; k < R.length; k++) { xr.push(b + R[k]); xt.push(t[k]); } } }); if (xr.length) tx[c] = { r: Uint32Array.from(xr), t: xt }; } }

      // pack the word columns; from here the table is ready to use. Value lists (smaller downloads, text columns in table steps) are made when first needed
      await Promise.all(ws.map((w, h) => call(w, { t: 'packw', maps: maps[h] })));
      const tPacked = performance.now() - t0;
      const widened = [];
      for (let c = 0; c < NC; c++) { const ts = pty.map(t => t[c]); const k = ts.filter(t => t !== g.ty[c]).length; if (k) widened.push([g.names[c], g.ty[c], [...new Set(ts)], k]); }
      const ms = performance.now() - t0;
      const T = { gen: this.gen, ms, tGuess, tParsed, tPacked, listMs: 0, tries, redo, ptm, widened, ty: ty.map((t, c) => pty.every(x => x[c] === pty[0][c]) ? pty[0][c] : t), pty, glob, raw, fmt, nz, tx, names: g.names, rows, modes: new Array(NC).fill(null), listed: new Array(NC).fill(false), pieces: P, lists: {}, pr: (() => { let at = 0; return pcs.map(p => { const x = { h: p.h, rows: p.rows, at }; at += p.rows; return x; }); })() };
      if (this.idleLists && file !== this.warmFile) this.idle(T); return T;
    }

    // the value lists a first Save needs, made a few columns at a time while nothing else is asked for; whoever comes next waits for one small part at most
    async idle(T) {
      const run = this.idleRun = {}, NC = T.ty.length, live = () => this.idleRun === run, per = Math.max(1, Math.min(8, Math.floor(2e6 / T.rows))); T.idleParts = []; this.asked = performance.now();
      // columns that can take long (text and uneven decimals in long tables) come last, after a full second without a request
      const slow = c => T.rows > 5e5 && (T.pty[0][c] === 4 || T.pty[0][c] === 1), all = [...Array(NC).keys()], ord = all.filter(c => !slow(c)), nq = ord.length; ord.push(...all.filter(slow));
      for (let c = 0; c < NC && live(); c += per) {
        for (;;) { const d = this.asked + (c + per > nq && nq < NC ? 1000 : 60) - performance.now(); if (!live() || (d <= 0 && !this.held)) break; await new Promise(f => setTimeout(f, Math.max(5, d))); }
        if (!live()) return; const cs = []; for (let k = c; k < Math.min(NC, c + per); k++) if (!T.listed[ord[k]]) cs.push(ord[k]); if (!cs.length) continue;
        const t = performance.now(); this.part = this.buildLists(T, undefined, undefined, cs).catch(() => { run.bad = 1; }); await this.part; this.part = null; if (run.bad) return; T.idleParts.push(Math.round(performance.now() - t)); await new Promise(f => setTimeout(f, 0));
      }
      if (live()) T.idleDone = performance.now();
    }
    // recipe columns are not worked out while a file opens. A step makes the ones it needs; the rest are made here in small parts while nothing else is asked for
    async later() {
      const run = this.idleRun = {}, live = () => this.idleRun === run; this.asked = performance.now(); await new Promise(f => setTimeout(f, 0));
      for (;;) { for (;;) { const d = this.asked + 60 - performance.now(); if (!live() || (d <= 0 && !this.held && !this.ops.size)) break; await new Promise(f => setTimeout(f, Math.max(5, d))); }
        if (!live()) return; let done = false; this.part = Promise.all(this.ws.map(w => call(w, { t: 'need', ms: 15 }))).then(r => { done = r.every(x => x.done); }).catch(() => { run.bad = 1; }); await this.part; this.part = null; if (run.bad || done) return; await new Promise(f => setTimeout(f, 0)); }
    }
    async calm(stop) { this.asked = performance.now(); if (stop) this.idleRun = null; if (this.part) await this.part; }

    // value lists: every distinct value once, A-Z, plus 1-4 byte codes, for columns where that squeezes smaller. only = just these columns
    buildLists(T, only, known, some) { const go = () => this.makeLists(T, only, known, some), p = T.listing ? T.listing.then(go) : go(); T.listing = p.catch(() => {}); return p; }
    async makeLists(T, only, known, some) {                 // known(load): called as soon as some columns are sure to stay packed, so Save can start on those while the lists are merged
      // value lists: columns with the same type in every piece and no word codes
      const { ty, pty, rows, modes } = T, NC = ty.length, ws = this.ws, H = ws.length, t0 = performance.now(); const cands = [];
      if (only || (this.lists && rows <= this.listRowsMax)) for (let c = 0; c < NC; c++) { if ((only ? T.lists[c] : T.listed[c]) || (only && !only.includes(c)) || (some && !some.includes(c))) continue; if (pty.some(t => t[c] === 3)) continue; if (pty.some(t => t[c] !== pty[0][c])) continue; cands.push(c); }
      if (!cands.length) return;
      // T.listed: the file has been given its list, or does not want one; a step (only) may still ask for a longer list
      const lim = only ? (1 << 23) - 2 : Math.min(Math.floor(rows / 4), 1 << 20);  // for the file a list never holds more than about a million values; a table step may ask for up to 8 million
      const lr = await Promise.all(ws.map((w, h) => call(w, { t: 'lists', cands, lim, all: some ? NC : 0, lfrac: only ? 0 : 0.4 }))), tl1 = performance.now();
      const lmapCols = ws.map(() => []), lz = ws.map(() => []), LST = {};
      const jobs = [];
      for (const c of cands) {
        const per = lr.map(r => r.lists.find(x => x.c === c));
        if (per.some(x => !x || !x.ok)) continue;
        const some1 = per.find(x => x.n); if (!some1) continue; const isNum = some1.isNum; if (per.some(x => x.n && x.isNum !== isNum)) continue;   // a helper whose rows are all empty here (n = 0) has nothing to add
        for (const x of per) if (!x.n) x.keys = new Uint8Array(isNum ? 0 : 4);
        jobs.push({ c, isNum, lists: per.map(x => x.keys), sz: per.reduce((a, x) => a + x.keys.length, 0) });
      }
      jobs.sort((a, b) => b.sz - a.sz);
      const mj = ws.map(() => []), ml = ws.map(() => 0);
      for (const j of jobs) { let k = 0; for (let i = 1; i < H; i++) if (ml[i] < ml[k]) k = i; mj[k].push(j); ml[k] += j.sz; }
      const mp = ws.map((w, h) => mj[h].length ? call(w, { t: 'merge', cols: mj[h].map(j => ({ c: j.c, isNum: j.isNum, lists: j.lists })) }) : { cols: [] }); if (known && Math.max(...ml) > 1048576) known(new Set(jobs.map(j => j.c)), ml);   // only when merging takes long enough to be worth it
      const mr = await Promise.all(mp), tl2 = performance.now();
      for (const M of mr.flatMap(r => r.cols)) {
        const c = M.c; if (M.n > lim) continue;
        const isNum = jobs.find(j => j.c === c).isNum;
        const W = M.n < 255 ? 1 : M.n < 65535 ? 2 : M.n < 16777215 ? 3 : 4;
        LST[c] = { isNum, W, bytes: M.bytes, n: M.n };
        M.maps.forEach((mp, h) => lmapCols[h].push({ c, map: mp, W }));
        lz[c % H].push({ c, u8: M.bytes });
      }
      // codes to the merged list, then one squeeze sample per column: list + codes, or packed, whichever is smaller
      const lm = await Promise.all(ws.map((w, h) => call(w, { t: 'lmap', cols: lmapCols[h], lp: this.sampleLevel, lz: lz[h] })));
      for (const c in LST) {
        let estP = 0, estL = 0;
        for (const r of lm) { const x = r.res.find(y => y.c === +c); estP += x.pZ / x.pRaw * x.totP; if (x.cRows) estL += x.cZ / x.cRows * x.totR; }
        const z = lm.flatMap(r => r.lz).find(y => y.c === +c); estL += z.est;
        if (estL < estP) modes[c] = { mode: 'l', W: LST[c].W, lt: LST[c].isNum ? 'n' : 's', listBytes: LST[c].bytes };
      }
      for (const c of cands) T.listed[c] = true; Object.assign(T.lists, LST); T.listMs += performance.now() - t0; T.listTm = [tl1 - t0, tl2 - tl1, performance.now() - tl2].map(Math.round);
    }

    // Save in the helpers on the pieces they hold. level: zstd level (3 quick, 19 strong)
    save(T, opt) { return this.during(this.saveCalm(T, opt)); }
    async saveCalm(T, opt) { this.mine(T);
      const part = this.idleRun && !T.idleDone; await this.calm(true); try { return await this.saveNow(T, opt || {}); } finally { if (part && opt && opt.quick && this.idleLists) this.idle(T); }
    }
    async saveNow(T, opt) {
      const ws = this.ws, H = ws.length, LV = opt.level || 3, t0 = performance.now();
      const { glob, names, rows } = T, NC = T.ty.length;
      const gen = this.saveGen = ((this.saveGen || 0) + 1) % 2;   // the last two downloads stay readable (a quick file is still on its way out while the smaller one is made)
      let toDisk = !!(this.diskMB && rows > (opt.diskRows || 8e6));  // big tables: frames go to output files in browser storage, the download is built from slices of them
      const tune = { s: 0, h: 0, c: 0, m: 0, w: 0 }, ex = []; let eid = 0, append = false;
      const send = (cols, extras, disk) => ws.map((w, h) => call(w, { t: 'save2', toDisk: disk, append, gen, tag: this.tag, hid: h, outCap: opt.outCap || 0, cols, LV, tune, chunk: this.chunk, small: this.smallPiece, gmax: this.groupMax, extras: extras[h].map(j => ({ id: j.id, u8: j.u8, words: j.words, raw: j.raw })) }));
      // the parts beside the rows (lists, words, minus zeros, kept texts) of some columns, shared out over the helpers
      const beside = (cs, modes, load) => {
        const extras = ws.map(() => []), give = (j, sz) => { let k = 0; for (let i = 1; i < H; i++) if (load[i] < load[k]) k = i; extras[k].push(j); load[k] += sz; ex.push(j); };
        for (const c of cs) {
          if (modes[c]) give({ id: eid++, c, kind: 'list', u8: modes[c].listBytes }, modes[c].listBytes.length);
          else if (glob[c]) give({ id: eid++, c, kind: 'words', words: glob[c], raw: T.raw && T.raw[c] ? [...T.raw[c]] : undefined }, glob[c].length * 12);
          if (T.nz && T.nz[c]) { const z = T.nz[c], g = new Uint32Array(z.length); let p = 0; z.forEach((r, i) => { g[i] = r - p; p = r; }); give({ id: eid++, c, kind: 'nz', u8: new Uint8Array(g.buffer) }, g.length); }
          if (T.tx && T.tx[c]) { const x = T.tx[c], n = x.r.length, b = TE.encode(x.t.join('\n')), u8 = new Uint8Array(4 + 4 * n + b.length), g = new Uint32Array(u8.buffer, 0, n + 1); g[0] = n; let p = 0; for (let i = 0; i < n; i++) { g[i + 1] = x.r[i] - p; p = x.r[i]; } u8.set(b, 4 + 4 * n); give({ id: eid++, c, kind: 'tx', u8 }, u8.length); }
        }
        return extras;
      };
      let early = null; const sent = new Set();
      if (!opt.quick) await this.buildLists(T, undefined, (maybe, load) => { const cs = []; for (let c = 0; c < NC; c++) if (!maybe.has(c) && !T.modes[c]) { cs.push(c); sent.add(c); } if (!cs.length) return; early = Promise.all(send(cs.map(c => ({ c, mode: 'p' })), beside(cs, [], load.slice()), toDisk)); early.catch(() => {}); });
      const modes = opt.quick ? new Array(NC).fill(null) : T.modes;   // quick: no value lists, the file is bigger and ready sooner
      const ts1 = performance.now(), all = []; for (let c = 0; c < NC; c++) all.push(c);
      const as = cs => cs.map(c => modes[c] ? { c, mode: 'l', W: modes[c].W } : { c, mode: 'p' });
      const run = async () => { const rest = all.filter(c => !sent.has(c)), ex2 = beside(rest, modes, ws.map(() => 0)); append = !!early; const late = await Promise.all(send(as(rest), ex2, toDisk)); return early ? [...await early, ...late] : late; };
      let r; try { r = await run(); } catch (e) { if (!toDisk || !/STORAGE_FULL/.test(String(e))) throw e; if (early) await early.catch(() => {}); toDisk = false; early = null; sent.clear(); ex.length = 0; this.storageFull = true; r = await run(); }  // storage full: Save again in memory
      r.forEach((x, i) => { x.h = i % H; });
      if (toDisk) {
        const root = await navigator.storage.getDirectory();
        const files = await Promise.all(ws.map((w, h) => root.getFileHandle('f4-out-' + this.tag + '-' + gen + '-' + h + '.bin').then(f => f.getFile())));
        const P = (h, z) => { if (!z || z.fo === undefined) return z; const b = files[h].slice(z.fo, z.fo + z.length); b.length = z.length; return b; };
        r.forEach(x => { const h = x.h; for (const g of x.groups) g.z = P(h, g.z); for (const f of x.frames) if (f.z) f.z = P(h, f.z); for (const e of x.extras) e.z = P(h, e.z); });
      }
      const ts2 = performance.now(), frames = []; let at = 0;
      const put = (z, raw, crc) => { frames.push(z); const x = [at, z.length, raw, crc]; at += z.length; return x; };
      const GR = [], gbase = [];
      r.forEach(x => { gbase.push(GR.length); for (const g of x.groups) { GR.push([at, g.z.length, g.raw, g.crc]); frames.push(g.z); at += g.z.length; } });
      r.forEach((x, h) => x.frames.forEach(f => { if (f.g !== undefined) f.ref = ['g', gbase[h] + f.g, f.at, f.len]; }));
      const fr = r.flatMap(x => x.frames), exr = new Map(r.flatMap(x => x.extras).map(e => [e.id, e])), hcols = [];
      for (let c = 0; c < NC; c++) {
        const mine = fr.filter(f => f.c === c).sort((a, b) => a.first - b.first);
        const col = { n: names[c] }; if (T.fmt && T.fmt[c]) Object.assign(col, T.fmt[c]); if (modes[c] && T.pty[0][c] === 1) col.ty = 1;
        if (T.nz && T.nz[c]) { const e = exr.get(ex.find(j => j.c === c && j.kind === 'nz').id); col.nz = put(e.z, e.raw, e.crc); }
        if (T.tx && T.tx[c]) { const e = exr.get(ex.find(j => j.c === c && j.kind === 'tx').id); col.tx = put(e.z, e.raw, e.crc); }
        if (modes[c]) {
          col.t = 'list'; col.lt = modes[c].lt; col.W = modes[c].W;
          const lzz = exr.get(ex.find(j => j.c === c && j.kind === 'list').id);
          col.list = put(lzz.z, lzz.raw, lzz.crc); col.f = mine.map(f => f.ref || put(f.z, f.raw, f.crc));
        } else {
          col.t = 'packed'; col.segs = mine.flatMap(f => f.meta); col.fk = mine.map(f => f.meta.length);   // fk = segments per frame, so a part of the column can be opened on its own
          col.f = mine.map(f => f.ref || put(f.z, f.raw, f.crc));
          if (glob[c]) { const e = exr.get(ex.find(j => j.c === c && j.kind === 'words').id); col.words = put(e.z, e.raw, e.crc); }
        }
        hcols.push(col);
      }
      const h0 = JSON.stringify({ f4: 1, rows, cols: hcols, groups: GR }).slice(0, -1); const hj = TE.encode(h0 + ',"crc":' + crc32(TE.encode(h0)) + '}');
      const hz = (await call(ws[0], { t: 'z', id: -1, u8: hj.slice(), lv: opt.headLevel || 12 })).z;
      const head = new Uint8Array(12), dv = new DataView(head.buffer);
      head.set([70, 52, 68, 49]); dv.setUint32(4, hz.length, true); dv.setUint32(8, hj.length, true);
      const blob = new Blob([head, hz, ...frames], { type: 'application/octet-stream' });
      return { blob, tm: [ts1 - t0, ts2 - ts1, performance.now() - ts2].map(Math.round), ms: performance.now() - t0, nframes: frames.length, kinds: hcols.map(c => c.t[0]).join('') };
    }

    async readHeader(file) {
      const hb = new Uint8Array(await file.slice(0, 65536).arrayBuffer()), dv = new DataView(hb.buffer);
      if (hb[0] !== 70 || hb[1] !== 52 || hb[2] !== 68 || hb[3] !== 49) throw new Error('not an LFCP format 4 file');
      const hzl = dv.getUint32(4, true), hjl = dv.getUint32(8, true);
      const hzb = 12 + hzl <= hb.length ? hb.slice(12, 12 + hzl) : new Uint8Array(await file.slice(12, 12 + hzl).arrayBuffer());   // nearly always the one read above holds the whole header
      const hs = TU.decode((await call(this.ws[0], { t: 'unz', u8: hzb, raw: hjl })).u8), h = JSON.parse(hs); { const k = hs.lastIndexOf(',"crc":'); if (h.crc !== undefined && crc32(TE.encode(hs.slice(0, k))) !== h.crc) throw new Error('DAMAGED_FILE'); }
      // room for later: a name in "need" this code does not know, another main number or another kind of column = refuse; parts in "more" and keys it does not know = skip
      if (h.f4 !== 1) throw new Error('NEWER_FILE version ' + h.f4); for (const c of h.cols) if (c.t !== 'packed' && c.t !== 'list') throw new Error('NEWER_FILE column kind ' + c.t);
      for (const k of h.need || []) if (k !== 'ed' && k !== 'ro' && k !== 'rc') throw new Error('NEWER_FILE ' + k);
      return { h, base: 12 + hzl };
    }

    // a saved file as a working table again: same T as importCsv gives, ready for steps, cells and Save
    // the same file with every column in normal row order (what a clean copy, a check and an older step start from). Files without reordering come back untouched
    async plain(file) {
      const { h, base } = await this.readHeader(file); if (!(h.need || []).includes('ro')) return file; const { parts: R, sizes } = await this.loadNow(file, { edits: true, plain: true });
      const F = new Map(); for (const r of R) for (const [c, z, raw, crc, n] of r) { if (!F.has(c)) F.set(c, { f: [], fk: [], z: [] }); const x = F.get(c); x.f.push([0, z.length, raw, crc]); x.fk.push(n); x.z.push(z); }
      // only what is still pointed at goes along, so no old copy of a value stays behind
      const parts = [], G = [], g2 = new Map(); let at = 0; const old = r => { parts.push(file.slice(base + r[0], base + r[0] + r[1])); const x = [at, ...r.slice(1)]; at += r[1]; return x; }, ref = r => { if (r[0] !== 'g') return old(r); if (!g2.has(r[1])) { g2.set(r[1], G.length); G.push(old(h.groups[r[1]])); } return ['g', g2.get(r[1]), r[2], r[3]]; };
      h.cols.forEach((col, c) => { for (const k of ['nz', 'tx', 'list', 'words']) if (col[k]) col[k] = ref(col[k]); const x = F.get(c); delete col.ro; if (!x) { col.f = col.f.map(ref); return; } col.f = x.f; x.z.forEach((z, i) => { x.f[i][0] = at; at += z.length; parts.push(z); }); if (col.t === 'packed') col.fk = x.fk; }); h.groups = G;
      if (h.ed) { h.ed.end = at; for (const k of ['patch', 'hist']) if (h.ed[k]) h.ed[k] = old(h.ed[k]); }
      h.need = h.need.filter(x => x !== 'ro'); if (!h.need.length) delete h.need; delete h.rp; delete h.more; delete h.crc;
      const h0 = JSON.stringify(h).slice(0, -1), hj = TE.encode(h0 + ',"crc":' + crc32(TE.encode(h0)) + '}'), hz = (await call(this.ws[0], { t: 'z', id: -1, u8: hj, lv: 3 })).z, head = new Uint8Array(12), dv = new DataView(head.buffer); head.set([70, 52, 68, 49]); dv.setUint32(4, hz.length, true); dv.setUint32(8, hj.length, true);
      return new Blob([head, hz, ...parts], { type: 'application/octet-stream' });
    }
    async loadNow(file, opt) {                   // opt.edits: the caller lays the file's own edits on top (F4Edits.fromFile); opt.only: these columns alone; opt.bytes: hand back the packed cells, the open table stays
      // opt.first(T1): called with the first rows as a small table of its own (T1.total = rows of the whole) long before the rest is ready. Read what you need with new F4Steps(f4, T1).cells([0, 1, ...]) and return its promise. If the file turns out damaged, load() still refuses it afterwards
      opt = opt || {};
      await this.calm(!opt.bytes && !opt.plain); const t0 = performance.now(), ws = this.ws, H = ws.length, whole = opt.head ? opt.head.whole : file.size <= 67108864 && H > 1 ? parts(file, 4) : null;   // a small file is read once, here: many small reads on the helpers take longer than the unzipping
      const head = opt.head, { h, base } = head || await this.readHeader(file), only = opt.only, bytes = opt.bytes, bad = w => { throw new Error('DAMAGED_FILE ' + w); };
      for (const k of h.need || []) if (k !== 'rc' && k !== 'ro' && (k !== 'ed' || !(opt.edits || bytes))) throw new Error(k === 'ed' ? 'FILE_HAS_EDITS: open it with {edits: true} and put the edits from F4Edits.fromFile on top' : 'NEWER_FILE ' + k);
      for (const c of h.cols) if (c.rc && !(Array.isArray(c.rc.a) && ['cat', 'sum', 'mul', 'div'].includes(c.rc.k) && c.rc.a.every(x => { const i = Array.isArray(x) ? x[0] : x; return c.rc.k === 'cat' && (i === null || typeof i === 'string') || Number.isInteger(i) && h.cols[i] && !h.cols[i].rc; }))) bad('recipe');   // a recipe never reads another recipe
      // piece sizes come from the whole file, before columns are picked: a pick without a number or text column would otherwise be cut differently from the rest
      const packed = h.cols.filter(c => c.t === 'packed'); let sizes; if (packed.length) { sizes = packed[0].segs.map(x => x[0]); for (const c of packed) if (c.segs.length !== sizes.length || c.segs.some((x, i) => x[0] !== sizes[i])) bad('pieces'); } else { const n = Math.max(65536, Math.ceil(h.rows / 16 / 1024) * 1024); sizes = []; for (let a = 0; a < h.rows; a += n) sizes.push(Math.min(n, h.rows - a)); } if ((h.need || []).includes('ro')) { if (!Array.isArray(h.rp) || h.rp.some(x => !Number.isInteger(x) || x < 0) || packed.length && (h.rp.length !== sizes.length || h.rp.some((x, i) => x !== sizes[i]))) bad('pieces'); sizes = h.rp.slice(); }
      if ((h.need || []).includes('ro')) { const k = new Set(); for (const c of h.cols) if (c.ro !== undefined) { k.add(c); if (c.ro >= 0 && h.cols[c.ro]) k.add(h.cols[c.ro]); } const G = {}; for (const c of h.cols) for (const x of ['nz', 'tx', 'list', 'words', 'f']) for (const r of x === 'f' ? c.f : c[x] ? [c[x]] : []) if (r[0] === 'g') { const y = x === 'f' && k.has(c) ? 1 : 2; if ((G[r[1]] = G[r[1]] || y) !== y) bad('order'); } }   // cells that move and cells that do not never share a frame. Looked at for the whole file: a pick can leave out the columns that lean on a key
      let hid = 0;                                 // columns opened only because a recipe or a reordering reads them: last in the list, never shown
      if (only) { const need = [...only], ins = r => (r.k === 'sum' ? r.a.map(x => x[0]) : r.a.filter(x => typeof x === 'number')); for (const c of need) { const o = h.cols[c]; for (const i of [...(o.rc ? ins(o.rc) : []), ...(o.ro >= 0 ? [o.ro] : [])]) if (!need.includes(i)) need.push(i); } hid = need.length - only.length; const at = i => need.indexOf(i); h.cols = need.map(c => { let o = h.cols[c]; if (o.ro >= 0) o = { ...o, ro: at(o.ro) }; if (!o.rc) return o; const r = o.rc; return { ...o, rc: { ...r, a: r.k === 'sum' ? r.a.map(x => [at(x[0]), x[1]]) : r.a.map(x => typeof x === 'number' ? at(x) : x) } }; }); }
      const NC = h.cols.length;
      const first = []; let a = 0; for (const n of sizes) { first.push(a); a += n; } if (a !== h.rows) bad('rows');
      // a text column kept as a list stays one: its words go to the page once and the helpers keep the numbers of the words. Written out in full they took the longest of all to open and the most memory
      const lw = new Set(); if (!head && !bytes && !opt.plain) { const by = new Set(); for (const c of h.cols) if (c.rc) for (const x of c.rc.a) by.add(Array.isArray(x) ? x[0] : x); h.cols.forEach((c, i) => { if (c.t === 'list' && c.lt === 's' && c.list && !c.rc && !by.has(i) && i < NC - hid) lw.add(i); }); }
      const pty = sizes.map((_, i) => h.cols.map((c, j) => c.rc ? c.rc.t : c.t === 'packed' ? c.segs[i][1] : lw.has(j) ? 3 : c.lt === 's' ? 4 : c.ty === 1 ? 1 : 2)), fseg = h.cols.map(c => { if (c.t !== 'packed') return null; if (!c.fk || c.fk.length !== c.f.length || c.fk.reduce((x, y) => x + y, 0) !== c.segs.length) bad('fk'); let k = 0; return c.fk.map(n => { const x = k; k += n; return x; }); });
      let gate = null; if (opt.first && !head && !only && !bytes && !opt.plain && !(h.need || []).includes('ed') && H > 1 && this.once !== false) { const ro = (h.need || []).includes('ro'), R = ro ? sizes[0] : Math.min(1024, sizes[0] || 0), alone = r => r && r[0] !== 'g' ? r[2] : 0, must = h.groups.reduce((x, g) => x + g[2], 0) + h.cols.reduce((x, c) => x + alone(c.list) + alone(c.words) / 4 + alone(c.tx), 0), all = must + h.cols.reduce((x, c) => x + c.f.reduce((y, f) => y + alone(f), 0), 0);   // must = parts that have to be unzipped to the end even for one row
        if (R && R < h.rows && (opt.firstMin === 0 || all >= 200e6 && must + all * R / h.rows < all / 2)) { /* small tables, and tables that are mostly shared parts, are whole almost as soon */ const upTo = c => { const o = []; let n = 0; for (const f of c.f) { o.push(f); n += (f[0] === 'g' ? f[3] : f[2]) / c.W; if (n >= R) break; } return o; };
          const h1 = { ...h, rows: R, rp: ro ? [R] : undefined, cols: h.cols.map(c => c.t === 'packed' ? { ...c, segs: [[R, ...c.segs[0].slice(1)]], f: [c.f[0]], fk: [1] } : { ...c, f: upTo(c) }) };
          try { this.touched = true; const T1 = await this.loadNow(file, { head: { h: h1, base, whole, R } }); T1.total = h.rows; gate = Promise.resolve(opt.first(T1)).catch(() => {}); } catch (_) { } } }   // no first screen is no reason to stop: the full opening decides about the file
      const send = (w, i, m, tr) => gate && !i ? gate.then(() => call(w, m, tr)) : call(w, m, tr);   // the first helper holds the first screen until it was read
      const P = sizes.length, per = Math.ceil(P / H) || 1, plain = opt.plain, ty = pty[0] || h.cols.map(() => 3);
      let begun = null; if (!plain && !bytes) { this.touched = true; begun = Promise.all(ws.map((w, i) => send(w, i, { t: 'start', ty, inplace: this.inPlace, disk: this.diskMB ? Math.ceil(this.diskMB / H) : 0, diskCap: this.diskCapMB ? Math.ceil(this.diskCapMB / H) : 0, hid: i, tag: this.tag }))); begun.catch(() => {}); }   // the next message waits its turn behind this one
      const side = async x => { const u = new Uint8Array(await file.slice(base + x[0], base + x[0] + x[1]).arrayBuffer()); if (crc32(u) !== x[3]) bad('checksum'); return (await call(ws[0], { t: 'unz', u8: u, raw: x[2] })).u8; };
      const hd = { rows: h.rows, cols: h.cols, groups: h.groups, need: h.need }, got = new Map(), facts = new Map(); let pre = null;
      // every shared or long frame is unzipped once, on one helper, and cut at the helpers' row borders (up to 512 MB unzipped; past that each helper opens the frames it needs)
      { const inS = new Set(); for (const c of h.cols) if (c.rc) for (const x of c.rc.a) inS.add(Array.isArray(x) ? x[0] : x);
        const U = new Map(), add = (r, part) => { const g = r[0] === 'g', k = g ? 'g' + r[1] : r[0]; let it = U.get(k); if (!it) U.set(k, it = { r: g ? h.groups[r[1]] : r, parts: [] }); it.parts.push([part[0], part[1], g ? r[2] : 0, g ? r[3] : r[2], part[2]]); };
        for (let c = 0; c < NC; c++) { const col = h.cols[c]; let row = 0; col.f.forEach((f, fi) => { add(f, [c, fi, row]); if (col.t !== 'packed') row += (f[0] === 'g' ? f[3] : f[2]) / col.W; }); if (col.list) add(col.list, [c, lw.has(c) ? 'lw' : 'list', 0]); if (c < NC - hid) for (const k of ['words', 'nz', 'tx']) if (col[k]) add(col[k], [c, k, 0]); if (col.words && inS.has(c)) add(col.words, [c, 'rcw', 0]); }
        const items = [...U.values()], sum = items.reduce((x, y) => x + y.r[2], 0);
        if (head || this.once !== false && H > 1 && (sum > 1.5e6 || opt.warm) && sum <= 536870912) {
          const cost = x => x.r[2] + x.r[1] + 1e5; items.sort((a, b) => cost(b) - cost(a)); const ld = ws.map(() => 0), mine = ws.map(() => []); for (const it of items) { let k = 0; for (let i = 1; i < H; i++) if (ld[i] < ld[k]) k = i; mine[k].push(it); ld[k] += cost(it); }
          const lim = ws.map((_, k) => { const a = Math.min(P, k * per), b = Math.min(P, a + per); return a < b ? [first[a], first[b - 1] + sizes[b - 1]] : [0, 0]; });
          const hs = JSON.stringify(hd), R = await Promise.all(ws.map(async (w, k) => { if (whole) await Promise.all(mine[k].map(async x => { x.z = await whole.at(base + x.r[0], base + x.r[0] + x.r[1]); }));
            return send(w, k, { t: head ? 'head' : 'split', R: head && head.R, blob: file, base, hs, items: mine[k], lim, per, fseg }, whole ? mine[k].map(x => x.z.buffer) : []); })); if (R.some(x => x.no)) bad('start'); pre = ws.map((_, k) => R.flatMap(x => x.out[k] || [])); for (const x of R) for (const [c, k, u, f] of x.page) { const r = h.cols[c][k === 'lw' ? 'list' : k]; got.set(r, u); if (f) facts.set(r, f); } } }
      const groups = new Map(), ref = async x => { if (got.has(x)) return got.get(x); if (x[0] !== 'g') return side(x); if (!groups.has(x[1])) groups.set(x[1], await side(h.groups[x[1]])); return groups.get(x[1]).subarray(x[2], x[2] + x[3]); };
      const lwn = {}; for (const c of lw) { const u = await ref(h.cols[c].list); got.set(h.cols[c].list, u); if (u.length < 4) bad('list'); lwn[c] = new DataView(u.buffer, u.byteOffset, 4).getUint32(0, true); if (4 + 4 * lwn[c] > u.length) bad('list'); }
      await begun; if (!bytes && !plain) this.touched = true; const loadAll = () => Promise.all(ws.map((w, k) => { const pieces = []; for (let i = k * per; i < Math.min(P, (k + 1) * per); i++) pieces.push([i, first[i], sizes[i]]); return call(w, { t: 'load', plain, lwn, blob: file, base, h: pre ? undefined : hd, pieces, ty: pieces.map(x => pty[x[0]]), first, fseg, hid, bytes, warm: opt.warm, pre: pre && pre[k] }, pre && [...new Set(pre[k].flatMap(x => x.e ? [x.b.buffer, x.e.buffer] : [x[2].buffer]))]); }));
      if (plain) return { parts: (await loadAll()).map(x => x.plain || []), h, base, sizes };
      const LP = pre && loadAll(); if (LP) LP.catch(() => {});
      const glob = {}, wordAt = {}, wordN = {}, wordFind = {}, raw = {}, fmt = {}, nz = {}, tx = {}, gaps = (u, n) => { const g = new Uint32Array(u.buffer, u.byteOffset, n), o = new Uint32Array(n); let q = 0; for (let i = 0; i < n; i++) { q += g[i]; if (head && q >= h.rows) return o.slice(0, i); o[i] = q; } if (n && q >= h.rows) bad('row'); return o; };
      for (let c = 0; c < NC; c++) { const col = h.cols[c], wl = col.words || (lw.has(c) ? col.list : null), o = {}; for (const k of ['pad', 'dp', 'fs']) if (col[k] !== undefined) o[k] = col[k]; if (Object.keys(o).length) fmt[c] = o;
        if (head && col.words && c < NC - hid) { const u = await ref(col.words), dv = new DataView(u.buffer, u.byteOffset, u.length), n = dv.getUint32(0, true), O = [4 + 4 * n]; while (O.length <= n) { const L = dv.getUint32(4 * O.length, true), e = O[O.length - 1] + (L === 0xffffffff ? 0 : L); if (e > u.length) break; O.push(e); } wordAt[c] = i => { if (i + 1 >= O.length) throw Error('FIRST_WORDS'); return text(u.subarray(O[i], O[i + 1])); }; lazy(glob, c, () => { throw Error('FIRST_WORDS'); }); }
        else if (facts.has(wl) && c < NC - hid) { const u = got.get(wl), { n, O, good } = facts.get(wl), at = 4 + 4 * n; if (good < 0) bad('words'); lazy(glob, c, () => { const W = new Array(n); if (good === 2) { const all = TU.decode(u.subarray(at)); for (let i = 0; i < n; i++) W[i] = all.slice(O[i] - at, O[i + 1] - at); } else for (let i = 0; i < n; i++) W[i] = TU.decode(u.subarray(O[i], O[i + 1])); return W; }); wordAt[c] = i => TU.decode(u.subarray(O[i], O[i + 1])); wordN[c] = n; wordFind[c] = w => { const b = TE.encode(w), m = b.length; if (TU.decode(b) !== w) return; for (let i = 0; i < n; i++) { const o = O[i]; if (O[i + 1] - o !== m) continue; let k = 0; while (k < m && u[o + k] === b[k]) k++; if (k === m) return i; } }; }   // looked through on the helper that unzipped them
        else if (wl && c < NC - hid) { const u = await ref(wl), dv = new DataView(u.buffer, u.byteOffset, u.length), n = dv.getUint32(0, true); let at = 4 + 4 * n, any = at > u.length ? 128 : 0; const W = any ? [] : new Array(n);
          any = any || (ascii(u.subarray(at)) ? 0 : 128);
          if (any < 128) { const O = new Uint32Array(n + 1); let o = at; for (let i = 0; i < n; i++) { O[i] = o; const L = dv.getUint32(4 + 4 * i, true); if (L !== 0xffffffff) o += L; if (o > u.length) bad('words'); } O[n] = o; lazy(glob, c, () => { const all = TU.decode(u.subarray(at)); for (let i = 0; i < n; i++) W[i] = all.slice(O[i] - at, O[i + 1] - at); return W; }); wordAt[c] = i => TU.decode(u.subarray(O[i], O[i + 1])); }   // plain letters only: the list of words is made when it is first asked for, read as one text and cut. Until then single words are read where they lie
          else if (any === 128 && at <= u.length && words8(u, dv, n, at)) { lazy(glob, c, () => { let o = at; for (let i = 0; i < n; i++) { const L = dv.getUint32(4 + 4 * i, true), e = L === 0xffffffff ? o : o + L; W[i] = TU.decode(u.subarray(o, e)); o = e; } return W; }); let O; wordAt[c] = i => { if (!O) { O = new Uint32Array(n + 1); O[0] = at; for (let k = 0; k < n; k++) { const L = dv.getUint32(4 + 4 * k, true); O[k + 1] = O[k] + (L === 0xffffffff ? 0 : L); } } return TU.decode(u.subarray(O[i], O[i + 1])); }; }   // letters beyond plain ones, all of it good UTF-8: also made on first use
          else { for (let i = 0; i < n; i++) { const L = dv.getUint32(4 + 4 * i, true); if (L === 0xffffffff) { W[i] = ''; continue; } const b = u.subarray(at, at + L); W[i] = text(b); if (W[i].length && !same(TE.encode(W[i]), b)) (raw[c] = raw[c] || new Map()).set(i, b.slice()); at += L; } if (at > u.length) bad('words'); glob[c] = W; } }
        if (col.nz) { const u = (await ref(col.nz)).slice(); nz[c] = gaps(u, u.length / 4); }
        if (facts.has(col.tx)) { const u = got.get(col.tx); if (!facts.get(col.tx).good) bad('tx'); lazy(tx, c, () => { const n = new DataView(u.buffer, u.byteOffset).getUint32(0, true); return { r: gaps(u.subarray(4), n), t: TU.decode(u.subarray(4 + 4 * n)).split('\n') }; }); }
        else if (col.tx) { const u = (await ref(col.tx)).slice(), n = new DataView(u.buffer).getUint32(0, true); if (4 + 4 * n > u.length) bad('tx'); const r = gaps(u.subarray(4), n); let q = 1; for (let i = 4 + 4 * n; i < u.length; i++) if (u[i] === 10) q++; if (q !== n) bad('tx'); lazy(tx, c, () => ({ r, t: TU.decode(u.subarray(4 + 4 * n)).split('\n') })); } }
      const LR = await (LP || loadAll());
      if (bytes) return LR.flatMap(x => x.segs || []);
      const ms = performance.now() - t0; if (!head && !opt.warm && h.cols.some(c => c.rc || c.ro !== undefined)) this.later();
      const seen = NC - hid;   // columns read only because a recipe or an order leans on them are not part of the table the page gets
      return { gen: this.gen, ms, listMs: 0, tries: 0, redo: 0, ptm: [], widened: [], ty: ty.slice(0, seen), pty: pty.map(p => p.slice(0, seen)), glob, wordAt, wordN, wordFind, raw, fmt, nz, tx, names: h.cols.slice(0, seen).map(c => c.n), rows: h.rows, modes: new Array(seen).fill(null), listed: new Array(seen).fill(false), pieces: P, lists: {}, pr: sizes.map((n, i) => ({ h: Math.floor(i / per), rows: n, at: first[i] })) };
    }

    // the same file with these recipe columns worked out in full (packed again as ordinary columns). Used before a clean copy when an edit touches a recipe or a column it reads
    async dropRecipes(file, h, base, cols, end) {
      const S = await this.load(file, { only: cols, bytes: true }), body = [file.slice(base, base + end)]; let at = end; h = JSON.parse(JSON.stringify(h));
      await Promise.all(cols.map(async (c, i) => { const a = S.filter(x => x[0] === i).sort((x, y) => x[1] - y[1]).map(x => x[2]); let n = 0; for (const x of a) n += x.length; const u = new Uint8Array(n); n = 0; for (const x of a) { u.set(x, n); n += x.length; }
        const z = (await call(this.ws[i % this.ws.length], { t: 'z', id: -1, u8: u, lv: 3 })).z, col = h.cols[c]; delete col.rc; for (const k of ['words', 'list', 'lt', 'W', 'ty']) delete col[k]; col.t = 'packed'; col.segs = a.map(x => { const d = new DataView(x.buffer); return [d.getUint32(0, true), d.getUint32(4, true)]; }); col.fk = [a.length]; col.f = [[at, z.length, n, crc32(z)]]; at += z.length; body.push(z); }));
      if (!h.cols.some(c => c.rc)) { h.need = (h.need || []).filter(k => k !== 'rc'); if (!h.need.length) delete h.need; } return { h, parts: body, end: at };
    }

    // open: decode every value of every column on the helpers (whole columns per helper, biggest first)
    async open(file) { await this.calm(); file = await this.plain(file);
      const t0 = performance.now(), ws = this.ws;
      const { h, base } = await this.readHeader(file);
      const units = h.cols.map((col, ci) => [ci, col.f.reduce((a, f) => a + (f[0] === 'g' ? f[3] / 4 : f[1]), 0)]);
      units.sort((a, b) => b[1] - a[1]);
      const per = ws.map(() => []), load = ws.map(() => 0);
      for (const u of units) { let k = 0; for (let i = 1; i < ws.length; i++) if (load[i] < load[k]) k = i; h.cols[u[0]].f.forEach((f, fi) => per[k].push([u[0], fi])); load[k] += u[1]; }
      const oa = await Promise.all(ws.map((w, i) => call(w, { t: 'open', blob: file, h, base, units: per[i] })));
      return { ms: performance.now() - t0, vals: oa.reduce((s, x) => s + x.vals, 0), h };
    }

    // open2: units are frames and shared squeezes (each unpacked once), spread over the helpers by squeezed size; close frames are read together
    async open2(file, opt) { await this.calm(); file = await this.plain(file);
      opt = opt || {};
      const t0 = performance.now(), ws = this.ws, H = ws.length;
      const { h, base } = await this.readHeader(file);
      const items = [], gparts = new Map();
      h.cols.forEach((col, ci) => col.f.forEach((f, fi) => {
        if (f[0] === 'g') { let p = gparts.get(f[1]); if (!p) { p = []; gparts.set(f[1], p); } p.push([ci, fi, f[2], f[3]]); }
        else items.push({ k: 'f', ci, fi, r: f });
      }));
      for (const [gi, parts] of gparts) items.push({ k: 'g', gi, r: h.groups[gi], parts });
      // biggest first to the least-loaded helper, but keep neighbours in the file on the same helper where the load allows
      const order = items.slice().sort((a, b) => b.r[1] - a.r[1]);
      const per = ws.map(() => []), load = ws.map(() => 0);
      for (const it of order) { let k = 0; for (let i = 1; i < H; i++) if (load[i] < load[k]) k = i; per[k].push(it); load[k] += it.r[1]; }
      const oa = await Promise.all(ws.map((w, i) => call(w, { t: 'open2', blob: file, h, base, items: per[i], gap: opt.gap, span: opt.span })));
      return { ms: performance.now() - t0, vals: oa.reduce((s, x) => s + x.vals, 0), parts: oa.map(x => [Math.round(x.ms), Math.round(x.tR), Math.round(x.tZ), Math.round(x.tD), x.nR, x.runs]) };
    }

    // every value of the file against the working copy, column by column
    async check(T, file, opt) { await this.calm(); file = await this.plain(file);
      opt = opt || {};
      const ws = this.ws;
      let { h, base } = await this.readHeader(file); if (opt.onStage) await opt.onStage('header');
      const rcs = h.cols.map((c, i) => c.rc ? i : -1).filter(i => i >= 0); if (rcs.length) { const d = await this.dropRecipes(file, h, base, rcs, h.more ? h.more.at : file.size - base); h = d.h; file = new Blob(d.parts); base = 0; }   // recipe columns are worked out in full first
      const NC = h.cols.length; let nx = 0; const cr = [];
      // one column at a time, so the page never holds the whole working copy
      const colSegs = async c => { if (opt.onStage) await opt.onStage('segs ' + c); return (await Promise.all(ws.map(w => call(w, { t: 'export', c })))).flatMap(x => x.pieces).sort((a, b) => a.idx - b.idx).map(p => p.segs[c]); };
      const todo = opt.cols || [...Array(NC).keys()];  // a part of the check: some columns only
      for (let c0 = 0; c0 < todo.length; c0 += ws.length) {  // a helper answers one request at a time: fetch a few columns, then check them side by side
        const cs = []; for (let i = c0; i < Math.min(todo.length, c0 + ws.length); i++) { const c = todo[i]; cs.push([c, await colSegs(c)]); }
        const got = await Promise.all(cs.map(([c, segs], k) => call(ws[k], { t: 'chk', pat: opt.pat && opt.pat.get(c), exp: opt.exp && opt.exp.get(c), orph: !!opt.orph, clean: !!opt.orph, blob: file, h, base, c, segs, words: T.glob[c] || null, nz: T.nz && T.nz[c], tx: T.tx && T.tx[c], fmt: T.fmt && T.fmt[c] })));
        cr.push(...got); if (opt.onCol) for (const g of got) await opt.onCol(g);
      }
      return { orph: cr.reduce((s, x) => s + (x.orph || 0), 0), checked: cr.reduce((s, x) => s + x.checked, 0), wrong: cr.reduce((s, x) => s + x.wrong, 0), expected: T.rows * todo.length, ex: cr.filter(x => x.wrong).map(x => [h.cols[x.c].n, x.ex]) };
    }

    // working copy now, exported for comparing two imports value by value
    async exportPieces() { await this.calm();
      const exp = await Promise.all(this.ws.map(w => call(w, { t: 'export' })));
      return exp.flatMap(x => x.pieces).sort((a, b) => a.idx - b.idx);
    }
    async compareColumns(A, exA, B, exB) {
      const NC = A.ty.length; let nx = 0; const cr = [];
      await Promise.all(this.ws.map(async w => { while (nx < NC) { const c = nx++; cr.push(await call(w, { t: 'cmp', c, segA: exA.map(p => p.segs[c]), segB: exB.map(p => p.segs[c]), wA: A.glob[c] || null, wB: B.glob[c] || null })); } }));
      return { cells: cr.reduce((s, x) => s + x.n, 0), same: cr.reduce((s, x) => s + x.same, 0), norm: cr.reduce((s, x) => s + x.norm, 0), wrong: cr.reduce((s, x) => s + x.wrong, 0), cols: cr.filter(x => x.norm || x.wrong).map(x => [A.names[x.c], x.norm, x.wrong, x.ex]) };
    }
  }

  root.F4 = { start, call, text, crc32, show: F4.show, version: 'format 4 build 2026.12.23' };
})(typeof self !== 'undefined' ? self : this);
