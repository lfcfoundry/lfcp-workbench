/* Workbench format 4 helper (LFCP format 4). Started when a format 4 file is opened or a Save is written; the app's own engine and its kept tables are unchanged. Copyright (c) 2026 LFC Foundry. MIT License.
   Everything heavy runs here and in the format's own helpers, never on the page. */
'use strict';
if (!self.__F4ONE) { self.document = {}; importScripts('../vendor/lfcp4/guess.js', '../vendor/lfcp4/f4.js', '../vendor/lfcp4/f4-squeeze.js', '../vendor/lfcp4/f4-small.js', '../vendor/lfcp4/f4-edits.js', '../vendor/lfcp4/f4-steps.js', '../vendor/lfcp4/f4-cols.js'); }   /* document: these scripts take a worker without one for their own helpers */
const BASE = self.__F4ONE ? '' : new URL('../vendor/lfcp4/', self.location.href).href, enc = new TextEncoder(), V8 = /Chrome\/|Chromium\//.test((self.navigator || {}).userAgent || '');
/* A helper that cannot be read never answers and F4.start would wait for good: 20 s, then a plain sentence */
const within = (p, ms, t) => { let h; return Promise.race([p, new Promise((r, no) => { h = setTimeout(() => no(new Error(t)), ms); })]).finally(() => clearTimeout(h)); };
let f4P = null; const f4 = () => f4P || (f4P = (async () => { const o = Object.assign({ helpers: 4, diskMB: 256, warm: false, base: BASE }, self.__F4ONE ? await self.__F4ONE() : {}), go = () => F4.start(o), msg = 'The format 4 helper did not start.', first = go();
  try { return await within(first, 6000, msg); } catch (e) { first.then((F) => F.terminate(), () => {}); return within(go(), 20000, msg); } })().catch((e) => { f4P = null; throw e; }));   /* usually 0.1 to 0.4 s; a second try after 6 s, since a browser now and then starts a helper that never runs */
