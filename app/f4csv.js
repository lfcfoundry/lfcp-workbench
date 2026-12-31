/* Writes a range of rows of an opened format 4 table as CSV bytes, every cell as it was typed (F4.show is the rule; the common kinds have a quick way here that gives the same text). Started by app/f4.js. Copyright (c) 2026 LFC Foundry. MIT License. */
'use strict';
if (!self.__F4ONE1) importScripts('../vendor/lfcp4/f4.js');
const enc = new TextEncoder(), Q = (v) => (/[",\r\n]/.test(v) || v !== v.trim() ? '"' + v.replace(/"/g, '""') + '"' : v);
self.onmessage = (e) => { const { n, r0, cols, T, one } = e.data; try {
  let U = new Uint8Array(Math.max(65536, n * cols.length * 6)), o = 0, lim = U.length - 64; const parts = [];
  const room = (k) => { if (o + k <= lim) return; if (o) parts.push(U.slice(0, o)); o = 0; if (k + 64 > U.length) { U = new Uint8Array(k + 65536); lim = U.length - 64; } };
  const ascii = (s) => { for (let i = 0; i < s.length; i++) U[o++] = s.charCodeAt(i); };
  const text = (s) => { if (s.length < 24 && /^[\x21\x23-\x2b\x2d-\x7e]*$/.test(s)) return ascii(s); s = Q(s); room(s.length * 3 + 2); o += enc.encodeInto(s, U.subarray(o)).written; };
  const int = (v, w) => { let k = 1, x = v; while (x >= 10) { x = Math.floor(x / 10); k++; } if (k < w) k = w; let p = o + k; o = p; if (v < 2147483648) { v |= 0; while (k--) { const d = (v / 10) | 0; U[--p] = 48 + v - d * 10; v = d; } } else while (k--) { const d = Math.floor(v / 10); U[--p] = 48 + (v - d * 10); v = d; } };   /* at most 16 digits (or the column's own width) */
  const days = new Map(), P10 = [1, 10, 100, 1000, 10000, 100000, 1000000], two = (v) => { U[o++] = 48 + ((v / 10) | 0); U[o++] = 48 + v % 10; };
  const F = cols.map((x, c) => { const a = x.a, show = (v, i) => text(F4.show(T, c, v, r0 + i)); let q = 0; const X = x.tx, own = X ? (v, i) => { while (q < X.r.length && X.r[q] < r0 + i) q++; return q < X.r.length && X.r[q] === r0 + i; } : null;
    let f; if (x.k === 'code') { const w = x.words.map((s) => enc.encode(Q(s))); return (i) => { const k = a[i]; if (k === 4294967295) return; const b = w[k]; room(b.length); if (b.length < 32) for (let j = 0; j < b.length; j++) U[o++] = b[j]; else { U.set(b, o); o += b.length; } }; }
    if (x.k === 'list') return (i) => { const v = a[i]; if (v === null || v === undefined || v !== v) return; if (typeof v === 'string') text(v); else show(v, i); };
    if (x.k === 'date') { const z = x.fs ? '.' + '0'.repeat(x.fs) : ''; f = (v, i) => { if (!Number.isInteger(v) || v < -62135596800 || v > 253402300799 || Object.is(v, -0)) return show(v, i); const d = Math.floor(v / 86400); let s = days.get(d), t = v - d * 86400; if (s === undefined) { if (days.size > 5000) days.clear(); days.set(d, (s = new Date(d * 864e5).toISOString().slice(0, 10) + ' ')); } ascii(s); const h = (t / 3600) | 0; t -= h * 3600; const m = (t / 60) | 0; two(h); U[o++] = 58; two(m); U[o++] = 58; two(t - m * 60); if (z) ascii(z); }; }
    else if (x.k === 'num') { const d = x.dp | 0, w = x.pad | 0; f = (v, i) => { if (v === 0 && Object.is(v, -0) || w > 60) return show(v, i); const g = v < 0, y = g ? -v : v;
        if (d > 0) { if (d > 6 || w) return show(v, i); const P = P10[d], k = Math.round(y * P); if (k >= 1e15 || k / P !== y) return show(v, i); if (g) U[o++] = 45; const h = Math.floor(k / P); int(h, 1); U[o++] = 46; int(k - h * P, d); return; }
        if (Number.isInteger(y)) { if (y >= 1e15) return show(v, i); if (g) U[o++] = 45; int(y, w); return; }
        const k = Math.round(y * 100); if (w || k >= 1e15 || k / 100 !== y) return show(v, i); if (g) U[o++] = 45; const h = Math.floor(k / 100), t = k - h * 100; int(h, 1); U[o++] = 46; if (t % 10) int(t, 2); else U[o++] = 48 + t / 10; }; }
    else f = show;
    return own ? (i) => { const v = a[i]; if (v !== v) return; if (own(v, i)) show(v, i); else f(v, i); } : (i) => { const v = a[i]; if (v === v) f(v, i); }; });
  const nc = F.length;
  for (let i = 0; i < n; i++) { const o0 = o, p0 = parts.length; for (let c = 0; c < nc; c++) { if (c) U[o++] = 44; room(96); F[c](i); } if (one && o === o0 && p0 === parts.length) { U[o++] = 34; U[o++] = 34; } room(8); U[o++] = 10; }
  if (o) parts.push(U.slice(0, o)); self.postMessage({ parts }, parts.map((p) => p.buffer)); } catch (x) { self.postMessage({ err: String(x && x.message || x) }); } };
self.postMessage({ up: 1 });   /* hello: this helper runs */
