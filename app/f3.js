/* Workbench format 3 helper (LFCP format 3, lfc-pack 2.0). Started only when a format 3 file is opened or a Save is written, so the app's start-up and browsing engine (format 1) are unchanged. */
'use strict';
delete Object.prototype.__proto__;   /* a column may be named __proto__: with this switch gone, { } keeps it as an ordinary name (a kept table with such a column opened again with empty cells) */
importScripts('../vendor/lfcp/2.0.0/lfc-pack.js'); //@@IMPORT_LFC3@@
/* Chromium (Chrome, Edge) lets one tab hold about 124 WebAssembly memories, and every helper takes 7 to 10 of them. When none was left, lfc-pack's reading helpers failed to start and never answered, so a whole-table Save of
   the taxi file never ended (Dec 23). There: at most 3 packing helpers, and format 1 bytes are read on this thread; rb/worker.js keeps room for these (F3MEM). */
let WKFIRST = /AppleWebKit\//.test((self.navigator || {}).userAgent || '') && !/Chrome\/|Chromium\//.test(self.navigator.userAgent);   /* WebKit: the first Save, if small, is read on this thread: starting the reading helpers cost more than they saved */
const V8F3 = /Chrome\/|Chromium\//.test((self.navigator || {}).userAgent || ''), F3W = Math.max(1, Math.min(3, ((self.navigator || {}).hardwareConcurrency || 4) - 1));
let ready = null; const init = () => ready || (ready = LfcPack.init());
const enc = new TextEncoder();
const OLD2 = 'This file is in the old LFCP format 2, which this Workbench no longer opens; open it with lfc-pack 1.8.9, save it again, and open the new file here.'
function isLfcp(b) { return b.length >= 4 && b[0] === 0x4c && b[1] === 0x46 && b[2] === 0x43 && b[3] === 0x50; }   // "LFCP": format 2 and 3 tables start with it; format 1 files start with their header length
// A format 3 table (or the first table of a file holding several) as CSV text in 4 MiB parts; the normal CSV import then types the columns again.
// Decimals to show: a number column whose cells all had the same count of decimals (16.60, 5.00) carries that count in the file (app.columns: fmt or decimals), and is written back with it. Only when the text still reads back as the same number.
function showOf(app) { const o = {}; for (const c of app && Array.isArray(app.columns) ? app.columns : []) { const d = c && (c.fmt || c.decimals) | 0; if (d > 0 && d <= 15 && c.type === 'number') o[c.name] = d; } return o; }
const FRAC = {};   // '.00' to '.99' and so on, for up to 3 decimals
function fixedText(v, d) {
  if (d <= 3) { const P = d === 1 ? 10 : d === 2 ? 100 : 1000, a = v < 0 ? -v : v, k = Math.round(a * P); if (k < 1e15 && k / P === a) { const F = FRAC[d] || (FRAC[d] = Array.from({ length: P }, (_, i) => '.' + String(i).padStart(d, '0'))), f = k % P; return (v < 0 ? '-' : '') + (k - f) / P + F[f]; } }
  const t = v.toFixed(d); return Number(t) === v ? t : String(v);
}
function csvOf(cols, names, show) {
  const n = names.length ? cols[names[0]].length : 0, parts = []; let s = names.map(q).join(',') + '\n';
  const isNum = names.map((k) => ArrayBuffer.isView(cols[k])), dig = names.map((k) => show && Object.prototype.hasOwnProperty.call(show, k) ? show[k] : 0);
  for (let r = 0; r < n; r++) {
    let line = '';
    for (let c = 0; c < names.length; c++) {
      const v = cols[names[c]][r]; if (c) line += ',';
      if (isNum[c]) { if (v === v) line += dig[c] ? fixedText(v, dig[c]) : String(v); } else if (v != null) line += q(String(v));
    }
    s += line + '\n'; if (s.length >= 4194304) { parts.push(enc.encode(s)); s = ''; }
  }
  if (s) parts.push(enc.encode(s)); return { parts, rows: n };
}
function q(v) { return /[",\r\n]/.test(v) || v !== v.trim() || v === '' ? '"' + v.replace(/"/g, '""') + '"' : v; }
async function readTable(b) {
  const T = LfcPack.tables;
  if (T.isStream(b)) return { cols: T.readStream(b), note: '' };
  let h; try { h = T.open(b); } catch (e) { if (/format 2/.test(e.message)) throw new Error(OLD2); throw e; }   // lfc-pack 2.0 refuses format 2 itself; show the Workbench's plain sentence
  if (h.major != null && h.major < 3) throw new Error(OLD2);
  if (h.rows > 0 || !(h.parts || []).length) return { cols: await T.readAll(b), note: '', show: showOf(T.head(b).app) };
  const F = T.openFile(b), names = F.tables(); if (!names.length) throw new Error('This LFCP file holds no table.');
  return { cols: await T.readAll(F.table(names[0])), note: 'Read table "' + names[0] + '"' + (names.length > 1 ? ' (the file holds ' + names.length + ' tables).' : '.') };
}
// A number column the Workbench keeps as text (free-form decimals, read back exactly): numbers for the format 3 file when every value reads back as the same text; otherwise it stays text, so no digit is lost (whole numbers past 2^53, 1.50, 1e5).
// Plain decimals of up to 15 digits ("5.00", "-0.5") also become numbers: every such value is the double nearest to its text, so only trailing zeros of the spelling are not kept (older Workbench builds stored decimal columns as text).
const PLAIN = /^-?\d+(\.\d+)?$/;
function numsOf(a) { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null || x === '') { o[i] = NaN; continue; } if (typeof x === 'number') { o[i] = x; continue; } const v = Number(x); if (String(v) !== x && !(PLAIN.test(x) && x.replace(/[-.]/g, '').replace(/^0+(?=\d)/, '').length <= 15)) return a; o[i] = v; } return o; }
// The same count of decimals in every filled cell of a text-kept number column (0 = they differ, or none).
function sameDecimals(a) { let d = -1; for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null || x === '') continue; if (typeof x !== 'string') return 0; const p = x.indexOf('.'), k = p < 0 ? 0 : x.length - p - 1; if (d < 0) d = k; else if (d !== k) return 0; if (!k) return 0; } return d < 0 ? 0 : d; }
/* Columns named constructor, toString, __proto__ and so on: lfc-pack 2.0.0's column reader leaves them out (reported Dec 23), its row reader keeps them. So such a table is read as rows. */
function byRows(b, meta) { const rows = LfcPack.unpackRows(b), o = Object.create(null); for (const c of meta) { const k = c.name, a = rows.map((r) => (Object.prototype.hasOwnProperty.call(r, k) && r[k] != null ? r[k] : null)); o[k] = a.every((x) => x === null || typeof x === 'number') && a.some((x) => x !== null) ? Float64Array.from(a, (x) => (x === null ? NaN : x)) : a; } return o; }
/* lfc-pack 2.0.0 to 2.0.3 takes a plain list's kind from its first value: in a list that mixes numbers, words and true/false (JSON files), words after a first number were lost (found Dec 24). Such a list is handed over as text. */
function oneKind(a) { let t = ''; for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null) continue; const k = typeof x; if (!t) t = k; else if (k !== t) return a.map((v) => (v == null ? null : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v))); } return a; }
let warmed = null, busy = 0;
/* Chromium: the practice run waits while the page answers a step (hold / go from app/app.js). lfc-pack hands its practice jobs (low) to its helpers one column at a time; the ones not yet handed over are kept here.
   A real Save answers them with nothing, as lfc-pack does with its own queued practice jobs. Without this a summary tapped 1 s after opening took 0.1 s longer. */
