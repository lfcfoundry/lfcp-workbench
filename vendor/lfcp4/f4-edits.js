// LFCP format 4: edits, undo/redo with history, crash-safe edit log, and Save of an edited table.
// Copyright (c) 2026 LFC Foundry. MIT License.
// Needs f4.js on the page and f4-fold.js in the helpers. Loaded as a worker, this same file is the log keeper.
//   const E = await F4Edits.open({ id: 'my-table' });          // log in browser storage; picks up where a crash left it
//   await E.set(row, col, value); await E.undo(); await E.redo();   // resolves when the change is safe in browser storage
//   const blob = await F4Edits.save(f4, file, E, { history: 'keep' });        // edits and undo history go along (old bytes reused)
//   const blob = await F4Edits.save(f4, file, E, { history: 'leave out' });   // edits folded in, no history, old values gone
//   const E2 = await F4Edits.fromFile(f4, file);               // edits and undo come back from the saved file
(function (root) {
  'use strict';
  const TE = new TextEncoder(), TD = new TextDecoder('utf-8', { ignoreBOM: true });
  const ROW = 0xffff;                       // made-up column: 0 = row deleted, 1 = row added after the last base row
  const MAGIC = 0x45443446, HDR = 64;       // "F4DE"
  const T8 = [...Array(4)].map(() => new Uint32Array(256));
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T8[0][n] = c >>> 0; }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 4; k++) T8[k][n] = (T8[k - 1][n] >>> 8) ^ T8[0][T8[k - 1][n] & 255];
  function crc(u, c) {
    const [A, B, C, D] = T8; c = ~(c || 0); let i = 0; const n = u.length;
    for (; i + 4 <= n; i += 4) { c ^= u[i] | u[i + 1] << 8 | u[i + 2] << 16 | u[i + 3] << 24; c = D[c & 255] ^ C[c >>> 8 & 255] ^ B[c >>> 16 & 255] ^ A[c >>> 24]; }
    for (; i < n; i++) c = A[(c ^ u[i]) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  }

  // ---- values: a kind byte each (0 empty, 1 number, 2 text, 3 "the table's own value"), then numbers, text lengths, text bytes
  function valBytes(v) { const s = []; let nn = 0, sb = 0; for (const x of v) { if (typeof x === 'number') nn++; else if (typeof x === 'string') { const b = TE.encode(x); s.push(b); sb += b.length; } } return { s, size: v.length + 8 * nn + 4 * s.length + sb, nn }; }
  function putVals(u, o, v, pre) {
    const dv = new DataView(u.buffer, u.byteOffset); const { s, nn } = pre; let t = o, f = o + v.length, l = f + 8 * nn, b = l + 4 * s.length, k = 0;
    for (const x of v) {
      if (x === undefined) u[t++] = 3; else if (x === null) u[t++] = 0;
      else if (typeof x === 'number') { u[t++] = 1; dv.setFloat64(f, x, true); f += 8; }
      else { u[t++] = 2; const e = s[k++]; dv.setUint32(l, e.length, true); l += 4; u.set(e, b); b += e.length; }
    }
    return b;
  }
  function getVals(u, o, n) {
    const dv = new DataView(u.buffer, u.byteOffset); let nn = 0, ns = 0; for (let i = 0; i < n; i++) { const k = u[o + i]; if (k === 1) nn++; else if (k === 2) ns++; }
    let f = o + n, l = f + 8 * nn, b = l + 4 * ns; const out = new Array(n);
    for (let i = 0; i < n; i++) { const k = u[o + i]; if (k === 1) { out[i] = dv.getFloat64(f, true); f += 8; } else if (k === 2) { const L = dv.getUint32(l, true); l += 4; out[i] = TD.decode(u.subarray(b, b + L)); b += L; } else out[i] = k === 0 ? null : undefined; }
    return { v: out, at: b };
  }
  // ---- one undo step: u32 count, f64 time, rows, columns, new values, old values
  function encStep(time, rows, cols, news, olds) {
    const n = rows.length, a = valBytes(news), b = valBytes(olds), u = new Uint8Array(12 + 6 * n + a.size + b.size), dv = new DataView(u.buffer);
    dv.setUint32(0, n, true); dv.setFloat64(4, time, true);
    for (let i = 0; i < n; i++) { dv.setUint32(12 + 4 * i, rows[i], true); dv.setUint16(12 + 4 * n + 2 * i, cols[i], true); }
    putVals(u, putVals(u, 12 + 6 * n, news, a), olds, b); return u;
  }
  function decStep(u) {
    const dv = new DataView(u.buffer, u.byteOffset, u.length), n = dv.getUint32(0, true), rows = new Array(n), cols = new Array(n);
    for (let i = 0; i < n; i++) { rows[i] = dv.getUint32(12 + 4 * i, true); cols[i] = dv.getUint16(12 + 4 * n + 2 * i, true); }
    const a = getVals(u, 12 + 6 * n, n), b = getVals(u, a.at, n);
    return { rows, cols, news: a.v, olds: b.v, time: dv.getFloat64(4, true) };
  }

  // ---- the edits in memory: what each changed cell holds now, plus the undo steps as bytes
  let VER = 0;                              // goes up on every change of any table's edits, so a kept answer can tell that it is old
  class State {
    constructor(baseRows) { this.over = new Map(); this.steps = []; this.cur = 0; this.histRaw = null; this.baseRows = baseRows || 0; this.added = 0; this.top = this.baseRows; this.ver = ++VER; }   // top = the next free row number: a number once used by an added row is not given out again while any trace of it is left
    get(r, c) { const m = this.over.get(c); return m ? m.get(r) : undefined; }   // undefined = not edited, use the table's own value
    put(rows, cols, vals) {
      this.ver = ++VER;
      let lc = -1, m = null;
      for (let i = 0; i < rows.length; i++) {
        const c = cols[i], v = vals[i]; if (c !== lc) { m = this.over.get(c); if (!m) this.over.set(c, m = new Map()); lc = c; }
        if (c === ROW && rows[i] >= this.baseRows) { const was = m.get(rows[i]) === 1; if (was !== (v === 1)) this.added += v === 1 ? 1 : -1; }
        if (v === undefined) m.delete(rows[i]); else m.set(rows[i], v);
        if (c === ROW && rows[i] >= this.baseRows) { if (v !== undefined) this.top = Math.max(this.top, rows[i] + 1); else while (this.top > this.baseRows && !m.has(this.top - 1)) this.top--; }
      }
    }
    make(rows, cols, news, time) { news = news.map(v => v !== v ? null : v);   // the bytes of a step; a cell named twice keeps the last value
      const seen = new Map(); for (let i = 0; i < rows.length; i++) seen.set(rows[i] * 65536 + cols[i], i);
      if (seen.size < rows.length) { const k = [...seen.values()]; rows = k.map(i => rows[i]); cols = k.map(i => cols[i]); news = k.map(i => news[i]); }
      return encStep(time, rows, cols, news, rows.map((r, i) => this.get(r, cols[i])));
    }
    step(u) { this.hist(); const s = decStep(u); this.steps.length = this.cur; this.steps.push(u); this.cur++; this.put(s.rows, s.cols, s.news); return s; }
    undo() { this.hist(); if (!this.cur) return null; const s = decStep(this.steps[--this.cur]); this.put(s.rows, s.cols, s.olds); return s; }
    redo() { this.hist(); if (this.cur >= this.steps.length) return null; const s = decStep(this.steps[this.cur++]); this.put(s.rows, s.cols, s.news); return s; }
    // history from a saved file is split into steps only when someone first needs it
    hist() { const h = this.histRaw; if (!h) return; this.histRaw = null; const dv = new DataView(h.buffer, h.byteOffset); let o = 0; const st = []; while (o < h.length) { const L = dv.getUint32(o, true); st.push(h.subarray(o + 4, o + 4 + L)); o += 4 + L; } this.steps = st; }
    get count() { let n = 0; for (const m of this.over.values()) n += m.size; return n; }
  }
  // ---- sections of a saved file. "patch": per column the changed rows (sorted, as gaps) and their values. "hist": every step, length first
  function encPatch(st, filter) {
    const parts = [], cs = [...st.over.keys()].sort((a, b) => a - b); let size = 4, nc = 0, cells = 0;
    for (const c of cs) {
      let e = [...st.over.get(c)]; if (filter) e = e.filter(x => filter(c, x[0], x[1])); if (!e.length) continue;
      e.sort((a, b) => a[0] - b[0]); const vals = e.map(x => x[1]), p = valBytes(vals); parts.push([c, e, vals, p]); size += 8 + 4 * e.length + p.size; nc++; cells += e.length;
    }
    const u = new Uint8Array(size), dv = new DataView(u.buffer); dv.setUint32(0, nc, true); let o = 4;
    for (const [c, e, vals, p] of parts) { dv.setUint32(o, c, true); dv.setUint32(o + 4, e.length, true); o += 8; let q = 0; for (const [r] of e) { dv.setUint32(o, r - q, true); q = r; o += 4; } o = putVals(u, o, vals, p); }
    return { u, cells };
  }
  function decPatch(u) {
    const dv = new DataView(u.buffer, u.byteOffset); let o = 4; const out = new Map();
    for (let k = dv.getUint32(0, true); k > 0; k--) { const c = dv.getUint32(o, true), n = dv.getUint32(o + 4, true); o += 8; const rows = new Uint32Array(n); let q = 0; for (let i = 0; i < n; i++, o += 4) rows[i] = q += dv.getUint32(o, true); const g = getVals(u, o, n); o = g.at; out.set(c, { rows, vals: g.v }); }
    return out;
  }
  function encHist(st) {
    if (st.histRaw) return st.histRaw; let n = 0; for (const s of st.steps) n += 4 + s.length;
    const u = new Uint8Array(n), dv = new DataView(u.buffer); let o = 0; for (const s of st.steps) { dv.setUint32(o, s.length, true); u.set(s, o + 4); o += 4 + s.length; } return u;
  }

  // ---- log keeper (worker). File: 64-byte header, then records: u32 length, u32 kind, u32 checksum, bytes.
  // The checksum also covers the log's own random number and the record's position, so a half-written or left-over record never counts.
  // Kinds: 1 start state from a saved file, 2 step, 3 undo, 4 redo.
  function keeper() {
    let H = null, at = HDR, seq = 0, seed = 0, q = [], busy = false, held = [], cap = Infinity;
    const rec = (kind, p) => { const u = new Uint8Array(12 + p.length), dv = new DataView(u.buffer); dv.setUint32(0, p.length, true); dv.setUint32(4, kind, true); dv.setUint32(8, crc(p, (seed ^ Math.imul(seq + 1, 0x9e3779b1) ^ kind) >>> 0), true); u.set(p, 12); seq++; return u; };
    const header = base => { const u = new Uint8Array(HDR), dv = new DataView(u.buffer); dv.setUint32(0, MAGIC, true); dv.setUint32(4, 1, true); dv.setUint32(8, seed, true); u.set(TE.encode(base).subarray(0, 44), 12); dv.setUint32(60, crc(u.subarray(0, 60)), true); return u; };
    const fresh = base => { seed = crypto.getRandomValues(new Uint32Array(1))[0]; seq = 0; at = HDR; held = []; H.truncate(0); H.write(header(base), { at: 0 }); H.flush(); };
    // everything waiting goes down in one write and one flush
    const drain = () => {
      busy = false; const job = q; q = []; if (!job.length) return;
      for (const j of job) for (const [kind, p] of j.recs) held.push(rec(kind, p));
      let err = null, n = 0; for (const u of held) n += u.length;
      try {
        let u = held[0]; if (held.length > 1) { u = new Uint8Array(n); let o = 0; for (const x of held) { u.set(x, o); o += x.length; } }
        if (n) { if (at + n > cap) throw new Error('test cap'); if (H.write(u, { at }) !== n) throw new Error('short write'); H.flush(); at += n; held = []; }
      } catch (e) { err = String(e && e.name || e); held = [held.length > 1 ? held.reduce((a, x) => { const r = new Uint8Array(a.length + x.length); r.set(a); r.set(x, a.length); return r; }) : held[0]]; try { H.truncate(at); } catch (_) {} }   // storage full: kept here, tried again with the next edit
      for (const j of job) postMessage(err ? { n: j.n, err } : { n: j.n, bytes: at });
    };
    const mc = new MessageChannel(); mc.port1.onmessage = drain;
    onmessage = async e => {
      const m = e.data;
      if (m.recs) { q.push(m); if (!busy) { busy = true; mc.port2.postMessage(0); } return; }
      try {
        if (m.t === 'open') {
          const t0 = performance.now(), dir = await navigator.storage.getDirectory(), fh = await dir.getFileHandle('f4-edits-' + m.id + '.log', { create: true });
          H = await fh.createSyncAccessHandle(); const n = H.getSize(); let out = null, cut = 0;
          if (n >= HDR && !m.reset) {
            const u = new Uint8Array(n); H.read(u, { at: 0 }); const dv = new DataView(u.buffer);
            const ok = dv.getUint32(0, true) === MAGIC && dv.getUint32(60, true) === crc(u.subarray(0, 60)), base = ok ? TD.decode(u.subarray(12, 56)).replace(/\0+$/, '') : '';
            if (ok && dv.getUint32(4, true) !== 1) throw new Error('edit log from a newer version');
            if (ok && base !== m.base) { postMessage({ n: m.n, other: base }); H.close(); return; }
            if (ok) {
              seed = dv.getUint32(8, true); let o = HDR; const ends = [];
              while (o + 12 <= n) { const L = dv.getUint32(o, true), kind = dv.getUint32(o + 4, true); if (o + 12 + L > n || crc(u.subarray(o + 12, o + 12 + L), (seed ^ Math.imul(seq + 1, 0x9e3779b1) ^ kind) >>> 0) !== dv.getUint32(o + 8, true)) break; ends.push(o); o += 12 + L; seq++; }
              at = o; cut = n - o; if (cut) { H.truncate(o); H.flush(); } out = { u, ends };
            }
          }
          if (!out) fresh(m.base);
          postMessage({ n: m.n, log: out && out.u, recs: out && out.ends, cut, ms: performance.now() - t0 }, out ? [out.u.buffer] : []);
        } else if (m.t === 'reset') { fresh(m.base); postMessage({ n: m.n }); }
        else if (m.t === 'table') {                      // the table itself, as a saved file, written before its edit log exists
          const t0 = performance.now(), dir = await navigator.storage.getDirectory(), fh = await dir.getFileHandle(m.name, { create: true }), h = await fh.createSyncAccessHandle(), R = new FileReaderSync(), n = m.blob.size; h.truncate(0);
          try { for (let o = 0; o < n; o += 8388608) { const u = new Uint8Array(R.readAsArrayBuffer(m.blob.slice(o, o + 8388608))); if (h.write(u, { at: o }) !== u.length) throw new Error('short write'); } h.flush(); h.close(); } catch (e) { h.close(); await dir.removeEntry(m.name); throw e; }
          postMessage({ n: m.n, ms: performance.now() - t0 });
        } else if (m.t === 'cap') { cap = m.cap; postMessage({ n: m.n }); }   // test only: act as if browser storage were full
        else if (m.t === 'close') { drain(); if (H) H.close(); H = null; postMessage({ n: m.n }); }
      } catch (e) { postMessage({ n: m.n, err: String(e && e.name || e) + ': ' + String(e && e.message || '') }); }
    };
  }

  class Edits {
    constructor(st) { this.st = st; this.w = null; this.nx = 0; this.wait = new Map(); this.unsafe = false; this.onchange = null; }
    ask(m, tr) { const n = m.n = ++this.nx; return new Promise((res, rej) => { this.wait.set(n, [res, rej]); this.w.postMessage(m, tr || []); }); }
    log(kind, p) {
      if (!this.w) return Promise.resolve();
      return this.ask({ recs: [[kind, p || new Uint8Array(0)]] }).then(r => { this.unsafe = false; return r; }, e => { this.unsafe = true; throw e; });
    }
    told(s, back) { if (s && this.onchange) this.onchange(s, back); }
    batch(list) {                                // [[row, col, value], ...] = one undo step
      if (!list.length) return Promise.resolve();
      for (const [r, c, v] of list) if (!(Number.isInteger(r) && r >= 0 && r <= 0xffffffff && Number.isInteger(c) && c >= 0 && c <= ROW) || !(v === null || typeof v === 'number' || typeof v === 'string')) throw new Error('edit needs a row, a column and a number, text or null');
      const u = this.st.make(list.map(x => x[0]), list.map(x => x[1]), list.map(x => x[2]), Date.now()); this.told(this.st.step(u), false); return this.log(2, u);
    }
    set(row, col, value) { return this.batch([[row, col, value]]); }
    removeRows(rows) { return this.batch(rows.map(r => [r, ROW, 0])); }
    addRow(values) { const r = this.st.top; return this.batch([[r, ROW, 1], ...values.map((v, c) => [r, c, v])]); }
    undo() { const s = this.st.undo(); if (!s) return Promise.resolve(false); this.told(s, true); return this.log(3).then(() => true); }
    redo() { const s = this.st.redo(); if (!s) return Promise.resolve(false); this.told(s, false); return this.log(4).then(() => true); }
    async goTo(k) { this.st.hist(); k = Math.max(0, Math.min(k, this.st.steps.length)); const all = []; while (this.st.cur > k) all.push(this.undo()); while (this.st.cur < k) all.push(this.redo()); await Promise.all(all); }
    get(row, col) { return this.st.get(row, col); }
    // for filters, groups and sorts: the changed cells of one column, rows in order; and the rows taken out or added
    changed(col) { const m = this.st.over.get(col), rows = m ? Uint32Array.from(m.keys()).sort() : new Uint32Array(0); return { rows, vals: Array.from(rows, r => m.get(r)) }; }
    changedRows() { const { rows, vals } = this.changed(ROW), n = this.st.baseRows; return { removed: rows.filter((r, i) => r < n && vals[i] === 0), added: rows.filter((r, i) => r >= n && vals[i] === 1) }; }
    get version() { return this.st.ver; }
    rowGone(row) { return this.st.get(row, ROW) === 0; }
    history() { this.st.hist(); return this.st.steps.map((u, i) => { const dv = new DataView(u.buffer, u.byteOffset); return { step: i + 1, cells: dv.getUint32(0, true), time: dv.getFloat64(4, true), done: i < this.st.cur }; }); }
    spawn(script) { this.w = new Worker(script || 'f4-edits.js', { name: 'f4-edits' }); this.w.onmessage = e => { const p = this.wait.get(e.data.n); this.wait.delete(e.data.n); if (e.data.err) p[1](new Error(e.data.err)); else p[0](e.data); }; }
    async close() { if (this.w) { await this.ask({ t: 'close' }); this.w.terminate(); this.w = null; } }
    async keep(opt) {                            // start (or pick up) the log in browser storage
      if (!this.w) this.spawn(opt.script);
      let r; try { r = await this.ask({ t: 'open', id: opt.id, base: opt.baseId || '', reset: !!opt.reset }); } catch (e) { this.w.terminate(); this.w = null; if (/createSyncAccessHandle is not/.test(e.message)) { this.unsafe = true; return this; } throw e; }
      if (r.other !== undefined) { this.w.terminate(); this.w = null; throw new Error('OTHER_TABLE: this log belongs to another table'); }
      this.logMs = r.ms; this.cut = r.cut || 0; this.found = r.recs ? r.recs.length : 0;
      if (r.recs && r.recs.length) {
        const u = r.log, dv = new DataView(u.buffer), st = this.st;
        for (const o of r.recs) {
          const L = dv.getUint32(o, true), k = dv.getUint32(o + 4, true), p = u.subarray(o + 12, o + 12 + L);
          if (k === 2) st.step(p); else if (k === 3) st.undo(); else if (k === 4) st.redo();
          else if (k === 1) loadState(st, p); else throw new Error('unknown record in the edit log');
        }
      } else if (this.st.steps.length || this.st.histRaw || this.st.count) await this.log(1, packState(this.st));
      return this;
    }
  }
  // the whole state as bytes: u32 patch length, u32 position in the history, patch, history
  function packState(st) { const p = encPatch(st).u, h = encHist(st), u = new Uint8Array(8 + p.length + h.length), dv = new DataView(u.buffer); dv.setUint32(0, p.length, true); dv.setUint32(4, st.cur, true); u.set(p, 8); u.set(h, 8 + p.length); return u; }
  function loadPatch(st, patch) { st.ver = ++VER; for (const [c, p] of patch) { const m = new Map(); for (let i = 0; i < p.rows.length; i++) m.set(p.rows[i], p.vals[i]); st.over.set(c, m); if (c === ROW) for (let i = 0; i < p.rows.length; i++) if (p.rows[i] >= st.baseRows) { if (p.vals[i] === 1) st.added++; st.top = Math.max(st.top, p.rows[i] + 1); } } }
  function loadState(st, u) { const dv = new DataView(u.buffer, u.byteOffset), n = dv.getUint32(0, true); st.over = new Map(); st.added = 0; st.top = st.baseRows; loadPatch(st, decPatch(u.subarray(8, 8 + n))); st.cur = dv.getUint32(4, true); st.steps = []; st.histRaw = u.subarray(8 + n); }

  const canLog = () => !!(root.navigator && navigator.storage && navigator.storage.getDirectory);
  // no browser storage in this browser: edits, undo and Save still work, but a crash loses what was not saved (E.unsafe says so)
  async function open(opt) { const E = new Edits(new State(opt.rows)); if (!canLog()) { E.unsafe = true; return E; } return E.keep(opt); }
  // Keep the whole table safe, not only its edits: "blob" is the table as a saved file (a quick Save right after an import, or the file someone opened).
  // Names carry the time, and a log is made only after its table is fully written and flushed. So a table with a log is complete, and the older pair goes last.
  const pairs = async id => { const dir = await navigator.storage.getDirectory(), names = []; for await (const k of dir.keys()) names.push(k); const T = 'f4-table-' + id + '~', L = 'f4-edits-' + id + '~'; return { dir, T, L, tables: names.filter(k => k.startsWith(T)), logs: names.filter(k => k.startsWith(L)).map(k => k.slice(L.length, -4)).sort().reverse() }; };
  const drop = async (p, keep) => { for (const s of p.logs) if (s !== keep) try { await p.dir.removeEntry(p.L + s + '.log'); } catch (_) {} for (const k of p.tables) if (k !== p.T + keep) try { await p.dir.removeEntry(k); } catch (_) {} };   // logs first: a log never outlives its table by name
  async function keepTable(opt) {                // { id, blob, rows, edits } -> Edits with its log running
    const E = opt.edits || new Edits(new State(opt.rows)); if (!canLog()) { E.unsafe = true; return E; }
    const p = await pairs(opt.id), last = p.logs[0] || '', s = Math.max(Date.now(), last ? parseInt(last, 36) + 1 : 0).toString(36).padStart(10, '0');
    E.spawn(opt.script); E.tableMs = (await E.ask({ t: 'table', name: p.T + s, blob: opt.blob })).ms;
    await E.keep({ id: opt.id + '~' + s, baseId: String(opt.blob.size), script: opt.script }); await drop(p, s); return E;
  }
  async function recover(opt) {                  // { id, rows, f4 } -> { edits, file } or null when there is nothing to bring back
    if (!canLog()) return null; const p = await pairs(opt.id);
    for (const s of p.logs) {
      let file; try { file = await (await p.dir.getFileHandle(p.T + s)).getFile(); } catch (_) { continue; }
      const lf = await (await p.dir.getFileHandle(p.L + s + '.log')).getFile(), u = new Uint8Array(await lf.slice(0, HDR).arrayBuffer());
      if (u.length < HDR || new DataView(u.buffer).getUint32(60, true) !== crc(u.subarray(0, 60)) || TD.decode(u.subarray(12, 56)).replace(/\0+$/, '') !== String(file.size)) continue;
      const E = new Edits(new State(opt.rows)); await E.keep({ id: opt.id + '~' + s, baseId: String(file.size), script: opt.script });
      if (!E.found && opt.f4) { const F = await fromFile(opt.f4, file); if (F.st.count || F.st.histRaw) { E.st = F.st; await E.log(1, packState(E.st)); } }   // stopped before the opened file's own edits reached the log: they are still in the file
      await drop(p, s); return { edits: E, file };
    }
    return null;
  }
  const ask1 = (w, m) => root.F4.call(w, m);                      // waits its turn behind a step or a Save
  async function section(f4, file, base, r) { const z = new Uint8Array(await file.slice(base + r[0], base + r[0] + r[1]).arrayBuffer()); if (z.length !== r[1] || r.length > 3 && crc(z) !== r[3]) throw new Error('DAMAGED_FILE'); return (await ask1(f4.ws[0], { t: 'unz', u8: z, raw: r[2] })).u8; }
  async function fromFile(f4, file, opt) {
    const { h, base } = opt && opt.header || await f4.readHeader(file); const E = new Edits(new State(h.rows)); if (!h.ed) return E;
    if (h.ed.patch) loadPatch(E.st, decPatch(await section(f4, file, base, h.ed.patch)));
    if (h.ed.hist) { E.st.histRaw = await section(f4, file, base, h.ed.hist); E.st.cur = h.ed.cur; }
    return E;
  }

  async function assemble(f4, h, parts) {        // header in front, then the pieces of the body
    delete h.crc; const h0 = JSON.stringify(h).slice(0, -1), hj = TE.encode(h0 + ',"crc":' + crc(TE.encode(h0)) + '}'), hz = (await ask1(f4.ws[0], { t: 'z', id: -1, u8: hj, lv: 12 })).z, head = new Uint8Array(12), dv = new DataView(head.buffer);
    head.set([70, 52, 68, 49]); dv.setUint32(4, hz.length, true); dv.setUint32(8, hj.length, true); return new Blob([head, hz, ...parts], { type: 'application/octet-stream' });
  }
  const zip = async (f4, u, lv) => (await ask1(f4.ws[0], { t: 'z', id: -1, u8: u, lv })).z;
  // Save of a table that is already a format 4 file plus edits. The table's own bytes are not touched: only the header and two small sections are new.
  // Owner's choice, Dec 23: every download of an edited table asks. True when the person must be asked first
  const asks = E => !!(E.st.count || E.st.histRaw && E.st.histRaw.length || E.st.steps.length);
  async function save(f4, file, E, opt) {
    opt = opt || {}; const clean = opt.history === 'leave out';
    if (asks(E) && !clean && opt.history !== 'keep') throw new Error('ASK_HISTORY: ask the person whether this download keeps its undo history (history: "keep" or "leave out")');
    const now = clean ? new State(E.st.baseRows) : E.st; if (clean) loadPatch(now, decPatch(encPatch(E.st).u));   // a clean copy takes a while and the person may go on editing: it holds the edits as they are at this moment
    const LV = opt.level || 3; let hd = opt.header || await f4.readHeader(file); const lost = Object.keys(hd.h.more || {}).filter(k => k !== 'at' && k !== 'ans'); if (clean && (hd.h.need || []).includes('ro')) { file = await f4.plain(file); hd = await f4.readHeader(file); }   // rows go back to their own order before cells are changed for good
    let { h: h0, base } = hd, h = JSON.parse(JSON.stringify(h0));
    let end = h.ed ? h.ed.end : h.more ? h.more.at : file.size - base, parts = [file.slice(base, base + end)], keepCell = null; delete h.ed; h.need = (h.need || []).filter(k => k !== 'ed'); if (!h.need.length) delete h.need; delete h.more;   // optional parts (always last in the file) may not fit the changed table
    if (clean && h.cols.some(c => c.rc)) {                                                  // an edited recipe, or a recipe that reads an edited column, is worked out in full first
      const gone = now.over.get(ROW), del = gone && [...gone].some(([r, v]) => v === 0 && r < h.rows), hit = c => { const o = now.over.get(c); return !!o && [...o.keys()].some(r => r < h.rows); };
      const cs = h.cols.map((c, i) => c.rc && (del || hit(i) || c.rc.a.some(x => { const k = Array.isArray(x) ? x[0] : x; return typeof k === 'number' && hit(k); })) ? i : -1).filter(i => i >= 0);
      if (cs.length) { const d = await f4.dropRecipes(file, h, base, cs, end); h = d.h; file = new Blob(d.parts); base = 0; end = d.end; parts = d.parts; } }
    if (clean) { const r = await fold(f4, file, base, h, now, end, LV); parts = r.parts; end = r.end; keepCell = r.left; }
    const p = encPatch(now, keepCell), hist = clean ? new Uint8Array(0) : encHist(E.st);
    if (p.cells || hist.length) {
      h.ed = { v: 1, end, n: p.cells, cur: now.cur }; let at = end;
      if (clean) delete h.ed.cur;
      if (p.cells) { const z = await zip(f4, p.u, LV); h.ed.patch = [at, z.length, p.u.length, crc(z)]; parts.push(z); at += z.length; h.need = [...(h.need || []), 'ed']; }   // a reader that does not know "ed" must refuse the file, not show old values
      if (hist.length) { const z = await zip(f4, hist, LV); h.ed.hist = [at, z.length, hist.length, crc(z)]; parts.push(z); }
    }
    const out = await assemble(f4, h, parts); out.dropped = lost; return out;   // extra parts this copy leaves out, such as map shapes, by name: the page tells the person
  }
  // clean copy: changed columns are patched in the helpers, frame by frame; everything else is copied as it is
  async function fold(f4, file, base, h, st, end, LV) {
    const gone = st.over.get(ROW), jobs = [], left = new Set(), key = (c, r) => c * 4294967296 + r;
    for (let c = 0; c < h.cols.length; c++) {
      const m = new Map(); const o = st.over.get(c); if (o) for (const [r, v] of o) if (r < h.rows) m.set(r, v);
      if (gone) for (const [r, v] of gone) if (v === 0 && r < h.rows) m.set(r, null);       // a deleted row leaves nothing behind
      if (!m.size) continue; const rows = Uint32Array.from(m.keys()).sort(); jobs.push({ c, rows, vals: Array.from(rows, r => m.get(r)), sz: h.cols[c].f.reduce((a, f) => a + (f[0] === 'g' ? f[3] : f[2]), 0) });
    }
    jobs.sort((a, b) => b.sz - a.sz); const out = []; let nx = 0;
    await Promise.all(f4.ws.map(async w => { while (nx < jobs.length) { const j = jobs[nx++]; out.push(await ask1(w, { t: 'fold', blob: file, h, base, LV, c: j.c, rows: j.rows, vals: j.vals })); } }));
    const G = new Map();
    for (const r of out) for (const f of r.frames) if (f.g !== undefined) { if (!G.has(f.g)) G.set(f.g, []); G.get(f.g).push(f); }
    const gl = [...G], gout = new Map(); let gx = 0;
    await Promise.all(f4.ws.map(async w => { while (gx < gl.length) { const [g, fs] = gl[gx++]; gout.set(g, await ask1(w, { t: 'foldg', blob: file, base, ref: h.groups[g], LV, parts: fs.map(f => ({ at: f.at, len: f.len, u: f.u })) })); } }));
    const parts = [], move = []; let at = 0, run = null;
    const old = (o, n) => { if (run && run[1] === o) run[1] += n; else { run = [o, o + n]; parts.push(run); } const a = at; at += n; return a; };
    const fresh = z => { run = null; parts.push(z); const a = at; at += z.length; return a; };
    const by = new Map(out.map(r => [r.c, r]));
    h.groups = (h.groups || []).map((g, i) => { const n = gout.get(i); return n ? [fresh(n.z), n.z.length, n.raw, n.crc] : [old(g[0], g[1]), ...g.slice(1)]; });
    h.cols.forEach((col, c) => {
      const r = by.get(c); const nf = new Map(r ? r.frames.map(f => [f.fi, f]) : []); if (r) { Object.assign(col, r.meta); for (const x of r.left) left.add(key(c, x)); }
      for (const k of ['nz', 'tx', 'list', 'words']) if (col[k]) { const z = r && r[k]; if (z === 0) delete col[k]; else if (col[k][0] === 'g') { const [, g, a0, n0] = col[k], x = gout.get(g); let a = a0; if (x) for (const y of x.shift) if (y[0] < a0) a += y[1]; col[k] = ['g', g, a, z ? z.len : n0]; } else col[k] = z ? [fresh(z.z), z.z.length, z.raw, z.crc] : [old(col[k][0], col[k][1]), ...col[k].slice(1)]; }
      col.f = col.f.map((f, fi) => { if (f[0] === 'g') { const n = gout.get(f[1]); if (!n) return f; let a = f[2]; for (const s of n.shift) if (s[0] < f[2]) a += s[1]; const me = nf.get(fi); return ['g', f[1], a, me ? me.u.length : f[3]]; } const n = nf.get(fi); return n ? [fresh(n.z), n.z.length, n.raw, n.crc] : [old(f[0], f[1]), ...f.slice(1)]; });
    });
    return { parts: parts.map(p => Array.isArray(p) ? file.slice(base + p[0], base + p[1]) : p), end: at, left: (c, r, v) => r >= h.rows ? !(gone && gone.get(r) === 0) : c === ROW || !(gone && gone.get(r) === 0) && left.has(key(c, r)) };
  }

  const api = { open, keepTable, recover, canLog, fromFile, save, asks, State, encPatch, decPatch, encHist, packState, loadState, crc, ROW, version: 'format 4 edits 2026.12.23' };
  if (typeof document === 'undefined' && typeof importScripts === 'function' && self.name === 'f4-edits') keeper(); else root.F4Edits = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof self !== 'undefined' ? self : this);
