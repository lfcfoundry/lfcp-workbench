// Readable overview of representative rows from the table's current filtered/sorted view.
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function makePicture(host, app) {
  const head = el('p', 'pcm', 'Table sample'), note = el('p', 'pcs'), wrap = el('div', 'table-overview-scroll'), close = el('button', '', 'Close overview');
  host.replaceChildren(head, note, wrap, close);
  let open = false, request = 0;

  async function load() {
    const mine = ++request, state = app.state(), cols = state.cols || [], count = state.count || 0;
    if (!count) { head.textContent = 'No rows to show'; note.textContent = 'The current filters leave no rows.'; wrap.replaceChildren(); return; }
    host.setAttribute('aria-busy', 'true'); head.textContent = 'Loading representative rows…';
    try {
      const sampleCount = Math.min(8, count), indexes = Array.from({ length: sampleCount }, (_, i) => sampleCount === 1 ? 0 : Math.round(i * (count - 1) / (sampleCount - 1)));
      const results = await Promise.all(indexes.map((start) => app.call({ type: 'page', start, count: 1 })));
      if (!open || mine !== request) return;
      const visibleCols = cols.slice(0, 16), table = el('table', 'table-overview'), thead = document.createElement('thead'), hr = document.createElement('tr'), tbody = document.createElement('tbody');
      hr.appendChild(el('th', '', 'View row'));
      for (const c of visibleCols) {
        const th = document.createElement('th'), b = el('button', 'table-overview-sort', c.name), active = state.sort && state.sort.col === c.name;
        th.scope = 'col'; if (active) b.textContent += state.sort.dir === 'desc' ? ' ↓' : ' ↑';
        b.title = 'Sort by ' + c.name;
        b.addEventListener('click', () => app.sort(c.name, active && state.sort.dir === 'asc' ? 'desc' : 'asc'));
        th.appendChild(b); hr.appendChild(th);
      }
      thead.appendChild(hr); table.append(thead, tbody);
      for (let j = 0; j < indexes.length; j++) {
        const r = results[j], tr = document.createElement('tr');
        if (!r || r.type === 'error' || !r.rows || !r.rows[0]) throw new Error(r && r.message || 'A sample row could not be read.');
        const th = document.createElement('th'), jump = el('button', 'table-overview-row', (indexes[j] + 1).toLocaleString()); th.scope = 'row'; jump.title = 'Show this row in the table'; jump.addEventListener('click', () => app.goTo(indexes[j])); th.appendChild(jump); tr.appendChild(th);
        for (let i = 0; i < visibleCols.length; i++) { const td = document.createElement('td'), value = r.rows[0][i] == null ? '' : String(r.rows[0][i]); td.textContent = value; td.title = value; tr.appendChild(td); }
        tbody.appendChild(tr);
      }
      wrap.replaceChildren(table); head.textContent = 'Representative rows';
      note.textContent = `Showing ${sampleCount} rows spread across the ${count.toLocaleString()} rows in the current view${state.sort ? ', sorted by ' + state.sort.col : ''}. Select a row number to jump there. ${cols.length > visibleCols.length ? `Showing ${visibleCols.length} of ${cols.length} columns.` : ''}`;
    } catch (e) {
      if (mine === request) { head.textContent = 'Could not load the table sample'; note.textContent = e.message || 'A sample row could not be read.'; wrap.replaceChildren(); }
    } finally { if (mine === request) host.removeAttribute('aria-busy'); }
  }

  close.addEventListener('click', () => me.close());
  const me = {
    get open() { return open; },
    show() { open = true; host.hidden = false; return load(); },
    refresh() { if (open) return load(); },
    close() { open = false; request++; host.hidden = true; wrap.replaceChildren(); if (app.closed) app.closed(); },
  };
  return me;
}
