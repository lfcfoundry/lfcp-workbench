// LFCP Workbench rebuild: coordinator worker. Keeps only shard metadata; owners keep the rows.
'use strict';
importScripts('../vendor/lfcp/' + (/t18/.test(location.hash) ? '1.8.0d' : (/savetier/.test(location.hash) ? '1.7.2t' : '1.7.2') + (/zprof/.test(location.hash) ? 'p' : '')) + '/lfc-pack-format1.js', 'save.js', 'parse.js');
// The read-in WebAssembly reader is compiled once here and handed to every owner (rb/parse.js, rbparse.wasm; read-in thread).
const modP = fetch(new URL('rbparse.wasm', self.location.href)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)); modP.catch(() => {});
let tsLen = [], owners = [], shardOwner = [], shardRows = [], headers = null, plan = null, srcName = '', srcSize = 0;
const send = (type, id, d) => self.postMessage(Object.assign({ type, id }, d));
const tmark = (k) => self.postMessage({ type: 'tmark', k, t: Math.round(performance.now()) });
const nThreads = () => { const h = location.hash.match(/threads=(\d+)/); return h ? +h[1] : (self.navigator.hardwareConcurrency || 4); };
const NUM = /^-?(\d+\.?\d*|\.\d+)$/;
function detect(text) { const nl = text.indexOf('\n'); const line = text.slice(0, nl); const c = [',', '\t', ';', '|'].map((d) => line.split(d).length); const i = c.indexOf(Math.max(...c)); return [',', '\t', ';', '|'][i]; }
async function doImport(m) {
  const file = m.file; srcName = file.name; srcSize = file.size; tmark('boot');
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const S = RbParse.sample(head, file.size <= 65536); headers = S.headers; plan = S.plan; const d = S.delim, dataStart = S.hdrEnd; let enc = S.enc; tmark('plan'); if (!parseFilter) import('../src/query/query.mjs').then((q) => { parseFilter ||= q.parseFilter; }, () => {});   // load the filter reader while the owners parse, so the first step does not wait for it
  const mod = await modP;
  const body = Math.max(1, file.size - dataStart), N0 = Math.max(2, Math.min(nThreads() - 1, 12)), RANGE = Math.max(1 << 20, Math.min(4 << 20, Math.ceil(body / (N0 * 3)))), N = Math.max(1, Math.min(N0, Math.ceil(body / RANGE)));   owners.forEach((w) => w.terminate()); owners = [];   // every owner gets about 3 ranges of 1-4 MB; never an owner with nothing
  for (let i = 0; i < N; i++) owners.push(new Worker('owner.js' + location.hash));
  RbSave.wirePorts(owners);   // direct owner-to-owner ports for Save of a sorted view
  const per = owners.map(() => []); shardOwner = []; let id = 0;
  for (let b = dataStart; b < file.size; b += RANGE, id++) { const o = id % N; per[o].push([b, Math.min(file.size, b + RANGE), id]); shardOwner[id] = o; }
  shardRows = new Array(id).fill(0); let left = N, qnl = false; const stats = [], shardPlans = [];
  await new Promise((res) => {
    owners.forEach((w, o) => { w.onmessage = (e) => { const x = e.data; if (x.t === 'meta') { shardRows[x.id] = x.n; if (x.plan) shardPlans.push(x.plan); if (x.enc && x.enc !== enc) enc = 'windows-1252'; } else if (x.t === 'parsed') { stats.push(x); if (--left === 0) res(); } };
      w.postMessage({ t: 'parse', file, ranges: per[o], noPrepack: /noprepack/.test(location.hash), mod, headers, plan, delim: d, enc, dataStart, popts: { level: 3, blockBytes: 2097152, share: false } }); });
  });
  let final = plan; for (const sp of shardPlans) final = final.map((p, c) => RbParse.widest(p, sp[c]));
  { plan = final; let wait = N; await new Promise((res) => owners.forEach((w) => { const prev = w.onmessage; w.onmessage = (e) => { if (e.data.t === 'replanned') { w.onmessage = prev; if (--wait === 0) res(); } else if (prev) prev(e); }; w.postMessage({ t: 'replan', plan, enc }); })); }
  lastFk = null; hookOwners(); columns = headers.map((h, c) => ({ name: h, type: colType(c), kind: plan[c].kind })); viewCount = 0; filtered = false; order = null;
  importGen++; storeUrgent = false; const gen = importGen; storeP = /nostore/.test(location.hash) ? null : storeTable(gen).catch(() => null);
  tmark('parsed'); const rows = shardRows.reduce((a, b) => a + b, 0);
  send('live', null, { name: srcName, rows });
  send('imported', m.id, { dataset: { name: srcName, rows, columns: headers.map((h, c) => ({ name: h, type: colType(c), kind: plan[c].kind })), timing: { owners: N, shards: id, parse: stats.map((s) => Math.round(s.parseMs)), read: stats.map((s) => Math.round(s.readMs)) } } });
}
// Storing: at idle the owners' pre-packed pieces are written, in file order, to browser storage as an ordinary stored dataset (the same folder and catalog as the current engine),
// so the saved-datasets list and reopening work as before. A later Save of the whole table (no derived columns) hands over the stored file: nothing is packed twice.
const DIR = 'lfcfoundry-workbench', CATALOG = 'catalog.json'; let storeP = null, stored = null;
async function storeTable(gen) {
  let dir; try { dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true }); } catch { return null; }   // no browser storage here: the table stays in memory only
  const name = String(srcName || 'dataset').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) + '-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)) + '.json.lfc';
  const h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable(); let bytes = 0;
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: 'csv', sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: [] }] };
  await LfcPack.init(); const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, meta });
  try {
    for (let id = 0; id < shardOwner.length; id++) {
      if (gen !== importGen) throw new Error('stale');
      const blocks = await new Promise((res) => { const o = shardOwner[id], w2 = owners[o], prev = w2.onmessage; w2.onmessage = (e) => { const x = e.data; if (x.t === 'packed' && x.ids[0] === id) { w2.onmessage = prev; res(x.blocks[0]); } else if (prev) prev(e); }; w2.postMessage({ t: 'pack', ids: [id], idleOnly: !storeUrgent }); });
      for (const b of blocks) for (const p of packer.pushPacked(b)) { await w.write(p); bytes += p.byteLength; }
    }
    for (const p of packer.finish()) { await w.write(p); bytes += p.byteLength; }
    await w.close();
  } catch (e) { try { await w.abort(); } catch {} try { await dir.removeEntry(name); } catch {} return null; }
  try { let cat = []; try { cat = JSON.parse(await (await (await dir.getFileHandle(CATALOG)).getFile()).text()); } catch {} cat.push({ name, source: srcName, rows: totalRows(), bytes, columns: columns.slice(0, plan.length), created: Date.now(), storage: 'browser storage (OPFS)', engine: 'rebuild' });
    const ch = await (await dir.getFileHandle(CATALOG, { create: true })).createWritable(); await ch.write(JSON.stringify(cat)); await ch.close(); } catch {}
  tmark('stored'); send('stored', null, { name, bytes }); return { name, file: () => h.getFile(), bytes };
}
let importGen = 0, storeUrgent = false;   // a whole-table Save waits on storing: owners then pack without waiting for idle
async function doSave(m) {
  if (!filtered && !order && !derivedN && storeP && !/nostoredsave/.test(location.hash)) { const t0 = performance.now(); storeUrgent = true; owners.forEach((w) => w.postMessage({ t: 'idle', on: true })); const st = await storeP; if (st) { const blob = await st.file(); return send('exported', m.id, { blob, bytes: blob.size, rows: totalRows(), stored: st.name, ms: Math.round(performance.now() - t0) }); } }
  await LfcPack.init(); const t0 = performance.now(); const N = owners.length; const per = owners.map(() => []); shardOwner.forEach((o, id) => per[o].push(id));
  const got = new Map(); let wake = null, next = 0; const parts = [];
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: 'csv', sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: [] }] };
  const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, numberTrial: false, meta });
  if ((filtered || order) && !/oldview/.test(location.hash)) { const ord = order || await fileOrder(); const names = headers.slice(), kinds = headers.map((h, c) => (qk(c) === 'num' ? 'n' : qk(c) === 'ts' ? 'd' : 't')), ts = headers.map((h, c) => (qk(c) === 'ts' ? tsDesc(c) : null));
    if (/zprof/.test(location.hash)) fetch('/post', { method: 'POST', body: JSON.stringify({ zprof: 1, coord: 1, ss: performance.timeOrigin + performance.now() }) }); let nx = 0; const got = new Map(); await RbSave.saveView(owners, ord, viewCount, { names, kinds, ts }, Object.assign({ level: 3, blockBytes: 2097152, share: false, numberTrial: false }, /savetier/.test(location.hash) ? { tier: 'save' } : {}), (b, r) => { got.set(b, r); while (got.has(nx)) { for (const p of packer.pushPacked(got.get(nx))) parts.push(p); got.delete(nx); nx++; } });
    for (const p of packer.finish()) parts.push(p); const blob = new Blob(parts); return send('exported', m.id, { blob, bytes: blob.size, rows: viewCount, ms: Math.round(performance.now() - t0) }); }
  fileOrd = null;
  if (filtered || order) { await saveView(packer, parts); for (const p of packer.finish()) parts.push(p); const blob = new Blob(parts); return send('exported', m.id, { blob, bytes: blob.size, rows: viewCount, ms: Math.round(performance.now() - t0) }); }
  owners.forEach((w, o) => { const prev = w.onmessage; w.onmessage = (e) => { const x = e.data; if (x.t !== 'packed') return prev && prev(e); if (x.t === 'packed') { x.ids.forEach((id, k) => got.set(id, x.blocks[k])); if (wake) { const r = wake; wake = null; r(); } } };
    for (const id of per[o]) w.postMessage({ t: 'pack', ids: [id] }); });
  while (next < shardOwner.length) { while (!got.has(next)) await new Promise((r) => { wake = r; }); for (const blk of got.get(next)) for (const p of packer.pushPacked(blk)) parts.push(p); got.delete(next); next++; }
  for (const p of packer.finish()) parts.push(p);
  const blob = new Blob(parts, { type: 'application/octet-stream' });
  send('exported', m.id, { blob, bytes: blob.size, ms: Math.round(performance.now() - t0) });
}
// ---- queries: every owner answers for its own shards; the coordinator merges small partials
let lastFk = null, derivedN = 0; let qseq = 0; const qwait = new Map(); let parseFilter = null, order = null, viewCount = 0, filtered = false;
function hookOwners() { owners.forEach((w) => { const prev = w.onmessage; w.onmessage = (e) => { const x = e.data; if (x.t === 'part') { const g = qwait.get(x.qid); if (g) g(x); } else if (prev) prev(e); }; }); }
const ask = (o, msg, tr) => new Promise((res, rej) => { const qid = ++qseq; qwait.set(qid, (x) => { qwait.delete(qid); x.error ? rej(new Error(x.error)) : res(x.part); }); owners[o].postMessage(Object.assign({ t: 'q', qid }, msg), tr || []); });
const askAll = (msg) => Promise.all(owners.map((w, o) => ask(o, msg)));
let columns = [];
const isoTs = (p) => p.kind === 'date' && (p.fmt & 15) === 2 && (p.fmt & 32) && !(p.fmt & 4096) && [0, 3, 6].includes((p.fmt >> 8) & 15);
const qk = (c) => { const p = plan[c]; return p.kind === 'number' || p.kind === 'whole' ? 'num' : isoTs(p) ? 'ts' : 'text'; };   // the kind the owners' query view gives
const tsDesc = (c) => { const p = plan[c], fw = (p.fmt >> 8) & 15; return { kind: 'ts', unit: 'ms', fmt: 'YYYY-MM-DD' + (p.fmt & 16 ? 'T' : ' ') + 'HH:MM:SS' + (fw ? '.' + 'f'.repeat(fw) : '') }; };
const colType = (c) => (qk(c) === 'num' ? 'number' : plan[c].kind === 'date' ? 'date' : 'text');
const pfP = import('../src/query/query.mjs').then((q) => { parseFilter = q.parseFilter; }, () => {});
async function filtersOf(f) { if (!parseFilter) await pfP; const out = [], errors = {}; for (const [name, text] of Object.entries(f || {})) { const c = headers.indexOf(name); if (c < 0) { errors[name] = 'No such column'; continue; } const r = parseFilter(text, colType(c)); if (r.error) errors[name] = r.error; else if (r.filter) out.push([c, r.filter]); } return { out, errors }; }
async function doQuery(m) {
  const t0 = performance.now(); const { out, errors } = await filtersOf(m.filters);
  const fk = JSON.stringify(m.filters || {}) + '|' + derivedN; if (fk !== lastFk) { const parts = await askAll({ op: 'filter', filters: out }); viewCount = parts.reduce((a, p) => a + p.count, 0); lastFk = fk; } filtered = out.length > 0; order = null; fileOrd = null; const tf = performance.now();
  if (m.sort && m.sort.col != null) {
    const ps = await askAll({ op: 'sort', col: m.sort.col, dir: m.sort.dir });   // k-way merge of the owners' sorted lists
    const n = viewCount, O = new Uint8Array(n), S = new Int32Array(n), R = new Int32Array(n), at = ps.map(() => 0), sign = m.sort.dir === 'desc' ? -1 : 1;
    const txt = ps[0] && ps[0].text;
    const better = (a, b) => { const pa = ps[a], pb = ps[b], i = at[a], j = at[b];
      if (txt) { const x = pa.text[i], y = pb.text[j]; if (!x !== !y) return !!x; if (x !== y) return sign > 0 ? x < y : x > y; }
      else { const x = pa.K[i], y = pb.K[j], ex = x !== x, ey = y !== y; if (ex !== ey) return ey; if (!ex && x !== y) return sign > 0 ? x < y : x > y; }
      return pa.S[i] < pb.S[j] || (pa.S[i] === pb.S[j] && pa.R[i] < pb.R[j]); };
    for (let k = 0; k < n; k++) { let best = -1; for (let o = 0; o < ps.length; o++) if (at[o] < ps[o].S.length && (best < 0 || better(o, best))) best = o; const i = at[best]++; O[k] = best; S[k] = ps[best].S[i]; R[k] = ps[best].R[i]; }
    order = { O, S, R }; tmark('sortMerge' + Math.round(performance.now() - tf));
  }
  send('queried', m.id, { count: viewCount, total: totalRows(), errors, ms: Math.round(performance.now() - t0), decodedAll: false });
}
const totalRows = () => shardRows.reduce((a, b) => a + b, 0);
const groupCache = new Map();   // the same summary asked again (same key, totals, filters, columns) answers from here
async function doGroup(m) {
  const t0 = performance.now(); const usesDerived = [m.key, ...(m.aggs || []).map((x) => x.col), ...Object.keys(m.filters || {})].some((n) => { const c = headers.indexOf(n); return c >= 0 && plan[c].derived; }); const ck = importGen + '|' + (usesDerived ? derivedN : '') + '|' + JSON.stringify([m.key, m.aggs, m.filters || {}]);  /* an added column changes no existing summary */ const hit = /nogcache/.test(location.hash) ? null : groupCache.get(ck); if (hit) return send('grouped', m.id, Object.assign({}, hit, { ms: Math.round(performance.now() - t0), cached: true })); const aggs = m.aggs || [{ fn: 'count' }];
  const { out } = await filtersOf(m.filters || {});
  const ps = await askAll({ op: 'group', key: m.key, aggs, filters: out }); const map = new Map();
  for (const p of ps) p.keys.forEach((k, i) => { const v = p.vals[i], g = map.get(k); if (!g) { map.set(k, Float64Array.from(v)); return; } g[0] += v[0]; aggs.forEach((a, q) => { const s = 1 + q * 2; if (a.fn === 'min') g[s] = Math.min(g[s], v[s]); else if (a.fn === 'max') g[s] = Math.max(g[s], v[s]); else { g[s] += v[s]; g[s + 1] += v[s + 1]; } }); });
  const keys = [...map.keys()]; keys.sort((a, b) => map.get(b)[0] - map.get(a)[0] || (a < b ? -1 : a > b ? 1 : 0));
  const head = [m.key].concat(aggs.map((a) => (a.fn === 'count' ? 'count' : a.fn + '_' + a.col)));
  const rows = keys.slice(0, 1000).map((k) => { const g = map.get(k); return [k].concat(aggs.map((a, q) => { const s = 1 + q * 2; if (a.fn === 'count') return g[0]; if (a.fn === 'rate') return g[s] / g[0]; if (a.fn === 'avg') return g[s + 1] ? g[s] / g[s + 1] : ''; if (a.fn === 'sum') return g[s + 1] ? g[s] : ''; return isFinite(g[s]) ? g[s] : ''; })); });
  const res = { headers: head, rows, groups: keys.length }; if (groupCache.size > 50) groupCache.clear(); groupCache.set(ck, res);
  send('grouped', m.id, { headers: head, rows, groups: keys.length, rowsUsed: ps.reduce((a, p) => a, 0), ms: Math.round(performance.now() - t0) });
}
async function doDerive(m) { const t0 = performance.now(); derivedN++; await askAll({ op: 'derive', source: m.source, fn: m.fn, name: m.name }); headers.push(m.name); plan.push({ kind: 'number', fmt: 0, derived: true }); columns = headers.map((h, c) => ({ name: h, type: colType(c), kind: plan[c].kind })); send('derived', m.id, { columns, ms: Math.round(performance.now() - t0) }); }
// Save of a filtered or sorted view (interim; the Save thread's direct-port version replaces it): owners gather their rows per 64K batch, this thread joins each batch, an owner packs it.
async function fileOrder() { const n = viewCount, O = new Uint8Array(n), S = new Int32Array(n), R = new Int32Array(n); const ps = await askAll({ op: 'sort', col: headers[0], dir: 'none' }); const all = []; ps.forEach((p, o) => { for (let i = 0; i < p.S.length; i++) all.push([p.S[i], p.R[i], o]); }); all.sort((a, b) => a[0] - b[0] || a[1] - b[1]); all.forEach((x, k) => { S[k] = x[0]; R[k] = x[1]; O[k] = x[2]; }); return { O, S, R }; }
async function saveView(packer, parts) {
  const N = owners.length, n = viewCount, B = 65536, kinds = headers.map((h, c) => qk(c));
  let O, S, R; if (order) ({ O, S, R } = order); else { O = new Uint8Array(n); S = new Int32Array(n); R = new Int32Array(n); /* filtered, file order: owners list their kept rows */ const ps = await askAll({ op: 'sort', col: headers[0], dir: 'none' }); const all = []; ps.forEach((p, o) => { for (let i = 0; i < p.S.length; i++) all.push([p.S[i], p.R[i], o]); }); all.sort((a, b) => a[0] - b[0] || a[1] - b[1]); all.forEach((x, k) => { S[k] = x[0]; R[k] = x[1]; O[k] = x[2]; }); }
  const popts = { level: 3, blockBytes: 2097152, share: false }; const done = new Map(); let next = 0;
  const jobs = [];
  for (let b0 = 0, bi = 0; b0 < n; b0 += B, bi++) {
    const b1 = Math.min(n, b0 + B), m = b1 - b0;
    jobs.push((async () => {
      const per = owners.map(() => []); for (let k = b0; k < b1; k++) per[O[k]].push(k - b0);
      const gs = await Promise.all(owners.map((w, o) => { const pos = Int32Array.from(per[o]), s = new Int32Array(pos.length), r = new Int32Array(pos.length); for (let i = 0; i < pos.length; i++) { s[i] = S[b0 + pos[i]]; r[i] = R[b0 + pos[i]]; } return ask(o, { op: 'gather', pos, S: s, R: r, kinds }, [s.buffer, r.buffer]); }));
      const cols = {}, tr = [];
      for (let c = 0; c < headers.length; c++) {
        if (kinds[c] === 'text') { let tb = 0; for (const g of gs) tb += g.cols[c].bytes.length; const bytes = new Uint8Array(tb), start = new Int32Array(m), end = new Int32Array(m); let at = 0;
          for (const g of gs) { const x = g.cols[c]; bytes.set(x.bytes, at); for (let i = 0; i < g.pos.length; i++) { start[g.pos[i]] = x.off[i] + at; end[g.pos[i]] = x.off[i + 1] + at; } at += x.bytes.length; }
          cols[headers[c]] = { bytes, start, end }; tr.push(bytes.buffer, start.buffer, end.buffer);
        } else { const a = new Float64Array(m); for (const g of gs) { const x = g.cols[c]; for (let i = 0; i < g.pos.length; i++) a[g.pos[i]] = x[i]; } cols[headers[c]] = qk(c) === 'ts' ? Object.assign(tsDesc(c), { values: a }) : a; tr.push(a.buffer); }
      }
      done.set(bi, await ask(bi % N, { op: 'packCols', cols, o: popts }, tr));
    })());
  }
  const nb = jobs.length; const all = Promise.all(jobs);
  while (next < nb) { while (!done.has(next)) await Promise.race([all, new Promise((r) => setTimeout(r, 1))]); for (const p of packer.pushPacked(done.get(next))) parts.push(p); done.delete(next); next++; }
}
// Grid rows: the view's rows [start, start+count) as cell text, with their 1-based row numbers in the file.
let fileOrd = null;
async function doPage(m) {
  const tot = totalRows(), base = []; let acc = 0; for (let i = 0; i < shardRows.length; i++) { base.push(acc); acc += shardRows[i]; }
  let S, R, O;
  if (order) ({ O, S, R } = order); else if (filtered) { fileOrd ||= await fileOrder(); ({ O, S, R } = fileOrd); }
  const n = order || filtered ? viewCount : tot, a = Math.max(0, m.start | 0), b = Math.min(n, a + (m.count | 0)), k = Math.max(0, b - a);
  const s = new Int32Array(k), r = new Int32Array(k);
  if (S) { s.set(S.subarray(a, b)); r.set(R.subarray(a, b)); }
  else { let sh = 0; for (let i = 0; i < k; i++) { const g = a + i; while (sh + 1 < base.length && base[sh + 1] <= g) sh++; s[i] = sh; r[i] = g - base[sh]; } }
  const per = owners.map(() => []); for (let i = 0; i < k; i++) per[shardOwner[s[i]]].push(i);
  const rows = new Array(k);
  await Promise.all(owners.map(async (w, o) => { if (!per[o].length) return; const S1 = Int32Array.from(per[o], (i) => s[i]), R1 = Int32Array.from(per[o], (i) => r[i]); const p = await ask(o, { op: 'rows', S: S1, R: R1 }); per[o].forEach((i, j) => { rows[i] = p.rows[j]; }); }));
  send('paged', m.id, { start: a, rows, numbers: Array.from({ length: k }, (_, i) => base[s[i]] + r[i] + 1) });
}
// Everything the rebuild does not answer yet (saved datasets list, delete, opening a stored file, exports, ...) goes to the current engine, which stays as it is.
let legacy = null; const legacyWait = new Map();
function toLegacy(m) { if (!legacy) { legacy = new Worker('../app/worker.js'); legacy.onmessage = (e) => { const x = e.data || {}; if (x.id != null && legacyWait.has(x.id)) { if (!['progress', 'preview', 'previewGrow', 'notice'].includes(x.type)) legacyWait.delete(x.id); } self.postMessage(x); }; }
  legacyWait.set(m.id, 1); legacy.postMessage(m); if (m.type === 'open') legacyOpen = m.name; }
