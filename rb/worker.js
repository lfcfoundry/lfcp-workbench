// LFCP Workbench rebuild: coordinator worker. Keeps only shard metadata; owners keep the rows.
'use strict';
importScripts('../vendor/lfcp/1.4.1/lfc-pack-format1.js');
const RANGE = 4 << 20;
let owners = [], shardOwner = [], shardRows = [], headers = null, plan = null, srcName = '', srcSize = 0;
const send = (type, id, d) => self.postMessage(Object.assign({ type, id }, d));
const tmark = (k) => self.postMessage({ type: 'tmark', k, t: Math.round(performance.now()) });
const nThreads = () => { const h = location.hash.match(/threads=(\d+)/); return h ? +h[1] : (self.navigator.hardwareConcurrency || 4); };
const NUM = /^-?(\d+\.?\d*|\.\d+)$/;
function detect(text) { const nl = text.indexOf('\n'); const line = text.slice(0, nl); const c = [',', '\t', ';', '|'].map((d) => line.split(d).length); const i = c.indexOf(Math.max(...c)); return [',', '\t', ';', '|'][i]; }
async function doImport(m) {
  const file = m.file; srcName = file.name; srcSize = file.size; tmark('boot');
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer()); const text = new TextDecoder().decode(head);
  const d = detect(text); const lines = text.split('\n'); lines.pop(); headers = lines[0].replace(/\r$/, '').split(d);
  plan = headers.map((h, c) => { let num = true, any = false; for (let i = 1; i < lines.length; i++) { const v = lines[i].replace(/\r$/, '').split(d)[c]; if (v === undefined || v === '') continue; any = true; if (!NUM.test(v)) { num = false; break; } } return num && any ? 'num' : 'text'; });
  const dataStart = text.indexOf('\n') + 1; tmark('plan');
  const N = Math.max(2, Math.min(nThreads() - 1, 12)); owners.forEach((w) => w.terminate()); owners = [];
  for (let i = 0; i < N; i++) owners.push(new Worker('owner.js'));
  const per = owners.map(() => []); shardOwner = []; let id = 0;
  for (let b = dataStart; b < file.size; b += RANGE, id++) { const o = id % N; per[o].push([b, Math.min(file.size, b + RANGE), id]); shardOwner[id] = o; }
  shardRows = new Array(id).fill(0); let left = N; const stats = [];
  await new Promise((res) => {
    owners.forEach((w, o) => { w.onmessage = (e) => { const x = e.data; if (x.t === 'meta') shardRows[x.id] = x.n; else if (x.t === 'parsed') { stats.push(x); if (--left === 0) res(); } };
      w.postMessage({ t: 'parse', file, ranges: per[o], headers, plan, delim: d.charCodeAt(0), dataStart, popts: { level: 3, blockBytes: 2097152, share: false } }); });
  });
  tmark('parsed'); const rows = shardRows.reduce((a, b) => a + b, 0);
  send('live', null, { name: srcName, rows });
  send('imported', m.id, { dataset: { name: srcName, rows, columns: headers.map((h, c) => ({ name: h, type: plan[c] === 'num' ? 'number' : 'text' })), timing: { owners: N, shards: id, parse: stats.map((s) => Math.round(s.parseMs)), read: stats.map((s) => Math.round(s.readMs)) } } });
}
async function doSave(m) {
  await LfcPack.init(); const t0 = performance.now(); const N = owners.length; const per = owners.map(() => []); shardOwner.forEach((o, id) => per[o].push(id));
  const got = new Map(); let wake = null, next = 0; const parts = [];
  const meta = { producer: 'LFCFoundry Workbench', producerVersion: '0.3.0-rebuild', sourceFormat: 'csv', sourceName: srcName.slice(0, 200), sourceBytes: srcSize, tables: [{ name: 'rows', rows: 0, columns: [] }] };
  const packer = LfcPack.packStream({ level: 3, blockBytes: 2097152, share: false, meta });
  owners.forEach((w, o) => { w.onmessage = (e) => { const x = e.data; if (x.t === 'packed') { x.ids.forEach((id, k) => got.set(id, x.blocks[k])); if (wake) { const r = wake; wake = null; r(); } } };
    for (const id of per[o]) w.postMessage({ t: 'pack', ids: [id] }); });
  while (next < shardOwner.length) { while (!got.has(next)) await new Promise((r) => { wake = r; }); for (const p of packer.pushPacked(got.get(next))) parts.push(p); got.delete(next); next++; }
  for (const p of packer.finish()) parts.push(p);
  const blob = new Blob(parts, { type: 'application/octet-stream' });
  send('exported', m.id, { blob, bytes: blob.size, ms: Math.round(performance.now() - t0) });
}
self.onmessage = (e) => { const m = e.data; const f = m.type === 'import' ? doImport : m.type === 'exportLfcp' ? doSave : null;
  if (!f) return send('unsupported', m.id, { message: 'not in the skeleton yet: ' + m.type });
  f(m).catch((err) => send('error', m.id, { message: String(err && err.message || err), stack: err && err.stack })); };
