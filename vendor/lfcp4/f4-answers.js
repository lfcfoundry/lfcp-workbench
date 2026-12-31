// Trial: saved answers in a format 4 file. Load after f4.js and f4-steps.js. Copyright (c) 2026 LFC Foundry. MIT License.
//   const A = await F4Answers.make(f4, T, {bytes})          totals made by the table's own group step, best guesses first, until `bytes` is full (T has no edits)
//   const file2 = await F4Answers.attach(f4, file, A)       the same file with the answers after the body; at most 1% bigger
//   const r = await F4Answers.read(f4, file, {by, value}, {header, edits})   the group step's own answer, or null when it is not saved or the table was edited
// Header key: more = {at, ans}: `more` is the format's room for optional parts, always last in the file, dropped by every Save of an edited table. ans = {v:1, b:[[by column, groups, rows, keys ref, [[value column, ref], ...]], ...]}. ref = [place in body, squeezed, raw, checksum]. A reader that does not know it can skip it.
(function (root) {
  'use strict';
  const TE = new TextEncoder(), call = F4.call, F = ['values', 'sum', 'min', 'max'];
  const planes = (p, u, back) => { const n = u.length >> 3, o = new Uint8Array(u.length); if (back) for (let y = 0; y < 8; y++) for (let i = 0; i < n; i++) o[8 * i + y] = u[y * n + i]; else for (let y = 0; y < 8; y++) for (let i = 0; i < n; i++) o[y * n + i] = u[8 * i + y]; return o; };
  const f64 = a => new Uint8Array(Float64Array.from(a).buffer), join = a => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); n = 0; for (const x of a) { o.set(x, n); n += x.length; } return o; };
  const idName = n => !n.trim() || /(^|[^a-z])(id|key|uuid|guid|code|zip|postal|phone|lat|lon|latitude|longitude|fips|uei|duns|cik|index|no|number|year)([^a-z]|$)/i.test(n.replace(/([a-z])([A-Z])/g, '$1_$2'));
  const rateName = n => /(^|[^a-z])(per|pct|percent|share|rate|ratio|avg|average|mean|cumulative|change|index|smoothed|prob|probability)([^a-z]|$)/i.test(n);     // adding these up means little
  const timeName = n => /(year|month|quarter|week|day|date|hour)/i.test(n);
  // how likely is it that someone groups by, or adds up, this column? A guess from its type, how many different values it has, and its name
  async function guess(S, T, H) {     // H = header of the file the table was opened from: says which text columns are short lists
    const by = [], val = [], P = T.pty;
    for (let c = 0; c < T.names.length; c++) {
      const n = T.names[c]; if (T.names.indexOf(n) !== c) continue; const ts = new Set(P.map(p => p[c])); if (ts.size > 1) continue; const t = P[0][c]; let k = 0;
      if (t === 4) { const q = H && H.cols[c]; if (q && q.t === 'list' && q.lt === 's' && q.W === 1 && !q.rc && q.list && (q.list[0] === 'g' ? q.list[3] : q.list[2]) < 20000) by.push({ c, k: 60, s: .9 }); continue; }
      if (t === 3) { k = T.glob[c].length; if (k > 1 && k <= 1000) by.push({ c, k, s: k <= 12 ? 1 : k <= 60 ? .9 : k <= 250 ? .5 : .25 }); continue; }
      const sc = (await S.one(() => S.sc([c])))[0], num = S.nums.has(c); let span = Infinity; if (!num) { const [a, z] = await S.one(() => S.range(c)); span = Number(z - a); }
      if (!num && !sc && span >= 1 && span < 1000) by.push({ c, k: span + 1, s: (span < 13 ? .6 : span < 61 ? .45 : .2) * (timeName(n) ? 1.6 : 1) });
      if (span > 0 && t !== 1) val.push({ c, s: (idName(n) ? .1 : 1) * (rateName(n) ? .4 : 1) * (num || sc ? 1 : span > 1000 ? .8 : span > 1 ? .5 : .15) * (timeName(n) ? .15 : 1) });
    }
    return { by, val };
  }
  async function make(f4, T, opt) {
    opt = opt || {}; const t0 = performance.now(), S = opt.steps || new F4Steps(f4, T), lim = opt.bytes || 0, { by, val } = await guess(S, T, opt.header), pairs = [], out = new Map(), rest = opt.rest || (async () => {});
    for (const b of by) pairs.push({ b, v: { c: -1, s: .8 }, s: b.s * .8 / (60 + 6 * b.k) * Math.min(1, .3 + b.s) });     // how many rows per group, no number column
    for (const b of by) for (const v of val) if (b.c !== v.c) pairs.push({ b, v, s: b.s * v.s / (60 + 12 * b.k) * Math.min(1, .3 + b.s) });
    // use first, then size: a pair must be a decent guess, and among those the one with the most use per byte goes first
    pairs.sort((x, y) => (y.b.s * y.v.s >= .3) - (x.b.s * x.v.s >= .3) || y.s - x.s); let used = 60, ms = 0, longest = 0, tried = 0, misses = 0;
    const sq = async u => { const w = f4.ws[tried % f4.ws.length], z = (await call(w, { t: 'z', id: -1, u8: u, lv: 19 })).z; return z; };
    for (const p of pairs) {
      if (used >= lim || misses > 12 || opt.maxMs && performance.now() - t0 > opt.maxMs || opt.stop && opt.stop()) break; const t1 = performance.now(); tried++; let r; try { r = await S.group({ by: T.names[p.b.c], value: p.v.c < 0 ? undefined : T.names[p.v.c] }); } catch (e) { if (/STEP_/.test(e.message)) continue; throw e; }
      let o = out.get(p.b.c), kz = null; if (p.v.c < 0 && o) continue; const u = p.v.c < 0 ? null : planes(0, join(F.map(k => f64(r[k])))), rl = u && u.length, z = u && await sq(u); let need = u ? z.length + 26 : 0;
      if (!o) { const k = TE.encode(JSON.stringify(r.keys)), pad = new Uint8Array(k.length + (8 - k.length % 8) % 8).fill(32); pad.set(k); const ku = join([pad, planes(0, f64(r.count))]); kz = { raw: ku.length, z: await sq(ku) }; need += kz.z.length + 30; }
      const d = performance.now() - t1; if (d > longest) longest = d;
      if (used + need > lim) { misses++; continue; }
      if (!o) out.set(p.b.c, o = { by: p.b.c, groups: r.groups, rows: r.rows, k: kz, v: [] }); if (u) o.v.push({ c: p.v.c, raw: rl, z }); used += need; await rest();
    }
    return { sets: [...out.values()], used, tried, pairs: pairs.length, saved: [...out.values()].reduce((a, x) => a + x.v.length, 0), ms: performance.now() - t0, longest };
  }
  async function assemble(f4, h, parts) {
    delete h.crc; const h0 = JSON.stringify(h).slice(0, -1), hj = TE.encode(h0 + ',"crc":' + F4.crc32(TE.encode(h0)) + '}'), hz = (await call(f4.ws[0], { t: 'z', id: -1, u8: hj.slice(), lv: 19 })).z, head = new Uint8Array(12), dv = new DataView(head.buffer);
    head.set([70, 52, 68, 49]); dv.setUint32(4, hz.length, true); dv.setUint32(8, hj.length, true); return new Blob([head, hz, ...parts], { type: 'application/octet-stream' });
  }
  async function attach(f4, file, A) {
    const { h, base } = await f4.readHeader(file); if (h.ed) throw Error('ANSWERS_EDITED'); if (Object.keys(h.more || {}).some(k => k !== 'at' && k !== 'ans')) return file;   // extra parts (map shapes) stay, so no answers
    const body = h.more ? h.more.at : file.size - base; delete h.more; let sets = A.sets;
    for (;;) { // the promise is about the finished file, header included: drop the last answers until it holds
      const parts = [file.slice(base, base + body)]; let at = body; const put = (z, raw) => { const r = [at, z.length, raw, F4.crc32(z)]; parts.push(z); at += z.length; return r; };
      const g = { ...h }; if (sets.length) g.more = { at: body, ans: { v: 1, b: sets.map(s => [s.by, s.groups, s.rows, put(s.k.z, s.k.raw), s.v.map(v => [v.c, put(v.z, v.raw)])]) } };
      const out = await assemble(f4, g, parts); if (out.size <= (base + body) * 1.01 || !sets.length) return out;
      const s = sets[sets.length - 1]; sets = sets.slice(0, -1); if (s.v.length) sets.push({ ...s, v: s.v.slice(0, -1) });
    }
  }
  const edited = (h, E) => !!(h.ed && (h.ed.n || h.ed.patch) || E && E.st && E.st.count);
  async function read(f4, file, o, opt) {
    opt = opt || {}; const { h, base } = opt.header || await f4.readHeader(file); const an = h.more && h.more.ans; if (!an || an.v !== 1 || edited(h, opt.edits) || o.where && o.where.length || o.div || o.top) return null;
    const ix = n => h.cols.findIndex(c => c.n === n), s = an.b.find(x => x[0] === ix(o.by)); if (!s) return null; const v = o.value === undefined ? null : s[4].find(x => x[0] === ix(o.value)); if (v === undefined) return null;
    const get = async (r, w) => { const z = new Uint8Array(await file.slice(base + r[0], base + r[0] + r[1]).arrayBuffer()); if (z.length !== r[1] || F4.crc32(z) !== r[3]) throw Error('DAMAGED_FILE'); return (await call(f4.ws[w % f4.ws.length], { t: 'unz', u8: z, raw: r[2] })).u8; };
    const [k, u] = await Promise.all([get(s[3], 0), v && get(v[1], 1)]), n = s[1], cut = k.length - 8 * n, m = v ? new Float64Array(planes(0, u, true).buffer) : new Float64Array(4 * n).fill(NaN).fill(0, 0, 2 * n), res = { rows: s[2], groups: n, keys: JSON.parse(new TextDecoder().decode(k.subarray(0, cut))) };
    res.count = new Float64Array(planes(0, k.subarray(cut), true).buffer); F.forEach((f, i) => res[f] = m.slice(i * n, (i + 1) * n)); res.avg = Float64Array.from(res.sum, (x, i) => res.values[i] ? x / res.values[i] : NaN); return res;
  }
  const list = h => h.more && h.more.ans ? h.more.ans.b.flatMap(s => [{ by: h.cols[s[0]].n }, ...s[4].map(v => ({ by: h.cols[s[0]].n, value: h.cols[v[0]].n }))]) : [];
  root.F4Answers = { make, attach, read, list, guess };
})(self);
