/* Page side of the rebuild's helper start (see mkW in rb/worker.js). Firefox 158 can freeze a worker that starts its own helpers,
   so the page starts them and hands each one the port the loading worker made for it. Use: RbHost.attach(new Worker('rb/worker.js'), 'rb/worker.js'); the address is optional. */
(function (g) {
  g.RbHost = { attach(worker, url) {
    const hs = new Map(), pre = [], ua = (g.navigator || {}).userAgent || '';
    /* url (optional) = the address the loading worker was made with. With #prestart in it (OFF by default since Dec 21: on a 16-thread laptop it was level to 6% slower,
       because the loading worker then loads in 250 ms instead of 80) Firefox starts the import's helpers now, side by side with the loading worker, instead of after that worker has loaded
       its own code. Same count as ownerCap in rb/worker.js. The first rbSpawn messages take them. */
    let purl = null; if (url && /Firefox\//.test(ua) && /prestart/.test(url) && !/nopre|nohost|owners=|allthreads/.test(url)) { const u = new URL(url, g.location.href); purl = new URL('owner.js' + u.hash, u).href;
      for (let i = Math.max(1, Math.min(4, (g.navigator.hardwareConcurrency || 4) - 1)); i > 0; i--) pre.push(new Worker(purl)); }
    worker.addEventListener('message', (e) => { const m = e.data; if (!m || typeof m !== 'object') return;
      if (m.type === 'nudge') new Blob(['x']).arrayBuffer().catch(() => {});   /* WebKitGTK: frees a helper's file read that did not come back (see rb/worker.js) */
      if (m.type === 'rbSpawn') { const h = pre.length && m.url === purl ? pre.shift() : new Worker(m.url), P = e.ports[0] || m.port; h.addEventListener('error', (e) => { if (!e.message || /NetworkError/.test(e.message)) worker.postMessage({ type: 'rbDead', hid: m.hid }); });   /* its code did not load */
        h.postMessage(m.attach ? { type: 'attachPort', port: P } : { t: '__rbport' }, [P]); hs.set(m.hid, h); }
      else if (m.type === 'rbKill') { const h = hs.get(m.hid); if (h) { h.terminate(); hs.delete(m.hid); } } });
    worker.postMessage({ type: 'rbHost', v: 2 }); return worker; } };
})(typeof self !== 'undefined' ? self : this);
