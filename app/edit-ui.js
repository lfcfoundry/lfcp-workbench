/* app/edit-ui.js: change cells by hand, undo and redo, keep the changes in this browser, and a second window on the same table.
   Read on the first double-click, when a table with kept changes opens, or when the second window is asked for. Copyright (c) 2026 LFC Foundry. MIT License.
   The engine changes the cell first (rb/edit.js refuses what a column cannot hold); then the change goes to a small log in browser storage (format 4's F4Edits), one log per kept table. The kept table itself is never written to. */
window.__EDIT = (X) => { 'use strict';
  const { G, $, call, status, esc } = X, K = (r, c) => r * 65536 + c, plural = (n, w) => n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's');
  let S = null, chain = Promise.resolve(), cellIn = null, again = false;   // S: { name, E, base, kept: 'browser' | 'tab' | 'other', log: [text], step }
  const el = (d, t, c, x) => { const e = d.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  const turn = (f) => { const p = chain.then(f); chain = p.catch(() => {}); return p; };   // one change after the other, in the order they were made
  const uuid = (name) => (/([0-9a-f]{8}-[0-9a-f-]{27})\.json\.lfc$/.exec(name) || [])[1] || '', logName = (name) => 'f4-edits-' + uuid(name) + '.log';
  const memory = () => window.F4Edits.fromFile(null, null, { header: { h: { rows: G.total } } });   // undo works, nothing is written
  const need = async () => { if (!window.F4Edits) await X.script('../vendor/lfcp4/f4-edits.js'); };
  const fileCols = () => G.cols.length - (X.added ? X.added() : 0);
  const diff = (r, c, v) => { const b = S.base.get(K(r, c)); return b === undefined || b !== (v == null ? '' : String(v)); };   // a cell typed back to what the file has is not a changed cell
  const count = () => { let n = 0; if (S && S.E) for (const [c, m] of S.E.st.over) for (const [r, v] of m) if (diff(r, c, v)) n++; return n; };
  const reason = (e) => { const t = String(e && e.message || e); return /OTHER_TABLE/.test(t) ? 'The changes kept for this table belong to another version of it, so they were left alone.'
    : /NoModificationAllowed|access handle/i.test(t) ? 'This table is open with changes in another tab. Close it there first; changes made here are not kept.' : /Quota|short write/i.test(t) ? 'The browser\'s space for this site is full, so this change is only kept in this tab. Download the table to keep it.' : t; };

  /* the kept table's own name (its file in the browser's storage), or '' for a table that is not kept: two files called sales.csv must never share one list of changes */
  const keptName = async (n) => { if (!n || !uuid(n)) return ''; try { await (await (await navigator.storage.getDirectory()).getDirectoryHandle('lfcfoundry-workbench')).getFileHandle(n); return n; } catch { return ''; } };
  async function begin(name) {   // the undo list and its log for the open table
    if (S && S.E) return S; const kept = await keptName(name); await need(); const s = { name: kept, E: null, base: new Map(), kept: 'browser', log: [], why: '' };
    const store = !!kept && window.F4Edits.canLog();
    if (store) try { s.E = await window.F4Edits.open({ id: uuid(kept), baseId: G.total + 'x' + fileCols(), rows: G.total, script: X.keeperUrl() }); if (s.E.unsafe) s.kept = 'tab'; } catch (e) { s.kept = 'other'; s.why = reason(e); }
    else s.kept = 'tab';
    if (!s.E) s.E = await memory(); return (S = s); }
  const asEdit = (l) => l.map(([r, c, v]) => [r + 1, G.cols[c].name, v == null ? '' : String(v)]);
  async function engine(cells) {
    let r = await call({ type: 'edit', cells });
    if (r.type === 'error' && /for this kind of file yet/.test(r.message) && G.name) {   // read by the older engine (spreadsheets, Arrow, GeoJSON): once its copy is kept, the same table opens in the engine that can change cells
      const kept = location.protocol !== 'file:' && navigator.storage && navigator.storage.getDirectory; let o; for (let i = 0; i < (kept ? 40 : 1); i++) { o = await call({ type: 'open', name: G.name, move: true }); if (o.type !== 'error') break; await new Promise((f) => setTimeout(f, 250)); }
      if (o.type !== 'error' && o.total === G.total) { await call({ type: 'query', filters: G.filters, sort: G.sort }); r = await call({ type: 'edit', cells }); }
      if (r.type === 'error' && /for this kind of file yet/.test(r.message) && await X.move(1)) r = await call({ type: 'edit', cells }); }   // nothing is kept (a page opened by double-click): a copy made in memory
    if (r.type === 'error') throw new Error(r.message); if (r.columns) { G.cols = r.columns; X.head(); } return r; }
  async function after(r) {   // the grid shows the new rows, at the same place in the list
    if (r && r.view != null) G.count = r.view; if (cellIn) again = true; else { X.space(); G.start = -1; X.info(); await X.load(); } bar(); win.draw(); if (X.after) X.after(); }
  const say = (r, c, was, now) => 'Row ' + r.toLocaleString('en-US') + ', ' + c + ': ' + (was || '(empty)') + ' \u2192 ' + (now || '(empty)');
  /* list: [[row number from 1, column name, text]] = one undo step */
  const change = (list) => turn(async () => {
    const n0 = G.name, before = G.count, r = await engine(list); if (G.name !== n0) throw new Error('Another table was opened meanwhile.'); await begin(r.kept);
    const l = r.cells.filter((x) => x[2] !== x[3]).map(([row, name, now, was]) => { const c = G.cols.findIndex((q) => q.name === name); if (S.E.st.get(row - 1, c) === undefined && !S.base.has(K(row - 1, c))) S.base.set(K(row - 1, c), was); S.log.push(say(row, name, was, now)); return [row - 1, c, now === '' ? null : now]; });
    let bad = ''; if (l.length) try { await S.E.batch(l); if (S.kept === 'browser' && S.E.unsafe) S.kept = 'tab'; } catch (e) { S.kept = 'full'; bad = reason(e); }
    await after(r); const gone = r.view != null && before !== r.view;
    status(!l.length ? 'Nothing changed.' : bad || S.why || (l.length === 1 ? S.log[S.log.length - 1] + '.' : plural(l.length, 'cell') + ' changed.') + (gone ? ' The filter now keeps ' + plural(r.view, 'row') + '.' : '') + (S.kept === 'browser' ? '' : ' Not kept after this tab closes; download the table to keep it.'), !!(bad || S.why)); return r; });
  const headerOn = () => G.headerPreview >= 0;   /* a header row is being tried out: rows are counted from below it, so no cell is changed */
  const step = (back) => turn(async () => {
    if (headerOn()) return status('Apply or cancel the header row before changing cells.', true);
    if (!S || !S.E) return; let s = null; S.E.onchange = (x) => { s = x; }; const p = back ? S.E.undo() : S.E.redo(); let bad = ''; S.E.onchange = null; if (!s) { await p; return status(back ? 'Nothing left to undo.' : 'Nothing left to redo.'); }
    try { await p; } catch (e) { bad = reason(e); }
    const v = back ? s.olds : s.news, l = s.rows.map((r, i) => [r, s.cols[i], v[i] === undefined ? S.base.get(K(r, s.cols[i])) : v[i]]);
    const r = await engine(asEdit(l)); r.cells.forEach(([row, name, , was]) => { const k = K(row - 1, G.cols.findIndex((q) => q.name === name)); if (!S.base.has(k)) S.base.set(k, was); });   /* first touch of that cell since the table was opened: what it held is the kept table's own text */
    const m = (back ? 'Undone: ' : 'Done again: ') + (l.length === 1 ? 'row ' + (l[0][0] + 1).toLocaleString('en-US') + ', ' + G.cols[l[0][1]].name + ' is ' + (l[0][2] || '(empty)') : plural(l.length, 'cell')); S.log.push(m); await after(r); status(bad || m + '.', !!bad); });

  /* a table was opened: bring back the changes kept for it */
  let shut = Promise.resolve(); const holds = (n) => !!(S && S.E && n && S.name === n), reset = (next) => { if (holds(next)) return; const old = S; S = null; if (old && old.E) shut = old.E.close().catch(() => {}); bar(); };   // before the new table is drawn: no yellow cells of the last one on it
  async function opened() {
    if (holds(G.name)) return turn(async () => { const l = []; for (const [c, m] of S.E.st.over) for (const [r, v] of m) if (r < G.total && c < fileCols()) l.push([r, c, v]); if (!l.length) return bar();   /* the same table opened again: the list of changes stays, and so do the first values; the cells are changed again in case the engine read the kept table afresh */
      const r = await engine(asEdit(l)); for (const [row, name, , was] of r.cells) { const k = K(row - 1, G.cols.findIndex((q) => q.name === name)); if (!S.base.has(k)) S.base.set(k, was); } await after(r); }).catch(oops);
    reset(); await shut; win.draw(); if (!uuid(G.name) || !navigator.storage || !navigator.storage.getDirectory) return;
    try { await (await navigator.storage.getDirectory()).getFileHandle(logName(G.name)); } catch { return; }
    return turn(async () => { const s = await begin(G.name); if (s.why) { status(s.why, true); return bar(); } const l = []; for (const [c, m] of s.E.st.over) for (const [r, v] of m) if (r < G.total && c < G.cols.length) l.push([r, c, v]); if (!l.length) return bar();
      const r = await engine(asEdit(l)); for (const [row, name, , was] of r.cells) s.base.set(K(row - 1, G.cols.findIndex((q) => q.name === name)), was); await after(r); status('Opened with your ' + plural(l.length, 'changed cell') + '. Undo still works.'); }).catch((e) => { status('The changes kept for this table could not be put back: ' + reason(e) + ' They are still in browser storage.', true); if (S) S.kept = 'other'; bar(); }); }
  async function forget(name) { if (S && S.name === name && S.E) { await S.E.close().catch(() => {}); S = null; } try { await (await navigator.storage.getDirectory()).removeEntry(logName(name)); } catch {} bar(); }

  // ---- the line under the grid
  function bar() { const n = count(), h = S && S.E ? S.E.history() : [], done = h.filter((x) => x.done).length; $('editbar').hidden = !h.length; $('editn').textContent = n ? plural(n, 'changed cell') + (S.kept === 'browser' ? ', kept in this browser' : ', in this tab only') : 'No changed cells'; $('undo').disabled = !done || headerOn(); $('redo').disabled = done === h.length || headerOn(); }
  $('undo').addEventListener('click', () => step(true).catch(oops)); $('redo').addEventListener('click', () => step(false).catch(oops));
  const oops = (e) => { status(String(e && e.message || e), true); };
  const keys = (e) => { if (!(e.ctrlKey || e.metaKey) || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || !S || !S.E) return; const k = e.key.toLowerCase(); if (k !== 'z' && k !== 'y') return; e.preventDefault(); step(k === 'z' && !e.shiftKey).catch(oops); };
  document.addEventListener('keydown', keys);
  G.ed = (n) => { if (!S || !S.E) return null; let o = null; for (const [c, m] of S.E.st.over) if (m.has(n - 1) && diff(n - 1, c, m.get(n - 1))) (o ||= new Set()).add(c); return o; };

  // ---- typing in a cell (either window): Enter or leaving it keeps the text, Escape does not, Tab goes on to the next cell
  function type(cell, row, c, was, next) {
    if (cell.querySelector('input')) return; const d = cell.ownerDocument, i = el(d, 'input', 'celled'); i.value = was; i.setAttribute('aria-label', G.cols[c].name + ', row ' + row); cell.textContent = ''; cell.append(i); cellIn = i; i.focus(); i.select(); let done = false;
    const end = (keep, go) => { if (done) return; done = true; cellIn = null; const now = i.value; cell.textContent = keep ? now : was; if (keep && now !== was) { cell.classList.add('saving'); change([[row, G.cols[c].name, now]]).catch((e) => { cell.classList.remove('saving'); oops(e); return after(null); }).then(() => { if (go) next(row, c + go); }); } else { if (again) { again = false; after(null).then(() => { if (go) next(row, c + go); }); } else if (go) next(row, c + go); } };
    i.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); end(true); } else if (k.key === 'Escape') { k.stopPropagation(); end(false); } else if (k.key === 'Tab') { k.preventDefault(); end(true, k.shiftKey ? -1 : 1); } }); i.addEventListener('blur', () => end(true)); }
  function open(cell) {   // a cell of the page's own grid
    const at = X.where(cell); if (!at || G.preview || headerOn()) return; if (at.c >= fileCols()) return status('"' + G.cols[at.c].name + '" is worked out from another column. Change the cell it comes from.', true);
    type(cell, at.row, at.c, at.text, (row, c) => { if (c < 0 || c >= fileCols()) return; const e = X.cell(row, c); if (e) open(e); }); }

  const openAt = (row, c) => { const e = X.cell(row, c); if (e) open(e); };   // by place: the grid may have been drawn again since the double-click

  // ---- the second window: the same table, live. Its page is built from here, so it needs no file of its own and works from a double-clicked copy too
  const win = (() => {
    /* changed rows: the new and the old text both in full. Up to 200 rows each is as tall as its text needs; longer lists use a fixed height of three lines */ const RH = () => (mode === 1 ? 74 : 30), full = () => mode === 1 && total <= 200; let w = null, D = null, mode = 0, rows = [], start = -1, total = 0, seq = 0, hl = new Map(), raf = 0, sig = '';
    const live = () => w && !w.closed && D;
    const CSS = ':root{--bg:#fff;--fg:#1b1b1b;--mut:#5a5a5a;--line:#d9d9d9;--acc:#006ba2;--ed:#ffe08a}@media(prefers-color-scheme:dark){:root{--bg:#121416;--fg:#ececec;--mut:#a6a6a6;--line:#33383d;--acc:#5db8e8}}*{box-sizing:border-box}html,body{height:100%;margin:0}body{display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}header{padding:12px 16px 10px;border-bottom:1px solid var(--line)}h1{font-size:1.15rem;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}p{margin:2px 0 10px;color:var(--mut);font-size:.9rem}.m{display:flex;flex-wrap:wrap;gap:8px}.m span{flex:1}button{font:inherit;min-height:40px;padding:.3rem .8rem;border:1px solid var(--acc);border-radius:4px;background:var(--bg);color:var(--acc);cursor:pointer}button[aria-pressed=true]{background:var(--acc);color:var(--bg);font-weight:600}button:disabled{opacity:.45;cursor:default}#b{flex:1;overflow:auto;position:relative}#h{position:sticky;top:0;z-index:2;display:flex;width:max-content;min-width:100%;background:var(--bg);border-bottom:2px solid var(--fg);font-weight:600}#s{position:absolute;left:0;top:0;width:1px}#r{position:absolute;left:0;top:0;width:max-content;min-width:100%}.g{display:flex;height:30px;line-height:30px;border-bottom:1px solid var(--line)}.c{flex:0 0 10.5rem;padding:0 .6rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.n{text-align:right;font-variant-numeric:tabular-nums}.k{flex:0 0 6rem;color:var(--mut);text-align:right;font-variant-numeric:tabular-nums;position:sticky;left:0;background:var(--bg);z-index:1;border-right:1px solid var(--line)}#h .c{line-height:34px}.e{background:var(--ed);color:#1b1b1b;font-weight:600}.e s{font-weight:400;color:#7a4b00;margin-left:.45em}.f{outline:2px solid var(--acc);outline-offset:-2px}.full .g,.tall .g{height:auto;min-height:30px}.tall .g{height:74px}.full .e,.tall .e{white-space:normal;overflow-wrap:anywhere;line-height:24px;padding-top:3px;padding-bottom:3px}.saving{opacity:.6}input{font:inherit;width:100%;height:28px;padding:0 .3rem}#l{border-top:1px solid var(--line);padding:8px 16px;font-size:.9rem;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:2.4rem}.z{padding:2rem 1rem;color:var(--mut)}';
    const q = (i) => D.getElementById(i);
    function show() {
      if (live()) return w.focus(); w = window.open('', 'lfcp-second-window', 'popup,width=980,height=680'); if (!w) { status('The browser blocked the second window. Allow pop-ups for this page, then press the button again.', true); return; }
      D = w.document; D.title = 'Second window'; D.documentElement.lang = 'en'; D.body.textContent = ''; const css = new w.CSSStyleSheet(); css.replaceSync(CSS); D.adoptedStyleSheets = [css]; mode = 0; start = -1; sig = ''; hl.clear();
      const h = el(D, 'header'), t = el(D, 'h1'), i = el(D, 'p'), m = el(D, 'div', 'm'); t.id = 't'; i.id = 'i'; i.setAttribute('role', 'status'); h.append(t, i, m);
      ['Whole table', 'Changed rows', 'Follow the main window'].forEach((x, k) => { const b = el(D, 'button', '', x); b.id = 'm' + k; b.onclick = () => { mode = k; start = -1; q('b').scrollTop = 0; draw(); }; m.append(b); }); m.append(el(D, 'span'));
      for (const [id, x, f] of [['u', 'Undo', true], ['y', 'Redo', false]]) { const b = el(D, 'button', '', x); b.id = id; b.onclick = () => step(f).catch(oops); m.append(b); }
      const b = el(D, 'div'), s = el(D, 'div'), hd = el(D, 'div'), r = el(D, 'div'), l = el(D, 'div'); b.id = 'b'; b.tabIndex = 0; s.id = 's'; hd.id = 'h'; r.id = 'r'; l.id = 'l'; b.append(s, hd, r); D.body.append(h, b, l);
      b.addEventListener('scroll', () => { if (!raf) raf = w.requestAnimationFrame(() => { raf = 0; rowsNow(); }); }); w.addEventListener('resize', () => rowsNow()); D.addEventListener('keydown', keys);
      r.addEventListener('dblclick', (e) => { const c = e.target.closest('.c[data-c]'); if (c) typeIn(c); }); draw(); }
    const typeIn = (c) => { const k = +c.dataset.c; if (G.preview || headerOn()) return; if (k >= fileCols()) { q('l').textContent = '"' + G.cols[k].name + '" is worked out from another column.'; return; } type(c, +c.dataset.r, k, c.dataset.v, (row, n) => { const x = D.querySelector('.c[data-r="' + row + '"][data-c="' + n + '"]'); if (x && n < fileCols()) typeIn(x); }); };
    const changedRows = () => { const s = new Set(); if (S && S.E) for (const [c, m] of S.E.st.over) for (const [r, v] of m) if (diff(r, c, v)) s.add(r + 1); return [...s].sort((a, b) => a - b); };
    const MAXH = 10000000, height = () => Math.min(total * RH(), MAXH), topRow = (vis) => { const b = q('b'); return total * RH() > MAXH ? Math.round(b.scrollTop / Math.max(1, MAXH + 36 - b.clientHeight) * Math.max(0, total - vis)) : Math.floor(b.scrollTop / RH()); };
    async function rowsNow() {
      if (!live() || cellIn && cellIn.ownerDocument === D) return; const b = q('b'), vis = Math.max(8, Math.ceil(b.clientHeight / RH())), mine = ++seq; let nums, list, at = 0;
      if (mode === 2) { const f = Math.max(0, X.top() - Math.max(0, G.start)); nums = Array.from(G.numbers).slice(f, f + vis); list = G.rows.slice(f, f + vis); total = nums.length; }
      else if (mode === 1) { const all = changedRows(); total = all.length; at = full() ? 0 : Math.min(topRow(vis), Math.max(0, total - vis)); nums = full() ? all : all.slice(at, at + vis + 2); const r = nums.length ? await call({ type: 'edit', rows: nums }) : { rows: [] }; if (mine !== seq || !live()) return; list = r.rows || []; }
      else { total = G.count; at = Math.min(topRow(vis), Math.max(0, total - vis)); const r = await call({ type: 'page', start: at, count: vis + 2, second: true }); if (mine !== seq || !live()) return; if (!Array.isArray(r.rows)) return; nums = r.numbers; list = r.rows; at = r.start; }
      start = at; const R = q('r'); q('s').style.height = full() ? '0' : (height() + 40) + 'px'; R.className = mode !== 1 ? '' : full() ? 'full' : 'tall'; R.style.top = (total * RH() > MAXH ? b.scrollTop + 36 : at * RH() + 36) + 'px'; R.textContent = '';
      if (!list.length) R.append(el(D, 'div', 'z', mode === 1 ? 'No changes yet. Double-click a cell in either window to change it.' : 'No rows to show.'));
      const C = G.cols, nc = C.length, W = (parseFloat(w.getComputedStyle(D.documentElement).fontSize) || 16) * 10.5, c0 = Math.max(0, Math.floor(b.scrollLeft / W) - 1), c1 = Math.min(nc, Math.ceil((b.scrollLeft + b.clientWidth) / W) + 1);
      const frame = (k, first) => { const g = el(D, 'div', first ? '' : 'g'); g.append(el(D, 'div', 'c k', k)); return g; }, gap = (g, n) => { if (n > 0) { const x = el(D, 'div'); x.style.flex = '0 0 ' + (n * W) + 'px'; g.append(x); } };
      const hs = c0 + '|' + c1 + '|' + C.map((c) => c.name).join('\u0001'); if (hs !== sig) { sig = hs; const H = q('h'); H.textContent = ''; H.append(el(D, 'div', 'c k', 'Row')); gap(H, c0); for (let c = c0; c < c1; c++) { const x = el(D, 'div', 'c' + (/integer|number/.test(C[c].type) ? ' n' : ''), C[c].name); x.title = C[c].name; H.append(x); } gap(H, nc - c1); }
      const now = performance.now(); list.forEach((row, i) => { if (!row) return; const n = nums[i], ed = G.ed(n), g = frame(n.toLocaleString('en-US')); gap(g, c0);
        for (let c = c0; c < c1; c++) { const v = String(row[c] ?? ''), on = ed && ed.has(c), x = el(D, 'div', 'c' + (/integer|number/.test(C[c].type) ? ' n' : '') + (on ? ' e' : '') + (hl.get(K(n - 1, c)) > now ? ' f' : '')); x.dataset.r = n; x.dataset.c = c; x.dataset.v = v; x.title = on ? 'Was ' + (S.base.get(K(n - 1, c)) || '(empty)') : v; if (on && mode === 1) x.append(v || '(empty)', el(D, 's', '', S.base.get(K(n - 1, c)) || '(empty)')); else x.textContent = v; g.append(x); } gap(g, nc - c1); R.append(g); }); }
    function draw() {
      if (!live()) return; const n = count(), h = S && S.E ? S.E.history() : []; q('t').textContent = X.title() || 'No table is open'; q('i').textContent = (mode === 1 ? plural(changedRows().length, 'changed row') : $('gridinfo').textContent.replace(/ \u00b7 .*$/, '')) + (n ? ' \u00b7 ' + plural(n, 'changed cell') : '');
      for (let k = 0; k < 3; k++) q('m' + k).setAttribute('aria-pressed', mode === k); q('u').disabled = !h.some((x) => x.done); q('y').disabled = !h.some((x) => !x.done); const l = S && S.log.length ? S.log[S.log.length - 1] : 'Double-click a cell to change it. Both windows show the change at once.'; q('l').textContent = l; return rowsNow(); }
    const moved = () => { if (live() && mode === 2 && !raf) raf = w.requestAnimationFrame(() => { raf = 0; rowsNow(); }); };
    window.addEventListener('pagehide', () => { if (live()) { D.body.textContent = ''; D.body.append(el(D, 'p', 'z', 'The main window was closed or loaded again. Open the second window from there once more.')); } });
    return { show, draw, moved, get w() { return live() ? w : null; } }; })();

  /* for a download with its undo history: every step with the text before and after, and how many are done */
  async function history() {
    if (!S || !S.E) return null; const E = S.E, st = E.st; st.hist(); if (!st.steps.length) return null; const steps = []; const L = new window.F4Edits.State(st.baseRows); for (const u of st.steps) steps.push(L.step(u));
    const miss = []; for (const s of steps) s.rows.forEach((r, i) => { const k = K(r, s.cols[i]); if (!S.base.has(k)) { S.base.set(k, null); miss.push([r, s.cols[i], k]); } });
    if (miss.length) { const r = await call({ type: 'edit', rows: miss.map((x) => x[0] + 1) }); miss.forEach((x, i) => S.base.set(x[2], r.rows[i][x[1]])); }   /* steps undone before this table was opened: those cells hold the table's own text now */
    const t = (v, r, c) => (v === undefined ? S.base.get(K(r, c)) : v === null ? '' : String(v)); return { cur: st.cur, steps: steps.map((s) => ({ rows: s.rows, cols: s.cols, time: s.time, news: s.news.map((v, i) => t(v, s.rows[i], s.cols[i])), olds: s.olds.map((v, i) => t(v, s.rows[i], s.cols[i])) })) }; }
  /* a format 4 file that came with changed cells or undo steps (as texts): the cells are changed in the open table, the steps go into its log, as if they had been made here */
  const nul = (a) => a.map((v) => (v === '' ? null : v));
  const takeIn = (H) => turn(async () => { await need(); const r = await engine(asEdit(H.over)), s = await begin(r.kept); if (s.E.st.steps.length) return; for (const [row, name, , was] of r.cells) s.base.set(K(row - 1, G.cols.findIndex((q) => q.name === name)), was);
    const st = new window.F4Edits.State(G.total); if (H.hist) { for (const x of H.hist.steps) { st.put(x.rows, x.cols, nul(x.olds)); st.step(st.make(x.rows, x.cols, nul(x.news), x.time)); } while (st.cur > H.hist.cur) st.undo(); } st.over = new Map(); H.over.sort((a, b) => a[1] - b[1] || a[0] - b[0]); st.put(H.over.map((x) => x[0]), H.over.map((x) => x[1]), nul(H.over.map((x) => x[2]))); s.E.st = st;
    if (s.kept === 'browser') await s.E.log(1, window.F4Edits.packState(st)).catch((e) => { s.kept = 'full'; status(reason(e), true); }); await after(r); });
  /* asked at each download of a table with undo steps: keep them in the file? */
  const ask = () => new Promise((res) => { const d = el(document, 'dialog', 'pg'); let shown = true; const end = (v) => { if (!shown) return; shown = false; if (d.open) d.close(); d.remove(); res(v); }; d.addEventListener('close', () => end(null));   /* closed by the browser itself (Escape twice): the Save is let go */ d.append(el(document, 'h2', '', 'Keep the undo history in this file?'), el(document, 'p', '', 'This table has changed cells. With the history, whoever opens the file can undo your changes and see the old values. Without it, only the values as they are now go along.'));
    const m = el(document, 'div', 'askb'); for (const [t, v] of [['Keep the history', 'keep'], ['Leave it out', 'leave out'], ['Cancel', null]]) { const b = el(document, 'button', '', t); b.addEventListener('click', () => end(v)); m.append(b); } d.append(m); d.addEventListener('cancel', (e) => { e.preventDefault(); end(null); }); document.body.append(d); d.showModal(); });
  return { open, openAt, change, undo: () => step(true), redo: () => step(false), opened, holds, forget, history, takeIn, ask, win, count, idle: () => chain, reset, moved: () => win.moved(), bar, get S() { return S; } }; };
