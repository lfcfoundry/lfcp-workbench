/* Workbench format 3 helper (LFCP format 3, lfc-pack 2.0). Started only when a format 3 file is opened or a Save is written, so the app's start-up and browsing engine (format 1) are unchanged. */
'use strict';
importScripts('../vendor/lfcp/2.0.0/lfc-pack.js'); //@@IMPORT_LFC3@@
delete Object.prototype.__proto__;   // "__proto__" is an ordinary column name here
let ready = null; const init = () => ready || (ready = LfcPack.init());
const enc = new TextEncoder();
const OLD2 = 'This file is in the old LFCP format 2, which this Workbench no longer opens; open it with lfc-pack 1.8.9, save it again, and open the new file here.'
function isLfcp(b) { return b.length >= 4 && b[0] === 0x4c && b[1] === 0x46 && b[2] === 0x43 && b[3] === 0x50; }   // "LFCP": format 2 and 3 tables start with it; format 1 files start with their header length
// A format 3 table (or the first table of a file holding several) as CSV text in 4 MiB parts; the normal CSV import then types the columns again.
function csvOf(cols, names) {
  const n = names.length ? cols[names[0]].length : 0, parts = []; let s = names.map(q).join(',') + '\n';
  const isNum = names.map((k) => ArrayBuffer.isView(cols[k]));
  for (let r = 0; r < n; r++) {
    let line = '';
    for (let c = 0; c < names.length; c++) {
      const v = cols[names[c]][r]; if (c) line += ',';
      if (isNum[c]) { if (v === v) line += String(v); } else if (v != null) line += q(String(v));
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
  if (h.rows > 0 || !(h.parts || []).length) return { cols: await T.readAll(b), note: '' };
  const F = T.openFile(b), names = F.tables(); if (!names.length) throw new Error('This LFCP file holds no table.');
  return { cols: await T.readAll(F.table(names[0])), note: 'Read table "' + names[0] + '"' + (names.length > 1 ? ' (the file holds ' + names.length + ' tables).' : '.') };
}
// A number column the Workbench keeps as text (free-form decimals, read back exactly): numbers for the format 3 file when every value reads back as the same text; otherwise it stays text, so no digit is lost (whole numbers past 2^53, 1.50, 1e5).
// Plain decimals of up to 15 digits ("5.00", "-0.5") also become numbers: every such value is the double nearest to its text, so only trailing zeros of the spelling are not kept (older Workbench builds stored decimal columns as text).
const PLAIN = /^-?\d+(\.\d+)?$/;
function numsOf(a) { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null || x === '') { o[i] = NaN; continue; } if (typeof x === 'number') { o[i] = x; continue; } const v = Number(x); if (String(v) !== x && !(PLAIN.test(x) && x.replace(/[-.]/g, '').replace(/^0+(?=\d)/, '').length <= 15)) return a; o[i] = v; } return o; }
// lfc-pack picks a plain list's kind from its first value: a list mixing numbers, text and true/false (JSON imports) is written as text, or values would be lost or changed.
function oneKind(a) { let t = ''; for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null) continue; const k = typeof x; if (!t) t = k; else if (k !== t) return a.map((y) => (y == null ? y : String(y))); } return a; }
let warmed = null;
self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    await init();
    if (m.type === 'warm') { warmed = warmed || Promise.resolve(!/Firefox\//.test(navigator.userAgent) && LfcPack.tables.warm && LfcPack.tables.warm()).catch(() => {}); await warmed; self.postMessage({ id: m.id, ok: true }); return; }
    if (m.type === 'open') {   // a format 3 file -> CSV parts for the import
      const t0 = performance.now(), b = new Uint8Array(await m.file.arrayBuffer());
      if (!isLfcp(b)) throw new Error('This is not an LFCP table file.');
      const { cols, note } = await readTable(b), names = Object.keys(cols), x = csvOf(cols, names);
      self.postMessage({ id: m.id, ok: true, parts: x.parts, rows: x.rows, columns: names.length, note, ms: Math.round(performance.now() - t0) }, x.parts.map((p) => p.buffer));
    } else if (m.type === 'save') {   // the Workbench's own Save (format 1 bytes, as kept in this browser) -> a format 3 file for the download
      const t0 = performance.now(), b = new Uint8Array(await m.blob.arrayBuffer());
      const cols = await LfcPack.unpackColumnsParallel(b, { nulls: 'NaN' }), out = Object.create(null), t1 = performance.now();
      const num = new Set((m.cols || []).filter((c) => c.type === 'number' || c.type === 'integer').map((c) => c.name));
      const dec = new Map((m.cols || []).filter((c) => c.decimals > 0).map((c) => [c.name, Math.pow(10, c.decimals)]));
      const order = m.cols && m.cols.length ? m.cols.map((c) => c.name).filter((k) => Object.hasOwn(cols, k)) : Object.keys(cols);
      for (const k of order) {   // a decimal column is kept by the Workbench as whole numbers scaled by 10^decimals: divided back here (n / 10^d gives the same number as reading the decimal text), so every reader sees 1.25, not 125
        let v = cols[k]; const sc = dec.get(k);
        if (ArrayBuffer.isView(v) && !(v instanceof Float64Array)) v = Float64Array.from(v);
        if (sc && v instanceof Float64Array) { const o = new Float64Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] / sc; v = o; }
        else if (Array.isArray(v) && num.has(k)) v = numsOf(v);
        if (Array.isArray(v)) v = oneKind(v);
        out[k] = v;
      }
      // Firefox: pack on this thread. Background workers started from this worker can freeze there, and then the Save never ends (Dec 23, 2026: phone user agent, 1.5 million rows, 3 of 6). Same bytes.
      const pk = /Firefox\//.test(navigator.userAgent) ? LfcPack.tables.pack : LfcPack.tables.packParallel;
      const f = await pk(out, Object.assign({ app: m.app || null }, m.opts || {}));
      const t2 = performance.now(); self.postMessage({ id: m.id, ok: true, bytes: f, ms: Math.round(t2 - t0), split: { read1: Math.round(t1 - t0), pack3: Math.round(t2 - t1) } }, [f.buffer]);
    }
  } catch (err) { self.postMessage({ id: m.id, ok: false, message: String(err && err.message || err) }); }
};
