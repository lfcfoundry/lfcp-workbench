'use strict';
/* Phone test for "give memory back while the tab is hidden": one guided round, saving on or off (#nopark). Everything stays in this browser. */
(() => {
  const KEY = 'hidden-tab-test-1', NEED = 60, FILE = '../../../laptop-race-tester/data/taxi-1p5m.zip', OFF = /nopark/.test(location.hash);
  const get = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { done: [] }; } catch (e) { return { done: [] }; } };
  const put = (s) => localStorage.setItem(KEY, JSON.stringify(s));
  const $ = (id) => document.getElementById(id), W = (ms) => new Promise((r) => setTimeout(r, ms));
  let worker = null, stored = null, park = null, unpark = null, nid = 0, errs = [];
  const waiting = {}, W0 = window.Worker;
  window.Worker = function (u, o) {
    const w = new W0(u, o);
    if (/rb\/worker\.js/.test(u)) { worker = w; w.addEventListener('message', (e) => { const m = e.data; if (!m) return; if (m.id && waiting[m.id]) { waiting[m.id](m); delete waiting[m.id]; } if (m.type === 'stored') stored = m; if (m.type === 'parked') { if (m.ok || !park || !park.ok) park = m; } if (m.type === 'unparked') unpark = m; }); }
    return w;
  };
  addEventListener('error', (e) => errs.push(String(e.message).slice(0, 120)));
  addEventListener('unhandledrejection', (e) => errs.push(String(e.reason && e.reason.message || e.reason).slice(0, 120)));
  const ask = (m) => new Promise((res, rej) => { const id = 'pt' + (++nid); const t = setTimeout(() => rej(new Error('no answer to ' + m.type)), 90000); waiting[id] = (r) => { clearTimeout(t); res(r); }; worker.postMessage(Object.assign({ id }, m)); });
  const until = async (f, what, ms = 180000) => { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) throw new Error('waited too long for ' + what); await W(100); } };
  let card;
  const show = (html, full) => { card.className = full ? 'full' : ''; card.innerHTML = html; };
  const busy = (title, line) => show('<h2>' + title + '</h2><div class="prog"><i></i></div><p>' + line + '</p>', true);
  const shot = async (n) => {
    const out = [];
    for (const at of [0, 1000, Math.floor(n / 4), Math.floor(n / 2), n - 50]) { const r = await ask({ type: 'page', start: at, count: 50 }); if (!r.rows) throw new Error('no rows: ' + r.message); out.push(JSON.stringify(r.rows)); }
    return out.join('\n');
  };
  const lines = (r) => [
    'Memory saving: ' + (r.off ? 'OFF' : 'ON'),
    'Phone closed or reloaded the tab: ' + (r.closed ? 'YES, ' + r.closed : 'no'),
    'Away: ' + (r.away != null ? r.away + ' s' : '?'),
    r.off ? null : 'Memory given back while away: ' + (r.gave || '?'),
    'First scroll after coming back: ' + (r.scroll != null ? r.scroll + ' ms' : 'not measured'),
    'Table unchanged: ' + (r.same == null ? 'not checked' : r.same ? 'yes' : 'NO'),
    'Looked right to you: ' + (r.looks || 'not answered'),
    r.err ? 'Error: ' + r.err : null].filter(Boolean).join('\n');
  const report = () => 'Workbench phone memory test, ' + location.pathname.split('/').slice(-3, -2)[0] + '\n' + navigator.userAgent + '\nmemory ' + (navigator.deviceMemory || '?') + ' GB, threads ' + (navigator.hardwareConcurrency || '?') + '\n\n' + get().done.map(lines).join('\n\n');
  const finish = (r) => { const s = get(); s.done.push(r); delete s.cur; put(s); results(); };
  const reload = (off) => { history.replaceState(null, '', location.pathname + location.search + (off ? '#nopark' : '')); location.reload(); };
  function results() {
    const s = get(), last = s.done[s.done.length - 1];
    show('<h2>' + (last.closed ? 'The phone closed the tab' : 'Round done') + '</h2><pre>' + s.done.map(lines).join('\n\n') + '</pre><button class="go" id="ptc">Copy results</button><button id="pta">Run again with memory saving ' + (last.off ? 'ON' : 'OFF') + '</button><button id="ptr">Clear and start over</button><p class="mut" id="ptm">Paste the results into the chat.</p>', true);
    $('ptc').onclick = async () => { try { await navigator.clipboard.writeText(report()); $('ptm').textContent = 'Copied.'; } catch (e) { $('ptm').innerHTML = '<pre></pre>'; $('ptm').firstChild.textContent = report(); } };
    $('pta').onclick = () => { const x = get(); x.auto = true; put(x); reload(!last.off); };
    $('ptr').onclick = () => { localStorage.removeItem(KEY); reload(false); };
  }
  function intro() {
    show('<h2>Phone memory test</h2><p class="big">Load a big table, leave for 1 minute, come back.</p><label class="sw">Memory saving <span><span id="ptv">' + (OFF ? 'off' : 'on') + '</span> <input type="checkbox" id="pts"' + (OFF ? '' : ' checked') + '></span></label><button class="go" id="ptg">Start</button><p class="mut">About 3 minutes. Nothing leaves your phone.</p>', true);
    $('pts').onchange = () => { const x = get(); x.flip = true; put(x); reload(!$('pts').checked); };
    $('ptg').onclick = () => run().catch((e) => { const s = get(); finish(Object.assign(s.cur || { off: OFF }, { err: String(e.message || e) })); });
  }
  async function run() {
    const s = get(); s.cur = { off: OFF, phase: 'loading' }; delete s.auto; put(s);
    busy('Loading the taxi file', 'Getting 1.5 million taxi trips. Keep this screen open.');
    const res = await fetch(FILE); if (!res.ok) throw new Error('could not get the test file (' + res.status + ')');
    const file = new File([await res.blob()], 'taxi-1p5m.zip'), dt = new DataTransfer(); dt.items.add(file);
    $('file').files = dt.files; $('file').dispatchEvent(new Event('change'));
    await W(1500); await until(() => !$('go').disabled, 'the Import button'); stored = null; $('go').click();
    const tick = setInterval(() => { const p = card.querySelector('p'); if (p && $('status').textContent) p.textContent = $('status').textContent; }, 300);
    try { await until(() => stored && stored.where, 'the table to be read and stored'); await until(() => !$('gridbox').hidden && !/still reading/.test($('gridinfo').textContent) && !$('go').disabled, 'the table'); } finally { clearInterval(tick); }
    busy('Sorting it', 'So there is something to bring back.');
    const head = [...document.querySelectorAll('#gridhead [data-sort]')].find((b) => /fare_amount/.test(b.title)); if (head) { head.click(); await until(() => /sorted by/.test($('gridinfo').textContent), 'the sort'); }
    await W(1000);
    const rows = +$('gridinfo').textContent.split(' of ')[0].replace(/\D/g, ''), before = await shot(rows);
    Object.assign(s.cur, { phase: 'ready' }); put(s);
    away(rows, before, s);
  }
  function away(rows, before, s, early) {
    show('<h2>Now leave this app</h2><p class="big">Open the camera and take a photo. Use one or two other apps. Come back after 1 minute.</p>' + (early ? '<p>You were away ' + early + ' s. Please leave again for a full minute.</p>' : '<p class="mut">Do not close this tab.</p>'), true);
    let left = 0, wall = 0;
    const vis = () => {
      if (document.visibilityState === 'hidden') { left = performance.now(); wall = Date.now(); park = unpark = null; s.cur.phase = 'away'; s.cur.left = wall; put(s); return; }
      if (!left) return; document.removeEventListener('visibilitychange', vis);
      const secs = Math.round((Date.now() - wall) / 1000);
      if (secs < NEED - 5) { s.cur.phase = 'ready'; put(s); return away(rows, before, s, secs); }
      back(rows, before, s, secs).catch((e) => finish(Object.assign(s.cur, { err: String(e.message || e) })));
    };
    document.addEventListener('visibilitychange', vis);
  }
  async function back(rows, before, s, secs) {
    const t0 = performance.now(); s.cur.phase = 'back'; s.cur.away = secs; put(s);
    card.style.display = 'none';
    const grid = $('gridrows'), sc = $('gridscroll'); $('gridbox').scrollIntoView();
    const old = grid.textContent;
    const moved = new Promise((res) => { const mo = new MutationObserver(() => { if (grid.textContent && grid.textContent !== old) { mo.disconnect(); requestAnimationFrame(() => setTimeout(() => res(Math.round(performance.now() - t0)), 0)); } }); mo.observe(grid, { childList: true, subtree: true }); setTimeout(() => { mo.disconnect(); res(null); }, 60000); });
    sc.scrollTop = Math.round((sc.scrollHeight - sc.clientHeight) * 0.6);
    const ms = await moved; card.style.display = '';
    s.cur.scroll = ms; s.cur.gave = park && park.ok ? 'yes' + (unpark ? (unpark.ok ? ', table brought back in ' + unpark.ms + ' ms' : ', bringing it back failed: ' + unpark.why) : '') : park ? 'no (' + park.why + ')' : 'no (the phone paused the page first)';
    put(s); busy('Checking the table', 'Comparing rows with the ones from before you left.');
    s.cur.same = (await shot(rows)) === before; put(s);
    show('<p class="big">Scroll the table with your finger. Does it look right?</p><button class="go" id="pty">Looks right</button><button id="ptn">Something is wrong</button>');
    $('pty').onclick = () => finish(Object.assign(s.cur, { looks: 'yes', phase: 'end' })); $('ptn').onclick = () => finish(Object.assign(s.cur, { looks: 'NO', phase: 'end' }));
  }
  addEventListener('load', () => {
    card = document.createElement('div'); card.id = 'pt'; document.body.appendChild(card);
    const s = get();
    if (s.cur) {   /* the page started again while a round was running: the phone (or a person) closed or reloaded the tab */
      const c = s.cur, when = { loading: 'while loading the file', ready: 'before you left', away: 'while you were away', back: 'just after you came back' }[c.phase] || c.phase;
      if (c.left && c.away == null) c.away = Math.round((Date.now() - c.left) / 1000);
      return finish(Object.assign(c, { closed: when + (document.wasDiscarded ? ' (the browser says it discarded the tab)' : '') }));
    }
    if (s.done.length && !s.auto && !s.flip && s.done[s.done.length - 1].off === OFF) return results();   /* a finished round is not lost by a reload */
    delete s.auto; delete s.flip; put(s);
    intro();
  });
})();
