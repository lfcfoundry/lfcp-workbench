'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const REB = !!window.__RB || /[?&]engine=rebuild/.test(location.search);   // the rebuilt engine (rb/): the public one-file page always uses it
  const worker = new Worker(window.__RB ? window.__RB['worker.js'] : REB ? '../rb/worker.js' + location.hash : (window.__WORKER_URL || './worker.js'));
  if (window.__KIDS) worker.postMessage({ __kids: window.__KIDS });
  // The rebuilt engine gives its memory back while the tab is hidden (rb/worker.js, park); the page only says when it is hidden or shown.
  if (REB) { const vis = () => worker.postMessage({ type: document.visibilityState === 'hidden' ? 'hidden' : 'shown' }); document.addEventListener('visibilitychange', vis); if (document.visibilityState === 'hidden') vis(); worker.addEventListener('message', (e) => { const m = e.data; if (m && (m.type === 'parked' || m.type === 'unparked')) window.__park = m; else if (m && m.type === 'nudge') new Blob(['x']).arrayBuffer().catch(() => {}); }); }
  if (REB) {   // the rebuild asks the page to start its helpers (Firefox can freeze a worker that starts its own, and a double-clicked file's workers cannot; same as rb/host.js)
    const hs = new Map(); worker.addEventListener('message', (e) => { const m = e.data; if (!m || typeof m !== 'object') return; if (m.type === 'rbSpawn') { const h = new Worker(window.__RB ? window.__RB[m.url.split(/[?#]/)[0]] : m.url), P = e.ports[0] || m.port; if (m.attach && window.__WORKER_URL && /app\/worker\.js/.test(m.url)) h.__stop = hostHelpers(h);   /* the current engine (Arrow, Excel and others) needs its helpers here too */ h.postMessage(m.attach ? { type: 'attachPort', port: P } : { t: '__rbport' }, [P]); hs.set(m.hid, h); } else if (m.type === 'rbKill') { const h = hs.get(m.hid); if (h) { if (h.__stop) h.__stop(); h.terminate(); hs.delete(m.hid); } } }); worker.postMessage({ type: 'rbHost', v: 2 });
  }
  /* a page opened from a file has an opaque origin, where a worker cannot start its own helpers: the worker asks, the page starts them and hands over ports (see mkWorker in worker.js) */
  function hostHelpers(w) {
    const hs = new Map(); let hid = 0;
    const spawn = (k) => { const ids = [], ports = []; for (let i = 0; i < k; i++) { const h = new Worker(window.__WORKER_URL), ch = new MessageChannel(), id = ++hid; h.postMessage({ type: 'attachPort', port: ch.port1 }, [ch.port1]); hs.set(id, h); ids.push(id); ports.push(ch.port2); } w.postMessage({ type: 'ports', ids, ports }, ports); };
    w.addEventListener('message', (e) => { const m = e.data || {}; if (m.type === 'helperKill') { const h = hs.get(m.id); if (h) { h.terminate(); hs.delete(m.id); } } else if (m.type === 'helperPool') spawn(m.n); });
    return () => { for (const h of hs.values()) h.terminate(); hs.clear(); };
  }
  if (window.__WORKER_URL && !REB) hostHelpers(worker);
  let seq = 0, active = null, last = null, busyN = 0, busyT = 0, datasetImporting = false; const waiters = new Map();
  const BUSY_LABELS = { import: 'Reading and checking the file…', open: 'Loading table…', query: 'Loading rows…', page: 'Loading rows…', picture: 'Building the table picture…', dots: 'Preparing row view…', export: 'Preparing CSV…', exportLfcp: 'Saving LFCP…', exportParquet: 'Saving Parquet…', compare: 'Preparing comparison…', 'compare-load': 'Preparing comparison…', 'page-prepare': 'Preparing the results page…' };
  const busyHold = (msg) => { if (msg.dry || ['mem', 'room', 'whyahead'].includes(msg.type)) return () => {}; busyN++; const label = msg.label || BUSY_LABELS[msg.type] || 'Working…'; $('busytext').textContent = label; if (busyN === 1) { clearTimeout(busyT); busyT = setTimeout(() => { if (busyN) $('busy').hidden = false; }, msg.immediate ? 45 : 100); } let ended = false; return () => { if (ended) return; ended = true; busyN = Math.max(0, busyN - 1); if (!busyN) { clearTimeout(busyT); $('busy').hidden = true; $('busytext').textContent = 'Working…'; } }; };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const iconPaths = { save: 'M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8', download: 'M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4', open: 'M14 4h6v6m-1-5-9 9M18 13v6H4V5h7', remove: 'm6 6 12 12M18 6 6 18' };
  const icon = (kind) => '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="' + (iconPaths[kind] || '') + '"></path></svg>';
  const fileStem = (value) => { let s = String(value || 'dataset').split(/[\\/]/).pop().replace(/^Data:\s*/i, ''); const internal = /\.json\.lfc$/i.test(s); s = s.replace(/\.json\.lfc$/i, '').replace(/\.(?:lfcp?|csv|tsv|txt|parquet|html|gz)$/i, ''); if (internal) s = s.replace(/-(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9]{8,10})$/i, ''); s = s.replace(/-view$/i, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, ''); return s || 'dataset'; };
  const readableName = (value) => fileStem(value).replace(/[._-]+/g, ' ').trim() || 'dataset';
  const fmt = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
  const status = (t, bad) => { $('status').textContent = t; $('status').className = bad ? 'bad' : ''; };
  function datasetTimer(label) {
    const el = $('loadtimer'), started = performance.now(); let ended = false;
    const elapsed = () => { const ms = performance.now() - started; return ms < 1000 ? Math.round(ms) + ' ms' : (ms < 10000 ? (ms / 1000).toFixed(1) : (ms / 1000).toFixed(0)) + ' s'; };
    const tick = () => { if (!ended) { el.hidden = false; el.textContent = label + ' · ' + elapsed(); } };
    tick(); const id = setInterval(tick, 100);
    return (result) => { if (ended) return; ended = true; clearInterval(id); el.hidden = false; el.textContent = result + ' · ' + elapsed(); };
  }
  const FR = self.FieldReport ? FieldReport.start({ name: 'lfcp-workbench', version: ($('ver') && $('ver').textContent) || '' }) : null;   /* hidden speed report and error log: five quick taps in the top-left corner (no network) */
  let f4Held = false; const f4Quiet = () => { if (F4ON && F3 && !f4Held && !f3W) { f4Held = true; F3.postMessage({ type: 'hold', on: true }); } };   /* the format 4 helper goes on practicing for up to 2.5 s after it has started: the first step or file ends that */
  const call = (msg) => { if (msg.type !== 'page' && msg.type !== 'list') f4Quiet(); if (F3Q && msg.type !== 'page' && msg.type !== 'list') { if (f3T) f3Later(1500); else if (f3W) { f3Hold(1); const p0 = call0(msg); p0.then(() => f3Hold(-1), () => f3Hold(-1)); return p0; } } return call0(msg); };
  const ASKS = new Set(['page', 'list', 'export', 'exportLfcp', 'exportParquet', 'exportSummary', 'groupby', 'find', 'why', 'picture', 'rules', 'mem']); let anyGen = 0;   /* anyGen: goes up with every step that may change what the table holds or shows (all but these) */
  let due = null;   /* the browser copy of the Save now being written: asked for before any later step, so it holds the same rows as the download */
  const call0 = (msg) => { if (!ASKS.has(msg.type) && !(msg.type === 'edit' && msg.rows && !msg.cells)) { if (due) due(); anyGen++; } if (VIEWMSG.has(msg.type)) { viewGen++; if (msg.type === 'query') qState = qKey(msg); else if (msg.type === 'open') { openName = msg.name; qState = qKey({}); } else dataGen++; } const p = new Promise((resolve, reject) => { const id = 'j' + (++seq), t0 = performance.now(), finish = busyHold(msg), done = (r) => { finish(); if (r && r.type !== 'error') FR && FR.time(msg.type, performance.now() - t0); resolve(r); }; waiters.set(id, done); try { worker.postMessage(Object.assign({ id }, msg)); } catch (e) { waiters.delete(id); finish(); reject(e); } }); if (!msg.dry && msg.type !== 'list') p.then(schedulePre, schedulePre); return p; };
  // Save made ahead (format 3 download): once the open table has sat still for 2 s, the worker builds the view's Save in memory (dry: no library entry)
  // and the format 3 helper packs it; a Save tapped later downloads that file at once. It is used only while what the view shows is the same (viewSig:
  // table, filters, sort, no new column or data since), and only if the worker confirms it still holds that same Save (reused), so opening the table just
  // imported or setting the same filter again keeps it, and every real change (filter, sort, new column, delete, import) leaves it unused.
  const VIEWMSG = new Set(['open', 'query', 'derive', 'delete', 'gen', 'genclean', 'import']);
  let viewGen = 0, pre = null, preT = 0, preBusy = null, dataGen = 0, openName = null, qState = '', saveBusy = 0;   // preBusy: the Save made ahead now running ({ g, p })
  const qKey = (m) => { const f = Object.create(null); for (const k of Object.keys(m.filters || {}).sort()) if (m.filters[k]) f[k] = m.filters[k]; return JSON.stringify({ f, s: m.sort && m.sort.col != null ? m.sort : null }); };
  const viewSig = () => dataGen + '|' + openName + '|' + qState;
  function schedulePre() { clearTimeout(preT); if (REB || /[?&]noprepack=1/.test(location.search)) return;   /* the rebuild does not answer a dry Save (it would keep a file every time); it has its own Save made ahead */ preT = setTimeout(prePack, 2000); }
  async function prePack() {
    if (preBusy || saveBusy || (pre && pre.g === viewSig()) || !G.cols.length || active) return; const g = viewSig(); let done, doneW; preBusy = { g, p: new Promise((r) => (done = r)), w: new Promise((r) => (doneW = r)) };
    try { const r = await call({ type: 'exportLfcp', dry: true }); doneW(); window.__preLast = { type: r.type, g, viewGen, ep: r.ep, epNow: r.epNow, ms: r.ms, msg: r.message }; if (r.type !== 'exportedLfcp' || g !== viewSig() || !r.dryId) return; /* dryId: the worker kept it (no step changed the rows while it was built) */ const b3 = await toFormat3(r); if (g === viewSig()) pre = { g, b3, rows: r.rows, dryId: r.dryId }; }
    catch { /* a Save made ahead is only a head start: the Save itself still works */ } finally { preBusy = null; doneW(); done(); }
  }
  const table = (rows, keys) => rows.length ? '<div class="wrap"><table><thead><tr>' + keys.map((k) => '<th>' + esc(k) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + keys.map((k) => '<td title="' + esc(r[k]) + '">' + esc(r[k]) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '<p>No rows.</p>';

  // Nothing waits forever without saying so. While a call is unanswered the engine is asked every 5 s whether it is alive. After 45 s of silence, or 2 minutes of an import
  // with no progress (a helper that never starts), the page says so, offers to keep waiting, and takes the words back when the engine gets on again.
  const STUCK = 'No answer for a while. With a very large file you can keep waiting. If nothing changes, reload the page and try again; tables already saved in this browser are kept.';
  let quiet = 0, idle = 0, before = null;
  const unstick = () => { if (before !== null && $('status').textContent === STUCK) status(before[0], before[1]); before = null; };
  setInterval(() => { if (!waiters.size) { quiet = idle = 0; unstick(); return; } quiet++; idle = $('prog').hidden ? 0 : idle + 1; if ((quiet > 9 || idle > 24) && before === null) { before = [$('status').textContent, $('status').classList.contains('bad')]; status(STUCK, true); } worker.postMessage({ type: 'ping' }); }, 5000);
  worker.onmessage = (e) => {
    const m = e.data || {}; quiet = 0; if (m.type !== 'pong') { idle = 0; unstick(); } else if (idle <= 24) unstick();
    if (m.type === 'progress') { if (!active) return;   /* a table put back after a canceled file is read again: its counts are not news */ $('prog').value = m.total ? m.bytes / m.total : 0; status(m.rows.toLocaleString() + ' rows · ' + fmt(m.bytes) + ' of ' + fmt(m.total)); return; }
    if (m.type === 'askbig') { const gb = (m.bytes / 1073741824).toFixed(1); worker.postMessage({ type: 'bigok', id: m.id, ok: confirm(m.known ? 'This file unpacks to about ' + gb + ' GB, which may be more than this device can hold. Open it anyway?' : 'This .gz file has unpacked past ' + gb + ' GB and its full size is not known. Keep going?') }); return; }
    if (m.type === 'preview') { if (!liveHook) previewOpen(m); return; }   // the first rows are in: the grid opens now, the row count grows until the file is read
    if (m.type === 'notice' && m.bad) { status(m.text, true); refresh(); return; }
    if (m.type === 'notice' && m.renamed) { renNote = 'Repeated or blank headings were renamed so every column keeps its own values: ' + m.renamed.slice(0, 8).join(', ') + (m.renamed.length > 8 ? ', and ' + (m.renamed.length - 8) + ' more' : '') + '.'; return; }
    if (m.type === 'notice') { encNote = m.text || ''; if (m.widths) fwGuess = m.widths; return; }
    if (m.type === 'earlyChart') { if (m.off) ecHide(); else if (!ecFinal) ecDraw(m.key, m.bars, m.rows, false); return; }
    if (m.type === 'previewGrow') { if (G.preview) previewGrow(m); return; }
    if (m.type === 'live') { ecLive(); openName = m.name; qState = qKey({}); dataGen++; }   // the imported table is the view now, with no filter or sort
    if (m.type === 'live' && G.preview && !liveHook) { liveSeen = performance.now(); liveDone = finishPreview(m); return; }
    if (m.type === 'live') { liveSeen = performance.now(); liveDone = (liveHook || ((x) => { status('Ready to use. Storing a copy in this browser…'); return openGrid(x.name); }))(m); return; }   // the worker has parsed the file and keeps the columns: the grid can open before the save ends
    if (m.type === 'liveclosed') { G.preview = false; $('gridbox').hidden = true; return; }
    if (m.type === 'stored' && m.where) { keepShow(m); listSoon(); return; }   // where a Save or an import copy really ended up, once its write finished or failed
    const w = waiters.get(m.id); if (w) { waiters.delete(m.id); w(m); }
  };
  // Honest storage state: one plain line under the status saying where the newest file is kept, and the saved list shows space used and whether the browser may clear it.
  const KEPT = new Map(); let keepLast = '', persistAsked = false;
  const WHY = { nostorage: 'This browser gives the page no lasting storage here.', full: "The browser's space for this site is full. Delete saved files below or download this one.", big: 'The file is too big to keep in this tab.' };
  function keepText(m) {
    const why = m.why ? ' ' + (WHY[m.why] || 'The browser said: ' + m.why + '.') : '';
    return m.where === 'browser' ? 'Kept in this browser. It stays after you close the tab' + (keepSafe ? '.' : ', but the browser may clear it when space runs low, so download anything you need to keep.')
      : m.where === 'tab' ? 'Kept in this tab only: it is gone when the tab closes. Download it to keep it.' + why
      : m.where === 'unlisted' ? 'Written to this browser but missing from the saved list. Use Recover under "Saved in this browser".' + why
      : 'Not kept in this browser.' + why;
  }
  let keepSafe = false;
  let listT = 0; const listSoon = () => { const q = seq; clearTimeout(listT); listT = setTimeout(() => (waiters.size || q !== seq ? listSoon() : refresh()), 2000); };   // the new table joins the saved list once nothing has been asked for 2 s (reading the list during the first steps slows them)
  function keepShow(m) { if (m.name) KEPT.set(m.name, m); keepLast = m.name || ''; const k = $('keep'); if (k) { k.hidden = false; k.textContent = keepText(m); k.className = m.where === 'browser' ? '' : 'bad'; } if (m.where === 'unlisted') refresh(); else spaceLine(); }   /* no saved-list call here: a list read while the first steps run cost Chromium's first summary up to 17% */
  function askKeep() {   // first Save: ask the browser to keep saved files when space runs low (Firefox shows a small prompt; Chromium decides by itself). Not awaited: the Save does not wait for it.
    if (persistAsked || !navigator.storage || !navigator.storage.persist || /[?&]nopersist/.test(location.search)) return; persistAsked = true;
    navigator.storage.persisted().then((p) => p || navigator.storage.persist()).then((p) => { keepSafe = !!p; }).catch(() => {});
  }
  // Early chart: a gray DRAFT of the most common values in the first rows while the file is read, then the same chart in blue with the counts of every row.
  let ecFinal = false, ecKey = '';
  function ecHide() { $('earlychart').hidden = true; ecFinal = false; ecKey = ''; }
  function ecDraw(key, bars, rows, final) {
    ecKey = key; const sec = $('earlychart'); sec.hidden = false; sec.className = final ? 'final' : '';
    const mx = Math.max(1, ...bars.map((b) => b[1]));
    $('ecnote').innerHTML = (final ? '' : '<span class="ecbadge">DRAFT</span>') + 'Most common values in <b>' + esc(key) + '</b>, ' + (final ? 'all ' + rows.toLocaleString() + ' rows.' : 'first ' + rows.toLocaleString() + ' rows so far. It turns blue when the whole file is read.');
    $('ecbars').innerHTML = bars.map((b) => '<div class="ecrow"><span title="' + esc(b[0]) + '">' + esc(b[0] || '(empty)') + '</span><div><i></i></div><b>' + b[1].toLocaleString() + '</b></div>').join('');
    $('ecbars').querySelectorAll('i').forEach((el, j) => { el.style.width = (100 * bars[j][1] / mx).toFixed(1) + '%'; });   // set from script: the page's style rules forbid inline style attributes
  }
  async function ecLive() {
    if (!ecKey || ecFinal) return; const key = ecKey; ecFinal = true;
    try { const r = await call({ type: 'groupby', key, aggs: [{ fn: 'count' }], filters: {} }); if (r.type === 'grouped') ecDraw(key, r.rows.slice(0, 8).map((x) => [x[0], +x[1]]), r.rowsUsed, true); else ecHide(); } catch { ecHide(); }
  }
  let fwGuess = '', fwAuto = false, liveHook = null, liveDone = null, liveSeen = 0, encNote = '', renNote = '', renFor = null;
  worker.onerror = (e) => status('Worker stopped: ' + (e.message || 'unknown error'), true);

  const workingRules = new Map(); let headerRow = -1;
  const WORK_ACTIONS = [
    ['keep', 'Keep loaded value'], ['text', 'Convert to text'], ['number', 'Convert to number'], ['integer', 'Convert to whole number'], ['latitude', 'Convert to latitude'], ['longitude', 'Convert to longitude'],
    ['trim', 'Trim text'], ['upper', 'Uppercase text'], ['lower', 'Lowercase text'], ['first', 'First character'], ['length', 'Text length'],
    ['year', 'Extract year'], ['month', 'Extract month'], ['day', 'Extract day'], ['hour', 'Extract hour'], ['minute', 'Extract minute'],
  ];
  const WORK_ACTION_LABEL = Object.fromEntries(WORK_ACTIONS);
  const workActionsFor = (c) => {
    const base = WORK_ACTIONS.slice(0, 2);
    if (['string', 'number', 'integer'].includes(c.type)) base.push(...WORK_ACTIONS.slice(2, 6));
    if (c.type === 'string') base.push(...WORK_ACTIONS.slice(6));
    else if (c.type === 'date') base.push(...WORK_ACTIONS.slice(11));
    return base;
  };
  const workingColumnName = (c, r) => {
    const base = `${c.name} (${WORK_ACTION_LABEL[r.action] || r.action})`;
    const d = last && last.dataset, used = new Set(d ? [...d.columns.map((x) => x.name), ...headerNamesFor(d)] : []); let name = base, n = 2;
    while (used.has(name)) name = base + ' ' + n++;
    return name;
  };
  function headerNamesFor(d) {
    if (headerRow < 0 || !d.sample || !d.sample[headerRow]) return d.columns.map((c) => c.name);
    const row = d.sample[headerRow], used = new Set();
    return d.columns.map((c, i) => { const raw = String(row[c.name] ?? '').trim(), base = raw || 'Column ' + (i + 1); let name = base, n = 2; while (used.has(name)) name = base + ' (' + n++ + ')'; used.add(name); return name; });
  }
  const previewFormats = (c, action) => {
    const out = [['auto', 'As stored']];
    if (['string', 'number', 'integer'].includes(c.type) || ['number', 'integer', 'latitude', 'longitude'].includes(action)) out.push(['general', 'General number'], ['fixed', 'Fixed decimal places'], ['scientific', 'Scientific notation'], ['percent', 'Percent']);
    if (action === 'latitude' || action === 'longitude' || c.coordinate === 'latitude' || c.coordinate === 'longitude') out.push(['degrees', 'Decimal degrees'], ['dm', 'Degrees and decimal minutes'], ['dms', 'Degrees, minutes, seconds']);
    if (c.type === 'date') out.push(['date', 'Date'], ['datetime', 'Date and time']);
    return out;
  };
  const precisionFormats = new Set(['fixed', 'degrees', 'dm', 'dms']);
  function fillHeaderRows(d) {
    const select = $('headerrow'), count = Math.min(d.sample.length, Math.max(0, d.rows - 1), 20), names = ['<option value="-1">Keep imported column names</option>'];
    for (let i = 0; i < count; i++) { const row = d.sample[i], label = d.columns.slice(0, 4).map((c) => String(row[c.name] ?? '').trim() || '(empty)').join(' · ') + (d.columns.length > 4 ? ' · …' : ''); names.push('<option value="' + i + '">Row ' + (i + 1) + ': ' + esc(label.slice(0, 90)) + '</option>'); }
    select.innerHTML = names.join(''); select.value = '-1'; headerRow = -1;
  }
  function renderFormatControls(d) {
    const sourceNames = headerNamesFor(d);
    $('cols').innerHTML = '<div class="colmap">' + d.columns.map((c, i) => {
      const r = workingRules.get(i) || { action: 'keep', view: 'auto', precision: '' }, options = previewFormats(c, r.action);
      const actions = workActionsFor(c), actionOptions = actions.map(([value, label]) => '<option value="' + value + '"' + (r.action === value ? ' selected' : '') + '>' + label + '</option>').join('');
      const viewOptions = options.map(([value, label]) => '<option value="' + value + '"' + (r.view === value ? ' selected' : '') + '>' + label + '</option>').join('');
      const type = (c.coordinate ? c.coordinate + ' · ' : '') + c.type + (c.decimals ? ' (' + c.decimals + ' dp)' : '');
      const rows = previewSample && previewSample.length ? previewSample : d.sample || [], exampleRow = rows.find((row) => row && row[c.name] != null && String(row[c.name]).trim() !== ''), example = exampleRow ? String(exampleRow[c.name]) : '(empty)', exampleText = example.length > 96 ? example.slice(0, 93) + '…' : example;
      const precision = precisionFormats.has(r.view);
      return '<div class="colmap-row"><div class="colmap-source"><b>' + esc(sourceNames[i]) + '</b><small>' + esc(type) + '</small><small class="colmap-example" title="Example: ' + esc(example.slice(0, 500)) + '">Example: ' + esc(exampleText) + '</small></div>' +
        '<label class="colmap-control"><span>Work as</span>' + (c.working ? '<em>Already converted</em>' : '<select data-work-action="' + i + '">' + actionOptions + '</select>') + '</label>' +
        '<label class="colmap-control"><span>Preview</span><select data-work-view="' + i + '">' + viewOptions + '</select></label>' +
        '<label class="colmap-control colmap-precision"' + (precision ? '' : ' hidden') + '><span>Places</span><input data-work-precision="' + i + '" type="number" min="0" max="15" step="1" value="' + esc(r.precision) + '" placeholder="Auto" aria-label="Preview precision for ' + esc(c.name) + '"' + (precision ? '' : ' disabled') + '></label></div>';
    }).join('') + '</div>';
  }
  function convertPreviewValue(value, rule, c) {
    if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return '';
    const text = String(value ?? '');
    if (rule.action === 'text') return text;
    if (rule.action === 'number' || rule.action === 'integer' || rule.action === 'latitude' || rule.action === 'longitude') {
      const clean = text.trim(); if (!clean || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(clean)) return '';
      const n = Number(clean), limit = rule.action === 'latitude' ? 90 : rule.action === 'longitude' ? 180 : Infinity;
      return Number.isFinite(n) && n >= -limit && n <= limit && (rule.action !== 'integer' || Number.isSafeInteger(n)) ? n : '';
    }
    if (rule.action === 'trim') return text.trim();
    if (rule.action === 'upper') return text.toUpperCase();
    if (rule.action === 'lower') return text.toLowerCase();
    if (rule.action === 'first') return text ? String.fromCodePoint(text.codePointAt(0)) : '';
    if (rule.action === 'length') return text.length;
    if (['year', 'month', 'day', 'hour', 'minute'].includes(rule.action)) {
      if (c && c.type === 'date' && typeof value === 'number') {
        const date = new Date(value * 1000); if (!Number.isFinite(date.getTime())) return '';
        const parts = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes() };
        return parts[rule.action];
      }
      const at = { year: 0, month: 5, day: 8, hour: 11, minute: 14 }[rule.action], size = rule.action === 'year' ? 4 : 2;
      if (text.length < at + size || !/^\d+$/.test(text.slice(at, at + size))) return '';
      return Number(text.slice(at, at + size));
    }
    return value ?? '';
  }
  function formatPreviewValue(value, rule, c) {
    if (value == null || value === '') return '';
    const pText = String(rule.precision ?? '').trim(), p = pText === '' ? null : Math.max(0, Math.min(15, Number(pText) | 0));
    if (rule.view === 'auto') return value;
    if (rule.view === 'date' || rule.view === 'datetime') {
      const date = new Date(String(value)); if (!Number.isFinite(date.getTime())) return value;
      return new Intl.DateTimeFormat(undefined, rule.view === 'date' ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
    }
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isFinite(n)) return value;
    if (rule.view === 'general') return new Intl.NumberFormat(undefined, { maximumSignificantDigits: 15, useGrouping: false }).format(n);
    if (rule.view === 'fixed') return p == null ? String(n) : n.toFixed(p);
    if (rule.view === 'scientific') return p == null ? n.toExponential() : n.toExponential(p);
    if (rule.view === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', maximumSignificantDigits: 15 }).format(n);
    if (rule.view === 'degrees') return (p == null ? String(n) : n.toFixed(p)) + '°';
    if (rule.view === 'dm' || rule.view === 'dms') {
      const coordinate = rule.action === 'latitude' || rule.action === 'longitude' ? rule.action : c.coordinate;
      const hemi = coordinate === 'latitude' ? (n < 0 ? 'S' : 'N') : (n < 0 ? 'W' : 'E');
      let degrees = Math.floor(Math.abs(n)), minutes = (Math.abs(n) - degrees) * 60;
      if (rule.view === 'dm') {
        if (p != null) minutes = Number(minutes.toFixed(p));
        if (minutes >= 60) { degrees++; minutes = 0; }
        return degrees + '° ' + minutes + '′ ' + hemi;
      }
      let wholeMinutes = Math.floor(minutes), seconds = (minutes - wholeMinutes) * 60;
      if (p != null) seconds = Number(seconds.toFixed(p));
      if (seconds >= 60) { wholeMinutes++; seconds = 0; }
      if (wholeMinutes >= 60) { degrees++; wholeMinutes = 0; }
      return degrees + '° ' + wholeMinutes + '′ ' + seconds + '″ ' + hemi;
    }
    return value;
  }
  let previewSample = null;
  function renderFormatPreview(d, samples) {
    const names = headerNamesFor(d), rows = headerRow >= 0 ? d.sample.slice(headerRow + 1) : (samples || d.sample), keys = names.slice(0, 12);
    const dest = (i, c, rule) => workingColumnName(Object.assign({}, c, { name: names[i] }), rule);
    for (const [i, rule] of workingRules) { const c = d.columns[i]; if (!c) continue; if (!keys.includes(names[i])) keys.push(names[i]); if (rule.action !== 'keep') { const name = dest(i, c, rule); if (!keys.includes(name)) keys.push(name); } }
    for (let i = 0; i < d.columns.length; i++) if (d.columns[i].working && !keys.includes(names[i])) keys.push(names[i]);
    $('preview').innerHTML = table(rows.map((row) => {
      const out = Object.create(null); for (let i = 0; i < d.columns.length; i++) out[names[i]] = row[d.columns[i].name] ?? '';
      for (const [i, rule] of workingRules) {
        const c = d.columns[i]; if (!c) continue;
        if (rule.action === 'keep') out[names[i]] = formatPreviewValue(row[c.name], rule, c);
        else out[dest(i, c, rule)] = formatPreviewValue(convertPreviewValue(row[c.name], rule, c), rule, c);
      }
      return out;
    }), keys);
  }
  $('cols').addEventListener('change', (e) => {
    const t = e.target, i = +(t.dataset.workAction ?? t.dataset.workView ?? t.dataset.workPrecision); if (!Number.isInteger(i)) return;
    const row = $('cols').querySelectorAll('.colmap-row')[i], prior = workingRules.get(i) || { action: 'keep', view: 'auto', precision: '' };
    const rule = { ...prior };
    if (t.dataset.workAction !== undefined) rule.action = t.value;
    if (t.dataset.workView !== undefined) rule.view = t.value;
    if (t.dataset.workPrecision !== undefined) rule.precision = t.value;
    const c = last && last.dataset && last.dataset.columns[i];
    if (c && !previewFormats(c, rule.action).some(([value]) => value === rule.view)) rule.view = 'auto';
    if (row) {
      const action = row.querySelector('[data-work-action]'), view = row.querySelector('[data-work-view]'), precision = row.querySelector('[data-work-precision]');
      if (t.dataset.workAction !== undefined || t.dataset.workView !== undefined) {
        const formats = previewFormats(c, rule.action);
        if (view) view.innerHTML = formats.map(([value, label]) => '<option value="' + value + '"' + (rule.view === value ? ' selected' : '') + '>' + label + '</option>').join('');
      }
      if (precision) { precision.disabled = !precisionFormats.has(rule.view); precision.closest('label').hidden = precision.disabled; }
      if (action) action.value = rule.action;
    }
    if (rule.action === 'keep' && rule.view === 'auto') workingRules.delete(i); else workingRules.set(i, rule);
    const d = last && last.dataset; if (d) { $('sampledetails').open = true; renderFormatPreview(d, previewSample || d.sample); }
    const hasWork = [...workingRules.values()].some((r) => r.action !== 'keep');
    $('applyworking').disabled = !hasWork && headerRow < 0;
    $('workingmsg').textContent = headerRow >= 0 ? `Row ${headerRow + 1} will supply the saved column names; that row and earlier rows are omitted from the converted LFCP.` : hasWork ? 'Conversions are previewed as new working columns; loaded columns stay intact. Preview formatting changes how values look here without rounding stored numbers.' : workingRules.size ? 'Preview formatting changes how values look here; it does not change the loaded value.' : '';
  });
  $('headerrow').addEventListener('change', () => {
    headerRow = Number($('headerrow').value); if (!Number.isInteger(headerRow) || headerRow < 0) headerRow = -1;
    const d = last && last.dataset; if (!d) return;
    if (headerRow >= 0) { $('samplemode').value = 'first'; $('samplemode').disabled = true; previewSample = d.sample; $('samplemsg').textContent = ''; }
    else { $('samplemode').disabled = false; previewSample = d.sample; }
    renderFormatControls(d); renderFormatPreview(d, previewSample);
    const hasWork = [...workingRules.values()].some((r) => r.action !== 'keep'); $('applyworking').disabled = !hasWork && headerRow < 0;
    $('workingmsg').textContent = headerRow >= 0 ? `Row ${headerRow + 1} will supply the saved column names; that row and earlier rows are omitted from the converted LFCP.` : hasWork ? 'Conversions are previewed as new working columns; the loaded columns stay intact.' : '';
    setHeaderPreview(headerRow).catch((e) => status('Could not update the header preview: ' + (e.message || e), true));
  });
  function show(d, extra) { sampleSeq++; G.saved = d.name;
    clearHeaderPreview();
    last = { dataset: d, extra: extra || null }; previewSample = d.sample;
    workingRules.clear(); $('applyworking').disabled = true; $('workingmsg').textContent = '';
    $('result').hidden = false;
    $('resultdetails').open = !!(extra && extra.saved); $('sampledetails').open = false; $('samplemode').value = 'first'; $('samplemode').disabled = false; $('samplemsg').textContent = ''; fillHeaderRows(d);
    $('summary').textContent = d.saved ? `${d.rows.toLocaleString()} rows, ${d.columns.length} columns. Saved as LFCP in this browser. You can preview or convert columns below.` : `${d.source}: ${d.rows.toLocaleString()} rows, ${d.columns.length} columns, ${fmt(d.bytes)} stored, delimiter ${d.delimiter}, checked by ${d.validation.level}. Kept in: ${d.storage}. ${d.ms} ms total.`;
    renderFormatControls(d); renderFormatPreview(d);
  }
  let sampleSeq = 0;
  /* a changed cell: "First rows", the header row choices and the format preview read the first rows again, so none shows an old value */
  async function resample() {
    const d = last && last.dataset; if (!d || d.name !== G.name || !d.sample || !d.sample.length) return;
    const mine = ++sampleSeq, r = await call({ type: 'page', start: 0, count: d.sample.length, raw: true });
    if (r.type === 'error' || mine !== sampleSeq || !last || last.dataset !== d || headerRow >= 0) return;
    d.sample = r.rows.map((row) => Object.fromEntries(G.cols.map((c, i) => [c.name, row[i]]))); previewSample = d.sample; $('samplemode').value = 'first';
    fillHeaderRows(d); renderFormatControls(d); renderFormatPreview(d);
  }
  async function showRandomSample() {
    const source = last, d = source && source.dataset; if (!d) return;
    const mine = ++sampleSeq, count = Math.min(20, d.rows), chosen = new Set();
    if (!count) { $('preview').innerHTML = '<p>No rows.</p>'; return; }
    $('samplemsg').textContent = 'Choosing rows…';
    while (chosen.size < count) chosen.add(Math.floor(Math.random() * d.rows));
    const indexes = [...chosen];
    // Keep the sample's presentation random too. Sorting these indexes made a valid random
    // selection look like the first rows of an already-sorted file.
    for (let i = indexes.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [indexes[i], indexes[j]] = [indexes[j], indexes[i]]; }
    let rows;
    try { rows = await Promise.all(indexes.map(async (start) => {
      const r = await call({ type: 'page', start, count: 1, raw: true });
      if (r.type === 'error' || !r.rows || !r.rows[0]) throw new Error(r.message || 'A row could not be read.');
      return r.rows[0];
    })); } catch (e) {
      if (mine === sampleSeq && last === source && $('samplemode').value === 'random') $('samplemsg').textContent = 'Could not get a random sample: ' + (e.message || e);
      return;
    }
    if (mine !== sampleSeq || last !== source || $('samplemode').value !== 'random') return;
    previewSample = rows.map((r) => Object.fromEntries(G.cols.map((c, i) => [c.name, r[i]])));
    renderFormatControls(d); renderFormatPreview(d, previewSample);
    $('samplemsg').textContent = `A random sample of ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} from ${d.rows.toLocaleString()}.`;
  }
  $('samplemode').addEventListener('change', () => {
    if ($('samplemode').value === 'random') showRandomSample();
    else { sampleSeq++; previewSample = last && last.dataset && last.dataset.sample; const d = last && last.dataset; if (d) { renderFormatControls(d); renderFormatPreview(d, previewSample); } $('samplemsg').textContent = ''; }
  });
  async function refresh(force = false) {
    if (!force && $('panel-saved').hidden) return;
    const r = await call({ type: 'list' }), host = $('saved');
    if (r.message) { host.textContent = r.message; return; }
    const rec = r.incomplete.filter((o) => o.why !== 'decimals'), dec = r.incomplete.filter((o) => o.why === 'decimals');
    host.innerHTML = (r.storage && r.storage.startsWith('memory') ? '<p class="saved-warning">This browser has no persistent storage API here, so datasets are kept in memory and disappear when the tab closes.</p>' : '') +
      (r.datasets.length ? r.datasets.map((d) => '<article class="saved-card"><div><h3>' + esc(readableName(d.name)) + '</h3><p>' + d.rows.toLocaleString() + ' rows · ' + esc(fmt(d.bytes)) + (d.source ? ' · Imported from ' + esc(String(d.source).split(/[\\/]/).pop()) : '') + '</p></div><div class="saved-actions"><button data-open="' + esc(d.name) + '">' + icon('open') + 'Open</button><button class="delete" data-del="' + esc(d.name) + '">' + icon('remove') + 'Delete</button></div></article>').join('') : '<p>No datasets saved in this browser yet.</p>') +
      (rec.length ? '<div class="saved-warning"><p>These files are missing from the list. Recover checks whether each saved file is complete.</p><div class="saved-recovery">' + rec.map((o) => '<span>' + esc(readableName(o.name)) + ' · ' + esc(fmt(o.bytes)) + '</span><button data-rec="' + esc(o.name) + '">' + icon('open') + 'Recover</button><button class="delete" data-del="' + esc(o.name) + '">' + icon('remove') + 'Remove</button>').join('') + '</div></div>' : '') +
      (dec.length ? '<div class="saved-warning"><p>These tables are complete, but their decimal-point information was lost with the saved list. Import the original files again to use them.</p><ul>' + dec.map((o) => '<li>' + esc(readableName(o.name)) + '</li>').join('') + '</ul></div>' : '') + '<p id="space" class="saved-space"></p>';
    host.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', async () => { if (SAVERUN.size) await savesDone(); await openGrid(b.dataset.open, { showResult: true }); activateTab('workbench'); }));
    host.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { const x = await call({ type: 'delete', name: b.dataset.del }); if (x.type === 'error') status('The table could not be deleted: ' + x.message, true); else editForget(b.dataset.del); await refresh(true); }));
    host.querySelectorAll('[data-rec]').forEach((b) => b.addEventListener('click', async () => { const x = await call({ type: 'recover', name: b.dataset.rec }); status(x.type === 'error' ? x.message : 'Recovered ' + readableName(x.name) + ': ' + x.rows.toLocaleString() + ' rows. It is back in the list.', x.type === 'error'); await refresh(true); }));
    spaceLine(r.storage);
  }
  async function spaceLine(where) {   // space used and left, and whether the browser may clear saved files; asked after the list is drawn, so nothing waits on it
    const el = $('space'); if (!el) return;
    if (!navigator.storage || !navigator.storage.estimate || (where && where.startsWith('memory'))) { el.textContent = ''; return; }
    try { const [e, p] = await Promise.all([navigator.storage.estimate(), navigator.storage.persisted ? navigator.storage.persisted() : false]); keepSafe = !!p;
      const left = Math.max(0, (e.quota || 0) - (e.usage || 0)), low = e.quota && left < 0.1 * e.quota;
      el.textContent = 'Space: ' + fmt(e.usage || 0) + ' used, about ' + fmt(left) + ' left for this site. ' + (p ? 'The browser has agreed to keep saved files.' : 'The browser may clear saved files when the computer runs low on space.');
      el.className = low ? 'bad' : '';
    } catch { el.textContent = ''; } }
  /* A Save or export reads its rows from the worker's helpers, and a new file or another table ends them. Before (Dec 25), a file picked 0.06 s after Save gave a saved file with 0 rows under the new
     table's name. Now the new file waits until every running Save or export has its answer; Stop drops the waiting file. #nosavewait = as before */
  const SAVERUN = new Set();
  // Compare holds its place in this set before waiting; exclude that hold so new imports wait without making the export wait on itself.
  const saveHold = () => { const h = {}; h.p = new Promise((r) => { h.end = () => { SAVERUN.delete(h); r(); }; }); SAVERUN.add(h); h.end.hold = h; return h.end; };
  const savesDone = async (skip = null) => { while ([...SAVERUN].some((h) => h !== skip) && !/nosavewait/.test(location.hash)) { if (due) due(); status('Finishing the Save first…'); await Promise.all([...SAVERUN].filter((h) => h !== skip).map((h) => h.p)); } };
  let importWait = null;
  async function runImport(file, inline, opts) {
    if (SAVERUN.size) { $('go').disabled = true; $('cancel').hidden = false; let stop; const w = { stop: new Promise((r) => { stop = () => r(true); }) }; w.end = stop; const before = importWait; importWait = { end: () => { if (before) before.end(); stop(); } }; const mine = importWait;
      const stopped = await Promise.race([savesDone().then(() => false), w.stop]); if (importWait === mine) importWait = null;
      if (stopped) { $('cancel').hidden = true; $('go').disabled = !$('file').files.length; status('Canceled. Nothing was kept.'); return { type: 'canceled' }; } }
    const loadDone = busyHold({ type: 'import', immediate: true }), wasImporting = datasetImporting, stopTimer = datasetTimer('Loading dataset'); let loadOutcome = 'Dataset load stopped'; datasetImporting = true;
    try {
    ecHide(); f3In++; anyGen++; last4 = null; if (f3Pre && F3 && file && file.size > 3e8) { f3End('a big file needs the memory'); f3Pre = false; }   /* as before: made again after the table is open */
    f4Quiet(); const h0 = f3W && !!F3; if (h0) f3Hold(1);   /* the Save helper's practice waits while a file is read */
    $('go').disabled = true; $('cancel').hidden = false; $('prog').hidden = false; $('prog').value = 0;
    const id = 'j' + (++seq); active = id; renNote = '';
    let res = null, f4In = null;
    if (await isLfcp1(file)) res = { type: 'error', message: 'This is an LFCP format 1 file saved by a Workbench from before Dec 23, 2026, which this page does not open as a file (its decimal columns lack their decimal places); tables kept in this browser still open from the list below.' };   // before, it was read as text and refused as binary data
    else if (await isLfcpTable(file)) {   // an LFCP format 3 file: the format 3 helper reads it into CSV text for the normal import (format 2 is refused there with one plain sentence)
      status('Reading the LFCP file…');
      try { const x = F4ON ? await openOld(file) : await f3Call({ type: 'open', file }); encNote = (x.note ? x.note + ' ' : '') + 'Read ' + x.rows.toLocaleString('en-US') + ' rows and ' + x.columns + ' columns from the LFCP format 3 file.'; if (!x.rows) throw new Error('This LFCP file has no rows.'); file = new File(x.parts, String(file.name).replace(/(\.json)?\.lfcp?$/i, '') + '.csv', { type: 'text/csv' }); }
      catch (e) { res = { type: 'error', message: String(e && e.message || e) }; }
    }
    else if (await isF4(file)) {   // an LFCP format 4 file: its helper reads it into CSV text for the normal import; changed cells and undo steps in it are put back once the table is open
      status('Reading the LFCP file…');
      try { if (!F4ON) throw new Error('This is an LFCP format 4 file, which only the new engine opens.'); const x = await f3Call({ type: 'open', file }); if (!x.rows) throw new Error('This LFCP file has no rows.'); f4In = x.over || x.hist ? { over: x.over || [], hist: x.hist } : null;
        encNote = 'Read ' + x.rows.toLocaleString('en-US') + ' rows and ' + x.columns + ' columns from the LFCP format 4 file.' + (x.extra.length ? ' It also holds other parts (' + x.extra.join(', ') + '), which the Workbench does not show or keep.' : ''); file = new File(x.parts, String(file.name).replace(/(\.json)?\.lfcp?$/i, '') + '.csv', { type: 'text/csv' }); }
      catch (e) { res = { type: 'error', message: String(e && e.message || e) }; }
    }
    const once = (id) => new Promise((resolve) => { waiters.set(id, resolve); worker.postMessage(Object.assign({ type: 'import', id, file, delimiter: $('delim').value, widths: ($('fwbox') && !$('fwbox').hidden && $('fwidths').value) || '', inline: !!inline || /[?&]inline=1/.test(location.search) }, opts || {})); });    if (!res) { res = await once(id);
      /* Chromium gives one process room for about 124 WebAssembly memories, and the Save helper that practiced early holds up to 32. Two Workbench windows in one process: when a file finds no room, the early helpers (here and in the other windows) are ended and the file is read once more. */
      if (F3Q && res.type === 'error' && /WebAssembly.*memory|ran out of memory/i.test(res.message) && active === id) { f3Free(); if (f3Bus) f3Bus.postMessage('free'); await new Promise((r) => setTimeout(r, 300)); if (active === id) { const id2 = 'j' + (++seq); active = id2; res = await once(id2); } } }
    if (h0) f3Hold(-1);
    active = null; $('cancel').hidden = true; $('prog').hidden = true; $('go').disabled = !$('file').files.length;
    if (res.type === 'done' && G.cols.length) schedulePre();   // a Save made ahead skipped while the import ran (slower browsers finish storing after the last page) starts 2 s after it ends, not only after the next step
    if (res.type === 'done') { loadOutcome = 'Dataset loaded'; status('Import complete and checked.' + (encNote ? ' ' + encNote : '') + (renNote ? ' ' + renNote : '')); encNote = ''; renFor = renNote ? { name: res.dataset.name, text: renNote } : null; dupWarn(res.dataset.columns, res.dataset.name); if (fwGuess) { $('delim').value = 'fixed'; $('fwidths').value = fwGuess; fwAuto = true; syncFw(); } fwGuess = ''; show(res.dataset); refresh(); }
    else { loadOutcome = res.type === 'canceled' ? 'Dataset load canceled' : 'Dataset load failed'; status((res.type === 'canceled' ? 'Canceled. Nothing was kept.' : 'Import failed: ' + res.message), res.type !== 'canceled'); }
    if (res.type === 'done' && f4In) { try { if (G.preview || !/\S/.test(G.name || '') || liveDone) await liveDone; if (G.name !== res.dataset.name) await openGrid(res.dataset.name); await (await editor()).takeIn(f4In); } catch (e) { status('The table is open, but the changes and undo history in the file could not be put back: ' + (e && e.message || e), true); } }
    return res;
    } finally { stopTimer(loadOutcome); datasetImporting = wasImporting; loadDone(); }
  }

  // Grid: fixed-height rows, only the visible window is rendered; the worker holds the rows and answers page requests.
  const NOF = () => Object.create(null);   /* filters by column name: a column may be named __proto__ or constructor */ const ROW = 28, WINDOW = 60; let gridEpoch = 0, headerPreviewState = null, headerPreviewSeq = 0, headerPreviewDisabled = null; const G = { cols: [], filters: NOF(), sort: null, count: 0, total: 0, start: -1, rows: [], numbers: [], busy: false, timer: 0, headerPreview: -1 };
  // Browsers cap element height (Firefox about 17.8M px), so a very long list scales the scrollbar instead of using real row heights.
  const MAXH = 10000000;
  const scaled = () => G.count * ROW > MAXH, spaceHeight = () => Math.min(G.count * ROW, MAXH);
  function topIndex() {
    const sc = $('gridscroll'), vis = Math.ceil(sc.clientHeight / ROW);
    if (!scaled()) return Math.floor(sc.scrollTop / ROW);
    return Math.max(0, Math.round(sc.scrollTop / (MAXH - sc.clientHeight) * (G.count - vis)));
  }
  const colWidth = () => 11 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);   // the .gc width in css is 11rem
  function alignGridHead() { const sc = $('gridscroll'), head = $('gridhead'); head.style.width = sc.clientWidth + 'px'; head.scrollLeft = sc.scrollLeft; }
  function setHeaderPreviewControls(on) {
    if (on && !headerPreviewDisabled) {
      headerPreviewDisabled = [...$('gridbox').querySelectorAll('button,input,select')].filter((e) => e.id !== 'closegrid').map((e) => [e, e.disabled]);
      for (const [e] of headerPreviewDisabled) e.disabled = true;
    } else if (!on && headerPreviewDisabled) {
      for (const [e, disabled] of headerPreviewDisabled) e.disabled = disabled;
      headerPreviewDisabled = null;
    }
  }
  function clearHeaderPreview() {
    headerPreviewSeq++; G.headerPreview = -1; headerPreviewState = null; setHeaderPreviewControls(false);
  }
  async function setHeaderPreview(row) {
    const mine = ++headerPreviewSeq;
    if (row >= 0) {
      if (G.headerPreview < 0) headerPreviewState = { filters: G.filters, sort: G.sort, mark: G.mark };
      G.headerPreview = row; G.filters = NOF(); G.sort = null; G.mark = null;
      if (pic && pic.open) pic.close(); if (dots && dots.open) dots.close(true);
      setHeaderPreviewControls(true); buildHead(); await applyQuery();
      if (mine === headerPreviewSeq) $('gridtitle').textContent = 'Data · preview using row ' + (row + 1) + ' as headers';
      return;
    }
    if (G.headerPreview < 0) { buildHead(); return; }
    G.headerPreview = -1; const prior = headerPreviewState; headerPreviewState = null; setHeaderPreviewControls(false);
    if (prior) { G.filters = prior.filters; G.sort = prior.sort; G.mark = prior.mark; }
    buildHead(); await applyQuery();
    if (mine === headerPreviewSeq && last && last.dataset) $('gridtitle').textContent = 'Data: ' + readableName(last.dataset.name);
  }
  function renderRows() {
    const sc = $('gridscroll'), first = topIndex(), host = $('gridrows');
    host.style.top = (scaled() ? sc.scrollTop - (first - G.start) * ROW : Math.max(0, G.start) * ROW) + 'px';
    // Only the columns in view (and one more each side) are drawn; the space element keeps the full width so the scroll bar and the header stay right. Wide data (50 columns) used to rebuild every cell on each jump.
    const CW = colWidth(), nc = G.cols.length, c0 = Math.max(0, Math.floor(sc.scrollLeft / CW) - 1), c1 = Math.min(nc, Math.ceil((sc.scrollLeft + sc.clientWidth) / CW) + 1); G.c0 = c0; G.c1 = c1;
    $('gridspace').style.width = (nc * CW) + 'px';
    host.style.setProperty('--pad', (c0 * CW) + 'px'); const pad = '', cls = G.cols.map((c) => (c.type === 'integer' || c.type === 'number' ? 'gc num' : 'gc'));
    let h = '', k = 0; for (const r of G.rows) { const ed = G.ed ? G.ed(G.numbers[k]) : null; k++; h += '<div class="gr">' + pad; for (let i = c0; i < c1; i++) h += '<div class="' + cls[i] + (ed && ed.has(i) ? ' ed' : '') + '">' + (G.mark ? G.mark(r[i], G.cols[i].name) : esc(r[i])) + '</div>'; h += '</div>'; } host.innerHTML = h; if (EDIT) EDIT.moved();
    return first;
  }
  // Wide tables (more than 24 columns): a page asks only for the columns in view and 8 more each side (an engine that ignores this sends them all); scrolling sideways past them reads the page again
  function viewCols() { const nc = G.cols.length; if (nc <= 24) return null; const sc = $('gridscroll'), CW = colWidth(), c0 = Math.max(0, Math.floor(sc.scrollLeft / CW) - 1), c1 = Math.min(nc, Math.ceil((sc.scrollLeft + sc.clientWidth) / CW) + 1); return [Math.max(0, c0 - 8), Math.min(nc, c1 + 8)]; }
  function colsHeld() { if (!G.cr) return true; const v = viewCols(); return !v || (v[0] + 8 >= G.cr[0] && v[1] - 8 <= G.cr[1]) || (G.cr[0] <= v[0] && G.cr[1] >= v[1]); }
  let winSeq = 0;   // the newest request wins: a slower, older reply (scrolling fast, or the worker busy) must not replace the rows for the place the person is now at
  async function loadWindow(pre) {
    const sc = $('gridscroll'), first = Math.max(0, topIndex() - 10), mine = ++winSeq;
    if (G.start >= 0 && Math.abs(first - G.start) < 10 && G.rows.length && colsHeld()) { const c0 = Math.max(0, Math.floor(sc.scrollLeft / colWidth()) - 1); if (c0 !== G.c0) renderRows(); $('gridhead').scrollLeft = sc.scrollLeft; if (EDIT) EDIT.moved(); return; }
    const offset = G.headerPreview >= 0 ? G.headerPreview + 1 : 0, sourceStart = first + offset;
    const cr = viewCols(), here = !offset && pre && pre.start === first && String(pre.cols || '') === String(cr || '') ? pre : null; const r = here || await call(Object.assign({ type: 'page', start: sourceStart, count: WINDOW }, cr ? { cols: cr } : {}));   /* pre: the first rows came with the answer of the filter or sort */ if (mine !== winSeq) return; if (!r || !Array.isArray(r.rows)) { if (r && r.message) status(r.message, true); return; }   /* an error reply (e.g. the table was replaced by a new import) keeps the rows shown */
    G.start = first; G.rows = r.rows; G.numbers = r.numbers; G.cr = cr; renderRows(); $('gridhead').scrollLeft = sc.scrollLeft;
  }
  function previewOpen(m) { const done = busyHold({ type: 'open', immediate: true }); clearHeaderPreview(); gridEpoch++; if (pic) pic.close(); if (dots) dots.close(true); if (EDIT) EDIT.opened();
    Object.assign(G, { preview: true, cols: m.columns, filters: NOF(), sort: null, count: m.total, total: m.total, start: -1, rows: [], numbers: [] });
    fillTools(); findReset(); lookReset(); $('gridbox').hidden = false; $('gridwrap').hidden = false; $('closegrid').textContent = 'Hide rows'; $('closegrid').setAttribute('aria-expanded', 'true'); $('gridtitle').textContent = 'Data: ' + readableName(m.name); buildHead(); $('gridspace').style.height = spaceHeight() + 'px'; $('gridscroll').scrollTop = 0; gridInfo(); status('Reading the file: the rows below are the first ones; the count grows until the file is read.'); return loadWindow().finally(done);
  }
  function previewGrow(m) {
    const was = scaled(); G.count = G.total = m.total; $('gridspace').style.height = spaceHeight() + 'px'; gridInfo();
    if (G.rows.length < WINDOW || scaled() !== was) { G.start = -1; loadWindow(); }
  }
  async function finishPreview(m) {   // the file is read: the same grid, now with all rows, sort and filter; the place in the list is kept
    G.preview = false; G.name = m.name || ''; Object.assign(G, { cols: m.columns, count: m.total, total: m.total, start: -1 }); if (EDIT) EDIT.reset(); editOpened(); $('lookgo').disabled = false; $('findq').disabled = false;
    fillTools(); buildHead(); $('gridspace').style.height = spaceHeight() + 'px'; gridInfo(); status('Ready to use. Storing a copy in this browser…'); await loadWindow();
  }
  const DOT_FILTER = '\u0001dots', FIND_FILTER = '\u0001find';
  function drawActiveFilters() {
    const host = $('activefilters'); if (!host) return;
    const entries = Object.entries(G.filters).filter(([k, v]) => k === DOT_FILTER ? !!(v && v.line) : k === FIND_FILTER ? !!(v && String(v.q || '').trim()) : !!String(v || '').trim());
    host.replaceChildren(); host.hidden = !entries.length; if (!entries.length) return;
    for (const [key, value] of entries) {
      const label = key === DOT_FILTER ? 'Dot selection' : key === FIND_FILTER ? 'Search ' + String(value.col ? 'in ' + value.col + ': ' : 'any column: ') + '\u201c' + value.q + '\u201d' : key + ': ' + value;
      const chip = document.createElement('span'); chip.className = 'filter-chip';
      const text = document.createElement('span'); text.className = 'filter-label'; text.textContent = label;
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'filter-remove'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', 'Remove row search: ' + label); remove.title = 'Remove this row search'; remove.addEventListener('click', () => removeRowFilter(key));
      chip.append(text, remove); host.append(chip);
    }
    const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'clear-filters'; clear.textContent = 'Clear all row searches'; clear.setAttribute('aria-label', 'Clear all row searches'); clear.addEventListener('click', clearRowFilters); host.append(clear);
  }
  async function removeRowFilter(key) {
    if (!Object.prototype.hasOwnProperty.call(G.filters, key)) return;
    delete G.filters[key]; if (key === FIND_FILTER) findReset(); buildHead(); drawActiveFilters();
    if (G.timer) { clearTimeout(G.timer); G.timer = 0; } return liveQuery();
  }
  async function clearRowFilters() {
    G.filters = NOF(); G.mark = null; findReset(); buildHead(); drawActiveFilters();
    if (G.timer) { clearTimeout(G.timer); G.timer = 0; } return liveQuery();
  }
  function gridInfo() { $('gridinfo').textContent = G.count.toLocaleString() + ' of ' + G.total.toLocaleString() + ' rows' + (G.preview ? ' so far (still reading the file)' : G.headerPreview >= 0 ? ' · preview after header row ' + (G.headerPreview + 1) + '; save the working format to keep it' : '') + (G.sort ? ', sorted by ' + G.sort.col + (G.sort.dir === 'desc' ? ' (high to low)' : ' (low to high)') : ''); drawActiveFilters(); }
  async function applyQuery() {
    drawActiveFilters();
    const mine = G.asked = (G.asked || 0) + 1, r = await call({ type: 'query', pg: { count: WINDOW, cols: viewCols() || undefined }, filters: G.filters, sort: G.sort, stream: !!G.forceStream, noZones: !!G.noZones, noInside: !!G.noInside, noFirst: /[?&]nofirst=1/.test(location.search), noPositions: /[?&]nopos=1/.test(location.search), gate: +((/[?&]gate=(\d+)/.exec(location.search) || [])[1] || 0) });
    if (mine !== G.asked && !(r && r.type === 'error')) return r;   // a newer filter or sort is on its way: a late answer to the older one must not set the count or the rows
    if (!r || r.type === 'error' || !r.errors) { if (r && r.message) status(r.message, true); return r; }   /* an error reply: keep the grid as it is */ const offset = G.headerPreview >= 0 ? G.headerPreview + 1 : 0; G.count = Math.max(0, r.count - offset); G.total = Math.max(0, r.total - offset); G.start = -1; G.rows = []; G.lastQuery = r;
    $('gridspace').style.height = spaceHeight() + 'px'; $('gridscroll').scrollTop = 0;
    G.cols.forEach((c, i) => { const el = document.querySelector('[data-err="' + i + '"]'); if (el) el.textContent = (Object.prototype.hasOwnProperty.call(r.errors, c.name) && r.errors[c.name]) || ''; });
    if (r.errors['']) status(r.errors[''], true);
    gridInfo(); $('gridinfo').textContent += ' · ' + r.ms + ' ms'; whyShow(); const first = r.first; r.first = null; await loadWindow(first); if (pic) pic.refresh(); if (dots) dots.refresh();
    return r;
  }
  /* Dec 25: no fixed wait after typing in a filter (press-ahead work of Dec 23). The filter starts with the letter; one runs at a time and the newest text wins, so fast typing never piles up work. A half-typed condition
     (">", "=", ">2026-1") and a table whose last filter took over 150 ms keep the 0.2 s wait. A Save or export tapped right after typing takes the rows for the text in the box. #keywait = the old wait everywhere */
  let LQ = null, lqAgain = false, lqMs = 0;
  function liveQuery() {
    clearTimeout(G.timer); G.timer = 0; if (LQ) { lqAgain = true; return LQ; }
    LQ = (async () => { do { lqAgain = false; const t = performance.now(); await applyQuery(); lqMs = performance.now() - t; } while (lqAgain); })().finally(() => { LQ = null; }); return LQ;
  }
  const settled = () => (G.timer ? liveQuery() : restoring ? Promise.all([LQ, restoring]).then(() => EDIT && EDIT.idle()) : EDIT ? Promise.all([LQ, EDIT.idle()]) : LQ);   /* a change on its way to the engine lands before a Save or export */
  function halfTyped(text, type) {
    const m = /^(>=|<=|!=|>|<|=|!)(.*)$/.exec(String(text).trim()); if (!m) return false; const v = m[2].trim(); if (!v || (m[1] === '=' && /\|$/.test(v))) return true; if (!/[<>]/.test(m[1])) return false;
    return type === 'integer' || type === 'number' ? Number.isNaN(Number(v)) : type === 'date' ? !/^(\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{4})/.test(v) : false;
  }
  const KEYWAIT = !REB || /keywait/.test(location.hash), typed = (text, type) => { clearTimeout(G.timer); G.timer = 0; if (KEYWAIT || lqMs > 150 || halfTyped(text, type)) G.timer = setTimeout(liveQuery, 200); else liveQuery(); };
  // The whole-table picture (src/picture/): made on the first tap of its button; it follows the table's sort and filters through this small set of hooks.
  let pic = null;
  $('picgo').addEventListener('click', async () => {
    if (pic && pic.open) return pic.close();
    if (dots && dots.open) dots.close();
    if (!pic) { const { makePicture } = window.__M || await import('../src/picture/panel.mjs'); pic ||= makePicture($('pic'), {
      call, state: () => ({ cols: G.cols, sort: G.sort, count: G.count, name: readableName($('gridtitle').textContent) }), closed: () => { $('picgo').setAttribute('aria-expanded', 'false'); $('picgo').textContent = 'Table overview'; },
      sort: (col, dir) => { G.sort = { col, dir }; buildHead(); return applyQuery(); },
      goTo: (row) => { const sc = $('gridscroll'), vis = Math.ceil(sc.clientHeight / ROW); sc.scrollTop = scaled() ? row / Math.max(1, G.count - vis) * (MAXH - sc.clientHeight) : row * ROW; $('gridwrap').scrollIntoView({ block: 'nearest' }); return loadWindow(); },
    }); }
    $('picgo').setAttribute('aria-expanded', 'true'); $('picgo').textContent = 'Hide table overview'; $('dotgo').setAttribute('aria-expanded', 'false'); $('dotgo').textContent = 'Explore rows as dots'; const w = settled(); if (w) await w; return pic.show();
  });
  /* An Excel-type table just imported is held by the engine before the rebuild, which has no dots: the same table is opened in the rebuilt one, with the filters and sort kept. First its stored copy; where the browser stores nothing (a page
     opened by double-click), a copy made in memory. Says whether it is worth asking again */
  async function moveHere(turn) {
    const name = G.saved, total = G.total; if (!name || turn > 1) return false; let got; if (turn) { await call({ type: 'query', filters: NOF() }); const r = await call({ type: 'exportLfcp', dry: true }); if (r.type === 'error' || !r.blob || !r.cols3) { await applyQuery(); return false; } got = { file: r.blob, entry: { columns: r.cols3 } }; }
    const r = await call({ type: 'open', name, move: true, got }); await applyQuery(); return r.type !== 'error' && r.total === total;
  }
  // Every row as a dot (rebuild engine only: rb/worker.js doDots; the panel is app/dots-ui.js with app/dots.js, read on the first tap)
  let dots = null, dotsJs = null;
  $('dotgo').addEventListener('click', async () => {
    if (dots && dots.open) return dots.close(); if (G.preview) { status('The file is still being read; try again when the rows are all in.', true); return; }
    if (pic && pic.open) pic.close();
    try { dotsJs = dotsJs || (window.DotsPanel ? Promise.resolve() : pageScript('dots.js').then(() => pageScript('dots-ui.js'))); await dotsJs; } catch { dotsJs = null; status('The picture could not be read. Reload the page and try again.', true); return; }
    dots = dots || window.DotsPanel.start($('dots'), { G, call, applyQuery, move: moveHere, closed: () => { $('dotgo').setAttribute('aria-expanded', 'false'); $('dotgo').textContent = 'Explore rows as dots'; } });
    $('dotgo').setAttribute('aria-expanded', 'true'); $('dotgo').textContent = 'Hide rows as dots'; $('picgo').setAttribute('aria-expanded', 'false'); $('picgo').textContent = 'Table overview'; const w = settled(); if (w) await w; return dots.show();
  });
  function buildHead() {
    const names = G.headerPreview >= 0 && last && last.dataset ? headerNamesFor(last.dataset) : G.cols.map((c) => c.name);
    $('gridhead').innerHTML = G.cols.map((c, i) => { const name = names[i] || c.name; return '<div class="hc"><button data-sort="' + i + '" title="Sort by ' + esc(name) + '">' + esc(name) + (G.sort && G.sort.col === c.name ? (G.sort.dir === 'asc' ? ' ▲' : ' ▼') : '') + '</button><input data-filter="' + i + '" placeholder="filter" title="=a|b keeps rows equal to any value (write \\| for a bar)" aria-label="Filter ' + esc(name) + '" value="' + esc(G.filters[c.name] || '') + '"><div class="err" data-err="' + i + '"></div></div>'; }).join('');
    alignGridHead();
    if (G.preview || G.headerPreview >= 0) $('gridhead').querySelectorAll('button,input').forEach((e) => { e.disabled = true; });
    $('gridhead').querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
      const c = G.cols[+b.dataset.sort]; G.sort = G.sort && G.sort.col === c.name ? (G.sort.dir === 'asc' ? { col: c.name, dir: 'desc' } : null) : { col: c.name, dir: 'asc' };
      buildHead(); applyQuery();
    }));
    $('gridhead').querySelectorAll('[data-filter]').forEach((inp) => inp.addEventListener('input', () => {
      const c = G.cols[+inp.dataset.filter]; G.filters[c.name] = inp.value; drawActiveFilters(); typed(inp.value, c.type);
    }));
  }
  // openGrid also starts the format 3 helper 1.5 s after a table opens, so the first Save does not wait for it to load.
  // A table stored before Dec 26, 2026 may hold two columns under one name; one of them then shows the other's values, and they cannot be got back from the stored copy.
  // The same line says, for a table just imported, which headings were renamed (the status line is soon written over).
  function dupWarn(cols, name) {
    const old = $('dupwarn'); if (old) old.remove();
    const dup = !!cols && new Set(cols.map((c) => c.name)).size < cols.length;
    if (!dup && !(renFor && renFor.name === name)) return;
    const p = document.createElement('p'); p.id = 'dupwarn'; if (dup) p.className = 'bad';
    p.textContent = !dup ? renFor.text : 'Do not rely on this table: it was stored with two columns of the same name, so one may show the other\u2019s values. Import the original file again.';
    $('gridbox').prepend(p);
  }
  function showSavedResult(r) {
    const sample = G.rows.slice(0, 20).map((row) => Object.fromEntries(r.columns.map((c, i) => [c.name, row[i]])));
    show({ name: r.name, source: 'Saved in this browser', rows: r.total, columns: r.columns, sample, saved: true }, { saved: true });
  }
  async function openGrid(name, options = {}) {
    const done = busyHold({ type: 'open', immediate: true }), stopTimer = datasetImporting ? null : datasetTimer('Loading saved dataset'); let loadOutcome = 'Dataset load failed';
    try {
    clearHeaderPreview();
    G.saved = name; status('Opening ' + readableName(name) + '…');
    const r = await call({ type: 'open', name, noWarm: /[?&]nowarm=1/.test(location.search), noWarmText: /[?&]nowarmtext=1/.test(location.search) });
    if (r.type === 'error') { status(r.message, true); return; }
    gridEpoch++; if (pic) pic.close(); if (dots) dots.close(true); Object.assign(G, { cols: r.columns, filters: NOF(), sort: null }); if (EDIT) EDIT.reset(r.name); G.name = r.name; dupWarn(r.columns, name); fillTools(); findReset(); lookReset(); if (!f3Pre) f3Later(REB && f3Soon ? 50 : 1500, 1); $('gridbox').hidden = false; $('gridwrap').hidden = false; $('closegrid').textContent = 'Hide rows'; $('closegrid').setAttribute('aria-expanded', 'true'); $('gridtitle').textContent = 'Data: ' + readableName(r.name); buildHead(); await applyQuery(); if (options.showResult) showSavedResult(r); status('Opened. Type in a filter box or click a column name.'); await editOpened(); loadOutcome = 'Dataset ready';
    return r;
    } finally { done(); if (stopTimer) stopTimer(loadOutcome); }
  }
  /* Changing cells, undo and the second window: app/edit-ui.js, read on the first double-click, when a table with kept changes opens, or for the second window */
  const pageHere = () => (document.readyState === 'loading' ? new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve());   /* the one-file page: this part's source comes after the app's */
  let EDIT = null, editP = null;
  const editor = () => (EDIT ? Promise.resolve(EDIT) : editP ||= pageHere().then(() => pageScript('edit-ui.js')).then(() => (EDIT = window.__EDIT({ G, $, call, status, esc, script: pageScript, head: buildHead, move: moveHere, info: gridInfo, load: loadWindow, top: topIndex,
    keeperUrl: () => window.__EDITS_URL || '../vendor/lfcp4/f4-edits.js', title: () => $('gridtitle').textContent.replace(/^Data: /, '').replace(/(-[0-9a-f]{8}-[0-9a-f-]{27})?\.json\.lfc$/, ''), added: () => ADDED.size, space: () => { $('gridspace').style.height = spaceHeight() + 'px'; }, after: () => { cmpAutoEpoch = -1; $('gres').textContent = ''; $('gsave').disabled = true; $('gmap').disabled = true; findReset(); lookReset(); if (dots) dots.close(true); if (pic) pic.refresh(); resample(); },   /* what was worked out from the old values goes */
    where: (c) => { const g = c.closest('.gr'), i = g ? [...g.parentNode.children].indexOf(g) : -1, k = g ? [...g.children].indexOf(c) + G.c0 : -1; return i < 0 || k < 0 || !G.rows[i] ? null : { row: G.numbers[i], c: k, text: String(G.rows[i][k] ?? '') }; },
    cell: (row, c) => { const i = Array.from(G.numbers).indexOf(row), g = $('gridrows').children[i]; return g && c >= G.c0 && c < G.c1 ? g.children[c - G.c0] : null; } }))).catch((e) => { editP = null; throw e; }));
  const ADDED = new Set();   /* columns added since the table was opened */
  let restoring = null;   /* kept changes on their way back in: a Save or export waits for them */
  function editOpened() { const p = editRestore(), q = p.catch(() => {}).then(() => { if (restoring === q) restoring = null; }); restoring = q; return p; }
  async function editRestore() { if (EDIT && EDIT.holds(G.name)) { for (const n of ADDED) if (!G.cols.some((c) => c.name === n)) ADDED.delete(n); } else ADDED.clear(); if (EDIT) return EDIT.opened(); const id = (/([0-9a-f]{8}-[0-9a-f-]{27})\.json\.lfc$/.exec(G.name) || [])[1]; if (!REB || !id || !navigator.storage || !navigator.storage.getDirectory) return;
    try { await (await navigator.storage.getDirectory()).getFileHandle('f4-edits-' + id + '.log'); } catch { return; } return (await editor()).opened(); }   /* no kept changes: one look in browser storage, nothing is read */
  const editForget = (name) => { if (EDIT) return EDIT.forget(name); const id = (/([0-9a-f]{8}-[0-9a-f-]{27})\.json\.lfc$/.exec(name) || [])[1]; if (id && navigator.storage && navigator.storage.getDirectory) navigator.storage.getDirectory().then((d) => d.removeEntry('f4-edits-' + id + '.log')).catch(() => {}); };   /* the table is deleted: its kept changes go too */
  if (REB) { $('gridrows').addEventListener('dblclick', (e) => { const c = e.target.closest('.gc'); if (!c || c.querySelector('input')) return; if (G.headerPreview >= 0) return status('Apply or cancel the header row before changing cells.', true); const g = c.closest('.gr'), row = G.numbers[[...g.parentNode.children].indexOf(g)], k = [...g.children].indexOf(c) + G.c0; editor().then((E) => E.openAt(row, k), () => status('The part that changes cells could not be read.', true)); });
    $('winopen').addEventListener('click', () => { if (EDIT) return EDIT.win.show(); editor().then((E) => E.win.show()); }); } else { $('winopen').hidden = true; $('edhint').hidden = true; }
  $('gridscroll').addEventListener('scroll', () => { alignGridHead(); if (!G.busy) { G.busy = true; requestAnimationFrame(async () => { G.busy = false; await loadWindow(); }); } });
  $('gridrows').addEventListener('mouseover', (e) => { const t = e.target; if (t.classList && t.classList.contains('gc') && !t.title) t.title = t.textContent; });   // the full text of a cut-off cell shows on hover (made then, not for every cell)
  window.addEventListener('resize', () => { if (typeof G !== 'undefined') alignGridHead(); if (typeof G !== 'undefined' && G.rows && G.rows.length) renderRows(); });
  // Export the rows now shown (filter and sort applied) as CSV. Returns the worker's reply; with download=true also saves the file.
  async function exportCsv(download, bom) {
    const title = $('gridtitle').textContent, end = saveHold(); let r;
    try { const w = settled(); if (w) await w; status('Preparing CSV…'); r = await call({ type: 'export', delim: ',', bom: bom === undefined ? $('excelbom').checked : bom }); } finally { end(); }
    if (r.type === 'error') { status(r.message, true); return r; }
    if (download) {
      const a = document.createElement('a'), name = fileStem(title) + '-view.csv';
      a.href = URL.createObjectURL(r.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      status('Saved ' + name + ': ' + r.rows.toLocaleString() + ' rows, ' + (r.bytes / 1048576).toFixed(1) + ' MB.');
    }
    return r;
  }
  $('exportcsv').addEventListener('click', () => exportCsv(true));
  // Put on a map: the rows now shown, or the whole summary, go to LFC-Gatlas inside this browser; nothing is uploaded.
  // A one-file Workbench opened from disk has no site to hand the table to, so both buttons are hidden there.
  const MAP_PAGE = 'https://lfcfoundry.github.io/LFC-Gatlas/united-states-map.html', NETFLOW_PAGE = 'https://lfcfoundry.github.io/netflow-map/play/';
  const MAP_BIG = 'This table is too large for GAtlas (the limit is 20 MB). Summarize it by county or state first, then tap "Put summary on a map".';
  const NETFLOW_BIG = 'This table is too large for Netflow Map (the limit is 60 MB). Filter it down or save a smaller CSV first.';
  if (location.protocol === 'file:') $('putonmap').hidden = $('gmap').hidden = $('openinnetflow').hidden = true;
  async function toVisualize(make, page, token, appName, maxBytes) {
    const tab = window.open('', '_blank'); if (tab) tab.opener = null;   // the tab has to open during the tap
    try {
      status('Preparing the current rows for ' + appName + '…');
      const r = await make();
      if (r.type === 'error') throw new Error(r.message);
      if (r.blob.size > maxBytes) throw new Error(appName === 'Gatlas' ? MAP_BIG : NETFLOW_BIG);
      const id = String(Date.now()) + Math.random().toString(36).slice(2), csv = await r.blob.text(), title = $('gridtitle').textContent;
      const db = await new Promise((ok, no) => { const q = indexedDB.open('lfc-handoff', 1); q.onupgradeneeded = () => q.result.createObjectStore('t'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      await new Promise((ok, no) => { const tx = db.transaction('t', 'readwrite'); tx.objectStore('t').put({ at: Date.now(), title, csv }, id); tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error || new Error('The browser could not keep the table.')); });
      db.close();
      const to = page + '#' + token + '=' + id;
      if (tab) { tab.location.replace(to); return; }
      // the browser blocked the new tab: this page stays, with the open table, and offers a link to tap
      status('Your browser blocked the new tab. ');
      const a = document.createElement('a'); a.href = to; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Tap here to open ' + appName + ' with your table'; $('status').appendChild(a);
    } catch (e) { if (tab) tab.close(); status(e.message, true); }
  }
  $('putonmap').addEventListener('click', () => { if (G.count > 500000) status(MAP_BIG, true); else toVisualize(() => exportCsv(false, false), MAP_PAGE, 'own', 'Gatlas', 20e6); });
  $('gmap').addEventListener('click', () => toVisualize(() => call({ type: 'groupCsv' }), MAP_PAGE, 'own', 'Gatlas', 20e6));
  $('openinnetflow').addEventListener('click', () => toVisualize(() => exportCsv(false, false), NETFLOW_PAGE, 'workbench', 'Netflow Map', 60e6));
  // Save the rows now shown (filter and sort applied) as a Parquet file (rebuild engine: rb/pqw.js; DuckDB, pandas and Spark read it)
  async function exportParquet(download) {
    const title = $('gridtitle').textContent, end = saveHold(); let r;
    try { const w = settled(); if (w) await w; status('Preparing Parquet…'); r = await call({ type: 'exportParquet' }); } finally { end(); }
    if (r.type === 'error') { status(r.message, true); return r; }
    if (download) {
      const a = document.createElement('a'), name = fileStem(title) + '-view.parquet';
      a.href = URL.createObjectURL(r.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      status('Saved ' + name + ': ' + r.rows.toLocaleString() + ' rows, ' + (r.bytes / 1048576).toFixed(1) + ' MB.');
    }
    return r;
  }
  $('exportparquet').addEventListener('click', () => exportParquet(true));
  // Add column, Summarize and Save as LFCP (the worker does the work: src/query/derive.mjs, groupby.mjs)
  const FUNCS = ['hour', 'year', 'month', 'day', 'minute', 'length', 'upper', 'lower', 'trim', 'first'];
  const fillTools = () => {
    const opts = (f) => G.cols.filter(f || (() => true)).map((c) => '<option>' + esc(c.name) + '</option>').join('');
    const labels = { hour: 'Hour from a date', year: 'Year from a date', month: 'Month from a date', day: 'Day from a date', minute: 'Minute from a time', length: 'Text length', upper: 'Make text uppercase', lower: 'Make text lowercase', trim: 'Trim outside spaces', first: 'First character' };
    $('dsrc').innerHTML = opts(); $('dfn').innerHTML = FUNCS.map((f) => '<option value="' + f + '">' + labels[f] + '</option>').join(''); $('gkey').innerHTML = opts(); $('gkey2').innerHTML = '<option value="">nothing</option>' + opts(); $('gcol').innerHTML = opts();
  };
  // A page script read on first use: a file beside the page, or in the one-file page its own text carried inside (allowed by its hash)
  const pageScript = (name) => new Promise((res, rej) => { const s = document.createElement('script'), own = document.getElementById('ui-' + name.replace(/^.*\//, '')); if (own) { s.textContent = own.textContent; document.head.appendChild(s); res(); } else { s.src = name; s.onload = res; s.onerror = rej; document.head.appendChild(s); } });
  // What sets the filtered rows apart from all others (rebuild engine only: rb/why.js; the panel is app/why-ui.js, read on the first tap)
  const whyText = () => Object.keys(G.filters).filter((k) => G.filters[k]).map((k) => k === '\u0001dots' ? 'the dots you circled' : (k === '\u0001find') ? (G.filters[k].col == null ? 'any column' : G.filters[k].col) + ' has \u201c' + G.filters[k].q + '\u201d' : k + ' ' + G.filters[k].replace(/^([<>!]?=|[<>])\s*(?=.)/, '$1 ')).join(', ');
  function whyShow() { const on = REB && !G.preview && !!whyText() && G.count > 0 && G.count < G.total; $('whygo').hidden = !on; clearTimeout(G.whyT); if (on) G.whyT = setTimeout(() => call({ type: 'whyahead' }), 1500); $('whymsg').textContent = ''; if (G.whyFor !== whyText()) { $('why').hidden = true; $('why').innerHTML = ''; G.whyFor = ''; } }
  let whyJs = null; async function whyRun() {
    const b = $('whygo'), t = whyText(), t0 = performance.now(); b.disabled = true; const slow = setTimeout(() => { $('whymsg').textContent = 'Comparing…'; }, 150);
    try { whyJs = whyJs || new Promise((res, rej) => { if (self.WhyPanel) return res(); const s = document.createElement('script'); s.src = 'why-ui.js'; s.onload = res; s.onerror = () => rej(new Error('The panel could not be read')); document.head.appendChild(s); });
      const [r] = await Promise.all([call({ type: 'why', filters: Object.assign(NOF(), G.filters) }), whyJs]); if (r.type === 'error') { status(r.message, true); return r; }
      if (t !== whyText()) return r; WhyPanel.draw($('why'), r, t, { filters: G.filters, file: ($('gridtitle').textContent || '').replace(/^Data: /, '') }); G.whyFor = t; clearTimeout(slow); $('whymsg').textContent = Math.round(performance.now() - t0) + ' ms'; return r;
    } finally { clearTimeout(slow); b.disabled = false; if ($('whymsg').textContent === 'Comparing…') $('whymsg').textContent = ''; }
  }
  $('whygo').addEventListener('click', whyRun);
  // One search over every column (rebuild engine: rb/find.js; the list under the box is app/find-ui.js, read when the box is first tapped)
  let finderUi = null; const findUi = () => (finderUi ||= new Promise((ok, no) => { const go = () => ok(FindPanel.start({ G, call, applyQuery, renderRows, colWidth, status })); if (self.FindPanel) return go(); const s = document.createElement('script'); s.src = 'find-ui.js'; s.onload = go; s.onerror = () => { finderUi = null; no(new Error('The search did not load. Reload the page and try again.')); }; document.head.appendChild(s); }));
  $('findq').addEventListener('focus', () => findUi().then((u) => u.focus()).catch((e) => status(e.message, true))); $('findq').addEventListener('input', () => findUi().then((u) => u.input()).catch(() => {}));
  const findReset = () => { G.mark = null; $('find').hidden = !REB; $('findq').value = ''; $('findq').disabled = !!G.preview || G.headerPreview >= 0; $('findmsg').hidden = $('findres').hidden = true; if (finderUi) finderUi.then((u) => u.reset()).catch(() => {}); };
  // Rows worth a look (rebuild engine only: rb/rules.js; the panel is app/look-ui.js, read on the first tap)
  let lookJs = null; function lookReset() { $('lookbox').hidden = !REB; $('lookgo').disabled = !!G.preview || G.headerPreview >= 0; $('look').hidden = true; $('look').innerHTML = ''; $('lookmsg').textContent = ''; }
  async function lookRun() {
    const b = $('lookgo'), t0 = performance.now(); b.disabled = true; const slow = setTimeout(() => { $('lookmsg').textContent = 'Checking every row\u2026'; }, 150);
    try { lookJs = lookJs || new Promise((ok, no) => { if (self.LookPanel) return ok(); const s = document.createElement('script'); s.src = 'look-ui.js'; s.onload = ok; s.onerror = () => { lookJs = null; no(new Error('The panel could not be read. Reload the page and try again.')); }; document.head.appendChild(s); });
      const [r] = await Promise.all([call({ type: 'rules' }), lookJs]); if (r.type === 'error') { status(r.message, true); return r; } LookPanel.draw($('look'), r, { G, call, applyQuery, buildHead, status, again: lookRun }); clearTimeout(slow); $('lookmsg').textContent = ''; return r;
    } catch (e) { status(e.message, true); } finally { clearTimeout(slow); b.disabled = false; if (/^Checking/.test($('lookmsg').textContent)) $('lookmsg').textContent = ''; }
  }
  $('lookgo').addEventListener('click', lookRun);
  async function addColumn(src, fn, name) {
    const r = await call({ type: 'derive', source: src, fn, name });
    if (r.type === 'error') { status(r.message, true); return r; }
    ADDED.add(name); G.cols = r.columns; fillTools(); buildHead(); await applyQuery(); status('Added column ' + name + ' (' + r.ms + ' ms).'); return r;
  }
  async function summarize(key, fn, col, eq, key2) {
    const aggs = [{ fn: 'count' }]; if (fn) aggs.push(fn === 'rate' ? { fn, col, equals: eq } : { fn, col });
    const r = await call({ type: 'groupby', key, key2: key2 || undefined, aggs, filters: G.filters });
    if (r.type === 'error') { status(r.message, true); return r; }
    $('gres').innerHTML = '<table><tr>' + r.headers.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr>' + r.rows.slice(0, 200).map((x) => '<tr>' + x.map((v) => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('') + '</table>';
    $('gmsg').textContent = r.groups.toLocaleString() + ' groups from ' + r.rowsUsed.toLocaleString() + ' rows in ' + r.ms + ' ms'; G.lastGroup = r; $('gsave').disabled = false; $('gmap').disabled = false; return r;
  }
  // Save helper: format 4 (app/f4.js) with the rebuilt engine, else format 3 (app/f3.js, lfc-pack 2.0). Started early and kept. Format 3 files are opened by a helper of their own that ends after the file. #nof4 = format 3 as before
  const F4ON = REB && !/nof4/.test(location.hash);
  const openOld = (file) => new Promise((res, rej) => { const w = new Worker(window.__F3_URL || 'f3.js'), t = setTimeout(() => end(rej, new Error('The format 3 helper stopped answering.')), 3 * f3Limit(file)), end = (f, x) => { clearTimeout(t); w.terminate(); f(x); }; w.onmessage = (e) => (e.data.ok ? end(res, e.data) : end(rej, new Error(e.data.message))); w.onerror = (e) => end(rej, new Error('The format 3 helper stopped' + (e && e.message ? ': ' + e.message : '.'))); w.postMessage({ type: 'open', id: 1, file }); });
  let F3 = null, f3seq = 0; const f3wait = new Map();
  /* Dec 24: the Save helper practices once. Chromium: 1.2 s after the page starts, before a file is picked, so the practice is out of the way of the first steps (started 0.5 s after a file opened, it made a first sort or summary
     tapped about 1 s after opening take 0.05 to 0.14 s longer). A file picked before that: 1.5 s after the table opened or after the last step (at most 4 s after opening). #f3late = never before a file is open */
  const F3Q = REB && /Chrome\/|Chromium\//.test(navigator.userAgent); let f3T = 0, f3At = 0, f3Pre = false, f3In = 0;
  const f3Free = () => { if (!f3Pre || !F3 || f3Busy) return; f3End('its memory was needed for a file'); f3Pre = false; }; let f3Busy = 0, f3Bus = null;
  if (F3Q) try { f3Bus = new BroadcastChannel('lfcp-workbench-room'); f3Bus.onmessage = (e) => { if (e.data === 'free') f3Free(); }; } catch {}
  if (F3Q && !/f3late/.test(location.hash)) setTimeout(() => { if (f3In || f3At || F3 || document.visibilityState === 'hidden') return; f3Pre = true; f3Later(0, 1); }, 1200);
  const f3Later = (ms, first) => { if (first) f3At = performance.now(); else if (!f3T || performance.now() - f3At > 2500) return; clearTimeout(f3T); f3T = setTimeout(() => { f3T = 0; try { f3W = F3Q && !/nof3hold/.test(location.hash); f3Once({ type: 'warm', noread: /nof3read/.test(location.hash) }).catch(() => {}).then(() => { f3W = false; }); } catch {} }, ms); };
  /* while the practice run goes on (f3W), a step stops it, and it goes on 0.15 s after the answer */
  let f3W = false, f3H = 0, f3G = 0; const f3Hold = (d) => { f3H += d; clearTimeout(f3G); if (!F3) return; if (d > 0) { if (f3H === 1) F3.postMessage({ type: 'hold', on: true }); } else if (!f3H) f3G = setTimeout(() => { if (F3) F3.postMessage({ type: 'hold', on: false }); }, 150); };
  function f3() { if (F3) return F3; F3 = new Worker(F4ON ? window.__F4_URL || 'f4.js' : window.__F3_URL || 'f3.js'); F3.onmessage = (e) => { const d = e.data || {}, p = f3wait.get(d.id); if (p) { f3wait.delete(d.id); d.ok ? p.res(d) : p.rej(new Error(d.message)); } }; F3.onerror = (e) => { for (const p of f3wait.values()) p.rej(new Error('The format 3 helper stopped' + (e && e.message ? ': ' + e.message : '.'))); f3wait.clear(); F3 = null; }; return F3; }
  /* A helper that never answers must not leave a Save or an open waiting: past the time limit (or after an error) it is ended, and a fresh one tries once more on its own, with no helpers of its own. If that fails too, the caller shows the message. */
  /* WebKit compiles the format 3 helper slowly (over 1.5 s), so there it starts 50 ms after a table opens, not 1.5 s: the first filtered Save on the shop table took 1.3 s before, 0.7 s with this and with app/f3.js reading that first small Save on its own thread. Starting it when the page opens made the shop file open 0.8 s later. #nof3soon = as before */
  const f3Soon = /AppleWebKit\//.test(navigator.userAgent) && !/Chrome\/|Chromium\//.test(navigator.userAgent) && !/nof3soon/.test(location.hash);
  /* in the one-file page the helper's source comes last: a first visit may ask for it before it has arrived */
  function f3Once(msg, ms, give) { if (document.readyState === 'loading') return new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true })).then(() => f3Once(msg, ms, give)); return new Promise((res, rej) => { const id = ++f3seq; let t = 0; const end = (f) => (x) => { clearTimeout(t); f(x); }; f3wait.set(id, { res: end(res), rej: end(rej) }); f3().postMessage(Object.assign({ id }, msg), give || []);
    if (ms) t = setTimeout(() => { f3wait.delete(id); f3End('it stopped answering'); rej(new Error('its helper stopped answering. Please tap Save again.')); }, ms); }); }
  function f3End(why) { if (!F3) return; F3.terminate(); F3 = null; const l = [...f3wait.values()]; f3wait.clear(); for (const p of l) p.rej(new Error('The format 3 helper was ended: ' + why)); }
  const f3Limit = (b) => window.__f3limit || 20000 + (b && b.size || 0) / 1048576 * 2000;   // 20 s and 2 s more for each MB: about ten times what the taxi table takes
  async function f3Call(msg) { f3Busy++; try { return await f3Call0(msg); } finally { f3Busy--; } }
  async function f3Call0(msg) { const lim = f3Limit(msg.blob || msg.file); try { return await f3Once(msg, lim); } catch (e) { if (/not an LFCP|old LFCP format 2|holds no table|Nothing was opened|cannot read yet|no rows/.test(e.message)) throw e; console.warn('Format 3 helper: ' + e.message + '; trying once more on one thread'); f3End(e.message); return f3Once(Object.assign({ alone: true }, msg), lim * 3); } }
  async function isF4(f) { if (!f || f.size < 16) return false; const h = new Uint8Array(await f.slice(0, 4).arrayBuffer()); return h[0] === 70 && h[1] === 52 && h[2] === 68 && h[3] === 49; }   // "F4D1"
  async function isLfcp1(f) { if (!f || f.size < 16) return false; const t = new Uint8Array(await f.slice(f.size - 4).arrayBuffer()); return t[0] === 0x4c && t[1] === 0x46 && t[2] === 0x43 && t[3] === 0x31 && !(await isLfcpTable(f)); }   // "LFC1" at the end and no "LFCP" at the start: format 1 (format 2 and 3 files end with LFC1 too)
  async function isLfcpTable(f) { if (!f || f.size < 16) return false; const h = new Uint8Array(await f.slice(0, 4).arrayBuffer()); return h[0] === 0x4c && h[1] === 0x46 && h[2] === 0x43 && h[3] === 0x50; }   // "LFCP": format 2 and 3 tables; format 1 files start with their header length
  async function toFormat3(r) { if (REB) worker.postMessage({ type: 'outside', on: true }); try { const d = await f3Call({ type: 'save', blob: r.blob, cols: r.cols3 || null, app: { producer: 'LFCFoundry Workbench', columns: r.cols3 || null } }); r.f3split = d.split; return d.bytes; } finally { if (REB) worker.postMessage({ type: 'outside', on: false }); } }
  async function toFormat4(csv, hist, r, k4) {
    worker.postMessage({ type: 'outside', on: true });
    try { let d = null; const m = { type: 'save', hist, level: 1, small: SMALL4 };
      if (SMALL4 && !/f4five/.test(location.hash) && csv.cols && csv.rows * csv.cols.names.length < 1e7) m.small = { ...SMALL4, level: 4, bigLevel: 4 };   /* a table that saves in half a second: a lighter squeeze, still the size of format 3 */
      if (csv.cols) { const C = csv.cols, b = C.blocks; csv.cols = null; try { f3Busy++; d = await f3Once(Object.assign({ cols: C }, m), f3Limit({ size: csv.rows * C.names.length * 6 }), b.flatMap((x) => x.cols.flatMap((y) => [y.a, y.off, y.bytes].filter(Boolean).map((z) => z.buffer)))); if (!d.blob) d = null; } catch (e) { console.warn('Format 4 from columns: ' + e.message + '; writing it from CSV text'); f3End(e.message); } finally { f3Busy--; }
        if (!d) { if (k4 !== viewSig() + '|' + anyGen + '|' + (hist ? 'h' : '')) throw new Error('the table was changed while the file was being written. Please save it again.'); csv = await call({ type: 'export', delim: ',', bom: false }); if (csv.type === 'error') throw new Error(csv.message); } }   /* the columns were handed over: the slower way starts from the table again */
      d = d || await f3Call(Object.assign({ blob: csv.blob || csv.file }, m)); r.f3split = d.ms; r.f4blob = d.blob; r.f4way = d.way; return d.blob; } finally { worker.postMessage({ type: 'outside', on: false }); } }
  const SMALL4 = /f4quick/.test(location.hash) ? null : { noRecipes: true, level: 5, bigLevel: 5, probe: 3, quickLook: 3 };   /* reordered rows and value lists at a light squeeze: as small as format 3 on the shop and taxi tables. The slow search for columns worked out from others (0.5 to 3 s more) gained nothing there */
  async function saveLfcp(download, options = {}) { clearTimeout(preT); saveBusy++; const end = saveHold(); try { return await saveLfcpRun(download, end, options); } finally { end(); saveBusy--; } }   // no Save made ahead starts while a Save runs (two packs at once in the worker break each other)
  let last4 = null;   /* the last format 4 file written and the rows it holds */
  const give = (b, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b instanceof Blob ? b : new Blob([b])); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  const plainName = () => fileStem(G.name) + '-view.lfcp';
  const savedLine = (r, bytes, download, hist, name) => { status('Saved ' + name + ': ' + r.rows.toLocaleString() + ' rows, ' + (bytes / 1048576).toFixed(2) + ' MB' + (download ? ' in LFCP format ' + (F4ON ? 4 : 3) + (hist ? ' with its undo history' : '') : '') + (r.notKept ? '. It is not kept in this browser: ' + r.notKept : ' (also kept in this browser).'), !!r.notKept); const k = KEPT.get(r.stored || r.name); if (r.notKept) { if ($('keep')) $('keep').hidden = true; } else if (k) keepShow(k); else if ($('keep')) { $('keep').hidden = false; $('keep').className = ''; $('keep').textContent = 'Storing a copy in this browser…'; } return r; };
  async function saveLfcpRun(download, answered, options = {}) {
    askKeep(); const w = settled(); if (w) await w; status('Saving LFCP…'); if (preBusy) await (preBusy.g === viewSig() ? preBusy.p : preBusy.w);   // a Save made ahead is under way: for these rows it is used rather than packing them twice; for older rows its worker part ends first (two packs at once in the worker break each other)
    const ready = download && pre && pre.g === viewSig() ? pre : null;
    let hist = null; const whole = G.count === G.total && !G.sort;   /* undo steps count rows of the whole table in its own order */
    if (download && F4ON && EDIT && whole) { hist = await EDIT.history(); if (hist) { const a = await EDIT.ask(); if (!a) { status('Save canceled. Nothing was downloaded.'); return { type: 'canceled' }; } if (a !== 'keep') hist = null; } }
    if (due) due(); const ask = () => call(Object.assign({ type: 'exportLfcp', reuse: ready ? ready.dryId : null }, options)), first4 = download && F4ON && !/copyfirst/.test(location.hash), k4 = viewSig() + '|' + anyGen + '|' + (hist ? 'h' : ''), same = download && F4ON && last4 && last4.k === k4 ? last4 : (last4 = null); let pr = first4 ? null : ask(); const csvP = download && F4ON && !same ? call({ type: 'export', delim: ',', bom: false, cols: !/f4csv/.test(location.hash) }) : null;   /* the same rows saved again: the same file */   /* both asked for at once: the same view */
    if (first4) {   /* format 4 does not need the copy kept in this browser: the download is written first, the copy right after it. A step tapped in between waits its turn behind the copy */
      const name4 = plainName(), go = due = () => { if (due === go) due = null; if (!pr) { pr = ask(); Promise.all([csvP, pr]).then(answered, answered); } return pr; }, x = {}; let b3 = null, err = null;
      try { status('Writing the LFCP format 4 file\u2026'); const t3 = performance.now(), csv = csvP && await csvP; x.tw = [0, Math.round(performance.now() - t3)]; if (csv && csv.type === 'error') throw new Error(csv.message);
        if (same) { b3 = same.b; x.f4blob = b3; x.f4way = 'again'; } else { b3 = await toFormat4(csv, hist, x, k4); if (b3.size < 1e8 && k4 === viewSig() + '|' + anyGen + '|' + (hist ? 'h' : '')) last4 = { k: k4, b: b3 }; }
        x.f3ms = Math.round(performance.now() - t3); x.f3bytes = b3.size; give(b3, name4); x.given = performance.now(); status('Downloaded. Keeping a copy in this browser\u2026'); } catch (e) { err = e; }
      const r = await go(); Object.assign(r, x);
      if (r.type === 'error') { status(err ? r.message : 'The file was downloaded, but no copy could be kept in this browser: ' + r.message, true); return r; }
      if (err) { status('Saved in this browser, but the format 4 file could not be written: ' + (err.message || err), true); return Object.assign(r, { type: 'error', message: String(err.message || err) }); }
      return savedLine(r, x.f3bytes, true, hist, name4); }
    const t4 = performance.now(), r = await pr, t5 = performance.now(), csv = csvP && await csvP; answered(); r.tw = [Math.round(t5 - t4), Math.round(performance.now() - t5)]; if (ready && r.reused) r.pre = ready.b3;   // the worker says whether it still holds that same Save; if not, the file is made from this Save's own bytes
    if (r.type === 'error') { status(r.message, true); return r; }
    let out = r.blob, bytes = r.bytes, f3ms = 0, savedName = fileStem(r.name) + (download ? '-view.lfcp' : '.lfcp');
    if (download) {   // the download is LFCP format 3 (lfc-pack 2.0); the copy kept in this browser stays in the format the Workbench browses (format 1)
      status('Writing the LFCP format ' + (F4ON ? 4 : 3) + ' file…'); const t3 = performance.now();
      try { let b3; if (F4ON) { if (csv && csv.type === 'error') throw new Error(csv.message); if (same) { b3 = same.b; r.f4blob = b3; r.f4way = 'again'; } else { b3 = await toFormat4(csv, hist, r); if (b3.size < 1e8 && k4 === viewSig() + '|' + anyGen + '|' + (hist ? 'h' : '')) last4 = { k: k4, b: b3 }; } } else b3 = r.pre ? r.pre : await toFormat3(r); out = new Blob([b3]); bytes = out.size; f3ms = Math.round(performance.now() - t3); r.f3ms = f3ms; r.f3bytes = bytes; }
      catch (e) { status('Saved in this browser, but the format ' + (F4ON ? 4 : 3) + ' file could not be written: ' + (e && e.message || e), true); return Object.assign(r, { type: 'error', message: String(e && e.message || e) }); }
      give(out, savedName);
    }
    return savedLine(r, bytes, download, hist, savedName);
  }
  $('dgo').addEventListener('click', () => addColumn($('dsrc').value, $('dfn').value, $('dname').value || $('dfn').value));
  $('ggo').addEventListener('click', () => summarize($('gkey').value, $('gfn').value, $('gcol').value, $('geq').value, $('gkey2').value));
  async function saveSummary(download) {
    status('Saving summary as LFCP…'); const end = saveHold(); let r; try { r = await call({ type: 'exportSummary' }); } finally { end(); }
    if (r.type === 'error') { status(r.message, true); return r; }
    if (download) { const a = document.createElement('a'), name = fileStem(r.name) + '.lfcp'; a.href = URL.createObjectURL(r.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    status('Saved ' + (download ? fileStem(r.name) + '.lfcp' : readableName(r.name)) + ': ' + r.rows.toLocaleString() + ' groups, ' + (r.bytes / 1024).toFixed(1) + ' KB (also kept in this browser).'); return r;
  }
  $('gsave').addEventListener('click', () => saveSummary(true));
  $('exportlfcp').addEventListener('click', () => saveLfcp(true));
  async function applyWorkingFormat() {
    const d = last && last.dataset, rules = [...workingRules.entries()].filter(([, r]) => r.action !== 'keep');
    if (!d || (!rules.length && headerRow < 0)) return;
    const sourceName = d.name, baseColumns = d.columns.slice(), baseSample = d.sample.map((row) => Object.assign(Object.create(null), row)); let committed = false;
    const outputNames = headerNamesFor(d), selectedHeaderRow = headerRow;
    const button = $('applyworking'); button.disabled = true; $('workingmsg').textContent = 'Building converted columns…';
    try {
      if (G.sort || Object.values(G.filters).some(Boolean)) { G.filters = NOF(); G.sort = null; buildHead(); await applyQuery(); }
      const made = [], savedPreviewFormats = [];
      for (const [i, rule] of rules) {
        const c = d.columns[i], name = workingColumnName(Object.assign({}, c, { name: outputNames[i] }), rule), fn = rule.action;
        const r = await call({ type: 'derive', source: c.name, fn, name });
        if (r.type === 'error') throw new Error(r.message);
        G.cols = r.columns; fillTools(); buildHead(); await applyQuery();
        for (const row of d.sample) row[name] = convertPreviewValue(row[c.name], rule, c);
        const madeCol = r.columns.find((x) => x.name === name) || { name, type: ['text', 'upper', 'lower', 'trim', 'first'].includes(rule.action) ? 'string' : 'number' };
        const madeIndex = d.columns.length;
        d.columns.push(Object.assign({}, madeCol, { working: true, sourceColumn: c.name }, ['latitude', 'longitude'].includes(rule.action) ? { coordinate: rule.action } : {}));
        if (rule.view !== 'auto') savedPreviewFormats.push([madeIndex, { action: 'keep', view: rule.view, precision: rule.precision }]);
        made.push(name);
      }
      const saved = await saveLfcp(false, selectedHeaderRow >= 0 ? { headerRow: selectedHeaderRow, headerColumns: baseColumns.length } : {}); if (saved.type === 'error') throw new Error(saved.message);
      committed = true;
      $('workingmsg').textContent = 'Saved the converted working dataset as LFCP in this browser (' + fmt(saved.bytes) + ').';
      const name = saved.stored || saved.name, opened = name ? await openGrid(name, { showResult: true }) : null; await refresh();
      if (opened && opened.type !== 'error' && last && last.dataset) {
        const result = last.dataset; workingRules.clear(); for (const [i, rule] of savedPreviewFormats) workingRules.set(i, rule);
        renderFormatControls(result); renderFormatPreview(result);
        $('summary').textContent = `${result.rows.toLocaleString()} rows, ${result.columns.length} columns, ${fmt(saved.bytes)} stored. Saved as LFCP in this browser${selectedHeaderRow >= 0 ? ` using row ${selectedHeaderRow + 1} as column names and omitting it and earlier rows` : ''}${made.length ? ` with converted columns: ${made.join(', ')}` : ''}.`;
      }
    } catch (e) {
      if (!committed) { d.columns = baseColumns; d.sample = baseSample; try { await openGrid(sourceName); } catch {} renderFormatControls(d); renderFormatPreview(d); }
      $('workingmsg').textContent = 'Could not save the working format: ' + e.message;
      $('applyworking').disabled = !workingRules.size;
    }
  }
  $('applyworking').addEventListener('click', applyWorkingFormat);
  // Save as web page: the rows now shown as one .html file that opens by itself (app/pagekit.js, loaded on first use)
  $('exportpage').addEventListener('click', async () => {
    if (G.preview) { status('The file is still being read; try again when the rows are all in.', true); return; }
    const end = busyHold({ type: 'page-prepare' });
    try { const w = settled(); if (w) await w; if (!window.__PAGE) await pageScript('pagekit.js'); window.__PAGE.open({ call, name: fileStem($('gridtitle').textContent), count: G.count, total: G.total }); }
    catch (e) { status('The web page export could not be opened: ' + (e.message || e), true); } finally { end(); }
  });
  window.__wb = { get dots() { return dots; }, editor, runImport, lookRun, whyRun, saveSummary, addColumn, summarize, saveLfcp, call, applyQuery, openGrid, G };
  $('closegrid').addEventListener('click', () => { const show = $('gridwrap').hidden; $('gridwrap').hidden = !show; $('closegrid').textContent = show ? 'Hide rows' : 'Show rows'; $('closegrid').setAttribute('aria-expanded', String(show)); });

  // Self-test: messy generated CSV, imported in the worker, read back, compared row by row.
  async function selfTest() {
    const t0 = performance.now(), lines = ['id,name,score,when,note\r\n'];
    for (let i = 0; i < 20000; i++) {
      if (i === 5 || i % 997 === 0) lines.push('\r\n');
      lines.push(`${i},${i < 2 ? '' : 'name ' + 'x'.repeat(i % 23)},${i % 7 ? (i % 100) + '.5' : ''},2026-11-${String(1 + i % 28).padStart(2, '0')},${i === 0 ? '' : i % 50 === 0 ? '"multi\nline, ""quoted"""' : 'note ' + i}\r\n`);
    }
    const file = new File(lines, 'selftest.csv', { type: 'text/csv' });
    const { readRecords } = (window.__M || await import('../src/ingest/records.mjs'));
    const expected = readRecords(lines.join('').replace(/^﻿/, '')).records;
    const before = REB ? new Set((await call({ type: 'list' })).datasets.map((x) => x.name)) : null;
    const res = await runImport(file);
    const checks = [];
    const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });
    add('import finished', res.type === 'done', res.message);
    // the rebuilt engine: a table is right when every cell it exports is the text of the file (how a table is cut into pieces and kept inside differs from the engine before it)
    const cellsOf = (t) => readRecords(t.replace(/^\uFEFF/, '')).records;
    const sameCells = async (r, text) => { if (r.type !== 'done') return false; await openGrid(r.dataset.name); const x = await exportCsv(false, false); return !!x.blob && JSON.stringify(cellsOf(await x.blob.text())) === JSON.stringify(cellsOf(text)); };
    if (res.type === 'done') {
      const d = res.dataset;
      const { typedCell, typedDecimal } = (window.__M || await import('../src/ingest/infer.mjs')), names0 = d.columns.map((c) => c.name);
      const expTyped = d.plan ? expected.map((r) => { const o = Object.assign({}, r); names0.forEach((nm, i) => { if (d.plan[i]) o[nm] = d.columns[i].decimals ? typedDecimal(r[nm], d.columns[i].decimals) : typedCell(r[nm]); }); return o; }) : expected, expJson0 = JSON.stringify(expTyped);
      add('whole-number columns are stored as numbers', !!d.plan && d.columns.some((c, i) => d.plan[i] && c.type === 'integer'), d.plan ? names0.filter((_, i) => d.plan[i]).join(', ') : 'none');
      add('row count equals expected', d.rows === expected.length, `${d.rows} vs ${expected.length}`);
      if (!REB) add('import ran parse and pack on two threads', d.parallel === true || /[?&]inline=1/.test(location.search) || !/^https?:/.test(location.protocol), (d.parallel ? 'two threads' : 'one thread') + (location.protocol === 'file:' ? ' (a page opened from a file may not be allowed a helper; it then runs on one thread)' : ''));
      const twin = REB ? new File(lines, 'selftest-again.csv', { type: 'text/csv' }) : file;   // the rebuilt engine finds a table that is not stored yet by its file's name, so the second copy needs its own
      const inl = await runImport(twin, true);
      add('import on one thread gives the same dataset', inl.type === 'done' && inl.dataset.rows === d.rows && !inl.dataset.parallel && JSON.stringify(inl.dataset.columns) === JSON.stringify(d.columns) && inl.dataset.bytes === d.bytes, inl.type === 'done' ? inl.dataset.rows + ' rows, ' + inl.dataset.bytes + ' vs ' + d.bytes + ' bytes' : inl.message);
      if (inl.type === 'done') await call({ type: 'delete', name: inl.dataset.name });
      let segOk = true, segDetail = []; const expJson = expJson0;
      for (const sb of REB ? [] : [1009]) {

        const q0 = performance.now(), sg = await runImport(file, false, { segBytes: sb }); segDetail.push(Math.round(performance.now() - q0) + 'ms');
        const same = sg.type === 'done' && sg.dataset.rows === d.rows && sg.dataset.bytes === d.bytes && JSON.stringify(sg.dataset.columns) === JSON.stringify(d.columns) && (sg.dataset.segmented || sg.dataset.parallel === false);
        let rowsOk = false;
        if (sg.type === 'done') { const v = await call({ type: 'verify', name: sg.dataset.name, expectJson: expJson }); rowsOk = v.json === true; await call({ type: 'delete', name: sg.dataset.name }); }
        segOk = segOk && same && rowsOk; segDetail.push(sb + (sg.type === 'done' ? (sg.dataset.segmented ? (sg.dataset.serialTail ? 'T[' + sg.dataset.segWhy + ']' : 'S' + sg.dataset.redos) : '-') : '!'));
      }
      if (!REB) add('import in small pieces gives the same dataset', segOk, ('piece sizes ' + segDetail.join(' ')) + ' (S<n> = pieces fit after n re-parsed pieces, T = rest parsed in order, - = one helper path)');
      {   // plain rows: every guessed cut is a real line break, so the pieces fit and nothing is parsed twice
        const plain = []; for (let i = 0; i < 6000; i++) plain.push(i + ',row ' + i + ',' + (i % 9) + '.25\r\n');
        const pf = new File(['id,name,score\r\n', ...plain], 'plain.csv', { type: 'text/csv' });
        const q1 = performance.now(), one = await runImport(pf, true), q2 = performance.now(), many = await runImport(pf, false, { segBytes: 2048 }), q3 = performance.now(); segDetail.push('plain ' + Math.round(q2 - q1) + '/' + Math.round(q3 - q2) + 'ms');
        const okp = one.type === 'done' && many.type === 'done' && many.dataset.segmented === true && !many.dataset.serialTail && many.dataset.redos === 0 && many.dataset.rows === 6000 && (many.dataset.bytes === one.dataset.bytes || (many.dataset.timing.columns && Math.abs(many.dataset.bytes - one.dataset.bytes) < one.dataset.bytes * 0.02)) && JSON.stringify(many.dataset.columns) === JSON.stringify(one.dataset.columns);
        const okpFile = !/^https?:/.test(location.protocol) && one.type === 'done' && many.type === 'done' && many.dataset.rows === 6000 && (many.dataset.bytes === one.dataset.bytes || (many.dataset.timing.columns && Math.abs(many.dataset.bytes - one.dataset.bytes) < one.dataset.bytes * 0.02));   // a page opened from a file may not get helper threads: same result on one thread is enough
        if (REB) add('6,000 plain rows are read back cell for cell', await sameCells(many, 'id,name,score\r\n' + plain.join('')), many.type === 'done' ? many.dataset.rows + ' rows' : many.message);
        else add('pieces that fit are accepted without parsing twice', okp || okpFile, many.type === 'done' ? many.dataset.rows + ' rows, ' + (many.dataset.serialTail ? 'rest parsed in order' : 'pieces fit') + ', ' + many.dataset.bytes + ' vs ' + one.dataset.bytes + ' bytes' : many.message);
        if (REB && many.type === 'done') {   // every row as a dot: opened with its button, then an outline around the rows with id under 1,500 and score over 4
          let ok = false, why = ''; try { $('dotgo').click(); const till = async (f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); };
            const noGl = () => /WebGL 2/.test($('dtwait').textContent); await till(() => dots && ((dots.D && $('dtwait').hidden) || noGl())); if (noGl()) { ok = true; await dots.close(); throw new Error('not tried: this browser cannot draw it (no WebGL 2)'); } $('dta').value = 'id'; $('dtb').value = 'score'; $('dta').dispatchEvent(new Event('change')); await till(() => dots.D && dots.D.a === 'id' && dots.D.b === 'score' && $('dtwait').hidden);
            const D = dots.D, x = (v) => (v - D.da[0]) / (D.da[1] - D.da[0]), y = (v) => (v - D.db[0]) / (D.db[1] - D.db[0]), n0 = $('dtsay').textContent; let want = 0; for (let i = 0; i < 1500; i++) if (i % 9 >= 4) want++;
            await dots.keep([x(-1), y(4), x(1499.5), y(4), x(1499.5), y(20), x(-1), y(20)]); const got = G.count; await dots.close(); why = n0.split('.')[0] + ', circled ' + got + ' of ' + want + ', then all ' + G.count + ' rows again'; ok = /^6,000 rows/.test(n0) && got === want && G.count === 6000; } catch (e) { why = String(e && e.message || e); }
          add('every row is a dot, and circled dots are the rows in the table', ok, why); }
        if (F4ON && many.type === 'done') {   // LFCP format 4: two cells are changed, the table is written, opened again and read back cell for cell; the same file with one wrong byte must not open
          let ok = false, bad = false, why = '', whyb = ''; try {
            await openGrid(many.dataset.name); const e = await call({ type: 'edit', cells: [[3, 'name', 'new, "here"'], [6000, 'score', '7.25']] }); if (e.type === 'error') throw new Error(e.message); await applyQuery();
            const csv = await call({ type: 'export', delim: ',', bom: false, cols: true }); if (csv.type === 'error') throw new Error(csv.message); const x = {}, b4 = await toFormat4(csv, null, x);
            const want = plain.slice(); want[2] = '2,"new, ""here""",2.25\r\n'; want[5999] = '5999,row 5999,7.25\r\n';
            const o = await runImport(new File([b4], 'selftest-four.json.lfc')); ok = await sameCells(o, 'id,name,score\r\n' + want.join('')) && o.dataset.rows === 6000; why = o.type === 'done' ? o.dataset.rows + ' rows, ' + b4.size.toLocaleString() + ' bytes' : o.message;
            const u = new Uint8Array(await b4.arrayBuffer()); u[u.length >> 1] ^= 1; const d2 = await runImport(new File([u], 'selftest-harmed.json.lfc')); bad = d2.type === 'error'; whyb = bad ? d2.message : 'it opened';
          } catch (e) { why = why || String(e && e.message || e); whyb = whyb || why; }
          add('changed cells saved in an LFCP format 4 file are read back cell for cell', ok, why); add('a harmed format 4 file is refused', bad, whyb); }
        {   // every cell quoted, a quoted line break and an empty quoted cell in each row (like real exports): pieces start at a real row start (no re-parse) and the cells read back the same
          const qr = []; for (let i = 0; i < 3000; i++) qr.push('"' + i + '","row ' + i + '","' + (i % 5 ? i + '.50' : '') + '","' + (i % 4 ? '' : 'two\nlines ' + i) + '"\n');
          const qf = new File(['"id","name","score","note"\n', ...qr], 'quoted.csv', { type: 'text/csv' }), qm = await runImport(qf, false, { segBytes: 2048 });
          let okq = false, whyq = qm.message || '';
          if (REB) { okq = await sameCells(qm, '"id","name","score","note"\n' + qr.join('')) && qm.dataset.rows === 3000; if (qm.type === 'done') { whyq = qm.dataset.rows + ' rows'; await call({ type: 'delete', name: qm.dataset.name }); } }
          else if (qm.type === 'done') { const want = []; for (let i = 0; i < 3000; i++) want.push({ id: i, name: 'row ' + i, score: i % 5 ? i * 100 + 50 : null, note: i % 4 ? '' : 'two\nlines ' + i }); const v = await call({ type: 'verify', name: qm.dataset.name, expectJson: JSON.stringify(want) }); okq = v.json === true && qm.dataset.rows === 3000 && qm.dataset.timing.redos === 0; whyq = qm.dataset.rows + ' rows, redos ' + qm.dataset.timing.redos + ', fast rows ' + qm.dataset.timing.fastRows + ', rows ' + (v.json === true ? 'identical' : 'DIFFERENT'); await call({ type: 'delete', name: qm.dataset.name }); }
          add(REB ? 'quoted cells with line breaks are read back cell for cell' : 'quoted cells with line breaks import in pieces without re-parsing', okq, whyq);
        }
        {   // a text-like cell ("007") in a number column cannot live in a typed column: the import starts again with only that column as text (its cells read back as text), the other columns stay typed
          const mixedRows = ['id,name,score\r\n', ...plain]; mixedRows[4501] = '007,row 4500,0.25\r\n';
          const mx = await runImport(new File(mixedRows, 'mixed.csv', { type: 'text/csv' }), false, { segBytes: 2048 });
          let okm = false, whym = mx.message || '';
          if (REB) { okm = await sameCells(mx, mixedRows.join('')) && mx.dataset.columns.map((c) => c.type).join() === 'string,string,number'; if (mx.type === 'done') { whym = mx.dataset.rows + ' rows, ' + mx.dataset.columns.map((c) => c.type).join(', '); await call({ type: 'delete', name: mx.dataset.name }); } }
          else if (mx.type === 'done') { const want = []; for (let i = 0; i < 6000; i++) want.push({ id: i === 4500 ? '007' : String(i), name: 'row ' + i, score: (i % 9) * 100 + 25 }); const v = await call({ type: 'verify', name: mx.dataset.name, expectJson: JSON.stringify(want) }); okm = v.json === true && mx.dataset.timing.columns === true; whym = mx.dataset.rows + ' rows, columns path ' + mx.dataset.timing.columns + ', rows ' + (v.json === true ? 'identical' : 'DIFFERENT'); await call({ type: 'delete', name: mx.dataset.name }); }
          add('a text-like cell in a number column turns only that column into text', okm, whym);
        }
        const badRows = ['id,name,score\r\n', ...plain]; badRows[4001] = '4000,only two\r\n';
        const bf = new File(badRows, 'plainbad.csv', { type: 'text/csv' }), b1 = await runImport(bf, true, { strict: true }), b2 = await runImport(bf, false, { segBytes: 2048, strict: true }), b3 = await runImport(bf, false, { segBytes: 2048 });   // strict: skip the tidy stage, to test the error path
        segDetail.push('bad ' + Math.round(performance.now() - q3) + 'ms'); if (!REB) add('a bad row in the middle names the same line with pieces', b1.type === 'error' && b2.type === 'error' && b1.message === b2.message && /Line 4002/.test(b2.message), b2.message);
        add('the same file without strict is tidied and imported', b3.type === 'done' && b3.dataset.rows === 6000, b3.type === 'done' ? b3.dataset.rows + ' rows' : b3.message);
        for (const x of [one, many]) if (x.type === 'done') await call({ type: 'delete', name: x.dataset.name });
        if (!REB) {   // blocks packed by worker threads (LFC-pack 0.7.0) and appended in order give the same rows
          const pk = await runImport(pf, false, { segBytes: 2048, blockBytes: 3000, packWorkers: 2 });
          let okw = false, why = pk.message || '';
          if (pk.type === 'done') { const want = []; for (let i = 0; i < 6000; i++) want.push({ id: i, name: 'row ' + i, score: (i % 9) * 100 + 25 }); const v = await call({ type: 'verify', name: pk.dataset.name, expectJson: JSON.stringify(want) }); okw = v.json === true && pk.dataset.rows === 6000 && pk.dataset.validation.ok; why = pk.dataset.rows + ' rows, ' + pk.dataset.bytes + ' bytes, rows ' + (v.json === true ? 'identical' : 'DIFFERENT'); await call({ type: 'delete', name: pk.dataset.name }); }
          add('blocks packed by worker threads give the same rows', okw, why);
        }
      }
      {   // many small blocks: a number filter decodes only the blocks whose range can hold a match, with the same answer as scanning everything
        // LFC-pack writes a tiny block as nested rows when a number column has empty cells inside it, and the column path needs flat blocks: this check uses a copy with no empty scores
        const zr = await runImport(new File(lines.map((l) => l.replace(/^(\d+,[^,]*),,/, '$1,1.5,')), 'zone.csv', { type: 'text/csv' }), false, { blockBytes: 3000 });
        if (zr.type === 'done') {
          await openGrid(zr.dataset.name);
          const want = (f) => expected.filter(f).map((r) => r.id).join(',');
          const run = async (filters, sort, noZones) => { G.filters = filters; G.sort = sort; G.noZones = noZones; buildHead(); const q = await applyQuery(); G.noZones = false; return { q, ids: G.rows.map((r) => r[0]).join(',') }; };
          const a = await run({ id: '>=19990' }, { col: 'id', dir: 'asc' }, false), b2 = await run({ id: '>=19990' }, { col: 'id', dir: 'asc' }, true);
          const c = await run({ id: '=777' }, null, false), d2 = await run({ id: '<3' }, { col: 'id', dir: 'desc' }, false), e2 = await run({ id: '>5', name: 'x' }, null, false), e3 = await run({ id: '>5', name: 'x' }, null, true);
          add(REB ? 'number filters give the right rows' : 'number filter skips blocks and gives the same rows', (REB || a.q.zoneBlocks > 0 && a.q.zoneBlocks * 5 <= a.q.blocks) && a.ids === b2.ids && a.ids === want((r) => +r.id >= 19990) && c.ids === '777' && d2.ids === '2,1,0' && e2.q.count === e3.q.count, (REB ? '' : 'kept ' + a.q.zoneBlocks + ' of ' + a.q.blocks + ' blocks ' + JSON.stringify(a.q).slice(0, 200) + '; ') + a.q.count + ' rows');
          await call({ type: 'delete', name: zr.dataset.name }); G.filters = NOF(); G.sort = null;
        } else add('number filter skips blocks and gives the same rows', false, zr.message);
      }
      {   // awkward text: quotes, backslash, tab, non-BMP, line separator, and column names that are special to objects
        const weird = 'id,__proto__,1,"a""b",note\r\n1,x,2,y,"back\\slash"\r\n2,x,3,y,"tab\there"\r\n3,\u00e9,4,y,"\ud83d\ude00 \u2028 end"\r\n4,x,5,y,"quote "" and, comma\nnext line"\r\n';
        const wr = await runImport(new File([weird], 'weird.csv', { type: 'text/csv' })), wExp = readRecords(weird).records;
        let wOk = false, wDetail = wr.message || '';
        if (REB) { wOk = await sameCells(wr, weird) && wr.dataset.rows === 4; if (wr.type === 'done') { wDetail = wr.dataset.rows + ' rows, columns ' + wr.dataset.columns.map((c) => c.name).join(' | '); await call({ type: 'delete', name: wr.dataset.name }); } }
        else if (wr.type === 'done') {
          const wNames = wr.dataset.columns.map((c) => c.name), wTyped = wExp.map((r) => { const o = Object.create(null); wNames.forEach((nm, i) => { const pe = wr.dataset.plan && wr.dataset.plan[i], dc = wr.dataset.columns[i].decimals; o[nm] = pe ? (dc ? typedDecimal(r[nm], dc) : typedCell(r[nm])) : r[nm]; }); return o; });
          const wv = await call({ type: 'verify', name: wr.dataset.name, expectJson: JSON.stringify(wTyped) });
          wOk = wv.json === true && wr.dataset.rows === 4; wDetail = wr.dataset.rows + ' rows, columns ' + wNames.join(' | ') + (wOk ? '' : ' / got ' + JSON.stringify(wv.firstRows));
          await call({ type: 'delete', name: wr.dataset.name });
        }
        add('awkward text and column names are stored and read back exactly', wOk, wDetail);
      }
      const short1 = await runImport(new File(['a,b\r\n1,2\r\n3\r\n'], 'short.csv', { type: 'text/csv' }));
      add('a file with one short row is tidied and imported', short1.type === 'done' && short1.dataset.rows === 2, short1.type === 'done' ? short1.dataset.rows + ' rows' : short1.message);
      {   // space-separated pageview lists: quotes are ordinary characters (balanced, stray, and a short row far down that sends the quick tidy to the thorough one)
        const pv = []; for (let i = 0; i < 3000; i++) pv.push('en ' + (i % 50 === 0 ? '"Foo_' + i + '"_Bar' : i % 70 === 0 ? '"Stray_' + i : 'Page_' + i) + ' ' + (i % 900) + ' ' + (i % 7));
        const pq = await runImport(new File([pv.join('\n') + '\n'], 'views.txt', { type: 'text/plain' }));
        add('space-separated rows with quote marks in the titles import every row', pq.type === 'done' && pq.dataset.rows === 3000 - 1, pq.type === 'done' ? pq.dataset.rows + ' rows' : pq.message);
        const pq2 = await runImport(new File([pv.join('\n') + '\nen Short 5\n'], 'views2.txt', { type: 'text/plain' }));
        add('the same list with a short row at the end is tidied the thorough way and imports', pq2.type === 'done' && pq2.dataset.rows === 3000, pq2.type === 'done' ? pq2.dataset.rows + ' rows' : pq2.message);
        {   // a big list is read as it is (a quote mark is an ordinary character, a short row is filled, a blank line is skipped), with no tidy pass: forced here with small pieces
          const sv = ['project title views bytes']; for (let i = 0; i < 4000; i++) sv.push('en ' + (i % 40 === 0 ? '"Foo_' + i : i % 55 === 0 ? 'Bar_' + i + '"' : 'Page_' + i) + ' ' + (i % 900) + ' ' + (i % 7));
          sv.splice(2000, 0, 'en Short', '');
          const sr = await runImport(new File([sv.join('\n') + '\n'], 'views3.txt', { type: 'text/plain' }), false, { segBytes: 65536 });
          let sok = sr.type === 'done' && sr.dataset.rows === 4001, sdet = sr.type === 'done' ? sr.dataset.rows + ' rows' : sr.message;
          if (sok) { await openGrid(sr.dataset.name); const pg = await call({ type: 'page', start: 0, count: 4001 }); const r0 = pg.rows[0], rs = pg.rows[1999], re = pg.rows[4000]; sok = r0[1] === '"Foo_0' && rs[1] === 'Short' && String(re[1]) === 'Page_3999' && pg.rows.some((r) => r[1] === 'Bar_55"'); if (!sok) sdet = JSON.stringify([r0, rs, re]); }
          add('a big space-separated list with plain quote marks, a short row and a blank line is read as it is', sok, sdet);
        }
      }
      {   // first letter and length of a text column straight from the stored bytes: the same answers as on strings (ASCII, accents, CJK, a 4-byte character, empty cells)
        const ws = ['Zo\u00eb', '\u65e5\u672c\u8a9e', '\ud83d\ude00 smile', 'abc', '', '\u00e9clair', 'x'], dl = ['id,title'];
        for (let i = 0; i < 400; i++) dl.push(i + ',' + ws[i % ws.length]);
        const dr = await runImport(new File([dl.join('\n') + '\n'], 'derive-bytes.csv', { type: 'text/csv' }), false, { blockBytes: 1500 });
        let ok = dr.type === 'done', det = dr.type === 'done' ? '' : dr.message;
        if (ok) {
          await openGrid(dr.dataset.name);
          const d1 = await call({ type: 'derive', source: 'title', fn: 'first', name: 'f1' }), d2 = await call({ type: 'derive', source: 'title', fn: 'length', name: 'n1' });
          const pg = await call({ type: 'page', start: 0, count: 400 });
          for (let i = 0; i < 400 && ok; i++) { const t = ws[i % ws.length], row = pg.rows[i]; if (String(row[2]) !== (t ? String.fromCodePoint(t.codePointAt(0)) : '') || String(row[3]) !== String(t.length)) { ok = false; det = 'row ' + i + ': ' + JSON.stringify(row) + ' for ' + JSON.stringify(t); } }
          if (d1.type === 'error' || d2.type === 'error') { ok = false; det = d1.message || d2.message; }
        }
        add('first letter and length come out the same from stored bytes as from strings', ok, det);
      }
      const fwLines = ['id   name        score', '1    Ann Lee     10.5', '2    Bob         7', '3    Cy Young    8.25', '4    Di          9', '5    Ed Norton   6'].join('\n') + '\n';
      const fwg = await runImport(new File([fwLines], 'fw.txt', { type: 'text/plain' }));
      add('fixed-width text is guessed, and the Column widths box then shows the widths', fwg.type === 'done' && fwg.dataset.rows === 5 && !$('fwbox').hidden && $('delim').value === 'fixed' && $('fwidths').value === '5,12', fwg.type === 'done' ? fwg.dataset.rows + ' rows, widths ' + $('fwidths').value : fwg.message);
      $('fwidths').value = '5,12'; const fwt = await runImport(new File([fwLines], 'fw2.txt', { type: 'text/plain' }));
      add('typed widths with Delimiter set to Fixed width', fwt.type === 'done' && fwt.dataset.rows === 5, fwt.type === 'done' ? fwt.dataset.rows + ' rows' : fwt.message);
      $('delim').value = 'auto'; $('fwidths').value = ''; fwAuto = false; syncFw(); add('the Column widths box is hidden again for other files', $('fwbox').hidden, '');
      const dbfBytes = (() => { const hl = 32 + 64 + 1, rl = 1 + 3 + 5, b = new Uint8Array(hl + rl * 3 + 1), dv = new DataView(b.buffer); b[0] = 3; b[1] = 126; b[2] = 11; b[3] = 19; dv.setUint32(4, 3, true); dv.setUint16(8, hl, true); dv.setUint16(10, rl, true); const fld = (i, n, t, l) => { const o = 32 + i * 32; for (let k = 0; k < n.length; k++) b[o + k] = n.charCodeAt(k); b[o + 11] = t.charCodeAt(0); b[o + 16] = l; }; fld(0, 'id', 'N', 3); fld(1, 'name', 'C', 5); b[96] = 13; const rec = (r, t) => { for (let k = 0; k < t.length; k++) b[hl + r * rl + k] = t.charCodeAt(k); }; rec(0, '   1Ann  '); rec(1, '*  2Bob  '); rec(2, '   3Cy   '); b[hl + 3 * rl] = 26; return b; })();
      const dbr = await runImport(new File([dbfBytes], 'tiny.dbf', { type: 'application/octet-stream' }));
      add('a dBase file is read, deleted rows skipped', dbr.type === 'done' && dbr.dataset.rows === 2 && dbr.dataset.columns.map((c) => c.name).join() === 'id,name', dbr.type === 'done' ? dbr.dataset.rows + ' rows' : dbr.message);
      const dtaBytes = (() => { const o = []; const u8 = (...a) => o.push(...a), i16 = (n) => u8(n & 255, (n >> 8) & 255), i32 = (n) => u8(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255), pad = (t, w) => { for (let k = 0; k < w; k++) u8(k < t.length ? t.charCodeAt(k) : 0); };
        u8(114, 2, 1, 0); i16(2); i32(2); pad('', 81); pad('', 18); u8(251, 5); pad('id', 33); pad('name', 33); for (let k = 0; k < 6; k++) u8(0); pad('%8.0g', 49); pad('%5s', 49); pad('', 33); pad('', 33); pad('', 81); pad('', 81); u8(0, 0, 0, 0, 0);
        u8(7); pad('Ann', 5); u8(101); pad('Bob', 5); return new Uint8Array(o); })();
      const dtr = await runImport(new File([dtaBytes], 'tiny.dta', { type: 'application/octet-stream' }));
      add('a Stata file is read, missing values left empty', dtr.type === 'done' && dtr.dataset.rows === 2 && dtr.dataset.columns.map((c) => c.name).join() === 'id,name', dtr.type === 'done' ? dtr.dataset.rows + ' rows' : dtr.message);
      const xlsBytes = await new Response(new Blob([Uint8Array.from(atob('H4sICIbB/2oCA3RpbnkueGxzAO1YXWxURRQ+M7vd3i2lvS1UsMC6otDSH9JqojWK3bagkmhKAJWYJrJtt2Vlf5pSI8S/ReRNEg0PvpCYJuVJgxISedDE9s0HjT7Ig0aTwoPR4MNqNIbE9vqdc+duL5tt0m0NUenZnPk5c2bmzMz5u/v1V3Wzkxcbr1IRPEwBmnfCFPLRFNDyOjaRNrR5x3E8srMK/ymYMzW/YRDvVwHkN6807xo29Sr8P2E/ZfGboCjtoQzqcTpB5cAd0Bj/ekuZM79EvqXC6v7L35/9N/vxALDY/tnXs/1XAdcAq4FrgTXAWjcEUB2wHrgOuB7YIDpBtAG4EXgnsBG4CbjZ7B0xNePdaG81/XtRb1v1N7cUwhZeMVRBn6z9gp9c3v4qNOKj4IzoxTXgAI2xbvTFU0PRWwW9IkNcsQzTUNJdaCk6B2oNfSjUT6XcJdoHiFG0y2j0IR0T2c9IuVXKGuL5l2XOd0LppAh9L1r+thiBokrVR3FKUZIG4QeT4Gikz9m+XhcOtg7VIyPMtZLRSLCaptjGHk9kEuPxVCRYR+fZvk4ABtrT6YH24eFZMagp+sOJ+ox3Osp0XlPovy+Nrsuk021Hn8LdlbrnVpc/X0zfsQi9bRF6yyL0cEk6QR1EnuAC/axGJ0cO13YuIHVdLiR1fS4o9bpcpdTrcxXOYVH203Dfl2UVTQc638KCCr8ZZQGJDp5RdJ2eY3ee3y/7hPLstnlfL7334/20Js8G9xnMxqKTCuHBmlYxlDGK/Gq7AcKCIlsIANafiBF/UZMElQo30CSHsXImnk6geulIIoO405Phsjc76EBUi9JBN9IMWQ3AhQdpMLXmcOS6Lfsmt1WN9YdxEjb0OpHexnLtfZuvX3ugsft5oecWPmBoG98ntamTGJkJtsiMVinfEF4vnJ0S2ptSbsf80RGGH7ubfO3mwro/de/wtSfhfsKQiuTWNXZrUxurQ6dmDs92e7WipzFi0atybFIXrFpz0hqpAoXS0rZpt7lORdUKTZWg6SLanIRxN3CT6Sn0VKGn5e6IXsMNK+EMmTElnIHCmMa9bP9GS08LZ5Xh1MIZNJxaOFvA+Qvt49XzT7ivkreMPjErVs53yCrBfLPQw3m7RNqiqUrm8RzWpkd1PX0ccn0/0SNyy0RbjKTeBoBRKOOo5V9IealS1UpzL4VsJVDl5mC2pV1TdYce45znqeTQePZYdmQiuuf4UCIVfejB9oPxwUQqlZDb7U2OjHStbH/SK5k/75A8aIl1afb0e7/d6D9iv/+ORa1Nl77lR3rFGBuPd5n8MGYu8kmTJx4yueKwyRfHTI758xxRxLQ7zDwPitu5jpc3TB7/Qfnb5cjPFH3lyyvndm6yz74L+dtuXNjNbqiINmDyVM/B2T5Z9xWMjyQ0eGfWRkYvd+Yz94yNPZMYP5bMZm4+K6td5307OwD0b4R/8vtP7q/IBkrN4TvNhd32s9h9nI4i42I5jpYtf704GTdOOmV8VwUqPT3vw75p6Gg/ZHhhWfsHfN9gS5mzBbi3YGf9yAcTy34/drLlfv/dZb7VJCulA/Qizp9GXspvvxdaMCJvwpQJ5KtZUBaHZrN/RRn3z7b0QWH/3dhhSGRIiAaWJ0/XMs5/j2//2/3/h78BOgEPaAAWAAA='), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const xlr = await runImport(new File([xlsBytes], 'tiny.xls', { type: 'application/vnd.ms-excel' }));
      add('an old Excel (.xls) file is read, with its date column as dates', xlr.type === 'done' && xlr.dataset.rows === 2 && xlr.dataset.columns.map((c) => c.type).join() === 'integer,string,date', xlr.type === 'done' ? xlr.dataset.rows + ' rows, ' + xlr.dataset.columns.map((c) => c.type).join() : xlr.message);
      const xlbBytes = await new Response(new Blob([Uint8Array.from(atob('H4sIAGnL/2oC/wvwZmYRYWBg4GBgUS6JjZpWOUeSkYGBnZmBQRgoGu2cn1eSmlcSH1JZkFocq1eRm7N30kG/wwY8bfGqp0RNb1ootFx7y/CYw6OH/UNQ/tppaoE5br+/7ZB14ti4MLasS+j3b3v1UzkXt8a9NQwWdl65PG2RKJv4arUc77/bqnTytiq1BTT2M3rfVX55tGbbK+FJQmYBK7OflaTr7pSKVhAWZluZk5TXmDp7u1nj7YNib7+mFCXH8vQ0cssZfan51iBd8X3NtLky8s9OvPBc/dv58QMt0yVPpNl1SnfzX9X3/phq4NRnG2LeuW6J4217XuenOx5YbM87ZN+8NSTh+QXpVYI3ORh2muvukJnOeE1uKauK66f5Tx8WBy+sajzjf8Fr1ts9fzsqt/cVpuupSiduemxke/wX73yBAF7J1eHnPi19sUf7L4M/547vFXGfPHgmlv058dk/ACUk83gtctcDeerA0OQG0vFFqTnF+nogsve8Ld8hAx7WB6td7mVyMTut0OR2etX1gCHz1bbAYGuvQ/75/m4OPD3T5u9XD29//uaIrPMWH65rrpxMJwvSMwMK9s4JsxYwzHy1JdmJldvN4spVybl+P1X6rrlP5O3iOjblT9ypDLc5pTo3lJ/6nk+8ptmfOCFutie/hnnqzqkP7zb4B5vMbbpQki0w/ehje7Pve00rUopnT7zU37XeZVqphIFmhdXPBwZbzwRfjGKKDP/0+OAvVlR/FW8tvqsH5NkBMT8QV+Tol+cXZSfl52frJWXmZaelzDh54nADyy9JyWcGWg0RPQ5nmI648szj0eRpSyjjdFZzlnNWPczi1ibmxsaAavRhD7M314A8EyYGBimI0ZBQQ7YAHIJrJ57NAqbBhvijL/ZZvEzoCdw+3ehF6Ws5h81Tb5hs7F3698nbdK7bUhrJ7fNaVL68dI7Kt18euDf44YRFjesyHQO3nGy1kKiwtLl3pznp4IsCn4k8Z45suLtmfobLSuU3zmmhkhN5Kyb+WWAa7S9cNNno6K2XwTMDsqLY5l6UK1TYm3XbOvac5IaUVXuNA76tYy6dYfy3fe4vu4hbqr/NAqdwa39x13L/5hK0MIJNiNle9dryC6brFZv26WzetYynWufJvKVXvD+vv7Doz/Qzb0NTU+Re3nk0pX799e78/H1ooXGfv8jJFMhzAWIRSGgUZyQWpaYElxRl5qUXgwJj9vkTBw8dOMBw6NAcHh8HrcmKrY4zxHUmHZ9wYsLpCVyPpxmnMFhW8hy6w3PGYZ3yhJnHNzRMZESzxibry6Y4IG8FEPNCrSmpzEmFmH/syIc5ra2tjY2O7umczQYT1rU4xbbFKFxJ9WB0Ym3jUdjC1B1hKMK8sO9KEJuezKrSH9MMG3xaXl54GM33TNrgBeNGxsPcYm3TdXR8HARrGdlMGIQiu5Q+dbUmWgkzozmExVhzF8ghT4BYApGwijNSU0uK9cGUITiFpaTMOKRxgIHFh0eAYZG6kZEBh9NPHqueADZrfmahhOeNncZNlSd+SbIkFhWc9Sk4m6Mxa2bjjNAGziweDg2dmmcHFE603GbQm6DodILNwvCJscpCyccMJmlCys7CyiA3MTKJMOMuEGGggZEBe/GIbgB6OYAwwIsRpVRA14ie0RAalZgwsh26ZvSshNBcy4QvY6Gbg54IEeZ0M2NPkugmoKcvhAmfmNFSG7pW9BSB0FrNgjt9BHizsoFUsQPhIWAQ87OCeACfSCEi5wYAAA=='), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const xlbr = await runImport(new File([xlbBytes], 'tiny.xlsb', { type: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12' }));
      add('an Excel binary (.xlsb) file is read, with its date column as dates', xlbr.type === 'done' && xlbr.dataset.rows === 2 && xlbr.dataset.columns.map((c) => c.type).join() === 'integer,string,date', xlbr.type === 'done' ? xlbr.dataset.rows + ' rows, ' + xlbr.dataset.columns.map((c) => c.type).join() : xlbr.message);
      const xlmBytes = await new Response(new Blob([Uint8Array.from(atob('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'), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const xlmr = await runImport(new File([xlmBytes], 'tiny.xlsm', { type: 'application/vnd.ms-excel.sheet.macroEnabled.12' }));
      add('an Excel macro-enabled (.xlsm) file is read, with its date column as dates', xlmr.type === 'done' && xlmr.dataset.rows === 2 && xlmr.dataset.columns.map((c) => c.type).join() === 'integer,string,date', xlmr.type === 'done' ? xlmr.dataset.rows + ' rows, ' + xlmr.dataset.columns.map((c) => c.type).join() : xlmr.message);
      const pqbBytes = await new Response(new Blob([Uint8Array.from(atob('H4sIAMjN/2oC/wtwDDIUZRFtkBS9xewjOoFZlEGIgUHano0hhSHP+5vBTF4TJ0/FSw4NDuxsjKzM7Q0tTW2Nrc3uDi5Obo6uzscPHDl07ODRw+oKKkpqiqrKyxcsWbRs4dLF6QkpSWmJqcnH5zG7+83ZWfD02Fx2/7g9Pz88PR7f4ODY1MohqhbT4hG46GiHqHpck4vnpKUeU9Vi23wiNz09MVU9vtHJtWuqRuiymFav0FVXV4Quj2t28521NePqsth2v9hdX19cXX6/wdG5rVfCNO1Oi2fwsrMzTNPvNbl6T1sbsTXtbptv9La3N7am3290du+ba1H67E6rd/i6uztKn99rdveft7fi67O77f7x+/7++PpcXpRBdBGzaB+zDsj3AqJsomwyEhwnGCBAgoMRyhJj0MAiKigIJKQvMDCkOOSx2aqf5czbdFmgvYV7w0EGBgV2NiULBgUOnsZDD1htJiQKdzolb7CwafRQCl5hYtV8Mql4h80+Bw0h7yVGO51WBmVvsdp7MMMoeo3Z7sMvi6r32NUrSHC5L9pYoTTTK31T5U/WVtejqktTn4pODb1qurX0K2+v71ndtblvZefG3rXdW/uXudn5sPLi5MfCO0+ufDnz5s6frUeXPp16devX3rNr3869u/dv8+HFjydf3vy5+/Tq17Nv7/7dfnz58+nXt3/vP7/+/fz7++uByWCHseg+pGRwm4dBZmVg/Jl3OjvrlXUf3P75TsrMd9VR5oZkmQ12x6yVRAsLFGSDJTXYJJYFcB9d9LPp/7+4z7/27P/PoMCirLFN7+6zQOWOSWtW3HoZKMDiCEIugSKuIDRJxROEUiKnpYIQVDQkFAJWX83aGrU2bPXVlyVWc/2WX366qXieOp9jkMnhouPRfO2HHxZYyPC1K3A0gZAH1KxFGl0glDFrWSYIJUq0gVAExIJpp58W7YzRm3766ccKG7n+449fSvFjiXgzBg2eovxyBUtLheTEtMMrJbhBPEMIZ5jFNTDLr0HN8i6HN57h58h3+CE5oTDUyCvsJIelorY6ZyAb+6U3C6a5iSrp3kn+2qV+/l7tb/6QxX7Narq3Sl5cWuu+3u4vG4+UUc6RFYaP1Xz8AmYsMvBNbDuk02rJ9VlETEMnKGLRBp/E1kNaraZcr0XMNHKUCm84PdrQeySRvfOwnlC7rQrfbw8ZvgkWMkqFFk6PCnqOPGTpPKwp1G6swvfcQ2aVh4xGgNLMqQWKYFITTKqCSV0wqQwmtcGkOpjUB5HHmRmx5m1IzvV0gLEu2IPyNqbo8IpvSR9TBgm24uSM1NxEUTYGURZVJgmmzBQGUR4ggyUvMTdVlcFHBuhjUS6gAGtxcn5RKoPYBGZJGUkbNQYZoAGmDGwCkiA9ohxAcbETsmJ9HGotLGocpJWXkjrAxMcgysQAJASAlI0mm6QawwRmoCzIHh6oPWAnQWx6Zi52g13tG7faNA6CORTDdLEfapIoFnBBLYB4Ee6XB+xqe4TV3vGTlkDweEbsWxHQaDUOsWPiDJIyEjyOQUH+4VaQCJDYwaQPAtqOIBDoCAHejo7ljk7pjm6OjumOzulgMScnR0dfEMPZ0dETLICgHSFSTiYglj/cKOdskNFgJRVgwWSEejBwAwsa+ZUl54aC7AOaFwmiISDdJRSm3ykIq35XEJGU61YSFQjjB0LkncCGQ8wrh7jbFeE/J8cMrOY5g4jEcJCydEcXsP5kiCDCuVBga8sgoVCQWFRYmlqim1xQoJtYBIr/stSi4sz8PAUjMz0DPUNJG2A6hiCGn0wMDAHANg4AcDm4VOgIAAA='), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const pqbr = await runImport(new File([pqbBytes], 'tiny-brotli.parquet', { type: 'application/octet-stream' }));
      add('a Parquet file with BROTLI pages is read', pqbr.type === 'done' && pqbr.dataset.rows === 200 && pqbr.dataset.columns.map((c) => c.name).join() === 'id,name,score', pqbr.type === 'done' ? pqbr.dataset.rows + ' rows' : pqbr.message);
      const arwBytes = await new Response(new Blob([Uint8Array.from(atob('H4sIAKvS/2oC/+2bd3wUVdfH727appFNAYK0NELo2TQSWpbeQxJCFwjSEQFBNDQTkCZNBKQjKEVQRERBFJEgKCDig4AURQgoiqAQmgEp+37PziQkS4hPeZ8/3s/n3U++59w798yd2dnN3HN/d7ZxamqHLhalbLxyDEqZlbw8lJdyVS7KRImXwVk549oRI94EWcRawQtyqG+HERADErP5gc3Gjh7SX6C+TV4u8Nyo3qNH4UvZJMaoTmuxJokNKBTrBP2io1ScPU7OLZBjuyo3zs5MpHauBpcA/bgVHPbt2+c54k32rSa9LVDryxAk50y5q71ucHE8Nm9LyTmepn28FuPq+F4k5il7Xbs+a7Q4J3Mx5zIgTs7Q1X7+rvatRnVMizcW974HE79XP1er/b0HFLx3qenv3VjcsQZzzUzEmYg26acapLfL57xdP568vHhH2iftZe9ZGZ3t7zFdPXwVvoZm+z4V8M4F+3TVzyFA/3zzX/nXxUk9/lVH95G6r1GozeDQn9Kvv73vkPaB6dZJVLOU/vZN9lPTTjH/7RUU9HiqWXwtIsECURANMQX9y/W5bSjh+jg529+rtdTDc3K8HvGGh9ejXzHXw7fQtnDdR+i+l0Hz03Ufpm/frNebGDV/26nofkH6F2CtHrdfv3AhenuuS9H+ArUvoaqp11vp9Xn6/jlumn9Br3d113yUHj9Xrz+T/0Y8HN6PXp+l77/ds+jxc/R6T2Ph79nD65V//fPrvg71Ug51L4e6u0Pd1aHu8Zj48KLfFx+KvXfmnRl31UW5J4+7ujNPP/BcQ5G4llRvuAbe025UlfDBEAZVA9TRWvhIiIY46g3widAEmlNvi0+CFEij3h3fE9KhL/XB+KEwHEZSz8CPgxdhIvVp+BkwG+ZSX4hfAsthJfW1+PXwDmyi/iH+I/gEdlLfg/8SDsDX1I/gv4OT8AP1c/if4Ve4RD0XfwP+hDsB6rwNb7xvs7mA6b7VcLQUBV8IgLLsUBEfBKEQTr0mvg5EQWyAyq6PbwSN72sX8JHPwZti4t3Prjopz2Tc3YL/viCnInE1+Dr5c+OIbtrEx0MZjcpy4Mta7sri5d7QpCwd2rbDzpvdA/vdP4aYlDMBPdJe9lSW1xcuZuO5k29hw8p/hB3Y80st4I9zPxMQGXbTpKyjBjgZ6G7bej8i7lwK1iIyh1vNyvL5+x3Y6HKzF7ZV3DDszIwJWoDv/WUEpCW+w8ZFEz/Bfr/nALai6yktYPWMPLOy/vK1qzFAWar5lKFtaEoV7HvzY7SI2MCOdJHR/Sk27lj+LPbBmSxs4+C5WsC+tZsI8Li4k43tqx/Czh16Gnt002V7gLVbtIeTl7IsH12OrWc/isCG/FUX279BS62Ly9n96aK202g2Ptt8MvbDafOxeQfe1AImJO0mIHvuYTY6HT2LbVH6KvblLg+0Y/icruDMMVIr1WTra+n1sSffbIMtf6Gb1sUbgzPo4ud3prGx6pWF2CGR67DvjtyqBUTnHSXg+YSf2PjxuOtc9Hs7DS5hypKofLWILybXIcK0rxERbd2TsHPa9sR+O3uoFtDFbyYBS9OWsvHHhRuwQae2Y/uW328PyPpt5S8OA4vD901uN5l5d++/uOvsVTfllnz2at5d72K+b3MMcmsyqOBu2W4qJLerSfnn2A/hn21W/puprgI+IX8+K/8RWlMyTVaqkRAEZpN9cHcyqpCcLtOVP1fXP9tUZHfZbQS7pVNNNhXZ3cWoyDhCcjtn2I9deG/Za6654NiF95amILP92P4cOzS3U5Zy0vaWps3mR85c9pYmvuqFz1z2DslNy7K3HTY/cuayuzSlmx85c9mdppDcjlmPnLrsLrtlmR85ddmdpgCzWc44NDc1S61KzbZ/Kod1/8jnKaNN5V0G5Z28i5fPYz93+33GfV6Y3Gdw7sbHxJWmuOus7UHeLtv9q5m2u57KKVmqBT0vKDo+jLOPD/kDlZ+eyFSSAdFZ3ShTXc+A4qABNIU2kCIZAfSHoRIoKelYmCgpArwCC2GFpJ/wjgy1EriLwpdwCI7BD3AefpNcAPLggQR6cmZ+UA6CoCrUhlhoAE2hjQQmU+gMfWEwDIfRIG9tIkyD2RIob30ZvAkbYBvshL1wEI7AKQmU+cavcAVuwT3gn0CZoSxUgioSWJNCNNSDxtAKOkBno5ZADIFnnVWuewaFTJgKs2EBLDMW/j/PNhb5XNI55DWnNsNH7dkQFFkzKOTZkGF9nukfZHFVvlEQDTEQB3UhHhJcVYgl0k0Z4/FRKaqqJTpVGRtTia2mjE2Vn6UZNFd+Ufm8CJmQqEKiYrur8Ki47g9bo4tjMhxSIdF1O6rw6ISOyi+meQkchpnK2IjDdlXhsVFdlVMTpiEGo1UZE2W7saEy7qN1nE4CJxtD13GxdG1pAk2VT4rBydhcebUxGKbaz9U/ysUQXje+u9YyQ/m0MTgbiI/eDwdUSEzkhyo8wdJdOacYaPORc3FKMRh6K+MhZZymsmLtlzJuWHH/P+Up3jPa7tvu2vJsV21nbbtsmTbbA1+V/ICNng8/L4c8q7N8fY35kwOjPrlw9lWeAXJP8IlQ3j4NmK8GSKNPP+XuHGF3yt7m67NfudAeqzXWYg+3XJVcMHl6TP6Xabufd1byv7yzmTbvYs9L/hGueXm25/8bvKEU+IAZfNtzujf8/CkGQGkoA2UhEMrBE1A+gqCKFCpBZQiCYAiBUAiDKhJUlUIEVIPqUANqQi2oDXUkyEIhCqIhBmIhDupCPCRIUH0KDaAhNIJEsEJjaAJNJag5hRbQElpBa2gDbaEdtJegDhSSIQVSoSOkQSfoDF0kqBuF7tADnoSe0At6Qzr0kaC+FPpBfxgAA2EQDIYh8HSEynoGP6x9yffxvEyb3MdxD+/LDuN3C75C76ugYPMJb1duLaEkCZN+DmN8MSiL84YIsojmM6uzceozktDs61Aba4piALK0DojCzvgzGnvwZCzWa4ckU+1XJEhCkknq49RbNVbmZon0khLeWDJPU1NJyC41wwYcaoHt9F4r7MJXJUU6MUqy08DOktB0i2ewsyx9IpVTSVeWCmc70UnP3V3Y+PrqbpK/TZEkNmiQ5D192vTGvlmzD/anUn0lg73WT/K6owOw67YO0jqJGDuUTgY/KZnp240YVC2Xg0Ziazo9h33mgmR9m/a9gL26YQw2ctY4yQOHkcNatiRnap3ElH6JTkbnSXK47dRUSQ53TMfGvz4DOyZrFvaTp+Zg7zZj9Lc0qDoPO8F9Afazy69pnVg3L6GTifOWsfHz51ZIMtllJbZZwhvYKeVXY7+8vwbrliO5YavP10uSueZt7FdTN2qdtGtLkmKZXWsLG7/x+RDrc50U0pJ8TLL3V7d9jD2yeAfWf5zkxGk9d0lOmrgbezx4j9ZJ11++pJMl+/dLSv72V5Kozv4a++Twb7ArUiTRPRN9BFu5zDFs+u3vsG98fwJ7/lOS9ywHfeKf1Q/M/0v6Qdi/qB+0MRZ0VnR/vf6WHndYz4+D9fbbDvpBkGvR+uP0gy56Pd69aHy6Xn9arx92aL/tXlQ/mO6gH2zW673+Sf3A7FD3cah7/4f6gcmhn4f3oSy7fKCbUo8Z1zT9oJk+/W2Dbw/J0JHpcjf8k9AbnqI+CP80DINnqb+AHwsTIIv6VPzLMAteof4afjEsg9epr8G/BW/Du9Q/wG+Dj+FT6p/jv4D9cJD6t/hjcAK+p56D/wl+gd+oX8Vfh1twO0Cdf4A3PLDZnMHtgbPhqDcFM/hDGXaogK8MIVCFeg18bbBADPV6+IZghabUW+PbQQdIpd4V3wN6QZ8AlT0QPwSeeZCvHxTzOVwV4UD/e9x4IFlmds3zt+zf9uFhLq5y7xsQgL21PlSbXI6r1YRbxmfDU9ho2JIut62bw7HT4jK1AO8dKwhIvs99yjI/8VO53Uw8iC2393stYGWrO0z2z88wuTHZr3KoLG2DfKpi30mJ0yIsx9Po4rlAuYt/1H0U9q/lk7ANz76qBezpKzc/13VyS2t9Ue5Vs6qfwf5j6B/aRLzTNU8TE/HF0eXZ+sNoGcMqbZeRqc9frbQufn1xIF1U3/283Pyd5E6+uTn3Z8uNaWu0gDFeewj4NEnufra557BNjuaaVLMppZV7TcmvLJ5LKxGRdLqW3HAricJyLF3GsLKre2hdrKg6loCcwS+zMXSjKCwDrojCsiHyIy2gztbvCBiZ9zMbtyaIwnJ7nJMHk/36n/lpEbubWIhwnsLEz9JynygsM9xluDvUdpgW0PHwLAIW+i1n46k0UVgqLBKFpfepA1rAhZ4XCYhYlUfvT5939azAMBcmCsu1AVW0iBcuNyXik1od2Xh/uCgs1i2isLx0U5u8WtzHrCSg3Y5NbHzlvowmRxIPcfMvPem0Z9H7fzHfO7uIUKAlFP+9m2tfejGoyOzUbDeZ0vuvMj8y+5YJsMyJI80Os++UQf+p7JD878oOOR0ytL1W6QfTVIKAIG1ynpNktcsKqx4KAVb97EV1yGlf0JyvEVhNhZrb2ZvzdYB0U5HmkJy2VnvbKnPBofPb899YdptWRU4tv11kh5zW8Y+c+mZr6+ySPk+57fvfNajku7w8S/7cg1rPK/grKU70g3wpoUT9wJg/EBVoCDI5rqSPioU1hIbQDNpCKnSTQFnSkcnYaBgPL8EMeBUWw0pYJ4HvUvgQdsABGZvhBJyBC/A73JDAv2QexpmZwAfKQBjUgChIkEVCCZThrT10hG7QG/rD0zAGMmGKBMpwPx+WwhuwHt5z0BCOSOApWXd8jH7gAb5G/fKEU6gFMVDfqC2gtIZk6GLUEoj+zirXeyiFUTARpsMrsBBWlKQfyBJoH/s8N9JV+RaWDWIflQ38LXVFNZD5t5+lnszBQ9V1FaepDxZLXbv+UFoxC/eztGAOXhzT4SX7/Dw0KqGHCo+O7MF0vEUx/EP3U5RfjMAeMVHsERPNHjEtCjHf7jmssZlymqQM15SxnvKP7aTCY+M62SWEmcqng8HXOIETExqpUEt8NxUel9BNa2ihvDobDFtUaHRkmgqPj0qTzR7GWcqnM26OITQmhiMnxPZQnh0MRl8Dm12dkg3J9iv3uP+LwsrA4/KmtMfpAT4BZLj6pD9Zm//3U+7M/d19Vtk1gnKyKdmuAfhkqHJefJLc0QKKqgHFnpddDtCN92POS9MDhjNBHQHPwkgYBc/BaE0PeIFiBoyBsTAOxsMEeBEyZTI8kcIkeAkmwxSYCtNgOrwsQTMpzILZMAdegbnwKsyD+RL0GoWFsAgWwxJYCstgOayQoJUUVsEb8CashjWwFtbBWxK0gcLb8A5shHdhE7wHm+F9CfqAwoewFbbBR7AdPoZPYIcE7aTwGeyCbNgNn8Me2AtfSNA+CvvhAHwFB+FrOATfwD8iVNa3+CPtS/zcbCIE6H+Py/9aih7Qb+KPdj1gbV9Z4filuaQ+VSNkPWKQxwXJXn7/BXvpm4vYGu9fkrWa+b/LEsboK9grXXI1/WBEhZskDe8/uMXG6zlkH5boPXewz629K9nOtPvYPwfbyErqtjP4LlaWjNpOsuZhdpF877qrLiCM/8iDbnYu8ZIln3GlsIm9GLotWVZZg9odIsmp0UXymaa/Sio5+YCs73zxjiR+rnMqavPc6anBdHIgRgQOj7KysNT2TrhkjT/IMtChnZIfllolGkeHSaJxzO0nGse3LUTj8KsWo3Wy4I+6Zlk4kzSyzBZZ2+myQJK+xc8nSu7VVSSOJ+qLxNGjYnPscptIHD+eE4mj0t42WierpifRybkhom+EtE+VVZk6adg1vp2xF26IxBF+XCSOgdtF4li/VCSO38ZLzle9dx+tk42hslD1h8tANta+OAg7/KshksFuHCp53RyROKKeFYljVEeROD6MFYnjVlnJdeP+ekHrZPtn4+jkzirRN+q9RPJuGdd/IvbTli9JHlhtCraRl6xTZV4RiSP7sEgchg9E4mjy2hytk73d5tGJSwPRN1pUWkhOOE0t9pVvz7+mB5j+S3pAz7/RA1o4PE8Q5vA8wRqH5wmC/+Z5gvy6Va+/qu9/Us98e/+NHjBAr+93aM/V67P1/bMc9ID1/6Ie8N9+nuA/1ANa2PWAEfp09nn8GBgPmUx/p+Cnw0yYQ30BfhEshRXUV+PXwQbYSH0Lfitshx3Ud+P3wj74ivph/FE4Dqeon8WfhwtwkfoV/DW4CXkBysydax7faydwte1XR70o+IAflCa+PL4SBEMY9er4WhAJ0dQT8A0gEZpQb4VvC0mQQr0Lvjv0hHTqA/CDYSgMpz4anwHj4EXqk/HTYAbMDlDZ8/ELYYktXw4o7nP4rJAg8LjnCerozxNYl7ne9fRU1jOtPOQ+HDxT7rH9DsnN8y2feG2SWGtBZ24FI473Z+MHgaKm/tldZNKEFfO1gF3BWwgw9hMFsvk6kRanX5QR5mD1q9qkPeU9b28m7QuuVRA5OFpux088L/fZntvbaF381GAwXYRnZrBx8G65N210WiSKbfN1WsDor/YSsN1LxMq7STJmNXr1OpP2iUcNpbRJu1tX5maWNkvr0Db7tKyhH64kkrN/n55aF0suyH3xdNWZonoOkTX0pzbKGvraK9u1gBqjThAwbKuMgu/nMbxZbya4+DBprzs+wB4RtVNFm1Vw0yYyKE0RoWTqPhFKDrhrU1FLhzlz6GHeYZF+v/N7V2TvTiKU9Fh0UAs4V/4SAWG9GC+tA1eZzMzZ3z4vo9sfYVW1iFEbmhOx7bKMHXdqiVDSYIQIJZlbJmkBLnXfIKDVmM3yIMYOEUq+uS9Cia/1jBawaO89s7J+7+rlG6AsFVvLeJluF/tXH0rQIqqldqWLoQtkmHnvuAwe1wNFKInt8ZoWsOPsBwQ8EDU5q3G/I74l5h8PVQD9WYJivm+z858naC3PE+S0MpU4uW5Z8uS6RcmT6+YlT66b/f3kumkJk+smj06upV2TDUJzGhc5dcc3Zi3pjYVkJ1q1vbTnGEKzGwXZw636O8tuaK/rh8puUKQ1JLt+kP1YVvuxQrLrBRV0pr+xzVkJmghgTcguSQfYZVCOjxMU97nPC3Mv+DOWEJf/LEFJzxGMpXq0iAwgc9yCZwl0GSAeGkFzeWgXOkJ3CexDYZAomzKowASYLKo9LIFVsgIggZsobIVPYQ98Bd/KMA5n4Q+4KYF3ZdrFSbmLgAVloRJUgZoQDfUksDGFVpAEadAdZPV9AAyFkZAhgS8aNNW/RBlAAgueJShJBrBfHgqVobAU8IgM4KxyfftTyJcBxjpIAUVlgIKq/rm0KlYHiHmoA1xTdbV5flRkvH2eH6BLAsyurUyp5fmB6Ar5zw+EWOqWVn7xbjL5Do2KlGcGLN0LqQCvPKoMyDzfDntER4syECPKwPyiqkCRef9DZcAvZpbuC54XaKCc6itDrjImiGbB1N8/YSUz/siVnGCi8mxpMI7XnhtIMhj9oibokoQIDHU5ujPtLaTNA+fS0mDItp9daHQsAfFxPbQmT4NPS5zZEBoT30ONSEiwX5nHzt/ynxIo/ISAQ97UoQQ9wOuhHlAaX0WqDVQV51z7kwPOhoqmDNnFOVn5BBqqZBVaJPv3dYDn7TrAUSamx+A7OA4n4CSc0nSAHyiehh/hDJyFHDgH5+EnmQRfoPAL/AoX4Te4BJfhd/hDgq5SyIVrcB1uwE24BX9CXoTK9bhD4S+4C/fgPjwAW5BKSeLCJa1UN/yVE0VncAFXcAMTuIMHeMrxvCmUAh8wgy/4gT8EQGkJKkshEMrBE1AeKkBFqASVJSiYQgiEQhhUgXCoChFQTYJqUKgJtaA21IFIsEAUREeorFh8XFLJn9tDIaBEHWD/+SX2mZz7F7JQ3eYtyVZmviwL1V8/LQvV3kmyUJ0UuVab7x++uZ5kwPeErFKnfmxf/VkmCwbHJkgKUjpdFqo7N5GF6kVh2+TBSFd5JrHcb7JQ3f3gDn26f/qVXfRScaQkib3SSCwsK+O+wOYE7pPE866sVD/1o6xUr94lK9U/vyFJTZXJkk4OGHBEm5VerH6cTqp5n5THK6+ekqWlb3/A/v7Bj9haCyXrHJYhusZ73SVHzG0guoal8q/YkYbftE5ufvE7ncSuF1Hj+Rm5shQ1lFTScjvppmS1lj+xY/1vy/Oot0TXuHdCdI2Gn4iu8eJym70Tq+rj5JdtsDRuKqLGpCpu2D1u7ljnSx6SBn8t6fTUTSJr7JsrsoZplMgarTuJrDGjbhntVLzuleNU2p+RHG1OdkVZ6HqzMtY8JRibMlBkjXmtRdY4WkMW0gJKVZOHK3Ilm1t4pKbWSeCiSDrpNkY0jaU9YmRdrGGcLBcFxUuKbawnD1f8LOn22S9F1gjaILJGn5kia7z5TFOtk7ColnTSP6C1PFnxpzy28etJWfKK2CE59OAVImu8nZlKPni5T5pfUR1AFfx+IsD+SxD5FYuXPpPP0H9Hkf97CXP+jyb0cSb/9wbJ/kW35z9HkB5adHthPUFuSbn6fSk/ocn/fcf//6bn//ZveiR/aWz/Ddf/ABk2YZbKNQAA'), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const arwr = await runImport(new File([arwBytes], 'tiny-nc.arrow', { type: 'application/octet-stream' }));
      add('an Arrow file with LZ4 buffers, nulls, a dictionary column and timestamps is read column by column', arwr.type === 'done' && arwr.dataset.rows === 300 && arwr.dataset.columns.map((c) => c.type).join() === 'integer,integer,number,boolean,string,string,date,date', arwr.type === 'done' ? arwr.dataset.rows + ' rows, ' + arwr.dataset.columns.map((c) => c.type).join() : arwr.message);
      const zsBytes = Uint8Array.from(atob('//////gDAAAQAAAAAAAKAAwABgAFAAgACgAAAAABBAAEAAAATP///wQAAAATAAAAmAMAAFQDAAAkAwAA+AIAAMgCAACUAgAAaAIAADwCAAAUAgAA7AEAAMABAACQAQAASAEAABgBAADsAAAAwAAAAIgAAAA8AAAABAAAAMT8//8AAAEBEAAAABQAAAAEAAAAAAAAAAMAAABudWwA9P3//xAAGAAIAAYABwAMABAAFAAQAAAAAAABBRQAAAA4AAAAIAAAAAQAAAAAAAAABAAAAGRpY3QAAAAACAAIAAAABAAIAAAABAAAAAD9//8AAAABIAAAAEz+//9A/f//AAABBxAAAAAcAAAABAAAAAAAAAADAAAAZGVjAAgADAAEAAgACAAAAAwAAAACAAAAdP3//wAAAQkQAAAAFAAAAAQAAAAAAAAAAwAAAHQzMgBS/v//AAAAAJz9//8AAAEKEAAAABgAAAAEAAAAAAAAAAQAAAB0c19zAAAAAND+///E/f//AAABChAAAAAYAAAABAAAAAAAAAAFAAAAdHNfbnMAAACm/v//AAADAPD9//8AAAEKEAAAACQAAAAEAAAAAAAAAAgAAAB0c19tc190egAAAAAIAAwABgAIAAgAAAAAAAEABAAAAAMAAABVVEMANP7//wAAAQoQAAAAGAAAAAQAAAAAAAAABQAAAHRzX3VzAAAAFv///wAAAgBg/v//AAABCBAAAAAUAAAABAAAAAAAAAADAAAAZDMyAD7///8AAAAAiP7//wAAARQQAAAAFAAAAAQAAAAAAAAAAgAAAGxzAAC4////rP7//wAAAQUQAAAAFAAAAAQAAAAAAAAAAQAAAHMAAADc////0P7//wAAAQYQAAAAGAAAAAQAAAAAAAAAAQAAAGIAAAAEAAQABAAAAPj+//8AAAEDEAAAABQAAAAEAAAAAAAAAAMAAABmNjQA1v///wAAAgAg////AAABAxAAAAAcAAAABAAAAAAAAAADAAAAZjMyAAAABgAIAAYABgAAAAAAAQBQ////AAABAhAAAAAUAAAABAAAAAAAAAADAAAAaTY0AED///8AAAABQAAAAHz///8AAAECEAAAABQAAAAEAAAAAAAAAAMAAAB1NjQAqv///0AAAACk////AAABAhAAAAAUAAAABAAAAAAAAAADAAAAaTMyAJT///8AAAABIAAAAND///8AAAECEAAAABwAAAAEAAAAAAAAAAMAAAB1MTYAAAAGAAgABAAGAAAAEAAAABAAFAAIAAYABwAMAAAAEAAQAAAAAAABAhAAAAAcAAAABAAAAAAAAAACAAAAaTgAAAgADAAIAAcACAAAAAAAAAEIAAAAAAAAAP/////AAAAAFAAAAAAAAAAMABgABgAFAAgADAAMAAAAAAIEABgAAAA4AAAAAAAAAAAAAAAIAAgAAAAEAAgAAAAQAAAADAAeABAABAAIAAwADAAAAGAAAAAkAAAAGAAAAAIAAAAAAAAAAAAAAAAABgAIAAcABgAAAAAAAAEDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHQAAAAAAAAAgAAAAAAAAABMAAAAAAAAAAAAAAAEAAAACAAAAAAAAAAAAAAAAAAAADAAAAAAAAAAotS/9IAxhAAAAAAAAAQAAAAIAAAAAAAACAAAAAAAAACi1L/0gAhEAAHh5AAAAAAD/////AAQAABQAAAAAAAAADAAYAAYABQAIAAwADAAAAAADBAAcAAAAqAQAAAAAAAAAAAAADAAeABAABAAIAAwADAAAAJACAAAkAAAAGAAAAAQAAAAAAAAAAAAAAAAABgAIAAcABgAAAAAAAAEmAAAAAAAAAAAAAAASAAAAAAAAABgAAAAAAAAAFQAAAAAAAAAwAAAAAAAAABIAAAAAAAAASAAAAAAAAAAZAAAAAAAAAGgAAAAAAAAAEgAAAAAAAACAAAAAAAAAACEAAAAAAAAAqAAAAAAAAAASAAAAAAAAAMAAAAAAAAAAJQAAAAAAAADoAAAAAAAAABIAAAAAAAAAAAEAAAAAAAAeAAAAAAAAACABAAAAAAAAEgAAAAAAAAA4AQAAAAAAACEAAAAAAAAAYAEAAAAAAAASAAAAAAAAAHgBAAAAAAAAKQAAAAAAAACoAQAAAAAAABIAAAAAAAAAwAEAAAAAAAASAAAAAAAAANgBAAAAAAAAEgAAAAAAAADwAQAAAAAAACUAAAAAAAAAGAIAAAAAAAAtAAAAAAAAAEgCAAAAAAAAAAAAAAAAAABIAgAAAAAAACgAAAAAAAAAcAIAAAAAAAAeAAAAAAAAAJACAAAAAAAAEgAAAAAAAACoAgAAAAAAACEAAAAAAAAA0AIAAAAAAAASAAAAAAAAAOgCAAAAAAAAMQAAAAAAAAAgAwAAAAAAABIAAAAAAAAAOAMAAAAAAAAtAAAAAAAAAGgDAAAAAAAAEgAAAAAAAACAAwAAAAAAACgAAAAAAAAAqAMAAAAAAAASAAAAAAAAAMADAAAAAAAAJgAAAAAAAADoAwAAAAAAABIAAAAAAAAAAAQAAAAAAAAhAAAAAAAAACgEAAAAAAAAEgAAAAAAAABABAAAAAAAACcAAAAAAAAAaAQAAAAAAAASAAAAAAAAAIAEAAAAAAAAIQAAAAAAAAAAAAAAEwAAAAQAAAAAAAAAAQAAAAAAAAAEAAAAAAAAAAEAAAAAAAAABAAAAAAAAAABAAAAAAAAAAQAAAAAAAAAAQAAAAAAAAAEAAAAAAAAAAEAAAAAAAAABAAAAAAAAAABAAAAAAAAAAQAAAAAAAAAAQAAAAAAAAAEAAAAAAAAAAEAAAAAAAAABAAAAAAAAAABAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAEAAAAAAAAABAAAAAAAAAABAAAAAAAAAAQAAAAAAAAAAQAAAAAAAAAEAAAAAAAAAAEAAAAAAAAABAAAAAAAAAABAAAAAAAAAAQAAAAAAAAAAQAAAAAAAAAEAAAAAAAAAAEAAAAAAAAABAAAAAAAAAABAAAAAAAAAAQAAAAAAAAABAAAAAAAAAABAAAAAAAAACi1L/0gAQkAAAsAAAAAAAAEAAAAAAAAACi1L/0gBCEAAAGAAH8AAAABAAAAAAAAACi1L/0gAQkAAAsAAAAAAAAIAAAAAAAAACi1L/0gCEEAAAAA//8AAAcAAAAAAAAAAAEAAAAAAAAAKLUv/SABCQAABwAAAAAAABAAAAAAAAAAKLUv/SAQgQAAAAAAgAAAAAD///9/AAAAAAAAAAAAAAABAAAAAAAAACi1L/0gAQkAAAsAAAAAAAAgAAAAAAAAACi1L/0gIKUAAGAAAP8ABQAAAAAAAAADEABZ8h2wAAAAAQAAAAAAAAAotS/9IAEJAAALAAAAAAAAIAAAAAAAAAAotS/9ICBtAAAwAACA/38AA1ACAH2uAAABAAAAAAAAACi1L/0gAQkAAAsAAAAAAAAQAAAAAAAAACi1L/0gEIEAAM3MzD0AAMA/AAAAAAAAUMAAAAAAAAAAAQAAAAAAAAAotS/9IAEJAAALAAAAAAAAIAAAAAAAAAAotS/9ICDFAACQNDMzMzMz0z9Q7+LW5BpLRACAAQBlsAQAAAAAAAAAAQAAAAAAAAAotS/9IAEJAAALAAAAAAAAAQAAAAAAAAAotS/9IAEJAAAJAAAAAAAAAQAAAAAAAAAotS/9IAEJAAAHAAAAAAAAFAAAAAAAAAAotS/9IBShAAAAAAAABQAAABAAAAAcAAAAHAAAAAAAABwAAAAAAAAAKLUv/SAc4QAAcGxhaW53aXRoLCBjb21tYW5ldwpsaW5lICJxIgAAACgAAAAAAAAAKLUv/SAovQAAgAAAAQACAAMADQAAAAAAAAAEVAIAAwENAAAAAAAAACi1L/0gDWkAAGFiY2NhZsOpIPCfmIAAAAEAAAAAAAAAKLUv/SABCQAACwAAAAAAABAAAAAAAAAAKLUv/SAQgQAARk0AAP////8AAAAAerkAAAAAAAAAAAABAAAAAAAAACi1L/0gAQkAAAsAAAAAAAAgAAAAAAAAACi1L/0gIAEBAIApB43hDQYAAADdv8Tq/v8AAAAAAAAAAMC9SyDF1gYAAAAAAAAAAAEAAAAAAAAAKLUv/SABCQAADQAAAAAAACAAAAAAAAAAKLUv/SAg5QAAsINJAcWMAQCsz2rcAAAAAKzPatwAAAABABswAgAAAAEAAAAAAAAAKLUv/SABCQAACwAAAAAAACAAAAAAAAAAKLUv/SAgvQAAiBXNhT3+nJcXAP//////////AQAdOAIBAAAAAAAAACi1L/0gAQkAAAsAAAAAAAAgAAAAAAAAACi1L/0gIK0AAGgAAIBRAQDxU2UAAAAAAgDgkAFgAQAAAQAAAAAAAAAotS/9IAEJAAANAAAAAAAAEAAAAAAAAAAotS/9IBCBAACLDgAAAAAAAH9RAQAAAAAAAAAAAAAAAAEAAAAAAAAAKLUv/SABCQAACwAAAAAAAEAAAAAAAAAAKLUv/SBAtQAAYNIEAPv/AP/jC1QCAAQQAFt1V8bHEAABAAAAAAAAACi1L/0gAQkAAAcAAAAAAAAQAAAAAAAAACi1L/0gEIEAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAA/////wAAAAA='), (c) => c.charCodeAt(0));
      const zsr = await runImport(new File([zsBytes], 'zstd.arrows', { type: 'application/octet-stream' }));
      add('an Arrow file compressed with ZSTD is read', zsr.type === 'done' && zsr.dataset.rows === 4, zsr.type === 'done' ? zsr.dataset.rows + ' rows, ' + zsr.dataset.columns.length + ' columns' : zsr.message);
      const badRows = ['a,b']; for (let i = 0; i < 24; i++) badRows.push(i % 2 ? '3' : '1,2');
      const bad = await runImport(new File([badRows.join('\r\n') + '\r\n'], 'bad.csv', { type: 'text/csv' }));
      add('a file that is mostly bad rows stops the import and names its line', bad.type === 'error' && /Line 3/.test(bad.message), bad.message);
      const idc = 'j' + (++seq), pc = new Promise((r) => waiters.set(idc, r)); worker.postMessage({ type: 'import', id: idc, file: twin, delimiter: ',' }); worker.postMessage({ type: 'cancel', id: idc });
      const cr = await pc; add('cancel stops the import', cr.type === 'canceled', cr.type);
      add('footer validated', d.validation.ok, d.validation.level);
      add('types: id integer, score number, when date', d.columns[0].type === 'integer' && d.columns[2].type === 'number' && d.columns[3].type === 'date', d.columns.map((c) => c.type).join(','));
      const v = REB ? null : await call({ type: 'verify', name: d.name, expectJson: expJson0 });
      if (v) add('every value read back identical to the source', v.json === true, v.message || (v.diff ? `first difference at row ${v.diff.row}: got ${JSON.stringify(v.diff.got)} want ${JSON.stringify(v.diff.want)}` : `${v.rows} rows read`));
      if (REB) { const kept = (await call({ type: 'list' })).datasets.find((x) => !before.has(x.name) && /^selftest-(?!again|four|harmed)/.test(x.name)); if (kept) d.name = kept.name; }   // from the list, as a person opens it
      const o = await openGrid(d.name);
      add('grid opens with all rows', o && o.total === expected.length, o && String(o.total));
      add('browsing decodes only the pages shown (no full decode yet)', G.lastQuery && G.lastQuery.decodedAll === false, G.rows.length + ' rows shown');
      add('browsed first page equals source rows', JSON.stringify(G.rows[0]) === JSON.stringify(G.cols.map((c) => expected[0][c.name])) && G.rows.length === 60, G.rows.length + ' rows');
      $('gridscroll').scrollTop = 15000 * 28; await new Promise((r) => setTimeout(r, 400));
      add('scrolling to row 15000 shows the right rows', G.start > 0 && JSON.stringify(G.rows[10]) === JSON.stringify(G.cols.map((c) => expected[G.start + 10][c.name])), 'window starts at ' + G.start);
      G.filters = { id: '>=19990' }; G.sort = { col: 'id', dir: 'desc' }; buildHead(); let q = await applyQuery();
      add('numeric filter id>=19990 gives 10 rows', q.count === 10, String(q.count));
      {   // filters every row satisfies are skipped; the rows must be the same as testing every row
        const same = []; let okAll = true;
        for (const [f, srt] of [['>=0', null], ['<=19999', null], ['>-5', { col: 'id', dir: 'desc' }], ['>=1', null], ['<19999', null]]) {
          const A = await call({ type: 'query', filters: { id: f }, sort: srt, noInside: true }), B = await call({ type: 'query', filters: { id: f }, sort: srt });
          const pa = await call({ type: 'page', start: 0, count: 5 }); const rowsB = pa.rows.map((r) => r.join('|')).join(';');
          await call({ type: 'query', filters: { id: f }, sort: srt, noInside: true }); const pb = await call({ type: 'page', start: 0, count: 5 });
          const ok = A.count === B.count && rowsB === pb.rows.map((r) => r.join('|')).join(';'); okAll = okAll && ok; same.push(f + ':' + B.count + (B.allInside ? ' skipped' : ''));
        }
        add('a filter every row satisfies gives the same rows as testing every row', okAll, same.join(' '));
      }
      if (!REB) add('filtering reads only the columns it needs', q.decodedAll === false && !!q.columnsOnly && q.columnsOnly.join() === 'id', q.columnsOnly && q.columnsOnly.join());
      add('sorted high to low: first row id 19999', G.rows[0] && G.rows[0][0] === '19999', G.rows[0] && G.rows[0][0]);
      G.filters = { name: 'xxxxxxxxxxxxxxxxxxxxxx' }; G.sort = { col: 'score', dir: 'asc' }; buildHead(); q = await applyQuery();
      const want = expected.filter((r) => r.name.toLowerCase().includes('xxxxxxxxxxxxxxxxxxxxxx')).length;
      add('text filter matches the source count', q.count === want, `${q.count} vs ${want}`);
      add('empty scores sort last', !G.rows.length || G.rows[0][2] !== '', G.rows[0] && G.rows[0][2]);
      G.filters = { id: '>=19990' }; G.sort = { col: 'id', dir: 'desc' }; buildHead(); await applyQuery();
      const ex = await exportCsv(false), exRows = [];
      if (ex.blob) { const P = (window.__M || await import('../src/ingest/delimited.mjs')).DelimitedParser; new P(',', (r) => exRows.push(r)).feed(await ex.blob.text(), true); }
      const want10 = expected.filter((r) => +r.id >= 19990).sort((a, b) => b.id - a.id).map((r) => G.cols.map((c) => r[c.name]));
      add('export of the filtered, sorted view equals those rows', exRows.length === 11 && JSON.stringify(exRows[0]) === JSON.stringify(G.cols.map((c) => c.name)) && JSON.stringify(exRows.slice(1)) === JSON.stringify(want10), exRows.length - 1 + ' rows exported');
      const exb = await exportCsv(false, true), head3 = exb.blob ? new Uint8Array(await exb.blob.slice(0, 3).arrayBuffer()) : [];
      const exbRows = []; if (exb.blob) { const P = (window.__M || await import('../src/ingest/delimited.mjs')).DelimitedParser; new P(',', (r) => exbRows.push(r)).feed(new TextDecoder().decode(new Uint8Array(await exb.blob.arrayBuffer())), true); }
      add('Excel-friendly export starts with a byte-order mark and reads back the same', head3[0] === 0xEF && head3[1] === 0xBB && head3[2] === 0xBF && exb.bytes === ex.bytes + 3 && JSON.stringify(exbRows) === JSON.stringify(exRows), exb.bytes + ' vs ' + ex.bytes + ' bytes');
      G.forceStream = true; G.filters = { id: '>=19990' }; G.sort = { col: 'id', dir: 'desc' }; buildHead(); const qs = await applyQuery(); G.forceStream = false;
      add('block-by-block column read gives the same filtered, sorted rows', qs.count === 10 && JSON.stringify(G.rows[0]) === JSON.stringify(G.cols.map((c) => expected.find((r) => r.id === '19999')[c.name])), qs.count + ' rows');
      G.filters = { id: '>abc' }; buildHead(); q = await applyQuery();
      add('bad filter shows a message', !!q.errors.id, q.errors.id);
      G.filters = NOF(); G.sort = null;
      if (REB) add('every value read back identical to the source', await sameCells(res, lines.join('')), d.rows + ' rows read');
      $('gridbox').hidden = true;
      await call({ type: 'delete', name: d.name });
      if (REB) { for (const x of (await call({ type: 'list' })).datasets) if (!before.has(x.name)) await call({ type: 'delete', name: x.name }); add('every table the test made is gone from the list', (await call({ type: 'list' })).datasets.every((x) => before.has(x.name))); }
      refresh();
    }
    const ok = checks.every((c) => c.ok);
    status(ok ? 'Self-test passed.' : 'Self-test FAILED.', !ok);
    last = Object.assign(last || {}, { selfTest: { ok, checks, ms: Math.round(performance.now() - t0) } });
    $('result').hidden = false;
    if (ok && !res.dataset) return;
    $('summary').textContent = (ok ? 'PASS' : 'FAIL') + ' · ' + checks.map((c) => (c.ok ? 'ok ' : 'FAIL ') + c.name + (c.detail ? ' (' + c.detail + ')' : '')).join(' · ');
    reportBack();
  }

  // Big-file check: generate about N MB of CSV, import it, open the data view, read the first, middle and last rows.
  async function bigTest(mb) {
    const t0 = performance.now(), checks = [], T = {}; const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });
    const { cells } = (window.__M || await import('./bigdata.mjs'));
    status('Generating about ' + mb + ' MB of CSV…'); let s = performance.now();
    const g = await call({ type: 'gen', mb }); T.generateMs = Math.round(performance.now() - s);
    add('file generated', g.type === 'generated', g.message || `${g.rows} rows, ${fmt(g.bytes)}, ${g.onDisk ? 'on disk (OPFS)' : 'in memory'}`);
    let res = null; const liveOn = /[?&]live=1/.test(location.search);
    if (liveOn) liveHook = async (lm) => {   // time to a usable grid: the worker says the columns are ready; filter, sort and page right away, before the save ends
      T.liveReadyMs = Math.round(performance.now() - s); if (/[?&]liveq=0/.test(location.search)) return; const o = await openGrid(lm.name); T.liveOpenMs = Math.round(performance.now() - s);
      const sm = (row, i) => JSON.stringify(row) === JSON.stringify(cells(i));
      add('live: first rows are right', sm(G.rows[0], 0) && sm(G.rows[7], 7));
      G.filters = { id: '>=' + (g.rows - 10) }; buildHead(); let e0 = performance.now(); const q1 = await applyQuery(); T.liveFilterMs = Math.round(performance.now() - e0); T.liveFilterAtMs = Math.round(performance.now() - s);
      add('live: filter finds the last 10 rows', q1.count === 10 && sm(G.rows[0], g.rows - 10) && sm(G.rows[9], g.rows - 1), JSON.stringify(q1).slice(0, 200));
      G.filters = NOF(); G.sort = { col: 'score', dir: 'asc' }; buildHead(); e0 = performance.now(); const q2 = await applyQuery(); T.liveSortScoreMs = Math.round(performance.now() - e0); T.liveSortAtMs = Math.round(performance.now() - s);
      T.liveScoreFirst = JSON.stringify(G.rows[0]);
      G.sort = { col: 'note', dir: 'asc' }; buildHead(); e0 = performance.now(); await applyQuery(); T.liveSortTextMs = Math.round(performance.now() - e0); T.liveTextFirst = JSON.stringify(G.rows[0]);
      G.filters = { note: 'note 7000' }; G.sort = null; buildHead(); e0 = performance.now(); const q3 = await applyQuery(); T.liveTextFilterMs = Math.round(performance.now() - e0); T.liveTextCount = q3.count; T.liveTextFirstRow = JSON.stringify(G.rows[0]);
      G.filters = NOF(); G.sort = null; buildHead(); await applyQuery();
    };
    if (g.type === 'generated') { s = performance.now(); res = await runImport(g.file, false, (() => { const o = {}; const b = /[?&]bb=(\d+)/.exec(location.search), l = /[?&]lv=(\d+)/.exec(location.search); if (/[?&]untyped=1/.test(location.search)) o.untyped = true; if (liveOn) o.live = true; { const mp = /[?&]mp=(\d+)/.exec(location.search); if (mp) o.morePack = +mp[1]; } if (/[?&]livexfer=1/.test(location.search)) o.liveXfer = true; if (b) o.blockBytes = +b[1]; const sg = /[?&]seg=(\d+)/.exec(location.search); if (sg) o.segBytes = +sg[1]; const cb = /[?&]cb=(\d+)/.exec(location.search); if (cb) o.colBlockBytes = +cb[1]; const pw = /[?&]pw=(\d+)/.exec(location.search); if (pw) o.packWorkers = +pw[1]; if (l) o.level = +l[1]; return Object.keys(o).length ? o : undefined; })()); T.importMs = Math.round(performance.now() - s); }
    add('import finished', res && res.type === 'done', res && res.message);
    if (res && res.type === 'done') {
      const d = res.dataset; add('row count equals generated', d.rows === g.rows, `${d.rows} vs ${g.rows}`); add('footer validated', d.validation.ok, d.validation.level); T.storedBytes = d.bytes; T.phases = d.timing; T.colTypes = d.columns.map((c) => c.name + ':' + c.type + (c.decimals ? '.' + c.decimals : '')).join(',');
      s = performance.now(); const o = await openGrid(d.name); T.openMs = Math.round(performance.now() - s); T.kinds = o && o.kinds;
      add('data view opens', o && o.total === g.rows, o && String(o.total));
      if (liveOn && !/[?&]liveq=0/.test(location.search)) {   // same answers from the saved file as from the kept columns
        await liveDone; add('live: grid was ready before the import finished', T.liveReadyMs > 0 && T.liveReadyMs < T.importMs, T.liveReadyMs + ' vs ' + T.importMs + ' ms');
        G.sort = { col: 'score', dir: 'asc' }; buildHead(); await applyQuery(); add('live: score sort first row equals the saved file', JSON.stringify(G.rows[0]) === T.liveScoreFirst, T.liveScoreFirst + ' | ' + JSON.stringify(G.rows[0]));
        G.sort = { col: 'note', dir: 'asc' }; buildHead(); await applyQuery(); add('live: text sort first row equals the saved file', JSON.stringify(G.rows[0]) === T.liveTextFirst, T.liveTextFirst + ' | ' + JSON.stringify(G.rows[0]));
        G.filters = { note: 'note 7000' }; G.sort = null; buildHead(); const qa = await applyQuery(); add('live: text filter count and first row equal the saved file', qa.count === T.liveTextCount && JSON.stringify(G.rows[0]) === T.liveTextFirstRow, qa.count + ' vs ' + T.liveTextCount);
        G.filters = NOF(); G.sort = null; buildHead(); await applyQuery();
      }
      const same = (row, i) => JSON.stringify(row) === JSON.stringify(cells(i));
      add('first rows are right', same(G.rows[0], 0) && same(G.rows[7], 7));
      { const t1 = performance.now(); for (const f of [0.11, 0.37, 0.52, 0.73, 0.94]) await call({ type: 'page', start: Math.floor(g.rows * f), count: 30 }); T.pageColdMs = Math.round((performance.now() - t1) / 5 * 10) / 10; }   // average time to fetch 30 rows from far apart places
      { G.filters = { id: '>=' + (g.rows - 10) }; buildHead(); const e0 = performance.now(); const qq = await applyQuery(); T.earlyFilterMs = Math.round(performance.now() - e0); add('first filter, right after opening, finds the last 10 rows', qq.count === 10, JSON.stringify(qq)); G.filters = { score: '>=99.9' }; buildHead(); const e1 = performance.now(); await applyQuery(); T.earlyScoreMs = Math.round(performance.now() - e1); G.filters = NOF(); buildHead(); await applyQuery(); }   // while the background warm-up is still running; the score column is a decimal that needs decoding
      const sc = $('gridscroll'), jump = async (frac) => { sc.scrollTop = Math.round((sc.scrollHeight - sc.clientHeight) * frac); await new Promise((r) => setTimeout(r, 600)); };
      s = performance.now(); await jump(1); T.lastPageMs = Math.round(performance.now() - s - 600);
      const lastRow = G.rows[G.rows.length - 1]; add('scrolling to the end shows the last row', lastRow && same(lastRow, g.rows - 1), lastRow && lastRow[0] + ' vs ' + (g.rows - 1));
      await jump(0.5); const mid = G.rows[5]; add('middle of the file shows a consistent row', mid && same(mid, Number(mid[0])) && Number(mid[0]) > g.rows * 0.4 && Number(mid[0]) < g.rows * 0.6, mid && mid[0]);
      { // scroll test: top to bottom in 6 s, one position per frame, frame gaps recorded (same method as the Glide Data Grid check)
        sc.scrollTop = 0; await new Promise((r) => setTimeout(r, 800)); const total = sc.scrollHeight - sc.clientHeight, gaps = []; let last = performance.now(); const t0 = last;
        await new Promise((ok) => { const vis = Math.ceil(sc.clientHeight / ROW); let blank = 0, blankRows = 0; const step = (now) => { gaps.push(now - last); last = now; const top = topIndex(), have0 = G.start, have1 = G.start + G.rows.length, miss = Math.max(0, Math.min(top + vis, g.rows) - Math.max(top, have0)) ; const unc = Math.min(top + vis, g.rows) - top - miss; if (unc > 0) { blank++; blankRows += unc; } T.blankFrames = blank; T.blankRowsAvg = +(blankRows / Math.max(1, gaps.length)).toFixed(2); const pos = Math.min(total, (now - t0) / 6000 * total); sc.scrollTop = pos; if (pos >= total) ok(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
        gaps.shift(); const so = gaps.slice().sort((a, b) => a - b), n = gaps.length, avg = gaps.reduce((a, b) => a + b, 0) / n;
        T.scroll = { rows: g.rows, frames: n, avgMs: +avg.toFixed(2), p99: +so[Math.floor(n * .99)].toFixed(1), maxMs: +so[n - 1].toFixed(1), over33: gaps.filter((x) => x > 33.4).length };
        { const w0 = performance.now(); let endRow = null; do { await new Promise((r) => setTimeout(r, 100)); endRow = G.rows[G.rows.length - 1]; } while (!(endRow && same(endRow, g.rows - 1)) && performance.now() - w0 < 5000); T.scrollSettleMs = Math.round(performance.now() - w0); add('after the scroll the last row is shown', endRow && same(endRow, g.rows - 1), (endRow && endRow[0]) + ', settled in ' + T.scrollSettleMs + ' ms'); }   // the page loads on the next frame after the scroll stops: wait for it (up to 5 s) and record how long it took instead of a fixed 600 ms
      }
      G.filters = { id: '>=' + (g.rows - 10) }; buildHead(); s = performance.now(); const q = await applyQuery(); T.filterMs = Math.round(performance.now() - s);
      add('filter finds the last 10 rows', q.count === 10, String(q.count));
      G.filters = { name: '=Name 5' }; buildHead(); s = performance.now(); const qe = await applyQuery(); T.eqMs = Math.round(performance.now() - s); T.eqByPositions = !!qe.byPositions; T.posError = qe.posError;
      add('text equality filter finds every row of that name', qe.count === Math.floor((g.rows - 6) / 97) + 1, String(qe.count));
      G.filters = { id: '>=' + Math.floor(g.rows * 0.5) }; buildHead(); s = performance.now(); const qr = await applyQuery(); T.rangeMs = Math.round(performance.now() - s);
      add('range filter on half the rows', qr.count === g.rows - Math.floor(g.rows * 0.5), String(qr.count));
      G.filters = { id: '>=' + (g.rows - 10) }; buildHead(); await applyQuery();
      add('the filtered rows are the last 10', G.rows.length === 10 && same(G.rows[0], g.rows - 10) && same(G.rows[9], g.rows - 1), G.rows[0] && G.rows[0][0]);
      G.filters = NOF(); G.sort = { col: 'id', dir: 'desc' }; buildHead(); s = performance.now(); const q2 = await applyQuery(); T.sortMs = Math.round(performance.now() - s);
      add('sorting the whole file high to low puts the last row first', q2.count === g.rows && same(G.rows[0], g.rows - 1) && same(G.rows[5], g.rows - 6), G.rows[0] && G.rows[0][0]);
      G.sort = { col: 'score', dir: 'asc' }; buildHead(); await new Promise((r) => setTimeout(r, 4000)); s = performance.now(); const q3 = await applyQuery(); T.sortScoreMs = Math.round(performance.now() - s); T.scoreLoadMs = q3.loadMs; T.scoreParts = { workerMs: q3.ms, loadMs: q3.loadMs, selMs: q3.selMs };   // where the time goes: worker total, column load, selection
      G.sort = { col: 'note', dir: 'asc' }; buildHead(); await new Promise((r) => setTimeout(r, 6000)); s = performance.now(); const q4 = await applyQuery(); T.sortTextMs = Math.round(performance.now() - s); T.textLoadMs = q4.loadMs; T.textParts = { workerMs: q4.ms, loadMs: q4.loadMs, selMs: q4.selMs }; add('sorting by a text column (note) works', q4.count === g.rows && !!G.rows[0], G.rows[0] && G.rows[0][4]);
      T.fullMatch = {};   // a filter every row satisfies (id >= 0): first query on a freshly opened dataset (cold) and the same again (warm), with and without the full-match shortcut
      for (const ni of [true, false]) {
        await openGrid(d.name); G.sort = null; G.noInside = ni; G.filters = { id: '>=0' }; buildHead();
        s = performance.now(); const f1 = await applyQuery(); const cold = Math.round(performance.now() - s);
        s = performance.now(); const f2 = await applyQuery(); const warm = Math.round(performance.now() - s);
        T.fullMatch[ni ? 'perRow' : 'shortcut'] = [cold, warm]; add('a filter every row satisfies keeps all rows (' + (ni ? 'tested per row' : 'shortcut') + ')', f1.count === g.rows && f2.count === g.rows && !!G.rows[0] && same(G.rows[0], 0), f1.count + ' rows' + (f1.allInside ? ', no per-row test' : ''));
      }
      G.noInside = false; G.filters = NOF();
      G.sort = { col: 'score', dir: 'asc' }; buildHead(); await applyQuery();
      add('sorting by score keeps empty scores last', q3.count === g.rows && G.rows[0] && G.rows[0][2] !== '', G.rows[0] && G.rows[0][2]);
      $('gridbox').hidden = true; await call({ type: 'delete', name: d.name });
    }
    await call({ type: 'genclean' }); refresh();
    const ok = checks.every((c) => c.ok); status(ok ? 'Big-file check passed.' : 'Big-file check FAILED.', !ok);
    last = { selfTest: { ok, checks, ms: Math.round(performance.now() - t0) }, big: { mb, rows: g.rows, bytes: g.bytes, onDisk: g.onDisk, T } };
    reportBack();
  }

  function report() {
    const L = ['LFCP Workbench results', 'Workbench version: 2027.01.02.0103 (Detroit local build time; LFC-pack 1.4.1; Save writes LFCP format 4)', 'Browser: ' + navigator.userAgent, 'Secure context: ' + window.isSecureContext + ', OPFS: ' + !!(navigator.storage && navigator.storage.getDirectory) + (last && last.dataset ? ', stored in: ' + last.dataset.storage : ''), 'Time: ' + new Date().toISOString()];
    if (last && last.selfTest) { L.push('', 'Self-test: ' + (last.selfTest.ok ? 'PASS' : 'FAIL') + ' (' + last.selfTest.ms + ' ms)'); last.selfTest.checks.forEach((c) => L.push((c.ok ? '  ok   ' : '  FAIL ') + c.name + (c.detail ? ' - ' + c.detail : ''))); }
    if (last && last.big) L.push('Big file: ' + last.big.mb + ' MB target, ' + last.big.rows + ' rows, ' + last.big.bytes + ' bytes' + (last.big.onDisk ? ', generated on disk (OPFS)' : ', generated in memory') + ', phase ms ' + JSON.stringify(last.big.T));
    if (last && last.dataset) { const d = last.dataset; L.push('', `Import: ${d.source}, ${d.rows} rows, ${d.columns.length} columns, ${d.bytes} bytes stored, ${d.ms} ms`, 'Timing ms: ' + JSON.stringify(d.timing), 'Check: ' + d.validation.level, 'Columns: ' + d.columns.map((c) => c.name + ':' + c.type + (c.nullable ? '?' : '')).join(', ')); }
    if (window.__imp) L.push('', window.__imp + ' ms=' + window.__importMs); return L.join('\n');
  }
  function reportBack() { if (/[?&]report=1/.test(location.search)) { try { const pm = /[?&]port=(\d+)/.exec(location.search); fetch((pm ? 'http://127.0.0.1:' + pm[1] : '') + '/result', { method: 'POST', body: report(), mode: pm ? 'no-cors' : 'same-origin' }); } catch {} } }

  const syncFw = () => { $('fwbox').hidden = $('delim').value !== 'fixed'; };   // the Column widths box shows only for fixed width: chosen in Delimiter, or guessed for the file just read
  $('delim').addEventListener('change', () => { fwAuto = false; syncFw(); });
  $('file').addEventListener('change', async () => {
    if (fwAuto) { $('delim').value = 'auto'; $('fwidths').value = ''; fwAuto = false; syncFw(); }
    const f = $('file').files[0]; $('go').disabled = !f; $('zipbox').hidden = true; $('zipentry').innerHTML = '';
    if (f) status(fmt(f.size) + ' selected. No upload happens.');
    if (f && /\.(zip|xlsx|xlsm|xlsb|xls|ods|sqlite|sqlite3|db|db3|s3db)$/i.test(f.name)) {   // list the files inside so one can be chosen (the largest text file is picked by default)
      const r = await call({ type: 'zipList', file: f });
      if ($('file').files[0] !== f) return;
      if (r.error) { status(r.error.indexOf('Excel') >= 0 ? r.error : 'Cannot read this zip file: ' + r.error, true); return; }
      $('zipboxlabel').textContent = r.kind || 'File in the zip';
      const text = r.entries.filter((x) => r.kind || /\.(csv|tsv|txt|json|ndjson|jsonl|gz|xlsx|xlsm|ods)$/i.test(x.name));
      $('zipentry').innerHTML = (text.length ? text : r.entries).map((x) => '<option value="' + esc(x.name) + '"' + (x.name === r.picked ? ' selected' : '') + '>' + esc(x.name) + (x.size > 0 ? ' (' + (r.kind === 'Table' ? 'about ' : '') + fmt(x.size) + ')' : '') + '</option>').join('');
      $('zipbox').hidden = $('zipentry').options.length < 2;
    }
  });
  let goN = 0; $('go').addEventListener('click', () => { const f = $('file').files[0]; if (f) goImport(f, $('zipbox').hidden ? { live: true } : { live: true, zipEntry: $('zipentry').value }); });
  /* A file the current engine reads (Excel, Arrow and others) opens its table by itself too. Before, the page kept showing the table before it, and after two quick picks the wrong name above it */
  async function goImport(f, o) { const n = ++goN, r = await runImport(f, false, o); if (n === goN && r && r.type === 'done' && r.dataset && openName !== r.dataset.name) await openGrid(r.dataset.name); }
  $('cancel').addEventListener('click', () => { if (importWait) { const w = importWait; importWait = null; w.end(); return; } if (active) { worker.postMessage({ type: 'cancel', id: active }); status('Stopping…'); } });
  // Compare two files: nothing of it loads until the panel is opened. The one-file page holds it as text, with its helper's source and wasm.
  let cmpP = null, cmpAutoFile = null, cmpAutoEpoch = -1, cmpManual = false, cmpSettingAuto = false, cmpBaselineP = null; const cmpLoad = () => cmpP ||= (async () => { const el = (n) => document.getElementById(n), one = el('ui-table-compare.js'); if (REB) await Promise.race([call({ type: 'room', n: 9 }), new Promise((r) => setTimeout(r, 1000))]).then(() => new Promise((r) => setTimeout(r, 100)));   /* its helpers need up to 5 WebAssembly memories, and Chromium gives one tab about 124 */
    if (one) window.__TCW = URL.createObjectURL(new Blob(['self.__TCM=' + JSON.stringify(JSON.parse(el('rbwasm').textContent)['table-compare']) + ';\n' + el('tcwsrc').textContent], { type: 'text/javascript' }));
    await pageScript(one ? 'table-compare.js' : '../rb/table-compare.js'); await pageScript('compare.js'); })();
  $('cmpa').addEventListener('change', () => { if (!cmpSettingAuto) { cmpManual = true; cmpAutoFile = null; cmpAutoEpoch = -1; } $('cmpout').hidden = true; $('cmpout').replaceChildren(); });
  function fillCompareBaseline(force = false) {
    if (cmpBaselineP) return cmpBaselineP;
    const p = fillCompareBaselineRun(force); cmpBaselineP = p;
    return p.finally(() => { if (cmpBaselineP === p) cmpBaselineP = null; });
  }
  async function fillCompareBaselineRun(force = false) {
    if (!G.saved || !G.cols.length || G.preview) { if (force) $('cmpmsg').textContent = 'Open a completed table in Workbench first.'; return false; }
    const current = $('cmpa').files[0];
    if (!force && cmpManual) return false;
    if (!force && current && current !== cmpAutoFile) { cmpManual = true; return false; }
    if (!force && current === cmpAutoFile && cmpAutoEpoch === gridEpoch) return false;
    const end = saveHold(); $('cmpmsg').className = ''; $('cmpmsg').textContent = 'Preparing the current table as a CSV baseline…';
    const filters = Object.assign(NOF(), G.filters), sort = G.sort && { col: G.sort.col, dir: G.sort.dir }, needsRestore = !!sort || Object.values(filters).some(Boolean); let changedView = false, result;
    try {
      await savesDone(end.hold);
      const pending = settled(); if (pending) await pending;
      if (needsRestore) { changedView = true; const all = await call({ type: 'query', filters: NOF(), sort: null, noFirst: true, noPositions: true }); if (!all || all.type === 'error') throw new Error(all && all.message || 'Could not prepare the full table.'); }
      result = await call({ type: 'export', delim: ',', bom: false });
      if (!result || result.type === 'error' || !result.blob) throw new Error(result && result.message || 'Could not export the current table as CSV.');
      const file = new File([result.blob], fileStem($('gridtitle').textContent) + '.csv', { type: 'text/csv' }), transfer = new DataTransfer(); transfer.items.add(file);
      cmpSettingAuto = true; $('cmpa').files = transfer.files; cmpAutoFile = file; cmpAutoEpoch = gridEpoch; cmpManual = false; $('cmpa').dispatchEvent(new Event('change', { bubbles: true })); cmpSettingAuto = false;
      $('cmpmsg').textContent = 'Current table loaded as the older CSV. Choose a newer file, then Compare. The snapshot includes all rows, regardless of row searches.';
      return true;
    } finally {
      cmpSettingAuto = false;
      if (changedView) { try { const pending = settled(); if (pending) await pending; await call({ type: 'query', filters: Object.assign(NOF(), G.filters), sort: G.sort && { col: G.sort.col, dir: G.sort.dir }, noFirst: true, noPositions: true }); } catch {} }
      end();
    }
  }
  $('cmpcurrent').addEventListener('click', async () => { cmpManual = false; try { await fillCompareBaseline(true); } catch (e) { $('cmpmsg').textContent = e.message || 'Could not prepare the current table.'; $('cmpmsg').className = 'bad'; } });
  const TAB_NAMES = ['workbench', 'compare', 'saved'];
  let cmpInitP = null;
  function prepareCompare() {
    if (cmpInitP) return cmpInitP;
    cmpInitP = (async () => {
      $('cmpmsg').className = ''; $('cmpmsg').textContent = 'Loading comparison tools…';
      await cmpLoad();
      const filled = await fillCompareBaseline(false);
      if (!filled && $('cmpmsg').textContent === 'Loading comparison tools…') $('cmpmsg').textContent = G.saved ? '' : 'Open a completed table in Workbench, or choose an older file.';
    })().catch((e) => {
      cmpP = null;
      $('cmpmsg').textContent = e.message || 'The comparison tools could not be loaded.';
      $('cmpmsg').className = 'bad';
    }).finally(() => { cmpInitP = null; });
    return cmpInitP;
  }
  function activateTab(name) {
    for (const key of TAB_NAMES) { const active = key === name, button = $('tab-' + key); button.setAttribute('aria-selected', active); button.tabIndex = active ? 0 : -1; $('panel-' + key).hidden = !active; }
    if (name === 'compare') prepareCompare();
    if (name === 'saved') refresh(true).catch((e) => { $('saved').textContent = e.message || 'Saved files could not be listed.'; });
  }
  for (const key of TAB_NAMES) $('tab-' + key).addEventListener('click', () => activateTab(key));
  $('panel-workbench').previousElementSibling.addEventListener('keydown', (e) => { const at = TAB_NAMES.indexOf(document.activeElement.id.replace(/^tab-/, '')); let next = null; if (e.key === 'ArrowRight') next = (at + 1) % TAB_NAMES.length; else if (e.key === 'ArrowLeft') next = (at + TAB_NAMES.length - 1) % TAB_NAMES.length; else if (e.key === 'Home') next = 0; else if (e.key === 'End') next = TAB_NAMES.length - 1; if (next != null) { e.preventDefault(); const key = TAB_NAMES[next]; activateTab(key); $('tab-' + key).focus(); } });
  function resultClipboardText() {
    const clean = (s) => String(s || '').replace(/[\t\r\n]+/g, ' ').trim(), summary = clean($('summary').textContent);
    const lines = [...$('preview').querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((cell) => clean(cell.textContent)).join('\t')).filter(Boolean);
    return [summary, lines.length ? 'First rows preview (tab-separated):\n' + lines.join('\n') : ''].filter(Boolean).join('\n\n');
  }
  $('copy').addEventListener('click', async () => {
    const text = resultClipboardText(); let ok = false, ta = $('copyfallback'); ta.hidden = true; ta.value = text;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {}
    if (!ok) { ta.hidden = false; ta.select(); try { ok = document.execCommand('copy'); } catch {} }
    $('copied').textContent = ok ? 'Summary and preview copied.' : 'Clipboard access was blocked. The result text is selected below; press Ctrl+C to copy it.';
    if (ok) ta.hidden = true;
  });
  if (/[?&]selftest=1/.test(location.search)) selfTest();
  const bt = /[?&]bigtest=(\d+)/.exec(location.search); if (bt) bigTest(+bt[1]);
  const iu = /[?&]importurl=([^&]+)/.exec(location.search);
  if (iu) (async () => {   // test hook: import a CSV served next to the page and print the import report (used for real-data profiling)
    const t0 = performance.now(), r = await fetch(decodeURIComponent(iu[1])), b = await r.blob(), f = new File([b], 'real.csv', { type: 'text/csv' });
    const oj = /[?&]opts=([^&]+)/.exec(location.search), s = performance.now(), res = await runImport(f, false, Object.assign({}, /[?&]live=1/.test(location.search) ? { live: true } : null, oj ? JSON.parse(decodeURIComponent(oj[1])) : null));
    window.__importMs = Math.round(performance.now() - s); const qj = /[?&]q=([^&]+)/.exec(location.search); if (res.type === 'done' && qj) { try { await openGrid(res.dataset.name); const qs = []; for (let i = 0; i < 4; i++) { const t = performance.now(); const r = await call({ type: 'query', filters: JSON.parse(decodeURIComponent(qj[1])), sort: (/[?&]sort=([^&]+)/.exec(location.search) ? JSON.parse(decodeURIComponent(/[?&]sort=([^&]+)/.exec(location.search)[1])) : undefined) }); qs.push([r.count, r.ms, r.loadMs, r.selMs, Math.round(performance.now() - t)].join('/')); } window.__qs = qs.join(' '); if (/[?&]save=\d+/.test(location.search)) { await new Promise((r) => setTimeout(r, +/[?&]save=(\d+)/.exec(location.search)[1])); const t = performance.now(); const sr = await call({ type: 'exportLfcp' }); window.__qs += ' SAVE ' + Math.round(performance.now() - t) + 'ms ' + (sr.type || '') + ' ' + (sr.rows || sr.count || ''); } } catch (e) { window.__qs = 'ERR ' + e.message; } }
    window.__imp = 'importurl ' + (res.type === 'done' ? 'done ' + JSON.stringify(res.dataset.timing) + ' Q ' + (window.__qs || '') : 'FAILED ' + res.message); status('importurl ' + (res.type === 'done' ? 'done in ' + window.__importMs + ' ms (fetch ' + Math.round(s - t0) + ' ms)' : res.message)); reportBack();
  })();
})();