const PLAIN = { NEWER_FILE: 'This file was made by a newer version of LFCP format 4, which this Workbench cannot read yet.', DAMAGED_FILE: 'This file is damaged: its checksum does not match. Nothing was opened.', STORAGE_FULL: 'The browser\'s space for this site is full.', EMPTY_FILE: 'This table has no rows.', STEP_MIXED: 'This table has a column with numbers in one part and text in another, which this step cannot read.' };
const plain = (e) => { const t = String(e && e.message || e), k = Object.keys(PLAIN).find((x) => t.includes(x)); return k ? PLAIN[k] : /^[A-Z_]{6,}/.test(t) ? 'The format 4 file could not be read (' + t.slice(0, 80) + ').' : t; };
const q = (v) => (/[",\r\n]/.test(v) || v !== v.trim() ? '"' + v.replace(/"/g, '""') + '"' : v);
/* A quoted empty cell and an empty one are the same to the Workbench; a row that would be one blank line is written as "" so it is not lost */
const line1 = (nc) => nc === 1;

/* The squeeze helpers stay for the next Save. Practice: a made-up table is saved twice, so the first real Save does not run cold code. */
const POOL = []; const practice = async () => { const F = await f4(); if (BUSY) return;
  let s = 'id,amount,kind,when,note\n'; for (let i = 0; i < 40000; i++) s += i + ',' + (i * 7919 % 100000) / 100 + ',kind ' + i % 7 + ',2024-01-' + String(1 + i % 28).padStart(2, '0') + ' 10:' + String(i % 60).padStart(2, '0') + ':00,note ' + i * 31 % 9973 + '\n';
  for (let k = 0; k < 4 && !BUSY; k++) { const T = await F.importCsv(s), b = (await F.save(T, { level: 1 })).blob; if (!BUSY) await F4Small(b, { base: BASE, f4: F, workers: 4, zmodule: await shrinkMod(), now: true, pool: POOL, noRecipes: true, level: 5, bigLevel: 5, probe: 3, quickLook: 3 }).done; }
  if (!BUSY) { F.warming = F.idleWarm(); await F.warming; } };   /* then the format's own practice, in rounds of about 30 ms: a Save or a file ends it at once */
let BUSY = 0, PR = null, CM = null; const colsMod = () => CM || (CM = (self.__F4COLS ? Promise.resolve(self.__F4COLS()) : fetch(BASE + 'f4cols.wasm').then((r) => { if (!r.ok) throw new Error('f4cols.wasm: ' + r.status); return r.arrayBuffer(); })).then((b) => new Uint8Array(b)).catch((e) => { CM = null; throw e; }));
let SM = null; const shrinkMod = () => SM || (SM = (self.__F4SMALL ? self.__F4SMALL().then((x) => x.zmodule) : WebAssembly.compileStreaming(fetch(BASE + 'f4-shrink.wasm'))).catch((e) => { SM = null; throw e; }));   /* compiled once, not at every Save */
/* The helpers that write rows are started with the practice and kept. Firefox now and then starts a helper that never runs and says nothing: one that has not said hello in 2 s is dropped and another is started */
const CSVW = [], KEEPW = new Set(), helloW = () => new Promise((res) => { const w = new Worker(self.__F4ONE ? 'f4csv.js' : new URL('f4csv.js', self.location.href).href); KEEPW.add(w); const end = (x) => { clearTimeout(h); w.onmessage = w.onerror = null; if (!x) { KEEPW.delete(w); w.terminate(); } res(x); }, h = setTimeout(() => end(null), 2000); w.onmessage = () => end(w); w.onerror = () => end(null); });
const csvW = async () => { for (let k = 0; k < 5; k++) { const w = CSVW.pop() || await helloW(); if (w) return w; } throw new Error('The helper that writes rows did not start. Please try again.'); };
async function csvOf(T) {   // the open table as CSV text, 4 MiB parts, every cell as it was typed
  const S = new F4Steps(await f4(), T), nc = T.names.length, N = T.rows, parts = [], one = line1(nc); let s = T.names.map(q).join(',') + '\n';
  const slow = T.names.map((_, c) => { const f = T.fmt && T.fmt[c] || {}; return !!(T.tx && T.tx[c]) || Array.isArray(f.dp) || Array.isArray(f.pad) || Array.isArray(f.fs) || T.pr.some((p, i) => T.pty[i][c] !== T.pty[0][c]); }), fmt = T.names.map((_, c) => T.fmt && T.fmt[c] || {}), dates = T.names.map((_, c) => T.pty[0] && T.pty[0][c] === 1);
  const quoted = new Map(), text = (v) => { let t = quoted.get(v); if (t === undefined) { if (quoted.size > 200000) quoted.clear(); quoted.set(v, (t = q(v))); } return t; };
  const cell = (c, v, r) => { if (v === null || v === undefined || v !== v) return ''; if (typeof v === 'string') return text(v); if (!slow[c] && !dates[c] && !fmt[c].dp && !fmt[c].pad && Number.isInteger(v) && !Object.is(v, -0)) return '' + v; return q(F4.show(T, c, v, r)); };
  const flush = () => { if (s.length >= 4194304) { parts.push(enc.encode(s)); s = ''; } };
  const whole = N * nc <= 4e7 && new Set(T.names).size === nc && T.pty.every((p) => p.every((k, c) => k === T.pty[0][c]));   /* a column that changes its kind partway can only be read by rows */
  if (whole) {   /* columns are read one after the other, then the rows are written by up to 4 helpers of this file's own (app/f4csv.js), each its own range */
    const C = []; for (let c = 0; c < nc; c++) { const x = await S.column(T.names[c], { codes: true }), f = fmt[c]; C.push(x && x.codes ? { k: 'code', a: x.codes, words: x.words } : ArrayBuffer.isView(x) ? { k: slow[c] && !(T.tx && T.tx[c] && !Array.isArray(f.dp) && !Array.isArray(f.pad) && !Array.isArray(f.fs)) ? 'slow' : dates[c] ? 'date' : 'num', a: x, dp: f.dp, pad: f.pad, fs: f.fs, tx: T.tx && T.tx[c] || null } : { k: 'list', a: x }); }
    const H = N < 20000 ? 1 : Math.min(4, (navigator.hardwareConcurrency || 4)), step = Math.ceil(N / H), T1 = { tx: T.tx, fmt: T.fmt, pr: T.pr.map((p) => ({ at: p.at, rows: p.rows })), pty: T.pty };
    const got = await Promise.all(Array.from({ length: H }, (_, h) => new Promise((res, rej) => { const r0 = h * step, n = Math.max(0, Math.min(step, N - r0)); if (!n) return res([]); csvW().then((w) => { const back = (f, v) => { w.onmessage = w.onerror = null; f(v); }; w.onmessage = (e) => { if (e.data.err) { w.terminate(); back(rej, new Error(e.data.err)); } else { CSVW.push(w); back(res, e.data.parts); } }; w.onerror = (e) => { w.terminate(); back(rej, new Error(e.message || 'The helper that writes rows stopped.')); };
      const cols = C.map((x) => Object.assign({}, x, { a: x.a.slice(r0, r0 + n) })); w.postMessage({ n, r0, cols, T: T1, one }, cols.map((x) => x.a.buffer).filter(Boolean)); }).catch(rej); })));
    parts.push(enc.encode(s)); s = ''; for (const g of got) parts.push(...g); }
  else for (let at = 0; at < N; at += 32768) { const n = Math.min(32768, N - at), R = await S.cells(Array.from({ length: n }, (_, i) => at + i)); for (let i = 0; i < n; i++) { const x = R[i]; let l = cell(0, x[0], at + i); for (let c = 1; c < nc; c++) l += ',' + cell(c, x[c], at + i); s += (one && l === '' ? '""' : l) + '\n'; } flush(); }
  if (s) parts.push(enc.encode(s)); return parts; }

/* Undo steps: the page keeps texts; the file keeps numbers where a column shows that number as the same text, else the text itself */
const toCell = (T, c, r, t) => { if (t === '') return null; if (/^-?\d/.test(t)) { let v = Number(t); if (v === v && T.pty[0][c] !== 1 && T.pty[0][c] < 3 && F4.show(T, c, v, r) === t) return v; if (T.pty[0][c] === 1) { v = Date.parse(t.replace(' ', 'T') + (t.length <= 10 ? 'T00:00:00Z' : 'Z')) / 1000; if (v === v && F4.show(T, c, v, r) === t) return v; } } return t; };
const toText = (T, c, r, v) => (v === null || v === undefined || v !== v ? '' : typeof v === 'string' ? v : F4.show(T, c, v, r));

/* Firefox: a helper that is used again can wait for good on a piece of a Blob another worker made (the second Save of a one-column table stood still for 25 s). Read here first and handed on as this worker's own Blob, in parts of 64 MB, it answers */
const own = async (b, part) => { const out = []; for (let a = 0; a < b.size; a += part) out.push(new Blob([await b.slice(a, a + part).arrayBuffer()])); return out.length === 1 ? out[0] : new Blob(out); }, PART = 67108864;
/* One Save or file at a time: they share the format's helpers, and a second one would replace the first one's table */
let LINE = Promise.resolve();
self.onmessage = (e) => { const m = e.data || {}; if (m.type === 'save' || m.type === 'open') { BUSY = 1; LINE = LINE.then(() => take(e)); } else take(e); };
const take = async (e) => { const m = e.data || {};
  if (m.type === 'hold') { if (m.on) BUSY = 1; if (m.on && f4P) f4P.then((F) => F.busyNow()).catch(() => {}); return; }   /* a step is asked for: the practice ends */
  try { const t0 = performance.now(); if (m.type !== 'warm') { BUSY = 1; if (PR) { await PR; PR = null; } }
    if (m.type === 'warm') { await f4(); await shrinkMod(); await colsMod(); for (let i = CSVW.length; i < Math.min(4, navigator.hardwareConcurrency || 4); i++) helloW().then((w) => { if (w) CSVW.push(w); }); if (!m.noread) PR = practice().catch(() => {}); return self.postMessage({ id: m.id, ok: true, ms: Math.round(performance.now() - t0) }); }
    if (m.type === 'save') {   // CSV text of the rows on show -> a format 4 file
      const F = await f4(), t1 = performance.now(), T = m.cols ? await F4Cols(F, m.cols.names, m.cols.blocks, await colsMod()) : await F.importCsv(await own(m.blob, PART)); if (!T) return self.postMessage({ id: m.id, ok: true, blob: null }); const t2 = performance.now(); let b = (await F.save(T, m.quick ? { quick: true } : { level: m.level || 3, ...(m.first || {}) })).blob; const t3 = performance.now(); let note = '';
      if (m.small) { const d = await F4Small(b, { base: BASE, f4: F, workers: 4, zmodule: await shrinkMod(), now: T.rows * T.names.length <= 6e7, pool: POOL, ...(typeof m.small === 'object' ? m.small : {}) }).done; b = d.blob; self.__tm = [d.tm, d.modes, d.ro && d.ro.map((x) => (x === null ? '-' : x)).join(' ')]; if (d.recipeError) note = String(d.recipeError); }
      if (m.hist && m.hist.steps.length) { const E = F4Edits.fromFile ? await F4Edits.fromFile(F, b) : null, st = new F4Edits.State(T.rows);
        for (const s of m.hist.steps) { st.put(s.rows, s.cols, s.olds.map((t, i) => toCell(T, s.cols[i], s.rows[i], t))); st.step(st.make(s.rows, s.cols, s.news.map((t, i) => toCell(T, s.cols[i], s.rows[i], t)), s.time)); } while (st.cur > m.hist.cur) st.undo(); st.over = new Map();   /* the file's own cells already hold the changed values: only the steps go along */
        E.st = st; b = await F4Edits.save(F, b, E, { history: 'keep' }); }
      return self.postMessage({ id: m.id, ok: true, blob: b, rows: T.rows, note, way: m.cols ? 'columns' : 'csv', tm: self.__tm, ms: { start: Math.round(t1 - t0), read: Math.round(t2 - t1), save: Math.round(t3 - t2), rest: Math.round(performance.now() - t3) } }); }
    if (m.type === 'open') {   // a format 4 file -> CSV parts for the normal import, plus its changed cells and undo steps as texts
      const F = await f4(); if (!V8 && m.file.size <= PART) m.file = await own(m.file, PART); const hd = await F.readHeader(m.file), T = await F.load(m.file, { edits: true }), t1 = performance.now(); let hist = null, over = null;
      if (hd.h.ed) { const E = await F4Edits.fromFile(F, m.file, { header: hd }), st = E.st; if (st.over.has(F4Edits.ROW)) throw new Error('This file holds added or deleted rows, which this Workbench cannot show yet. Nothing was opened.'); st.hist(); const L = new F4Edits.State(st.baseRows);
        const steps = st.steps.map((u) => L.step(u)); if (steps.some((s) => s.cols.includes(F4Edits.ROW))) throw new Error('The undo history of this file holds added or deleted rows, which this Workbench cannot show yet. Nothing was opened.');
        over = []; for (const [c, M] of st.over) for (const [r, v] of M) over.push([r, c, toText(T, c, r, v)]);
        const S = new F4Steps(F, T), lost = []; steps.forEach((s) => s.olds.forEach((v, i) => { if (v === undefined) lost.push([s, i]); })); if (lost.length) { const R = await S.cells(lost.map(([s, i]) => s.rows[i])); lost.forEach(([s, i], k) => { s.olds[i] = R[k][s.cols[i]]; }); }
        hist = { cur: st.cur, steps: steps.map((s) => ({ rows: s.rows, cols: s.cols, time: s.time, news: s.news.map((v, i) => toText(T, s.cols[i], s.rows[i], v)), olds: s.olds.map((v, i) => toText(T, s.cols[i], s.rows[i], v)) })) }; }
      const parts = await csvOf(T);
      return self.postMessage({ id: m.id, ok: true, parts, rows: T.rows, columns: T.names.length, extra: Object.keys(hd.h.more || {}).filter((k) => k !== 'at' && k !== 'ans'), over, hist, ms: [Math.round(t1 - t0), Math.round(performance.now() - t1)] }, parts.map((p) => p.buffer)); }
    throw new Error('Unknown request');
  } catch (x) { self.postMessage({ id: m.id, ok: false, message: plain(x) }); } };
