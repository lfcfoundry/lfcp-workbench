// LFCP format 4 build: table steps on an edited table. Copyright (c) 2026 LFC Foundry. MIT License. Load after f4-steps.js.
// Why: edits sit beside the packed table, so a plain filter or group would still count the old values.
// How: rows an edit touched are left out of the packed steps; here they are worked out one by one with their new values and put back in.
// Use:  const s = new F4EditedSteps(new F4Steps(f4, T), E);  same calls and answers as F4Steps. E = the F4Edits table state: changed(col), changedRows(), version
(function (root) {
  'use strict';
  // people can type text into a number column: numbers first, then text, then empty
  const kind = v => NUL(v) ? 2 : typeof v === 'number' ? 0 : 1, less = (p, q) => { const a = kind(p), b = kind(q); return a !== b ? a < b : a < 2 && F4Steps.lt(p, q); };
  const NUL = v => v === null || v === undefined || v !== v;
  class EditedSteps {
    constructor(S, E) { this.S = S; this.E = E; this.v = -1; this.own = new Map(); this.D = []; this.view = null; }
    get names() { return this.S.T.names; }
    async addColumn(n, o) { const r = await this.S.addColumn(n, o); this.view = null; return r; }
    // the touched rows with their values now: this.D = [[row, values], ...] in table order
    async sync() {
      if (this.v === this.E.version) return; const ver = this.E.version, N = this.S.rows, NC = this.names.length, ch = this.names.map((_, c) => this.E.changed(c)), R = this.E.changedRows(), gone = new Set(R.removed), old = new Set(R.removed);
      for (const x of ch) for (const r of x.rows) if (r < N) old.add(r); const rows = Array.from(old).sort((a, b) => a - b);
      const need = rows.filter(r => !this.own.has(r)); for (let i = 0; i < need.length; i += 5000) { const ids = need.slice(i, i + 5000), g = await this.S.cells(ids); ids.forEach((r, k) => this.own.set(r, g[k])); }
      const M = new Map(); for (const r of rows) if (!gone.has(r)) M.set(r, this.own.get(r).slice()); for (const r of Array.from(R.added).sort((a, b) => a - b)) if (!gone.has(r)) M.set(r, new Array(NC).fill(null));
      ch.forEach((x, c) => x.rows.forEach((r, i) => { const o = M.get(r); if (o) o[c] = x.vals[i]; })); this.D = [...M]; await this.S.mask(rows); this.v = ver; this.view = null;
    }
    val(row, name) { const c = this.names.indexOf(name); if (c >= 0) return row[c]; const m = this.S.made[name]; if (!m) throw Error('STEP_NO_COLUMN ' + name); const v = this.val(row, m.from); return typeof v !== 'number' || v !== v ? null : Math.floor(v / m.div); }
    hit(where) { return this.D.filter(([, row]) => (where || []).every(w => { const v = this.val(row, w.col); if (NUL(v)) return false; return w.eq !== undefined ? v === w.eq : typeof v === typeof (w.lo === undefined ? w.hi : w.lo) && (w.lo === undefined || v >= w.lo) && (w.hi === undefined || v <= w.hi); })); }
    async filter(where, opt) {
      await this.sync(); const want = opt && opt.rows || 0, a = await this.S.filter(where, Object.assign({}, opt, { ids: true })), h = this.hit(where); if (!h.length) return a;
      const L = a.ids.map((r, i) => [r, a.rows[i]]).concat(h).sort((x, y) => x[0] - y[0]).slice(0, want); return { count: a.count + h.length, rows: L.map(x => x[1].slice()), ids: L.map(x => x[0]) };
    }
    async group(o) {
      await this.sync(); const h = this.hit(o.where); if (!h.length) return this.S.group(o); const full = Object.assign({}, o); delete full.top; const a = await this.S.group(full), at = new Map(a.keys.map((k, i) => [k, i])), K = a.keys, F = ['count', 'values', 'sum', 'min', 'max'], g = {}; for (const f of F) g[f] = Array.from(a[f]);
      for (const [, row] of h) { let k = this.val(row, o.by); k = NUL(k) ? null : o.div && typeof k === 'number' ? Math.floor(k / o.div) : k; let i = at.get(k); if (i === undefined) { i = K.length; K.push(k); at.set(k, i); g.count.push(0); g.values.push(0); g.sum.push(0); g.min.push(NaN); g.max.push(NaN); }
        g.count[i]++; const v = o.value === undefined ? null : this.val(row, o.value); if (typeof v !== 'number' || v !== v) continue; g.values[i]++; g.sum[i] += v; if (!(g.min[i] <= v)) g.min[i] = v; if (!(g.max[i] >= v)) g.max[i] = v; }
      g.avg = g.sum.map((s, i) => g.values[i] ? s / g.values[i] : NaN); let ix = K.map((_, i) => i).sort((x, y) => less(K[x], K[y]) ? -1 : 1);
      if (o.top) { const v = g[o.top.by], s = o.top.asc ? 1 : -1; ix = ix.filter(i => v[i] === v[i]); ix.sort((x, y) => (v[x] - v[y]) * s || (less(K[x], K[y]) ? -1 : 1)); ix = ix.slice(0, o.top.n); }
      const r = { rows: a.rows + h.length, groups: K.length, keys: ix.map(i => K[i]) }; for (const f of ['count', 'values', 'sum', 'avg', 'min', 'max']) r[f] = Float64Array.from(ix, i => g[f][i]); return r;
    }
    async sort(o) {
      await this.sync(); const key = JSON.stringify(o); if (this.view && this.view.key === key) return this.view.v; const b = await this.S.sort(o), s = o.desc ? -1 : 1, V = r => this.val(r, o.col);
      const cmp = (x, y) => { const p = V(x[1]), q = V(y[1]), a = kind(p), z = kind(q); return a !== z ? a - z : a === 2 || p === q ? x[0] - y[0] : F4Steps.lt(p, q) ? -s : s; }; const D = this.hit(o.where).sort(cmp);
      // how many untouched rows come before a touched one: halving on the packed order
      const before = async d => { let lo = 0, hi = b.count; while (lo < hi) { const m = Math.floor((lo + hi) / 2), g = await b.at(m, 1); if (cmp([g.ids[0], g.rows[0]], d) < 0) lo = m + 1; else hi = m; } return lo; };
      const v = { count: b.count + D.length, ready: () => b.ready(), at: async (rank, n) => { if (!D.length) return b.at(rank, n); n = Math.max(0, Math.min(n, v.count - rank)); let i = 0; if (rank) { let lo = 0, hi = D.length; while (lo < hi) { const m = (lo + hi) >> 1; if (m + await before(D[m]) < rank) lo = m + 1; else hi = m; } i = lo; }
        const g = await b.at(rank - i, n), A = g.ids.map((r, k) => [r, g.rows[k]]), out = []; let p = 0; while (out.length < n) { const x = A[p], y = D[i]; if (x && (!y || cmp(x, y) < 0)) { out.push(x); p++; } else { out.push([y[0], y[1].slice()]); i++; } } return { ids: out.map(x => x[0]), rows: out.map(x => x[1]) }; } };
      this.view = { key, v }; return v;
    }
  }
  root.F4EditedSteps = EditedSteps;
})(typeof self !== 'undefined' ? self : this);
