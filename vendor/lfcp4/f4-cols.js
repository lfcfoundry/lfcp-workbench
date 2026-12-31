// LFCP format 4: a table from columns the app already holds as numbers, codes and text, without writing and reading a CSV. Page side; helper side in f4-cols-helper.js.
// Copyright (c) 2026 LFC Foundry. MIT License.
// Use: const T = await F4Cols(f4, names, blocks, mod);   blocks: [{n, cols: [{k, a, f, off, bytes}]}] in row order (kinds: rb/f4cols.js of the Workbench). Their arrays are handed over. mod: f4cols.wasm's bytes.
//      T is the same kind of table importCsv gives. null: the columns do not agree from block to block (use the CSV way); nothing was handed over then
(function (root) {
  'use strict';
  const ask = (w, m, tr) => { const go = () => new Promise((res, rej) => { w.onmessage = e => { if (e.data && e.data.err) rej(new Error(e.data.err)); else res(e.data); }; w.postMessage(m, tr || []); }), p = w.busy ? w.busy.then(go, go) : go(); w.busy = p; const free = () => { if (w.busy === p) w.busy = null; w.f4n--; if (!w.f4n) w.f4use = performance.now(); }; w.f4use = Infinity; w.f4n = (w.f4n || 0) + 1; p.then(free, free); return p; };
  const runs = (vals, base) => { const o = []; vals.forEach((v, i) => { if (v === null || (o.length && o[o.length - 1][1] === v)) return; o.push([o.length ? base[i] : 0, v]); }); return !o.length || o.every(x => !x[1]) ? undefined : o.length === 1 ? o[0][1] : o; };
  function kinds(blocks, NC, H) {
    const ty = [];
    for (let c = 0; c < NC; c++) { const K = new Set(), F = new Set(); let lab = 0, rows = 0; for (const b of blocks) { if (!b.n) continue; const x = b.cols[c]; K.add(x.k); rows += b.n; if (x.k === 2 || x.k === 0) F.add(x.k === 2 ? x.f : 0); if (x.k === 3) lab += x.off.length - 1; }
      if (!K.size) { ty.push(3); continue; } if ([...K].every(k => k === 0 || k === 2)) { if (F.size > 1) return null; ty.push(2); continue; }
      if (K.size > 1 || (K.has(3) && lab > 65536 * H && lab > rows / 2)) { if (![...K].every(k => k === 3 || k === 4)) return null; ty.push(4); continue; }
      ty.push([...K][0]); }
    return ty;
  }
  // labels written out as one text per row (a column that is labels in some blocks and text in others)
  function spread(x, n) { const off = new Int32Array(n + 1); let z = 0; for (let i = 0; i < n; i++) { off[i] = z; z += x.off[x.a[i] + 1] - x.off[x.a[i]]; } off[n] = z; const bytes = new Uint8Array(z); for (let i = 0; i < n; i++) bytes.set(x.bytes.subarray(x.off[x.a[i]], x.off[x.a[i] + 1]), off[i]); return { k: 4, off, bytes }; }
  root.F4Cols = async function (f4, names, blocks, mod) {
    const NC = names.length, ws = f4.ws, H = ws.length, ty = kinds(blocks, NC, H); if (!ty) return null; blocks = blocks.filter(b => b.n); if (!blocks.length) return null;
    if (f4.warming) await f4.busyNow();
    return f4.replace(async () => { const t0 = performance.now(); await f4.calm(true); f4.touched = true;
      for (const b of blocks) for (let c = 0; c < NC; c++) if (ty[c] === 4 && b.cols[c].k === 3) b.cols[c] = spread(b.cols[c], b.n);
      // pieces of up to 131,072 rows, whole blocks only, in row order; each helper gets its own run of them
      const rows = blocks.reduce((a, b) => a + b.n, 0), most = Math.max(f4.pieceRows || 131072, 1), PC = []; let cur = null; for (const b of blocks) { if (!cur || cur.n + b.n > most) PC.push(cur = { n: 0, parts: [] }); cur.n += b.n; cur.parts.push(b); }
      await Promise.all(ws.map((w, hid) => ask(w, { t: 'start', ty, inplace: true, disk: f4.diskMB ? Math.ceil(f4.diskMB / H) : 0, diskCap: 0, hid, tag: f4.tag })));
      const P = PC.length, pcs = new Array(P), own = []; { let at = 0, h = 0; for (let i = 0; i < P; i++) { while (h < H - 1 && at + PC[i].n / 2 > rows * (h + 1) / H) h++; own.push(h); at += PC[i].n; } }
      await Promise.all(PC.map((p, i) => ask(ws[own[i]], { t: 'cols', idx: i, rows: p.n, ty, parts: p.parts, mod }, [...new Set(p.parts.flatMap(b => b.cols.flatMap(x => [x.a, x.off, x.bytes].filter(Boolean).map(y => y.buffer))))]).then(r => { r.h = own[i]; pcs[i] = r; PC[i] = null; })));
      const fins = await Promise.all(ws.map(w => ask(w, { t: 'colsend' }))), tParsed = performance.now() - t0, maps = ws.map(() => ({})), glob = {};
      for (let c = 0; c < NC; c++) if (ty[c] === 3) { const g = new Map(); fins.forEach((f, h) => { const l = f.words[c] || [], m = new Uint32Array(l.length); for (let i = 0; i < l.length; i++) { let k = g.get(l[i]); if (k === undefined) { k = g.size; g.set(l[i], k); } m[i] = k; } maps[h][c] = m; }); glob[c] = [...g.keys()]; }
      const base = [], fmt = {}, tx = {}; { let a = 0; for (const p of pcs) { base.push(a); a += p.rows; } }
      for (let c = 0; c < NC; c++) { const o = {}; if (ty[c] === 2) o.dp = runs(pcs.map(p => (p.form[c] && p.form[c][1] ? p.form[c][1] - 1 : null)), base); if (ty[c] === 1) o.fs = runs(pcs.map(p => (p.fr[c] ? p.fr[c] - 1 : null)), base); if (o.dp !== undefined || o.fs !== undefined) fmt[c] = o;
        const xr = [], xt = []; pcs.forEach((p, i) => { const L = p.form.tx && p.form.tx[c]; if (L) { const t = L[1].split('\n'); for (let k = 0; k < t.length; k++) { xr.push(base[i] + L[0][k]); xt.push(t[k]); } } }); if (xr.length) tx[c] = { r: Uint32Array.from(xr), t: xt }; }
      await Promise.all(ws.map((w, h) => ask(w, { t: 'packw', maps: maps[h] }))); const ms = performance.now() - t0;
      return { gen: f4.gen, ms, tGuess: 0, tParsed, tPacked: ms, listMs: 0, tries: 1, redo: 0, ptm: [], widened: [], ty, pty: pcs.map(() => ty.slice()), glob, raw: {}, fmt, nz: {}, tx, names, rows, modes: new Array(NC).fill(null), listed: new Array(NC).fill(false), pieces: P, lists: {}, pr: pcs.map((p, i) => ({ h: p.h, rows: p.rows, at: base[i] })) }; });
  };
})(typeof self !== 'undefined' ? self : this);