let held = false, HELD = [], goOn = [];
if (V8F3) { const W0 = self.Worker; self.Worker = class extends W0 { postMessage(m, t) { if (held && m && m.low) HELD.push([this, m, t]); else super.postMessage(m, t); } }; }
function hold(on) { held = on; if (on) return; const h = HELD, g = goOn; HELD = []; goOn = []; for (const [w, m, t] of h) w.postMessage(m, t); for (const f of g) f(); }
function dropHeld() { held = false; const h = HELD, g = goOn; HELD = []; goOn = []; for (const [w, m] of h) if (w.onmessage) w.onmessage({ data: { id: m.id, r: null } }); for (const f of g) f(); }
/* Chromium: the practice run (type warm) only wrote; the reading half of a first Save (the kept bytes back to columns) ran in slow first-run code.
   Two made-up blocks are packed as the Workbench packs them and read a few times, one short task each; a real job stops it. #nof3read = off */
async function warmRead() {
  const turn = () => new Promise((r) => setTimeout(() => (held ? goOn.push(r) : r()), 0)), n = 16384, P = { level: 3, blockBytes: 2097152, share: false, numberTrial: false }; let r = 12345; const rnd = () => (r = (Math.imul(r, 1103515245) + 12345) | 0, (r >>> 8) / 16777216);
  const S = LfcPack.packStream(Object.assign({}, P, { meta: {} })), parts = [];
  for (let b = 0; b < 2; b++) {
    const a = new Float64Array(n), i1 = new Float64Array(n), c = new Array(n), d = new Array(n), t = new Array(n), z = new Array(n);
    for (let i = 0; i < n; i++) { const k = (rnd() * 300) | 0; a[i] = Math.round(rnd() * 1e4); i1[i] = i * 3 + (k & 3); c[i] = 'label ' + k; d[i] = 'id-' + ((rnd() * 1e9) | 0); t[i] = '2026-' + (10 + (i >> 12) % 3) + '-' + (10 + (i >> 9) % 18) + ' ' + (10 + (i >> 5) % 14) + ':' + (10 + i % 50) + ':00'; z[i] = k % 7 ? k : null; }
    if (busy) return; parts.push(...S.pushPacked(await LfcPack.packBlock({ a, i1, c, d, t, z }, P))); await turn();
  }
  parts.push(...S.finish()); const f = new Uint8Array(await new Blob(parts).arrayBuffer());
  for (let k = 0; k < 6; k++) { if (busy) return; await turn(); if (busy) return; await LfcPack.unpackColumnsParallel(f, { nulls: 'NaN', workers: -1 }); }
}
self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'hold') { if (!busy) hold(m.on); return; }
  if (m.type === 'save') { busy++; dropHeld(); }
  try {
    await init();
    if (m.type === 'warm') { warmed = warmed || Promise.resolve(LfcPack.tables.warm && LfcPack.tables.warm(V8F3 ? { workers: F3W } : undefined)).then(() => { if (V8F3 && !m.noread && !busy) return warmRead(); }).catch((e) => { if (self.__F3DBG) throw e; }); await warmed; self.postMessage({ id: m.id, ok: true }); return; }
    if (m.type === 'open') {   // a format 3 file -> CSV parts for the import
      const t0 = performance.now(), b = new Uint8Array(await m.file.arrayBuffer());
      if (!isLfcp(b)) throw new Error('This is not an LFCP table file.');
      const { cols, note, show } = await readTable(b), names = Object.keys(cols), x = csvOf(cols, names, show);
      self.postMessage({ id: m.id, ok: true, parts: x.parts, rows: x.rows, columns: names.length, note, ms: Math.round(performance.now() - t0) }, x.parts.map((p) => p.buffer));
    } else if (m.type === 'save') {   // the Workbench's own Save (format 1 bytes, as kept in this browser) -> a format 3 file for the download
      const t0 = performance.now(), b = new Uint8Array(await m.blob.arrayBuffer());
      const solo = V8F3 || m.alone || (WKFIRST && b.length < 6291456); WKFIRST = false;
      const cols = (m.cols || []).some((c) => c.name in Object.prototype) ? byRows(b, m.cols) : await LfcPack.unpackColumnsParallel(b, { nulls: 'NaN', workers: solo ? -1 : undefined }), out = Object.create(null), t1 = performance.now();
      const num = new Set((m.cols || []).filter((c) => c.type === 'number' || c.type === 'integer').map((c) => c.name));
      const dec = new Map((m.cols || []).filter((c) => c.decimals > 0).map((c) => [c.name, Math.pow(10, c.decimals)]));
      const order = m.cols && m.cols.length ? m.cols.map((c) => c.name).filter((k) => Object.prototype.hasOwnProperty.call(cols, k)) : Object.keys(cols);
      for (const k of order) {   // a decimal column is kept by the Workbench as whole numbers scaled by 10^decimals: divided back here (n / 10^d gives the same number as reading the decimal text), so every reader sees 1.25, not 125
        let v = cols[k]; const sc = dec.get(k);
        if (ArrayBuffer.isView(v) && !(v instanceof Float64Array)) v = Float64Array.from(v);
        if (sc && v instanceof Float64Array) { const o = new Float64Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] / sc; v = o; }
        else if (Array.isArray(v) && num.has(k)) { const t = v; v = numsOf(t); const d = v !== t ? sameDecimals(t) : 0, c = d && m.app && (m.app.columns || []).find((x) => x.name === k); if (c && !c.fmt && !c.decimals) c.fmt = d; }
        out[k] = v;
      }
      for (const k in out) if (Array.isArray(out[k])) out[k] = oneKind(out[k]);
      const f = await LfcPack.tables.packParallel(out, Object.assign({ app: m.app || null }, m.opts || {}));
      const t2 = performance.now(); self.postMessage({ id: m.id, ok: true, bytes: f, ms: Math.round(t2 - t0), split: { read1: Math.round(t1 - t0), pack3: Math.round(t2 - t1) } }, [f.buffer]);
    }
  } catch (err) { self.postMessage({ id: m.id, ok: false, message: String(err && err.message || err) }); }
};