let legacyOpen = null;
const FMT = { 19: 'YYYY-MM-DD HH:MM:SS', 23: 'YYYY-MM-DD HH:MM:SS.fff', 26: 'YYYY-MM-DD HH:MM:SS.ffffff' };
let idleT = 0, idleOn = false; const setIdle = (on) => { if (idleOn === on) return; idleOn = on; owners.forEach((w) => w.postMessage({ t: 'idle', on })); };
const IDLE_MS = 300;   // storing waits until nothing was asked for this long: the user's steps never queue behind it
self.onmessage = (e) => { const m = e.data; if (m.type === 'ports' || m.type === 'attachPort') return; clearTimeout(idleT); setIdle(false);
  if (m.type === 'open' && m.name && m.name !== srcName) return toLegacy(m);   // a stored dataset: the current engine opens it
  if (legacyOpen && m.type !== 'import' && m.type !== 'open') return toLegacy(m);
  if (m.type === 'import' && m.file && !/\.(csv|tsv|tab|txt)$/i.test(m.file.name || '')) { toLegacy(m); legacyOpen = '(import)'; return; }   // other file kinds (zip, Parquet, JSON, spreadsheets, ...) still import through the current engine
  if (m.type === 'import' || m.type === 'open') legacyOpen = null;
  const f = m.type === 'import' ? doImport : m.type === 'page' ? doPage : m.type === 'exportLfcp' ? doSave : m.type === 'query' ? doQuery : m.type === 'groupby' ? doGroup : m.type === 'derive' ? doDerive : m.type === 'open' ? async (m) => send('opened', m.id, { name: srcName, total: totalRows(), columns }) : null;
  if (!f) return toLegacy(m);
  f(m).catch((err) => send('error', m.id, { message: String(err && err.message || err), stack: err && err.stack })).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); }); };
