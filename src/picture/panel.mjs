// Whole-table picture, the drawing half: the panel under the table. It asks the engine for { type: 'picture', sort } and draws the answer (see squeeze.mjs).
// It knows the page only through `app`: call(message), state() -> { cols, sort, name }, sort(column, 'asc' | 'desc'), goTo(row).
// The point in words first, then the setting (what one bar covers), then the picture. The sorted column is blue, the column the words are about is red.
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const SHOW = 40, UP = ' \u25B4', DOWN = ' \u25BE', GAP = 8, AXIS = 46;
const nice = (s) => { const t = String(s).replace(/_/g, ' ').trim() || '(no name)'; return t.length > 30 ? t.slice(0, 28) + '...' : t; };
const pct = (x) => { const p = x * 100; return (p >= 10 || p === 0 ? Math.round(p) : p < 0.1 ? 'under 0.1' : p.toFixed(1)) + '%'; };
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export function pictureNumber(x, c) {
  if (x !== x || x == null) return 'none'; const a = Math.abs(x);
  if (c && c.type === 'integer' && c.lo >= 1500 && c.hi <= 2200) return String(Math.round(x));   // years
  if (a >= 1e9) return (x / 1e9).toFixed(1) + ' billion'; if (a >= 1e6) return (x / 1e6).toFixed(1) + ' million';
  if (a >= 100 || x === 0) return Math.round(x).toLocaleString('en-US'); if (a >= 10) return x.toFixed(1).replace(/\.0$/, ''); if (a >= 0.1) return x.toFixed(2).replace(/\.?0+$/, ''); return String(+x.toPrecision(2));
}
function when(t, span) { const d = new Date(t), day = 86400000; if (!isFinite(t) || isNaN(d)) return 'none'; const y = d.getUTCFullYear(), mo = MON[d.getUTCMonth()], two = (n) => String(n).padStart(2, '0'); return span > 4000 * day ? String(y) : span > 700 * day ? mo + ' ' + y : span > 3 * day ? mo + ' ' + d.getUTCDate() + (span > 200 * day ? ', ' + y : '') : mo + ' ' + d.getUTCDate() + ', ' + two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()); }
const roundUp = (x) => { const p = 10 ** Math.floor(Math.log10(x)), k = x / p; return p * (k <= 1 ? 1 : k <= 1.5 ? 1.5 : k <= 2 ? 2 : k <= 3 ? 3 : k <= 4 ? 4 : k <= 5 ? 5 : k <= 6 ? 6 : k <= 8 ? 8 : 10); };
const drawable = (c) => !!c.sum;
// the average of a column over the slices a..b (b not counted)
function mean(c, a, b) { let s = 0, q = 0; for (let j = a; j < b; j++) { s += c.sum[j]; q += c.cnt[j]; } return q > 1e-9 ? s / q : NaN; }
// Works out how a column is drawn: bars from zero, or dots when zero is far away (years, dates)
function scale(c, bars) {
  let lo = Infinity, hi = -Infinity; for (let j = 0; j < bars.length; j++) { const v = mean(c, bars[j][0], bars[j][1]); if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  c.lo = lo; c.hi = hi; if (!(hi >= lo)) { c.lo = c.hi = 0; c.from = 0; c.to = 1; return; }
  if (c.type === 'date' && c.kind === 'num') { c.dots = true; c.from = lo; c.to = hi > lo ? hi : lo + 1; return; }
  if (c.kind !== 'num') { c.dots = false; c.from = 0; c.to = [0.01, 0.05, 0.1, 0.25, 0.5, 1].find((x) => x >= hi - 1e-9) || 1; return; }
  c.dots = (lo > 0 && lo > 0.6 * hi) || (hi < 0 && hi < 0.6 * lo); if (c.dots) { c.from = lo; c.to = hi > lo ? hi : lo + 1; if (hi === lo) c.from = lo - 1; return; }
  c.to = hi > 0 ? roundUp(hi) : 0; c.from = lo < 0 ? -roundUp(-lo) : 0; if (c.to === c.from) c.to = 1;
}
const said = (c, v) => (v !== v ? 'no value' : c.kind !== 'num' ? pct(v) : c.type === 'date' ? when(v, c.hi - c.lo) : pictureNumber(v, c));
const what = (c) => (c.kind === 'share' ? (c.value === '1' && c.type !== 'string' ? 'share that are 1' : 'share \u201C' + (c.value.length > 18 ? c.value.slice(0, 16) + '...' : c.value) + '\u201D') : c.kind === 'filled' ? 'share filled in' : c.type === 'date' ? 'average date' : 'average');
const called = (c) => (c.kind === 'share' ? nice(c.name) + (c.value === '1' && c.type !== 'string' ? '' : ' \u201C' + (c.value.length > 24 ? c.value.slice(0, 22) + '...' : c.value) + '\u201D') : c.kind === 'filled' ? 'the share with a ' + nice(c.name) : 'average ' + nice(c.name));
const PLACE = ['near the top', 'near the top', 'a quarter of the way down', 'a third of the way down', 'halfway down', 'halfway down', 'two thirds of the way down', 'three quarters of the way down', 'near the bottom', 'near the bottom'];

// A whole-number column that only names things (CustomerID, zip code): its average means nothing, so it never makes the sentence and comes last when columns are picked
const label = (c) => c.kind === 'num' && c.type === 'integer' && (/(^|[\s_-])(id|ids|code|zip|zipcode|postcode|phone|key|index)$/i.test(c.name) || /[a-z](ID|Id|Code)$/.test(c.name));
const rank = (a, b) => label(a) - label(b) || (b.pull || 0) - (a.pull || 0);
// The takeaway in one sentence. end: the slices that have a value in the sorted column (rows without one stand at the bottom)
export function pictureWords(R, sort, end) {
  const S = sort && R.cols.find((c) => c.name === sort.col), n = R.rows, enough = Math.max(0.03, 30 / n), list = R.cols.filter((c) => c !== S && drawable(c)).sort(rank), any = list.length;
  // worth saying: more than chance, a share that moves by 5 points or more, and, when a column is sorted, not just a near copy of it (fare and total) unless there is nothing else
  const says = list.filter((c) => !label(c) && c.pull >= enough && (c.kind === 'num' || c.hi - c.lo >= 0.05)), top = (S && says.find((c) => c.pull < 0.9)) || says[0];
  const down = sort && sort.dir === 'desc', num = S && (S.type === 'integer' || S.type === 'number'), date = S && S.type === 'date';
  const M = R.marks, T0 = Math.max(1, Math.round(end / 10)), v1 = M && M[0], v2 = M && M[end - 1], few = M && v1 !== v2 && M[T0 - 1] === v1 && M[end - T0] === v2, q = (t) => (t.length > 24 ? t.slice(0, 22) + '...' : t);   // few: the first and the last tenth are one value each, so the words name them
  const way = few ? 'From \u201C' + q(v1) + '\u201D to \u201C' + q(v2) + '\u201D in ' + nice(S.name) : !S ? 'From the first row to the last' : 'From the ' + (num ? (down ? 'highest ' : 'lowest ') : date ? (down ? 'latest ' : 'earliest ') : (down ? 'last ' : 'first ')) + nice(S.name) + (num ? (down ? ' to the lowest' : ' to the highest') : date ? (down ? ' to the earliest' : ' to the latest') : (down ? ' to the first (Z to A)' : ' to the last (A to Z)'));
  if (!top || end < 4) return { focus: null, text: !any ? 'No repeated or numeric values to summarize; select a row group to inspect the actual cells' : S ? 'No strong pattern stands out alongside ' + nice(S.name) + '; select a row group to inspect the actual cells' : 'No strong pattern stands out across these rows; select a row group to inspect the actual cells' };
  const T = Math.max(1, Math.round(end / 10)), a = mean(top, 0, T), b = mean(top, end - T, end), d = []; for (let g = 0; g < 10; g++) d.push(mean(top, Math.floor(g * end / 10), Math.max(Math.floor(g * end / 10) + 1, Math.floor((g + 1) * end / 10))));
  const ok = d.map((x, g) => [x, g]).filter((x) => x[0] === x[0]), hi = ok.reduce((p, x) => (x[0] > p[0] ? x : p)), lo = ok.reduce((p, x) => (x[0] < p[0] ? x : p)), wide = hi[0] - lo[0], over = hi[0] - Math.max(a, b), under = Math.min(a, b) - lo[0];
  if (a !== a || b !== b || Math.max(over, under) > 0.4 * wide) { const peak = !(under > over), x = peak ? hi : lo; return { focus: top.name, text: way + ', ' + called(top) + (peak ? ' peaks at ' : ' dips to ') + said(top, x[0]) + ' ' + PLACE[x[1]] }; }
  return { focus: top.name, text: way + ', ' + called(top) + ' goes from ' + said(top, a) + ' to ' + said(top, b), ends: true };
}

export function makePicture(host, app) {
  let R = null, req = 0, open = false, shown = [], picked = false, bars = [], end = 0, cur = null, W = 0, H = 0, old = null, mix = 1, raf = 0, words = { text: '' }, S = null, timer = 0, sampleTimer = 0, sampleSeq = 0, exampleSeq = 0;
  const head = el('p', 'pcm', 'Table overview'), insight = el('p', 'pcinsight'), examples = el('details', 'pc-examples'), exampleTitle = el('summary', 'pc-examples-title', 'Rows from this view'), exampleBody = el('div', 'pc-examples-body'), exampleNote = el('p', 'pc-examples-note'), exampleStatus = el('p', 'pc-examples-status'), exampleScroll = el('div', 'pc-examples-scroll'), exampleTable = el('table', 'pc-examples-table'), profile = el('details', 'pcprofile'), profileTitle = el('summary', 'pcprofile-heading', 'Column quality and values'), profileBody = el('div', 'pcprofile-body'), patterns = el('details', 'pcpatterns'), patternTitle = el('summary', '', 'How values change down the table'), patternHelp = el('p', 'pc-pattern-help', 'Numeric columns show group averages; text columns show how much is filled. Each column has its own scale, so compare values within a column. Bands summarize groups in the current row order, not individual cells. Use “Explore rows as dots” to select individual rows.'), note = el('p', 'pcs'), legend = el('div', 'pclegend'), cols = el('div', 'pch'), cv = el('canvas'), sample = el('details', 'pcsample'), sampleTitle = el('summary', 'pcsample-title'), sampleValues = el('div', 'pcsample-values'), acts = el('p', 'pca'), go = el('button', '', 'Show these rows in the table'), more = el('details', 'pcd'), sum = el('summary', '', 'Choose columns'), chips = el('div', 'pcc'), left = el('p', 'hint'), shut = el('button', '', 'Close overview');
  const item = (kind, text) => { const p = el('span', 'pclegend-item ' + kind), swatch = el('i'); p.append(swatch, document.createTextNode(text)); return p; };
  legend.className = 'pclegend'; const sortedItem = item('pc-sort', 'Sorted column'), focusItem = item('pc-focus', 'Pattern column'), otherItem = item('pc-other', 'Other displayed columns'), emptyItem = item('pc-empty', 'Missing values'); legend.append(sortedItem, focusItem, otherItem, emptyItem);
  head.setAttribute('role', 'heading'); head.setAttribute('aria-level', '3'); cv.tabIndex = 0; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Picture of the current table. Columns run left to right, rows run from first at the top to last at the bottom, and horizontal bars show each column value or share. Drag vertically to select a row group.'); cv.style.touchAction = 'none';
  sampleTitle.textContent = 'Example values from the selected rows'; sample.setAttribute('aria-live', 'polite'); sample.append(sampleTitle, sampleValues); sample.hidden = true; sample.open = false;
  examples.setAttribute('aria-label', 'Example rows from the current table view');
  exampleNote.textContent = 'First, middle, and last positions in the current filtered and sorted view. These are examples, not a random sample.';
  exampleStatus.setAttribute('role', 'status'); exampleStatus.setAttribute('aria-live', 'polite');
  examples.hidden = true; profile.hidden = true;
  exampleBody.append(exampleNote, exampleStatus, exampleScroll); examples.append(exampleTitle, exampleBody); exampleScroll.append(exampleTable);
  profile.append(profileTitle, profileBody);
  profile.open = true; examples.open = false; patterns.open = false;
  more.append(sum, chips, left); acts.append(go, shut); patterns.append(patternTitle, patternHelp, note, legend, cols, cv, sample, acts, more); host.replaceChildren(head, examples, profile, patterns); go.disabled = true;
  examples.addEventListener('toggle', () => { if (examples.open && open && R && R.rows) drawExamples(); });
  profile.addEventListener('toggle', () => { if (profile.open && open && R && R.rows) drawProfile(); });
  patterns.addEventListener('toggle', () => { if (patterns.open && open && R && R.rows) later(); });
  const dark = matchMedia('(prefers-color-scheme:dark)'), calm = matchMedia('(prefers-reduced-motion:reduce)'), paint = () => (dark.matches ? { on: '#73c5f2', say: '#ff9b8c', rest: '#bdc9d0', track: '#252c32', grid: 'rgba(238,244,248,.24)', none: '#715b32', ink: '#f3f6f8', mut: '#c3ccd1', band: 'rgba(255,255,255,.22)', alt: '#263f4d', bg: '#171a1d' } : { on: '#006ba2', say: '#c8140c', rest: '#758d99', track: '#eef2f4', grid: 'rgba(27,27,27,.18)', none: '#f0e2c4', ink: '#1b1b1b', mut: '#5a5a5a', band: 'rgba(18,18,18,.14)', alt: '#d3e6f0', bg: '#fff' });
  const byName = (n) => R.cols.find((c) => c.name === n), most = () => Math.max(3, Math.min(12, Math.floor((host.clientWidth + GAP) / 72))), usual = () => Math.max(3, Math.min(8, Math.floor((host.clientWidth + GAP) / 88)));
  const isSort = (c) => S && S.col === c.name, plain = (c) => !drawable(c) || (isSort(c) && R.marks);   // the sorted text column shows its values, not a bar
  const canShow = (c) => drawable(c) || (isSort(c) && !!R.marks);

  function choose() {   // which columns stand in the picture: the sorted one, the one the words are about, and those that move the most with the order; a column that stays keeps its place among the others
    const have = shown.filter((n) => { const c = byName(n); return c && canShow(c); }), s = S && byName(S.col) && canShow(byName(S.col)) ? S.col : null, best = R.cols.filter((c) => canShow(c) && !isSort(c)).sort(rank).map((c) => c.name), k = picked ? Math.max(1, have.length) : usual();
    const want = [...new Set([s, words.focus, ...(picked ? have : []), ...best].filter(Boolean))].slice(0, Math.max(k, (s ? 1 : 0) + (words.focus ? 1 : 0))), stay = have.filter((n) => want.includes(n)), fresh = want.filter((n) => !stay.includes(n));
    shown = s && fresh.includes(s) ? [s, ...stay, ...fresh.filter((n) => n !== s)] : [...stay, ...fresh];
  }
  function plan() {
    const n = Math.min(SHOW, R.bins); bars = []; for (let i = 0; i < n; i++) bars.push([Math.round(i * R.bins / n), Math.round((i + 1) * R.bins / n)]);
    for (const c of R.cols) if (drawable(c)) scale(c, bars);
    end = R.bins; const s = S && byName(S.col); if (s) while (end > 0 && (R.marks ? R.marks[end - 1] === '' : s.cnt[end - 1] < 0.5 * (R.cut[end] - R.cut[end - 1]))) end--;
  }
  function lengths(c) { const o = new Float64Array(bars.length); for (let i = 0; i < bars.length; i++) { const v = mean(c, bars[i][0], bars[i][1]); o[i] = v === v ? (v - c.from) / (c.to - c.from) : NaN; } return o; }
  function heads() {
    cols.style.gridTemplateColumns = 'repeat(' + shown.length + ',minmax(0,1fr))';
    cols.replaceChildren(...shown.map((n) => { const c = byName(n), on = isSort(c), d = el('div', on ? 'on' : n === words.focus ? 'say' : ''), b = el('button', '', nice(n) + (on ? (S.dir === 'desc' ? DOWN : UP) : '')); b.title = 'Sort by ' + n; b.dataset.pc = n;
      b.addEventListener('click', () => { cur = null; app.sort(n, on ? (S.dir === 'desc' ? 'asc' : 'desc') : c.type === 'string' ? 'asc' : 'desc'); }); d.append(b, el('span', '', on && R.marks ? 'its values' : what(c)), el('b')); return d; }));
    reads();
  }
  const band = () => { const h = Math.max(1, Math.round(R.bins / 20)), a = Math.max(0, Math.min(R.bins - h, Math.round(cur * R.bins - h / 2))); return [a, a + h]; };
  function reads(fetchExample = true) {
    if (cur === null) note.style.minHeight = cols.style.minHeight = ''; else if (!note.style.minHeight) { note.style.minHeight = note.offsetHeight + 'px'; cols.style.minHeight = cols.offsetHeight + 'px'; }   // the picture must not move under the finger when the words get shorter
    [...cols.children].forEach((d, i) => { const c = byName(shown[i]), b = d.lastChild; b.className = cur === null ? '' : 'now';
      if (isSort(c) && R.marks) { b.textContent = cur === null ? '' : R.marks[Math.floor((band()[0] + band()[1]) / 2)] || '(empty)'; return; }
      b.textContent = cur !== null ? said(c, mean(c, ...band())) : c.kind !== 'num' ? '0 to ' + pct(c.to) : c.type === 'date' ? said(c, c.from) + ' to ' + said(c, c.to) : pictureNumber(c.from, c) + ' to ' + pictureNumber(c.to, c); });
    const each = Math.max(1, Math.round(R.rows / bars.length)), per = each === 1 ? 'one row' : (R.rows % bars.length ? 'about ' : '') + each.toLocaleString('en-US') + ' rows';
    const some = R.rows < R.total ? R.rows.toLocaleString('en-US') + ' of ' + R.total.toLocaleString('en-US') + ' rows' : 'All ' + R.rows.toLocaleString('en-US') + ' rows';
    if (cur === null) { note.textContent = some + ' of ' + app.state().name + (S ? ', sorted by ' + nice(S.col) : ', in file order') + '. Top to bottom follows the current row order. Each horizontal band summarizes ' + (each === 1 ? 'one row' : per) + '. Drag down to inspect a group, or select a column heading to sort.'; sample.hidden = true; clearTimeout(sampleTimer); sampleSeq++; }
    else { const [a, b] = band(); note.textContent = 'Selected rows ' + (R.cut[a] + 1).toLocaleString('en-US') + '–' + R.cut[b].toLocaleString('en-US') + ' of ' + R.total.toLocaleString('en-US') + '. Release to see an actual row from this group.'; sample.open = true; if (fetchExample) scheduleSample(); else { sample.hidden = false; clearTimeout(sampleTimer); sampleSeq++; sampleTitle.textContent = 'Release or use the arrow keys to inspect an example row'; sampleValues.replaceChildren(); } }
    go.disabled = cur === null;
  }
  function scheduleSample() {
    const my = ++sampleSeq, [a] = band(), row = R.cut[a]; clearTimeout(sampleTimer); sample.hidden = false; sample.open = true;
    sampleTitle.textContent = 'Loading an example from displayed row ' + (row + 1).toLocaleString('en-US') + '…'; sampleValues.replaceChildren();
    sampleTimer = setTimeout(async () => {
      try {
        const r = await app.call({ type: 'page', start: row, count: 1 });
        if (my !== sampleSeq || !open || cur === null) return;
        if (!r || !Array.isArray(r.rows) || !r.rows[0]) throw new Error(r && r.message || 'This row is unavailable.');
        const table = document.createElement('table'), body = document.createElement('tbody'), header = document.createElement('thead'), hr = document.createElement('tr');
        hr.append(el('th', '', 'Column'), el('th', '', 'Example value')); header.append(hr);
        const all = app.state().cols || [], visible = all.slice(0, 40);
        visible.forEach((c, i) => { const tr = document.createElement('tr'), th = el('th', '', c.name), td = document.createElement('td'), v = r.rows[0][i]; td.textContent = v == null || v === '' ? '(empty)' : String(v); td.title = v == null ? '' : String(v); tr.append(th, td); body.append(tr); });
        if (all.length > visible.length) { const tr = document.createElement('tr'), th = el('th', '', 'More columns'), td = el('td', '', (all.length - visible.length).toLocaleString('en-US') + ' not shown'); tr.append(th, td); body.append(tr); }
        table.append(header, body); sampleValues.replaceChildren(table); sampleTitle.textContent = 'Example values from displayed row ' + (row + 1).toLocaleString('en-US');
      } catch (e) { if (my === sampleSeq) { sampleTitle.textContent = 'Could not read an example row'; sampleValues.textContent = e.message || 'The row is unavailable.'; } }
    }, 140);
  }
  function draw() {
    raf = 0; if (!R || !R.rows || !cv.clientWidth) return; const dpr = Math.min(3, devicePixelRatio || 1), w = cv.clientWidth, h = Math.round(Math.max(260, Math.min(460, innerHeight * 0.55)));
    if (W !== w || H !== h || cv.width !== Math.round(w * dpr)) { W = w; H = h; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
    const g = cv.getContext('2d'), P = paint(), k = shown.length, cw = Math.max(1, (w - AXIS - GAP * (k - 1)) / k); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = P.bg; g.fillRect(0, 0, w, h);
    const yOf = (j) => R.cut[j] / R.rows * h, font = getComputedStyle(host).fontFamily;
    shown.forEach((n, i) => {
      const c = byName(n), x = AXIS + i * (cw + GAP), on = isSort(c); g.fillStyle = P.track; g.fillRect(x, 0, cw, h);
      if (on && end < R.bins) { g.fillStyle = P.none; g.fillRect(x, yOf(end), cw, h - yOf(end)); }
      if (on && R.marks) return values(g, P, x, cw, h, yOf, font);
      const now = c.len, was = old && old[n]; g.fillStyle = on ? P.on : n === words.focus ? P.say : P.rest; const zero = c.dots ? 0 : (0 - c.from) / (c.to - c.from);
      for (let b = 0; b < bars.length; b++) {
        const y0 = yOf(bars[b][0]), y1 = yOf(bars[b][1]), t = Math.max(1, y1 - y0 - (y1 - y0 > 3 ? 1 : 0)); let v = now[b];
        if (v !== v) { const f = g.fillStyle; g.fillStyle = P.none; g.fillRect(x, y0, cw, t); g.fillStyle = f; continue; }   // no row in this bar has a value here
        if (was && was.length === bars.length && mix < 1) { const u = was[b]; v = (u === u ? u : zero) * (1 - mix) + v * mix; }
        if (c.dots) { const r = Math.min(4, Math.max(1.5, t / 2)); g.beginPath(); g.arc(x + r + v * (cw - 2 * r), y0 + t / 2, r, 0, 7); g.fill(); } else { const a = Math.min(zero, v) * cw, l = Math.abs(v - zero) * cw; g.fillRect(x + a, y0, l, t); }
      }
      if (on && end < R.bins && yOf(R.bins) - yOf(end) > 18) { g.fillStyle = P.ink; g.font = '13px ' + font; g.textBaseline = 'top'; g.fillText('no value', x + 4, yOf(end) + 3, cw - 6); }
    });
    g.strokeStyle = P.grid; g.fillStyle = P.mut; g.lineWidth = 1; g.font = '12px ' + getComputedStyle(host).fontFamily; g.textAlign = 'left';
    for (let q = 0; q <= 4; q++) { const y = Math.min(h - 1, Math.max(1, Math.round(h * q / 4))) + .5; g.beginPath(); g.moveTo(AXIS, y); g.lineTo(w, y); g.stroke(); g.textBaseline = q === 0 ? 'top' : q === 4 ? 'bottom' : 'middle'; g.fillText(q === 0 ? 'first' : q === 4 ? 'last' : q * 25 + '%', 2, y); }
    if (cur !== null) { const [a, b] = band(), y = yOf(a), h = Math.max(6, yOf(b) - y); g.fillStyle = P.band; g.fillRect(AXIS, y, w - AXIS, h); g.strokeStyle = P.on; g.lineWidth = 2; g.strokeRect(AXIS + 1, y, w - AXIS - 2, h); }
  }
  function values(g, P, x, cw, h, yOf, font) {   // the sorted text column: a block for each value that is tall enough, else a value every so often
    const m = R.marks; g.font = '13px ' + font; g.textBaseline = 'middle'; let a = 0, side = 0, last = -99;
    while (a < R.bins) { let b = a + 1; while (b < R.bins && m[b] === m[a]) b++; const y0 = yOf(a), y1 = yOf(b), tall = y1 - y0; if (b - a > 1 && m[a] !== '') { g.fillStyle = side ? P.alt : P.track; g.fillRect(x, y0, cw, tall); g.fillStyle = P.on; g.fillRect(x, y0, 3, tall - (tall > 3 ? 1 : 0)); } side ^= 1;
      const y = tall > 17 ? y0 + 10 : (y0 + y1) / 2; if (y - last > 17 && y > 7 && y < h - 6) { last = y; g.fillStyle = P.ink; let t = m[a] || '(empty)'; if (g.measureText(t).width > cw - 10) { while (t.length > 1 && g.measureText(t + '\u2026').width > cw - 10) t = t.slice(0, -1); t += '\u2026'; } g.fillText(t, x + 7, y); } a = b; }
  }
  const later = () => { if (patterns.open && !raf) raf = requestAnimationFrame(draw); };
  function glide() { const t0 = performance.now(), step = (t) => { const q = Math.min(1, Math.max(0, (t - t0) / 450)); mix = q < 0.5 ? 4 * q * q * q : 1 - (-2 * q + 2) ** 3 / 2; draw(); if (q < 1 && open && patterns.open) raf = requestAnimationFrame(step); else { old = null; mix = 1; } }; if (raf) cancelAnimationFrame(raf); raf = requestAnimationFrame(step); }
  function list() {
    chips.replaceChildren(...R.cols.filter(canShow).map((c) => { const b = el('button', '', nice(c.name)), on = shown.includes(c.name); b.setAttribute('aria-pressed', on); b.addEventListener('click', () => { picked = true; if (shown.includes(c.name)) { if (shown.length > 1) shown = shown.filter((n) => n !== c.name); } else { shown = [...shown, c.name]; if (shown.length > most()) { const i = shown.findIndex((n) => n !== c.name && !(S && n === S.col)); shown.splice(i, 1); } } layout(); list(); }); return b; }));
    const out = (k) => R.cols.filter((c) => c.kind === k && !canShow(c)).map((c) => nice(c.name)), v = out('varied'), e = out('empty'), s = out('skipped');
    left.textContent = [v.length && 'Left out, nearly every value is different: ' + v.join(', ') + '.', e.length && 'Empty in these rows: ' + e.join(', ') + '.', s.length && 'Left out to save memory in a table this tall: ' + s.join(', ') + '.', R.left > 0 && 'The table has ' + R.left + ' more columns; the picture reads the first ' + R.cols.length + (S ? ', the sorted one included' : '') + '.'].filter(Boolean).join(' ');
  }
  function updateLegend() {
    const cols = shown.map(byName).filter(Boolean), hasSort = cols.some(isSort), hasFocus = !!words.focus && cols.some((c) => c.name === words.focus), hasOther = cols.some((c) => !isSort(c) && c.name !== words.focus), hasEmpty = cols.some((c) => c.empty > 0);
    sortedItem.hidden = !hasSort; focusItem.hidden = !hasFocus; otherItem.hidden = !hasOther; emptyItem.hidden = !hasEmpty; legend.hidden = !(hasSort || hasFocus || hasOther || hasEmpty);
  }
  function drawProfile() {
    const total = R.rows, ncols = R.cols.length, shownRows = total === R.total ? 'All ' + total.toLocaleString('en-US') + ' rows' : total.toLocaleString('en-US') + ' of ' + R.total.toLocaleString('en-US') + ' rows after filters';
    profileBody.replaceChildren();
    const summary = el('p', 'pcprofile-summary', shownRows + ' · ' + (ncols + R.left).toLocaleString('en-US') + ' columns');
    const key = el('p', 'pcprofile-key'); key.append(el('span', 'pc-key-filled', 'Filled'), el('span', 'pc-key-empty', 'Empty'));
    const table = el('table', 'pcprofile-table'), thead = el('thead'), header = el('tr'), body = el('tbody');
    for (const text of ['Column', 'Type', 'Filled / empty', 'Range or common values']) { const th = el('th', '', text); th.scope = 'col'; header.append(th); }
    thead.append(header); table.append(thead, body);
    for (const c of R.cols) {
      const row = el('tr'), name = el('th', 'pcprofile-field', c.name), type = el('td', 'pcprofile-type', c.type), qualityCell = el('td', 'pcprofile-quality-cell'), valuesCell = el('td', 'pcprofile-values-cell');
      name.scope = 'row'; name.title = c.name;
      const empty = Math.max(0, Math.min(total, Number(c.empty) || 0)), filled = Math.max(0, total - empty), share = total ? filled / total : 0;
      const quality = el('p', 'pcprofile-quality', filled.toLocaleString('en-US') + ' (' + pct(share) + ') filled · ' + empty.toLocaleString('en-US') + ' (' + pct(total ? empty / total : 0) + ') empty');
      const meter = el('div', 'pcprofile-meter'), fill = el('i'), miss = el('b');
      fill.style.width = (share * 100) + '%'; miss.style.width = ((1 - share) * 100) + '%'; meter.append(fill, miss); meter.setAttribute('role', 'meter'); meter.setAttribute('aria-valuemin', '0'); meter.setAttribute('aria-valuemax', '100'); meter.setAttribute('aria-valuenow', String(Math.round(share * 100))); meter.setAttribute('aria-label', c.name + ': ' + Math.round(share * 100) + '% filled');
      meter.setAttribute('aria-valuetext', filled.toLocaleString('en-US') + ' filled, ' + empty.toLocaleString('en-US') + ' empty');
      qualityCell.append(quality, meter);
      const identifier = label(c);
      if (identifier) valuesCell.append(el('p', 'pcprofile-distinct', 'Identifier-like values; numeric averages are not useful here.'));
      else if (c.stats) {
        const stats = el('p', 'pcprofile-stats');
        if (c.stats.min !== undefined && c.stats.max !== undefined) { const span = c.stats.max - c.stats.min, average = c.stats.mean === undefined ? '' : ' · average ' + (c.type === 'date' ? when(c.stats.mean, span) : pictureNumber(c.stats.mean, c)); stats.textContent = (c.type === 'date' ? 'Date span: ' + when(c.stats.min, span) + ' – ' + when(c.stats.max, span) : 'Range: ' + pictureNumber(c.stats.min, c) + ' to ' + pictureNumber(c.stats.max, c)) + average; }
        else if (c.stats.mean !== undefined) stats.textContent = 'Average: ' + pictureNumber(c.stats.mean, c);
        valuesCell.append(stats);
      }
      const distinct = c.unique === undefined ? null : c.unique.toLocaleString('en-US') + ' distinct nonempty values';
      const common = c.top && c.top.length && c.top[0].count >= Math.max(2, filled * 0.03) && (c.unique === undefined || c.unique < filled * 0.5 + 2);
      if (distinct) valuesCell.append(el('p', 'pcprofile-distinct', distinct + (common ? '' : '; no common value stands out')));
      if (common) {
        const list = el('ul', 'pcprofile-top'), max = c.top[0].count || 1;
        for (const item of c.top.slice(0, 4)) {
          const row = el('li', 'pcprofile-value'), label = el('span', 'pcprofile-label', item.value || '(empty)'), count = el('b', '', item.count.toLocaleString('en-US') + ' · ' + pct(item.count / Math.max(1, filled))), bar = el('i');
          bar.style.width = Math.max(2, item.count / max * 100) + '%'; label.title = item.value; const track = el('span', 'pcprofile-track'); track.append(bar); row.append(label, count, track); list.append(row);
        }
        valuesCell.append(el('p', 'pcprofile-lead', 'Most common values'), list);
      } else if (c.kind === 'varied' && !distinct) valuesCell.append(el('p', 'pcprofile-distinct', 'Many distinct values; no common value stands out.'));
      row.append(name, type, qualityCell, valuesCell); body.append(row);
    }
    const scroll = el('div', 'pcprofile-scroll'); scroll.append(table); profileBody.append(summary, key, scroll);
    if (R.left) profileBody.append(el('p', 'pcprofile-note', 'Showing ' + ncols.toLocaleString('en-US') + ' columns here. The remaining ' + R.left.toLocaleString('en-US') + ' columns were skipped to keep this overview responsive.'));
  }

  async function drawExamples() {
    const mine = ++exampleSeq, data = R, state = app.state(), all = state.cols || [], visible = all.slice(0, 12), total = data.rows;
    if (!total) { examples.hidden = true; return; }
    examples.hidden = false; examples.setAttribute('aria-busy', 'true'); exampleStatus.textContent = 'Reading three row examples…'; exampleTable.replaceChildren();
    const last = total - 1, positions = [...new Set([0, Math.floor(last / 2), last])], labels = positions.map((row, i) => i === 0 ? 'First row' : i === positions.length - 1 ? 'Last row' : 'Middle row');
    try {
      const pages = await Promise.all(positions.map((start) => app.call({ type: 'page', start, count: 1 })));
      if (mine !== exampleSeq || !open || R !== data) return;
      const failed = pages.find((page) => !page || page.type === 'error' || !Array.isArray(page.rows) || !page.rows[0]);
      if (failed) throw new Error(failed && failed.message || 'The example rows are unavailable.');
      const header = el('thead'), headerRow = el('tr'), rowHead = el('th', '', 'Position in view'); rowHead.scope = 'col'; headerRow.append(rowHead);
      for (const column of visible) { const th = el('th', '', column.name); th.scope = 'col'; th.title = column.name; headerRow.append(th); }
      header.append(headerRow);
      const body = el('tbody');
      pages.forEach((page, i) => {
        const row = el('tr'), position = el('th', '', labels[i]); position.scope = 'row'; row.append(position);
        visible.forEach((column, j) => { const cell = el('td'), value = page.rows[0][j], shown = value == null || value === '' ? '(empty)' : String(value); cell.textContent = shown; cell.title = shown; row.append(cell); });
        body.append(row);
      });
      exampleTable.replaceChildren(header, body);
      exampleStatus.textContent = 'Showing ' + positions.length + ' positions across ' + total.toLocaleString('en-US') + ' current rows' + (visible.length < all.length ? ' · first ' + visible.length + ' of ' + all.length + ' columns' : ' · ' + visible.length + ' columns') + '.';
    } catch (error) {
      if (mine === exampleSeq && R === data) exampleStatus.textContent = 'Could not load row examples: ' + (error.message || error);
    } finally {
      if (mine === exampleSeq) examples.removeAttribute('aria-busy');
    }
  }
  function layout() { for (const n of shown) { const c = byName(n); if (drawable(c)) c.len = lengths(c); } updateLegend(); heads(); later(); }
  function show(r, sort) {
    const before = R && open && !calm.matches ? Object.create(null) : null; if (before) for (const n of shown) { const c = byName(n); if (c && c.len) before[n] = c.len; }
    R = r; S = sort; cur = null; sample.hidden = true; clearTimeout(sampleTimer); sampleSeq++; examples.hidden = profile.hidden = !r.rows; for (const e of [legend, cols, cv, sample, acts, more]) e.hidden = !r.rows;
    if (!r.rows) { exampleSeq++; exampleStatus.textContent = ''; exampleTable.replaceChildren(); profileBody.replaceChildren(); insight.textContent = 'No rows to draw'; note.textContent = 'Clear or change a row search to bring the picture back.'; return; }
    plan(); words = pictureWords(R, S, end); choose(); insight.textContent = words.text; if (examples.open) drawExamples(); if (profile.open) drawProfile(); layout(); list(); old = patterns.open ? before : null; if (before && patterns.open) glide();
  }
  async function load() {
    const my = ++req, st = app.state(), sort = st.sort ? { col: st.sort.col, dir: st.sort.dir } : null; if (!R) { insight.textContent = 'Summarizing the current rows…'; note.textContent = 'The picture uses up to 40 row groups and a small set of columns.'; sample.hidden = true; for (const e of [legend, cols, cv, sample, acts, more]) e.hidden = true; }
    host.setAttribute('aria-busy', 'true'); const r = await app.call({ type: 'picture', sort }); if (my !== req || !open) return;
    if (r.stale) { clearTimeout(timer); timer = setTimeout(() => { if (open && my === req) load(); }, 150); return; }
    host.removeAttribute('aria-busy'); if (r.type === 'error') { R = null; exampleSeq++; examples.hidden = profile.hidden = true; exampleStatus.textContent = ''; exampleTable.replaceChildren(); sample.hidden = true; profileBody.replaceChildren(); for (const e of [legend, cols, cv, sample, acts, more]) e.hidden = true; insight.textContent = 'The picture could not be drawn'; note.textContent = r.message; return; }
    show(r, sort);
  }
  const point = (e, fetchExample = true) => { const b = cv.getBoundingClientRect(); cur = Math.max(0, Math.min(1, (e.clientY - b.top) / b.height)); reads(fetchExample); later(); }; let held = false;
  cv.addEventListener('pointerdown', (e) => { if (!R) return; held = true; try { cv.setPointerCapture(e.pointerId); } catch {} point(e, false); }); cv.addEventListener('pointermove', (e) => { if (R && (held || e.pointerType === 'mouse')) point(e, false); });
  for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, () => { held = false; if (cur !== null) scheduleSample(); });
  cv.addEventListener('keydown', (e) => { const d = { ArrowDown: 0.05, ArrowUp: -0.05 }[e.key]; if (d && R) { e.preventDefault(); cur = cur === null ? 0.025 : Math.max(0.025, Math.min(0.975, cur + d)); reads(); later(); } });
  go.addEventListener('click', () => { if (cur !== null) app.goTo(R.cut[band()[0]]); });
  dark.addEventListener('change', later); let seenW = 0; new ResizeObserver(() => { if (!open || !R || !R.rows || host.clientWidth === seenW) return; seenW = host.clientWidth; later(); }).observe(host);
  const me = {
    get open() { return open; }, get data() { return R; }, get shown() { return shown; }, get text() { return head.textContent; },
    show() { open = true; host.hidden = false; seenW = host.clientWidth; return load(); },
    refresh() { if (open) return load(); },   // after a sort or a filter: the same columns, the rows now shown
    close() { open = false; req++; sampleSeq++; exampleSeq++; clearTimeout(sampleTimer); sample.hidden = true; host.hidden = true; R = null; shown = []; picked = false; old = null; cur = null; if (app.closed) app.closed(); },
  };
  shut.addEventListener('click', () => me.close()); return me;
}
