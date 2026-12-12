/* Page side of the rebuild's helper start (see mkW in rb/worker.js). Firefox 158 can freeze a worker that starts its own helpers,
   so the page starts them and hands each one the port the loading worker made for it. Use: RbHost.attach(new Worker('rb/worker.js')). */
(function (g) {
  g.RbHost = { attach(worker) {
    const hs = new Map();
    worker.addEventListener('message', (e) => { const m = e.data; if (!m || typeof m !== 'object') return;
      if (m.type === 'rbSpawn') { const h = new Worker(m.url), P = e.ports[0] || m.port; h.postMessage(m.attach ? { type: 'attachPort', port: P } : { t: '__rbport' }, [P]); hs.set(m.hid, h); }
      else if (m.type === 'rbKill') { const h = hs.get(m.hid); if (h) { h.terminate(); hs.delete(m.hid); } } });
    worker.postMessage({ type: 'rbHost', v: 2 }); return worker; } };
})(typeof self !== 'undefined' ? self : this);
