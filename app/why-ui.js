// Copyright (c) 2026 LFC Foundry. MIT License.
/* The panel that shows what sets the filtered rows apart. Read by app.js on the first tap of the button; draws the worker's answer (rb/why.js). Says what goes together, never why. */
'use strict';
self.WhyPanel = (function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]), num = (n) => Math.round(n).toLocaleString();
  const nice = (c) => esc(String(c).replace(/_/g, ' ').trim());
  /* a value in words; a long list of values is cut to the first one or two */
  function val(p) { const w = (x) => (x === '(empty)' ? 'empty' : x === '(filled in)' ? 'filled in' : x.length > 34 ? x.slice(0, 32) + '...' : x); if (!p.of) return esc(w(p.val)); const v = p.of.map((x) => w(x.val)), k = v.length <= 3 && v.join('').length < 40 ? v.length : v.slice(0, 2).join('').length < 30 ? 2 : 1, more = v.length - k; return esc(more ? v.slice(0, k).join(', ') + ' or ' + more + ' other' + (more > 1 ? 's' : '') : v.length > 1 ? v.slice(0, -1).join(', ') + ' or ' + v[v.length - 1] : v[0]); }
  /* The rules for this panel, from the owner: the point must be clear in under 7 seconds, and never without its setting. So: first what was picked and what it is compared with, then one thought at a time in words, then two numbers. */
  const OPS = { '=': 'is ', '!=': 'is not ', '>': 'is over ', '<': 'is under ', '>=': 'is at least ', '<=': 'is at most ' };
  function called(ctx, r) {
    const F = (ctx && ctx.filters) || {}, ks = Object.keys(F).filter((k) => F[k]), v = ks.length === 1 && ks[0] >= ' ' && typeof F[ks[0]] === 'string' ? F[ks[0]].trim() : '', m = /^([<>!]?=|[<>])\s*(.+)$/.exec(v), named = m && m[1] === '=' && m[2].length <= 24 && !/^[-+\d.,:/ ]+$/.test(m[2]);
    const what = m ? ' where <b>' + nice(ks[0]) + '</b> ' + OPS[m[1]] + '<b>' + esc(m[2]) + '</b>' : v && !/^[=!]/.test(v) ? ' where <b>' + nice(ks[0]) + '</b> contains <b>' + esc(v) + '</b>' : ks.length === 1 && ks[0] === '\u0001dots' ? ' you circled' : ' your filter keeps';
    return { tag: named ? esc(m[2]) + ' rows' : 'Your rows', intro: 'You picked the rows' + what + ': ' + num(r.group) + ' of ' + num(r.group + r.rest) + (ctx && ctx.file ? ' in ' + esc(ctx.file) : '') + '. This is how they differ from all the other rows.' };
  }
  function outOf(l) { const D = l.share >= 0.1 || l.rest * 100 >= 1 ? 100 : 1000, one = (x) => { const n = Math.round(x * D); return (x > 0 && n < 1 ? 'under 1' : n >= D && x < 1 ? D - 1 : n) + ''; }; return { a: one(l.share), b: one(l.rest), D: num(D) }; }
  /* a finding as { say, a, b, cap }: the sentence, the group's number, everyone else's, and what the numbers are */
  function tell(l, g) {
    if (l.lean && l.is.length === 1) { const e = l.lean, c = nice(l.is[0].col), num = e.kind === 'number'; return { say: g.tag + (num ? ' have a ' + (e.up ? 'higher' : 'lower') + ' <b>' + c + '</b>' : ' come ' + (e.up ? 'later' : 'earlier') + (e.kind === 'hour' ? ' in the day' : '') + ' (<b>' + c + '</b>)'), a: esc(e.here), b: esc(e.rest), cap: (num ? c : e.kind === 'hour' ? 'Time' : 'Date') + ' in a typical row' }; }
    const n = outOf(l), w = l.share >= 0.9 ? 'almost always ' : l.share >= 0.6 ? 'usually ' : 'more often ', p = l.is[0], in1 = 'In ' + (g.tag === 'Your rows' ? 'your rows' : g.tag) + ', ';
    return { say: in1 + (l.is.length === 1 ? '<b>' + nice(p.col) + '</b> is ' + w + '<b>' + val(p) + '</b>' : 'these two go together more often: ' + l.is.map((p) => '<b>' + nice(p.col) + '</b> is ' + val(p)).join(' and ')), a: n.a, b: n.b, cap: 'out of every ' + n.D + ' rows' };
  }
  const card = (t, g, i, n) => '<li class="wc"' + (i ? '' : ' data-on') + '><p class="wcs">' + t.say + '</p><div class="wcn"><div class="in"><span>' + g.tag + '</span><b>' + t.a + '</b></div><div><span>All other rows</span><b>' + t.b + '</b></div></div><p class="wcc">' + t.cap + '</p></li>';
  const small = (t) => '<li>' + t.say + '<span>' + t.a + ' against ' + t.b + ' ' + (/^out/.test(t.cap) ? t.cap : 'in a typical row') + '</span></li>';
  function draw(box, r, filterText, ctx) {
    const g = called(ctx, r); let h, n = 0;
    if (r.note === 'few') h = '<p class="wcs">There are too few rows to compare.</p><p class="wcc">It takes at least 8 in the group and 8 outside it.</p>';
    else if (r.note) h = '<p class="wcs">There is nothing to compare: the filter keeps ' + (r.note === 'all' ? 'every row' : 'no rows') + '.</p>';
    else if (!r.one.length && !r.two.length) h = '<p class="wcs">Nothing. These rows look like all the others.</p>';
    else {
      /* shown first: the strongest leans and gaps, one a column. Left for the list: values only this group has (order numbers, customer numbers) and what is nearly the filter itself */
      const pow = (l) => (l.lean ? l.lean.d : l.share - l.rest), seen = new Set(), top = [], rest = [];
      for (const l of r.one.slice().sort((a, b) => pow(b) - pow(a))) { const c = l.is[0].col + (l.is[0].part || ''); if (seen.has(c) && l.lean) continue; if (top.length < 3 && !seen.has(c) && !l.near && !l.only && pow(l) >= 0.1) top.push(l); else rest.push(l); seen.add(c); }
      if (!top.length) top.push(...rest.splice(0, 1)); rest.push(...r.two); if (!top.length) top.push(...rest.splice(0, 1)); n = top.length;
      h = '<p class="wci">' + g.intro + '</p><ol class="wcl">' + top.map((l, i) => card(tell(l, g), g, i, n)).join('') + '</ol>' + (n > 1 ? '<button class="wnx" type="button">Next difference</button>' : '') + (rest.length ? '<button class="wal" type="button">See ' + rest.length + ' more</button><ul class="wcm" hidden>' + rest.map((l) => small(tell(l, g))).join('') + '</ul>' : '')
        + '<p class="wcf">' + (r.every > 1 ? 'Worked out from 1 in ' + r.every + ' blocks of rows, because the table is very large. ' : '') + 'This shows what goes together, not why.</p>';
    }
    box.innerHTML = h; box.hidden = false;
    const nx = box.querySelector('.wnx'), al = box.querySelector('.wal'), li = [...box.querySelectorAll('.wc')]; let at = 0;
    if (nx) nx.addEventListener('click', () => { li[at].removeAttribute('data-on'); at = (at + 1) % n; li[at].setAttribute('data-on', ''); nx.textContent = at === n - 1 ? 'Back to the first' : 'Next difference'; });
    if (al) al.addEventListener('click', () => { box.querySelector('.wcm').hidden = false; al.remove(); });
  }
  return { draw };
})();
