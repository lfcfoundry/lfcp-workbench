// LFCP Workbench rebuild: coordinator worker. Keeps only shard metadata; owners keep the rows.
'use strict';
importScripts('../vendor/lfcp/1.4.1/lfc-pack-format1.js', 'save.js');
const RANGE = 4 << 20;
let tsLen = [], owners = [], shardOwner = [], shardRows = [], headers = null, plan = null, srcName = '', srcSize = 0;
const send = (type, id, d) => self.postMessage(Object.assign({ type, id }, d));
const tmark = (k) => self.postMessage({ type: 'tmark', k, t: Math.round(performance.now()) });
const nThreads = () => { const h = location.hash.match(/threads=(\d+)/); return h ? +h[1] : (self.navigator.hardwareConcurrency || 4); };
const NUM = /^-?(\d+\.?\d*|\.\d+)$/;
function detect(text) { const nl = text.indexOf('\n'); const line = text.slice(0, nl); const c = [',', '\t', ';', '|'].map((d) => line.split(d).length); const i = c.indexOf(Math.max(...c)); return [',', '\t', ';', '|'][i]; }
async function doImport(m) {
  const file = m.file; srcName = file.name; srcSize = file.size; tmark('boot');
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer()); const text = new TextDecoder().decode(head);
  const d = detect(text); const lines = text.split('\n'); lines.pop(); const uq = (v) => (v.length > 1 && v[0] === '"' && v[v.length - 1] === '"' ? v.slice(1, -1).replace(/""/g, '"') : v);
  const rowsS = lines.slice(1).map((l) => l.replace(/\r$/, '').split(d).map(uq)); headers = lines[0].replace(/\r$/, '').split(d).map(uq);
  const TS = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{3}|\.\d{6})?$/; tsLen = [];
  plan = headers.map((h, c) => { let num = true, ts = true, any = false, L = 0; for (const r of rowsS) { const v = r[c]; if (v === undefined || v === '') continue; any = true; if (num && !NUM.test(v)) num = false; if (ts && (!TS.test(v) || (L && v.length !== L))) ts = false; else L = v.length; if (!num && !ts) break; } tsLen[c] = L; return !any ? 'text' : num ? 'num' : ts ? 'ts' : 'text'; });
  const dataStart = text.indexOf('\n') + 1; tmark('plan');
  const N = Math.max(2, Math.min(nThreads() - 1, 12)); owners.forEach((w) => w.terminate()); owners = [];
  for (let i = 0; i < N; i++) owners.push(new Worker('owner.js'));
  RbSave.wirePorts(owners);   // direct owner-to-owner ports for Save of a sorted view
  const per = owners.map(() => []); shardOwner = []; let id = 0;
  for (let b = dataStart; b < file.size; b += RANGE, id++) { const o = id % N; per[o].push([b, Math.min(file.size, b + RANGE), id]); shardOwner[id] = o; }
  shardRows = new Array(id).fill(0); let left = N, qnl = false; const stats = [];
  await new Promise((res) => {
    owners.forEach((w, o) => { w.onmessage = (e) => { const x = e.data; if (x.t === 'meta') { shardRows[x.id] = x.n; if (x.qnl) qnl = true; } else if (x.t === 'parsed') { stats.push(x); if (--left === 0) res(); } };
      w.postMessage({ t: 'parse', file, ranges: per[o], noPrepack: /noprepack/.test(location.hash), headers, plan, tsLen, delim: d.charCodeAt(0), dataStart, popts: { level: 3, blockBytes: 2097152, share: false } }); });
  });
  if (qnl) throw new Error('rebuild skeleton: a quoted cell holds a line break (serial re-read not built yet)');
  lastFk = null; hookOwners(); columns = headers.map((h, c) => ({ name: h, type: colType(c) })); viewCount = 0; filtered = false; order = null;
  tmark('parsed'); const rows = shardRows.reduce((a, b) => a + b, 0);
  send('live', null, { name: srcName, rows });
  send('imported', m.id, { dataset: { name: srcName, rows, columns: headers.map((h, c) => ({ name: h, type: plan[c] === 'num' ? 'number' : plan[c] === 'ts' ? 'date' : 'text' })), timing: { owners: N, shards: id, parse: stats.map((s) => Math.round(s.parseMs)), read: stats.map((s) => Math.round(s.readMs)) } } });
}
async function doSave(m) {
  await LfcPack.init(); const t0 = performance.now(); const N = owners.length; const per = owners.map(() => []); shardOwner.forEach((o, id) => per[o].push(id));
  const got = new Map(); let wake = null, next = 0; const parts = [];
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: 'csv', sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: [] }] };
  const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, meta });
  if ((filtered || order) && !/oldview/.test(location.hash)) { const ord = order || await fileOrder(); const names = headers.slice(), kinds = plan.map((k) => (k === 'num' || k === 'whole' ? 'n' : k === 'ts' ? 'd' : k === 'dict' ? 'c' : 't')), ts = plan.map((k, c) => (k === 'ts' ? { kind: 'ts', unit: tsLen[c] === 19 ? 's' : tsLen[c] === 23 ? 'ms' : 'us', fmt: FMT[tsLen[c]] } : null));
    let nx = 0; const got = new Map(); await RbSave.saveView(owners, ord, viewCount, { names, kinds, ts }, { level: 3, blockBytes: 2097152, share: false }, (b, r) => { got.set(b, r); while (got.has(nx)) { for (const p of packer.pushPacked(got.get(nx))) parts.push(p); got.delete(nx); nx++; } });
    for (const p of packer.finish()) parts.push(p); const blob = new Blob(parts); return send('exported', m.id, { blob, bytes: blob.size, rows: viewCount, ms: Math.round(performance.now() - t0) }); }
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
const colType = (c) => (plan[c] === 'num' ? 'number' : plan[c] === 'ts' ? 'date' : 'text');
async function filtersOf(f) { parseFilter ||= (await import('../src/query/query.mjs')).parseFilter; const out = [], errors = {}; for (const [name, text] of Object.entries(f || {})) { const c = headers.indexOf(name); if (c < 0) { errors[name] = 'No such column'; continue; } const r = parseFilter(text, colType(c)); if (r.error) errors[name] = r.error; else if (r.filter) out.push([c, r.filter]); } return { out, errors }; }
async function doQuery(m) {
  const t0 = performance.now(); const { out, errors } = await filtersOf(m.filters);
  const fk = JSON.stringify(m.filters || {}) + '|' + derivedN; if (fk !== lastFk) { const parts = await askAll({ op: 'filter', filters: out }); viewCount = parts.reduce((a, p) => a + p.count, 0); lastFk = fk; } filtered = out.length > 0; order = null; const tf = performance.now();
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
async function doGroup(m) {
  const t0 = performance.now(); const aggs = m.aggs || [{ fn: 'count' }];
  const { out } = await filtersOf(m.filters || {});
  const ps = await askAll({ op: 'group', key: m.key, aggs, filters: out }); const map = new Map();
  for (const p of ps) p.keys.forEach((k, i) => { const v = p.vals[i], g = map.get(k); if (!g) { map.set(k, Float64Array.from(v)); return; } g[0] += v[0]; aggs.forEach((a, q) => { const s = 1 + q * 2; if (a.fn === 'min') g[s] = Math.min(g[s], v[s]); else if (a.fn === 'max') g[s] = Math.max(g[s], v[s]); else { g[s] += v[s]; g[s + 1] += v[s + 1]; } }); });
  const keys = [...map.keys()]; keys.sort((a, b) => map.get(b)[0] - map.get(a)[0] || (a < b ? -1 : a > b ? 1 : 0));
  const head = [m.key].concat(aggs.map((a) => (a.fn === 'count' ? 'count' : a.fn + '_' + a.col)));
  const rows = keys.slice(0, 1000).map((k) => { const g = map.get(k); return [k].concat(aggs.map((a, q) => { const s = 1 + q * 2; if (a.fn === 'count') return g[0]; if (a.fn === 'rate') return g[s] / g[0]; if (a.fn === 'avg') return g[s + 1] ? g[s] / g[s + 1] : ''; if (a.fn === 'sum') return g[s + 1] ? g[s] : ''; return isFinite(g[s]) ? g[s] : ''; })); });
  send('grouped', m.id, { headers: head, rows, groups: keys.length, rowsUsed: ps.reduce((a, p) => a, 0), ms: Math.round(performance.now() - t0) });
}
async function doDerive(m) { const t0 = performance.now(); derivedN++; await askAll({ op: 'derive', source: m.source, fn: m.fn, name: m.name }); headers.push(m.name); plan.push('num'); tsLen.push(0); columns = headers.map((h, c) => ({ name: h, type: colType(c) })); send('derived', m.id, { columns, ms: Math.round(performance.now() - t0) }); }
// Save of a filtered or sorted view (interim; the Save thread's direct-port version replaces it): owners gather their rows per 64K batch, this thread joins each batch, an owner packs it.
async function fileOrder() { const n = viewCount, O = new Uint8Array(n), S = new Int32Array(n), R = new Int32Array(n); const ps = await askAll({ op: 'sort', col: headers[0], dir: 'none' }); const all = []; ps.forEach((p, o) => { for (let i = 0; i < p.S.length; i++) all.push([p.S[i], p.R[i], o]); }); all.sort((a, b) => a[0] - b[0] || a[1] - b[1]); all.forEach((x, k) => { S[k] = x[0]; R[k] = x[1]; O[k] = x[2]; }); return { O, S, R }; }
async function saveView(packer, parts) {
  const N = owners.length, n = viewCount, B = 65536, kinds = plan.map((k, c) => k);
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
        } else { const a = new Float64Array(m); for (const g of gs) { const x = g.cols[c]; for (let i = 0; i < g.pos.length; i++) a[g.pos[i]] = x[i]; } cols[headers[c]] = plan[c] === 'ts' ? { kind: 'ts', unit: tsLen[c] === 19 ? 's' : tsLen[c] === 23 ? 'ms' : 'us', values: a, fmt: FMT[tsLen[c]] } : a; tr.push(a.buffer); }
      }
      done.set(bi, await ask(bi % N, { op: 'packCols', cols, o: popts }, tr));
    })());
  }
  const nb = jobs.length; const all = Promise.all(jobs);
  while (next < nb) { while (!done.has(next)) await Promise.race([all, new Promise((r) => setTimeout(r, 1))]); for (const p of packer.pushPacked(done.get(next))) parts.push(p); done.delete(next); next++; }
}
const FMT = { 19: 'YYYY-MM-DD HH:MM:SS', 23: 'YYYY-MM-DD HH:MM:SS.fff', 26: 'YYYY-MM-DD HH:MM:SS.ffffff' };
let idleT = 0, idleOn = false; const setIdle = (on) => { if (idleOn === on) return; idleOn = on; owners.forEach((w) => w.postMessage({ t: 'idle', on })); };
const IDLE_MS = 300;   // storing waits until nothing was asked for this long: the user's steps never queue behind it
self.onmessage = (e) => { const m = e.data; clearTimeout(idleT); setIdle(false); const f = m.type === 'import' ? doImport : m.type === 'exportLfcp' ? doSave : m.type === 'query' ? doQuery : m.type === 'groupby' ? doGroup : m.type === 'derive' ? doDerive : m.type === 'open' ? async (m) => send('opened', m.id, { name: srcName, total: totalRows(), columns }) : null;
  if (!f) return send('unsupported', m.id, { message: 'not in the skeleton yet: ' + m.type });
  f(m).catch((err) => send('error', m.id, { message: String(err && err.message || err), stack: err && err.stack })).finally(() => { clearTimeout(idleT); idleT = setTimeout(() => setIdle(true), IDLE_MS); }); };
