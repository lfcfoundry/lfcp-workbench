// LFCP format 4: keep an import safe in browser storage, page side. Copyright (c) 2026 LFC Foundry. MIT License. Load after f4.js.
//   const s = F4Safe.start('my-table', { budgetMB: 256 });  const T = await f4.importCsv(file, s);     // big file: every piece is kept as it is read
//   const T = await f4.importCsv(file); const s = await F4Safe.keep(f4, T, 'my-table');               // small file: kept right after the import, one piece at a time
//   s.lost says why the table is not safe (storage full); the import itself goes on in memory.
//   const L = await F4Safe.find('my-table');  -> [{ key, done, pieces, of, size, name }]   newest first, after a crash
//   const T = await F4Safe.load(f4, L[0].key, file);        // file only needed when the import had not finished; then only the missing pieces are read
(function (root) {
  'use strict';
  const call = F4.call, PRE = 'f4-imp-';
  const can = () => !!(root.navigator && navigator.storage && navigator.storage.getDirectory);
  const names = async () => { const d = await navigator.storage.getDirectory(), o = []; for await (const k of d.keys()) if (k.startsWith(PRE)) o.push(k); return [d, o]; };
  const stamp = () => Date.now().toString(36).padStart(10, '0');
  class Safe {
    constructor(key, opt) { this.key = key; this.opt = opt || {}; this.lost = null; this.have = null; }
    note(rs) { for (const r of rs) if (r && r.lost) this.lost = r.lost; }
    async begin(f4, x) { const H = f4.ws.length, meta = { g: x.g, P: x.P, sz: x.sz, size: x.size, par: x.par, seq: x.seq, H, name: this.opt.name || '' }; this.note(await Promise.all(f4.ws.map((w, hid) => call(w, { t: 'jstart', key: this.key, hid, ty: x.ty, inplace: x.inplace, meta, every: this.opt.everyMs === undefined ? 1000 : this.opt.everyMs, budget: Math.ceil((this.opt.budgetMB || 256) / H), cap: this.opt.capMB ? this.opt.capMB / H : 0 })))); }
    async parsed(f4, pcs) { const a = await Promise.all(f4.ws.map(w => call(w, { t: 'jdone', close: 1 }))); this.note(a); this.tm = a.map(x => x.tm); this.done = this.end(f4, pcs.reduce((s, p) => s + p.rows, 0)); }
    // the last second of pieces and the "finished" note follow in the first pause after the import; the table can be used meanwhile. await s.done to know that it is safe
    async end(f4, rows) { if (this.lost || this.have && this.have.done) return this; await quiet(f4, this.opt.idleMs); this.note(await Promise.all(f4.ws.map(w => call(w, { t: 'jdone', sync: 1 })))); if (!this.lost) this.note([await call(f4.ws[0], { t: 'jdone', j: { rows } })]); if (!this.lost) await tidy(this.key); return this; }
    async oldMaps(f4, maps) { let k = 0; await Promise.all(f4.ws.map((w, h) => { const n = this.have.per[h]; const m = maps.slice(k, k + n); k += n; return call(w, { t: 'jmaps', maps: m }); })); }
  }
  const start = (id, opt) => new Safe(id + '~' + stamp(), opt);
  // one call for every size: a table that fits in memory is copied in the background after the import (costs the import nothing);
  // a bigger one goes to browser storage piece by piece anyway, so there each piece is kept as it is read and a crash halfway keeps the pieces
  async function importCsv(f4, file, id, opt) {
    const big = file.size > (opt && opt.bigMB || 3072) * 1048576; if (big && can()) { const s = start(id, opt), T = await f4.importCsv(file, s); T.safe = s; return T; }
    const T = await f4.importCsv(file); const key = id + '~' + stamp(); T.safe = { lost: null, key }; T.safe.done = keep(f4, T, id, Object.assign({}, opt, { key })).then(s => Object.assign(T.safe, s)); return T;
  }
  const table = (key) => key.slice(0, key.lastIndexOf('~') + 1);
  // the older copies of the same table go once a newer one is complete; index files first, so a half-removed copy never looks whole
  async function tidy(key) { const [d, o] = await names(), old = o.filter(k => k.startsWith(PRE + table(key)) && !k.startsWith(PRE + key + '-')); for (const x of ['.index', '.pages']) for (const k of old) if (k.endsWith(x)) try { await d.removeEntry(k); } catch (_) {} }
  // the copy only moves while the table has been left alone for a moment; any step, Save or edit helper call goes first
  async function quiet(f4, ms) { if (ms === undefined) ms = 150; for (;;) { const d = Math.max(...f4.ws.map(w => w.f4use || 0)) + ms - performance.now(); if (d <= 0) return; await new Promise(f => setTimeout(f, d)); } }
  async function keep(f4, T, id, opt) {
    const s = new Safe(opt && opt.key || id + '~' + stamp(), opt); if (!can()) { s.lost = 'NO_STORAGE'; return s; }
    const gone = () => { if (T.gen !== f4.gen) s.lost = 'TABLE_REPLACED'; return s.lost; };   // another table was opened: the helpers no longer hold this one
    const H = f4.ws.length, idle = s.opt.idleMs, w0 = new Worker(s.opt.script || 'f4-safe-writer.js'), wait = new Map(); let n = 0;
    const W = (m, tr) => new Promise((res, rej) => { m.n = ++n; wait.set(m.n, [res, rej]); w0.postMessage(m, tr || []); });
    w0.onmessage = e => { const p = wait.get(e.data.n); wait.delete(e.data.n); if (e.data.lost) s.lost = e.data.lost; p[0](e.data); }; w0.onerror = e => { s.lost = 'WRITER ' + (e.message || ''); for (const p of wait.values()) p[0]({ lost: s.lost }); wait.clear(); };
    try {
      await quiet(f4, idle); await W({ t: 'open', key: s.key, H, cap: s.opt.capMB ? s.opt.capMB * 1048576 / H : 0, meta: { g: { ty: T.ty, names: T.names }, P: T.pieces, H, name: s.opt.name || '' } });
      if (!gone()) { const r = await Promise.all(f4.ws.map(w => call(w, { t: 'jnew' })));
        await Promise.all(f4.ws.map(async (w, h) => { for (const idx of r[h].idx) for (let o = 0; o !== false && !s.lost;) { await quiet(f4, idle); if (gone()) break; const x = await call(w, { t: 'jput', idx, o }); if (gone()) break; await W({ t: 'put', h, u: x.u, rec: x.rec }, [x.u.buffer]); o = x.more; } })); }
      const e = await W(s.lost ? { t: 'close' } : { t: 'end', j: { rows: T.rows, T: { raw: Object.entries(T.raw || {}).map(([c, m]) => [c, [...m].map(([k, b]) => [k, [...b]])]), nz: Object.entries(T.nz || {}).map(([c, a]) => [c, [...a]]), tx: Object.entries(T.tx || {}).map(([c, x]) => [c, [...x.r], x.t]), fmt: T.fmt, ty: T.ty, pty: T.pty, glob: T.glob, names: T.names, rows: T.rows, pieces: T.pieces, pr: T.pr, widened: T.widened } } }); s.bytes = e.bytes;
    } finally { w0.terminate(); }
    if (!s.lost) await tidy(s.key); else await remove(f4, s.key, s.lost === 'TABLE_REPLACED'); return s;
  }
  async function remove(f4, key, only) { if (!only) await Promise.all(f4.ws.map(w => call(w, { t: 'jclose' }))); const [d, o] = await names(); for (const x of ['.index', '.pages']) for (const k of o) if (k.startsWith(PRE + key + '-') && k.endsWith(x)) try { await d.removeEntry(k); } catch (_) {} }
  async function find(f4, id) {
    if (!can()) return []; const [, o] = await names(), keys = [...new Set(o.filter(k => k.startsWith(PRE + id + '~') && k.endsWith('.index')).map(k => k.slice(PRE.length, k.lastIndexOf('-'))))].sort().reverse(), out = [];
    for (const key of keys) { const n = o.filter(k => k.startsWith(PRE + key + '-') && k.endsWith('.index')).length, r = []; try { for (let h = 0; h < n; h++) r.push(await call(f4.ws[h % f4.ws.length], { t: 'jload', key, hid: h, peek: 1 })); } catch (e) { continue; } const m = r[0] && r[0].meta; if (!m || n < m.H || r.some(x => !x.meta) || !r[0].done && !m.sz) continue; /* a background copy only counts once it is finished */ out.push({ key, done: !!r[0].done, pieces: r.reduce((a, x) => a + x.pieces, 0), of: m.P, size: m.size, name: m.name, H: m.H }); }
    return out;
  }
  async function load(f4, key, file, opt) {
    const H = f4.ws.length, r = await f4.replace(() => { f4.touched = true; return Promise.all(f4.ws.map((w, hid) => call(w, { t: 'jload', key, hid, every: opt && opt.everyMs }))); }), m = r[0].meta, done = r[0].done; if (m.H !== H) throw new Error('needs ' + m.H + ' helpers');
    if (done && done.T) { const T = done.T, NC = T.ty.length; T.raw = Object.fromEntries(T.raw.map(([c, m]) => [c, new Map(m.map(([k, b]) => [k, Uint8Array.from(b)]))])); T.tx = Object.fromEntries((T.tx || []).map(([c, r, t]) => [c, { r: Uint32Array.from(r), t }])); T.nz = Object.fromEntries(T.nz.map(([c, a]) => [c, Uint32Array.from(a)])); return Object.assign(T, { gen: f4.gen, ms: 0, listMs: 0, modes: new Array(NC).fill(null), listed: new Array(NC).fill(false), lists: {} }); }
    if (!done) { if (!file) throw new Error('PICK_FILE'); if (file.size !== m.size) throw new Error('OTHER_FILE'); }
    const pcs = new Array(m.P); r.forEach((x, h) => { for (const [i, v] of x.pieces) { v.h = h; pcs[i] = v; } });
    const s = new Safe(key, opt); s.have = { g: m.g, P: m.P, sz: m.sz, size: m.size, par: m.par, seq: m.seq, pcs, done, per: r.map(x => x.olds.length), olds: r.flatMap(x => x.olds) };
    const T = await f4.importCsv(done ? null : file, s); T.safe = s; return T;
  }
  root.F4Safe = { importCsv, start, keep, find, load, remove, can };
})(typeof self !== 'undefined' ? self : this);
