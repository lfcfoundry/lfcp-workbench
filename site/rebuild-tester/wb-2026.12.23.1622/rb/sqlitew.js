if ((/Android/.test((self.navigator || {}).userAgent || '') || /[#,&]wmax/.test(location.hash)) && !/nowmax/.test(location.hash)) importScripts(new URL('memcap.js', self.location.href).href);   // Android: small memory maximums, see memcap.js
// LFCP Workbench rebuild: one SQLite reading helper (Dec 23). It turns its range of a table's leaf pages into CSV bytes (rb/sqlite.js) and sends them back in order.
// Started by rb/sqlite.js through the rebuild's helper start (mkW), so in Firefox the page starts it and the messages come over a port, as for rb/owner.js.
(function () { let port = null; const pm = self.postMessage.bind(self); self.postMessage = function (m, t) { return port ? port.postMessage(m, t) : pm(m, t); }; self.addEventListener('message', (e) => { if (!port && e.data && e.data.t === '__rbport') { e.stopImmediatePropagation(); port = e.ports[0]; port.onmessage = (ev) => self.dispatchEvent(new MessageEvent('message', { data: ev.data, ports: Array.from(ev.ports) })); } }); })();
importScripts('sqlite.js');
self.addEventListener('message', async (e) => { const m = e.data; if (!m || m.t !== 'sqRange') return;
  try { const r = await RbSqlite.range(m.file, m.table, m.leaves, m.mod, m.noHeader, (b) => self.postMessage({ t: 'sqBytes', b }, [b.buffer])); self.postMessage({ t: 'sqDone', rows: r.rows, blobs: r.blobs }); }
  catch (err) { self.postMessage({ t: 'sqErr', message: String(err && err.message || err) }); } });
self.addEventListener('message', async (e) => { const m = e.data; if (!m || m.t !== 'sqPack') return;   /* another table of the file, packed as an LFCP file (RbSqlite.packTable) */
  try { if (!self.LfcPack) importScripts('../vendor/lfcp/1.8.3/lfc-pack-format1.js'); await LfcPack.init(); const r = await RbSqlite.packTable(m.file, m.table, m.meta, m.popts); self.postMessage({ t: 'sqPacked', name: m.table.name, blob: r.blob, rows: r.rows, columns: r.columns, blobs: r.blobs, rd: r.rd, pk: r.pk }); }
  catch (err) { self.postMessage({ t: 'sqErr', name: m.table && m.table.name, message: String(err && err.message || err) }); } });
