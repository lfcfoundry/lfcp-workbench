// compare.js: the "Compare two files" panel. Loaded the first time the panel is opened; the work itself is in rb/table-compare.js and its helpers.
(function () { 'use strict';
  const $ = (id) => document.getElementById(id), esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const N = (n) => n.toLocaleString('en-US'), many = (n, w) => N(n) + ' ' + w + (n === 1 ? '' : 's'), out = $('cmpout'), STEP = 50; let cur = null, run = 0;
  const msg = (t, bad) => { $('cmpmsg').textContent = t; $('cmpmsg').className = bad ? 'bad' : ''; };
  const picked = () => { const both = $('cmpa').files.length && $('cmpb').files.length; $('cmpgo').disabled = !both; if ($('cmpa').files.length || $('cmpb').files.length) TableCompare.ready(); };
  for (const k of ['cmpa', 'cmpb']) $(k).addEventListener('change', picked); picked(); TableCompare.ready();
  $('cmpgo').addEventListener('click', () => go(undefined));

  async function go(key) { const me = ++run, [a, b] = [$('cmpa').files[0], $('cmpb').files[0]], t0 = performance.now(); let told = t0; if (!a || !b) return; if (cur) cur.close(); $('cmpgo').disabled = true; out.hidden = key === undefined; msg('Comparing...');
    const c = cur = TableCompare.open(a, b, { key, onStep: (m) => { if (me === run && m.part === 'found' && m.only[0] + m.only[1] > 200000) msg('Found about ' + N(Math.max(...m.only)) + ' rows that differ. Pairing them...'); else if (me === run && m.total && m.part === 'read' && performance.now() - told > 400) { told = performance.now(); msg('Reading ' + Math.round(100 * m.done / m.total) + '%'); } }, onCells: (r) => { if (me === run) cols(r); } });
    try { const r = await c.done; if (me !== run) return; msg('Done in ' + ((performance.now() - t0) / 1000).toFixed(2) + ' s'); draw(r, key, [a, b]); } catch (e) { if (me === run) { msg(String(e && e.message || e), true); out.hidden = true; } }
    finally { if (me === run) $('cmpgo').disabled = false; } }

  const how = (r) => r.how === 'id' ? 'Rows were matched by ' + r.id.map((x) => '"' + x + '"').join(' and ') + '.'
    : r.how === 'close' ? 'No ID column was found, so a changed row is the closest look-alike. A pair can be wrong when rows are very similar.'
    : r.how === 'alike' ? 'No ID column was found. Rows were matched by every column except ' + r.unlike.map((x) => '"' + x + '"').join(', ') + '.'
    : r.how === 'too many' ? 'Too many rows differ to pair them without an ID column, so changes show as removed and added. Pick an ID column below.' : '';

  function draw(r, key, files) { const none = !r.changed && !r.added && !r.removed, L = [];
    L.push('<p><b>' + (none ? 'The two files hold the same rows.' : N(r.same) + ' of ' + many(r.rows[1], 'row') + ' are unchanged.') + '</b> ' + esc(how(r)) + '</p>');
    if (r.spelled) L.push('<p class="hint">' + many(r.spelled, 'unchanged row') + ' only ' + (r.spelled === 1 ? 'writes a value' : 'write values') + ' another way, such as 1 and 1.0.</p>');
    if (r.gone.length) L.push('<p class="hint">Only in the older file: ' + esc(r.gone.join(', ')) + '</p>'); if (r.fresh.length) L.push('<p class="hint">Only in the newer file: ' + esc(r.fresh.join(', ')) + '</p>'); if (r.moved) L.push('<p class="hint">The columns are in another order. That is not counted as a change.</p>');
    L.push('<div id="cmptabs" role="tablist">' + [['changed', 'Changed', '--chg'], ['added', 'Added', '--add'], ['removed', 'Removed', '--rem']].map(([k, w]) => '<button role="tab" data-k="' + k + '"><b>' + N(r[k]) + '</b>' + w + '</button>').join('') + '</div>');
    L.push('<label>Match rows by <select id="cmpkey"><option value="">Find the ID column for me</option>' + r.names.filter((x) => !r.gone.includes(x)).map((x) => '<option' + (key && key[0] === x ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></label> <button id="cmpsave"' + (none ? ' disabled' : '') + '><svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8"/></svg>Save differences</button><div id="cmpcols"></div><div id="cmplist"></div><button id="cmpmore" hidden>Show more</button>');
    out.innerHTML = L.join(''); out.hidden = false; const cv = { changed: '--chg', added: '--add', removed: '--rem' };
    for (const t of out.querySelectorAll('#cmptabs button')) { t.style.setProperty('--c', 'var(' + cv[t.dataset.k] + ')'); t.onclick = () => show(t.dataset.k); }
    $('cmpkey').onchange = (e) => go(e.target.value ? [e.target.value] : undefined); $('cmpsave').onclick = () => save(r, files); cols(r); if (!none) show(r.changed ? 'changed' : r.added ? 'added' : 'removed'); }

  function cols(r) { cur.result = r; const el = $('cmpcols'); if (!el || !r.changed) return; const l = r.names.map((n, i) => [n, r.colCount[i]]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]), top = l.slice(0, 6), max = top.length ? top[0][1] : 1;
    el.innerHTML = '<h3>Where the changes are</h3><p class="hint">' + many(r.cells, 'changed cell') + ' in ' + many(l.length, 'column') + (r.cellsSeen < r.changed ? ', still counting' : '') + (l.length > 6 ? '; the six with the most:' : '') + '</p>' + top.map(([n, v]) => '<div class="ecrow"><span>' + esc(n) + '</span><div><i></i></div><b>' + N(v) + '</b></div>').join('');
    el.querySelectorAll('i').forEach((b, i) => { b.style.width = 100 * top[i][1] / max + '%'; }); }

  const nm = (r) => r.names.concat(r.fresh);
  async function show(kind) { const me = run, c = cur, r = c.result; for (const t of out.querySelectorAll('#cmptabs button')) t.setAttribute('aria-selected', t.dataset.k === kind); const list = $('cmplist'), more = $('cmpmore'), names = nm(r), idx = (r.id || []).map((x) => r.names.indexOf(x)); let at = 0, body = null;
    list.dataset.k = kind; list.innerHTML = '<h3>' + { changed: 'Changed rows', added: 'Added rows', removed: 'Removed rows' }[kind] + '</h3>' + (r[kind] ? '' : '<p>None.</p>');
    const next = async () => { more.disabled = true; const rows = await c.page(kind, at, STEP); if (me !== run || list.dataset.k !== kind) return; at += rows.length;
      if (kind === 'changed') list.insertAdjacentHTML('beforeend', rows.map((x) => { const id = idx.map((i) => names[i] + ' ' + x.a[i]).join(', '); return '<div class="cmpr"><small>' + esc(id ? id + ' · ' : '') + 'row ' + N(x.rowA) + (x.rowA === x.rowB ? '' : ', now ' + N(x.rowB)) + '</small>' + x.diff.map((k) => '<div class="cmpc"><span>' + esc(names[k]) + '</span><span><del>' + (esc(x.a[k]) || '(empty)') + '</del> <ins>' + (esc(x.b[k]) || '(empty)') + '</ins></span></div>').join('') + '</div>'; }).join(''));
      else { const side = kind === 'added' ? 'b' : 'a', keep = names.map((_, i) => i).filter((i) => side === 'b' ? !r.gone.includes(names[i]) || i >= r.names.length : i < r.names.length); if (!body && rows.length) { list.insertAdjacentHTML('beforeend', '<div class="wrap"><table><thead><tr><th>Row</th>' + keep.map((i) => '<th>' + esc(names[i]) + '</th>').join('') + '</tr></thead><tbody></tbody></table></div>'); body = list.querySelector('tbody'); }
        if (body) body.insertAdjacentHTML('beforeend', rows.map((x) => '<tr><td>' + N(x.rowA || x.rowB) + '</td>' + keep.map((i) => '<td title="' + esc(x[side][i]) + '">' + esc(x[side][i]) + '</td>').join('') + '</tr>').join('')); }
      more.hidden = at >= r[kind]; more.disabled = false; more.textContent = 'Show more (' + N(r[kind] - at) + ' left)'; };
    more.hidden = true; more.onclick = next; await next(); }

  /* every difference as one CSV: a changed row gives one line per changed cell, an added or removed row one line per filled cell */
  async function save(r, files) { const me = run, c = cur, names = nm(r), q = (v) => { v = String(v ?? ''); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }, parts = ['difference,old row,new row,column,old value,new value\r\n'], total = r.changed + r.added + r.removed; let done = 0; $('cmpsave').disabled = true;
    for (const kind of ['changed', 'added', 'removed']) for (let at = 0; at < r[kind]; at += 2000) { const rows = await c.page(kind, at, 2000); if (me !== run) return; let s = ''; for (const x of rows) for (const i of x.diff || names.keys()) { const o = x.a ? x.a[i] ?? '' : '', n = x.b ? x.b[i] ?? '' : ''; if (x.diff || o !== '' || n !== '') s += kind + ',' + (x.rowA || '') + ',' + (x.rowB || '') + ',' + q(names[i]) + ',' + q(o) + ',' + q(n) + '\r\n'; } parts.push(new Blob([s])); done += rows.length; $('cmpsave').innerHTML = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8"/></svg>Saving ' + Math.round(100 * done / total) + '%'; }
    const u = URL.createObjectURL(new Blob(parts, { type: 'text/csv' })), l = document.createElement('a'), stem = String(files[1].name || 'comparison').split(/[\\/]/).pop().replace(/\.gz$/i, '').replace(/\.(csv|tsv|txt)$/i, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'comparison'; l.href = u; l.download = stem + '-differences.csv'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); $('cmpsave').disabled = false; $('cmpsave').innerHTML = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8"/></svg>Save differences'; }
})();
