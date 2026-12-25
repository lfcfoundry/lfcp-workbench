// Copyright (c) 2026 LFC Foundry. MIT License.
/* The list under the search box: which columns hold what was typed, in how many rows, with one example. Tapping a column (or "All rows with it") keeps only those rows in the table; tapping it again shows all rows.
   Read by app.js when the box is first tapped; the search itself runs in the engine (rb/find.js). */
'use strict';
self.FindPanel = { start({ G, call, applyQuery, renderRows, colWidth, status }) {
  const $ = (id) => document.getElementById(id), KEY = '\u0001find', SHOW = innerWidth < 600 ? 5 : 12, esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]), num = (n) => n.toLocaleString();
  const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
  let again = false, res = null, all = false, gen = 0, live = false, more = false;
  const typed = () => $('findq').value.trim(), on = () => G.filters[KEY];
  /* the text with every match marked (in the table a long text starts just before its first match, so the match is in sight); letter by letter when taking accents away changes the length */
  function marked(t, f, cut) { t = String(t ?? ''); let g = fold(t), at = null; if (g.length !== t.length) { g = ''; at = []; let i = 0; for (const ch of t) { const h = fold(ch); for (let k = 0; k < h.length; k++) at.push(i); g += h; i += ch.length; } at.push(i); }
    const pos = (i) => (at ? at[i] : i); let k = g.indexOf(f), h = '', p = 0; if (k < 0) return esc(cut ? t.slice(0, 80) : t); if (cut ? pos(k) > 24 : pos(k + f.length) > 15 && t.length > 18) { p = Math.max(0, pos(k) - (cut ? 18 : 5)); if (p) h = '\u2026'; } const end = cut ? p + 90 : t.length;
    for (let n = 0; k >= 0 && pos(k) < end && n < 50; n++, k = g.indexOf(f, k + f.length)) { const a = pos(k), b = Math.max(a + 1, pos(k + f.length)); h += esc(t.slice(p, a)) + '<mark>' + esc(t.slice(a, b)) + '</mark>'; p = b; } return h + esc(t.slice(p, Math.max(p, end))); }
  function draw() {
    const m = $('findmsg'), l = $('findres'), q = typed(), x = on(); if (!q || !res) { m.hidden = l.hidden = true; return; } m.hidden = false; const f = fold(res.q), fl = Object.keys(G.filters).some((k) => k !== KEY && String(G.filters[k] || '').trim());
    const rows = (n) => num(n) + (n === 1 ? ' row' : ' rows'), qt = '\u201c' + esc(res.q) + '\u201d', c0 = x && x.col && res.cols.find((c) => c.name === x.col);
    m.innerHTML = !res.rows ? '<span>' + qt + ' is not in ' + (fl ? 'the rows your filters keep' : 'this table') + '.</span>' + (x ? '<button data-off>Show all rows</button>' : '')
      : x ? '<span>Showing <b>' + rows(c0 ? c0.rows : res.rows) + '</b> with ' + qt + ' in ' + (x.col ? '<b>' + esc(x.col) + '</b>' : 'any column') + '</span><button data-off>Show all rows</button>'
      : '<span>' + qt + ' is in <b>' + res.cols.length + (res.cols.length === 1 ? ' column' : ' columns') + '</b>' + (fl ? ' of the rows your filters keep' : '') + '. Tap one to see its rows.</span>';
    const cs = [...res.cols].sort((a, b) => b.rows - a.rows || a.c - b.c), list = all ? cs : cs.slice(0, SHOW); l.hidden = !cs.length; l.classList.toggle('kept', !!x);
    const card = (at, name, n, on, ex) => '<button ' + at + ' aria-pressed="' + !!on + '"><span class="fnt"><b>' + name + '</b><span>' + rows(n) + '</span></span>' + (ex ? '<span class="fne">' + ex + '</span>' : '') + '</button>';
    l.innerHTML = list.map((c) => card('data-c="' + c.c + '"', esc(c.name), c.rows, x && x.col === c.name, marked(c.text, f, true))).join('') + (cs.length > list.length ? '<button class="fnmore" data-more>Show ' + (cs.length - list.length) + ' more columns</button>' : '') + (cs.length > 1 ? card('data-any', 'All rows with it', res.rows, x && x.col == null) : '');
  }
  /* one search at a time; what was typed meanwhile is searched next. The promise ends when the newest text has its answer */
  let run = null; const look = () => { again = true; return (run ||= (async () => { try { while (again) { again = false; await one(); } } finally { run = null; } })()); };
  async function one() {
    const q = typed(), g = gen; if (!q) { res = null; draw(); return; } const r = await call({ type: 'find', q, filters: G.filters }); if (g !== gen) { again = !!typed(); return; }
    if (r.type === 'found') { res = r; draw(); } else { $('findmsg').hidden = false; $('findmsg').textContent = r.message || 'The search stopped.'; $('findres').hidden = true; } }
  async function keep(col) {   /* col: a column name, null = any column, undefined = off */
    if (col === undefined) { delete G.filters[KEY]; G.mark = null; } else { const f = fold(typed()); G.filters[KEY] = { col, q: typed(), f }; G.mark = (v, name) => (col == null || name === col ? marked(v, f) : esc(v)); }
    draw(); const r = await applyQuery(); if (col != null) { const sc = $('gridscroll'), CW = colWidth(), i = G.cols.findIndex((c) => c.name === col); if (i * CW < sc.scrollLeft || (i + 1) * CW > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = Math.max(0, i * CW - Math.max(0, (sc.clientWidth - CW) / 2)); } return r; }
  $('find').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if ('more' in b.dataset) { all = true; draw(); } else if ('off' in b.dataset) keep(); else if ('any' in b.dataset) { const x = on(); keep(x && x.col == null ? undefined : null); } else if (b.dataset.c != null) { const n = res.cols.find((c) => c.c === +b.dataset.c).name, x = on(); keep(x && x.col === n ? undefined : n); } });
  $('findq').addEventListener('keydown', (e) => { if (e.key === 'Enter' && typed()) { e.preventDefault(); look().then(() => { if (res && res.rows && !on()) keep(null); }); } });
  const U = {
    focus() { if (G.cols.length && !G.preview) call({ type: 'find', learn: true }).catch(() => {}); if (typed()) look(); },
    async input() {   /* no fixed wait: one search (and, with a search kept, one filter) at a time; what was typed meanwhile goes next */
      all = false; if (!on()) return look(); if (live) { more = true; return; } live = true;
      try { do { more = false; const g = gen, c = on().col; await look(); if (g !== gen || !on()) return; await keep(!typed() ? undefined : c != null && res && res.rows && !res.cols.some((x) => x.name === c) ? null : c); } while (more && on()); } finally { live = false; } if (more) { more = false; return look(); } },   /* the kept column does not hold the new text: any column is kept instead */
    reset() { gen++; res = null; all = false; delete G.filters[KEY]; }, look, keep, get res() { return res; } };
  return U;
} };
