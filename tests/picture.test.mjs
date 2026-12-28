// The whole-table picture's counting (src/picture/squeeze.mjs) against a plain row-by-row count on 1,500 made-up tables: ties, empty cells, filters, text and numbers.
import assert from 'node:assert/strict';
import { planSlices, squeezeColumn, squeezeCounts } from '../src/picture/squeeze.mjs';
import { pictureWords } from '../src/picture/panel.mjs';
let seed = 4242; const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296, int = (k) => Math.floor(rnd() * k), near = (a, b) => Math.abs(a - b) < 1e-6;
for (let t = 0; t < 1500; t++) {
  const n = 1 + int(900), N = n + int(50), kinds = 1 + int(30), s = new Float64Array(N).map(() => (rnd() < 0.1 ? NaN : int(kinds))), v = new Float64Array(N).map(() => (rnd() < 0.1 ? NaN : rnd() * 9 - 3)), text = Array.from({ length: N }, () => ['', 'a', 'b', 'c'][int(4)]);
  const o = Uint32Array.from({ length: N }, (_, i) => i).slice(0, n).sort((a, b) => { const x = s[a], y = s[b]; return x !== x ? (y !== y ? a - b : 1) : y !== y ? -1 : x - y || a - b; }), p = planSlices(n, o, { num: s });
  let at = 0; for (const [a, b] of p.parts) { assert.equal(a, at); assert.ok(b > a); at = b; } assert.equal(at, n);
  const c = squeezeColumn({ num: v }, p), x = squeezeColumn({ text }, p), scaled = squeezeColumn({ num: v.map((y) => y * 100), scale: 100 }, p);
  const vals = Array.from({ length: n }, (_, i) => v[o[i]]).filter((y) => y === y), cats = new Map(); for (let i = 0; i < n; i++) if (text[o[i]]) cats.set(text[o[i]], (cats.get(text[o[i]]) || 0) + 1);
  if (vals.length) { assert.equal(c.stats.min, Math.min(...vals)); assert.equal(c.stats.max, Math.max(...vals)); assert.ok(near(c.stats.mean, vals.reduce((a, b) => a + b, 0) / vals.length)); assert.equal(scaled.stats.min, c.stats.min); assert.equal(scaled.stats.max, c.stats.max); }
  else assert.equal(c.kind, 'empty');
  assert.equal(x.unique || 0, cats.size);
  assert.deepEqual((x.top || []).map((y) => [y.value, y.count]), [...cats].sort((a, b) => b[1] - a[1]).slice(0, 5));
  const g = new Map(); for (let i = 0; i < n; i++) { const k = String(s[o[i]]), e = g.get(k) || [0, 0, 0, 0, 0], y = v[o[i]], w = text[o[i]]; e[2]++; if (y === y) { e[0] += y; e[1]++; } if (w === x.value) e[3]++; if (w) e[4]++; g.set(k, e); }
  for (let j = 0; j < p.m; j++) {
    const w = [0, 0, 0, 0]; for (let i = p.cut[j]; i < p.cut[j + 1]; i++) { const r = o[i], part = p.parts.find((q) => q[0] <= i && q[1] > i);
      if (part[2] < 0) { const e = g.get(String(s[r])); w[0] += e[0] / e[2]; w[1] += e[1] / e[2]; w[2] += e[3] / e[2]; w[3] += e[4] / e[2]; } else { if (v[r] === v[r]) { w[0] += v[r]; w[1]++; } if (text[r] === x.value) w[2]++; if (text[r]) w[3]++; } }
    if (c.sum) assert.ok(near(w[0], c.sum[j]) && near(w[1], c.cnt[j])); if (scaled.sum) assert.ok(near(w[0], scaled.sum[j])); if (x.kind === 'share') assert.ok(near(w[2], x.sum[j]) && near(w[3], x.cnt[j]));
  }
}
{
  const p = planSlices(5, null, null), h = new Float64Array([0, 3, 2]), dict = ['', 'north', 'south'];
  const result = await squeezeCounts(h, dict, new Float64Array(p.parts.length), p, async () => new Float64Array());
  assert.equal(result.unique, 2); assert.deepEqual(result.top, [{ value: 'north', count: 3 }, { value: 'south', count: 2 }]);
}
{ // the sentence: a column that rises with the sort is named with its two ends; one that has nothing to do with it is not
  const n = 4000, a = new Float64Array(n).map((_, i) => i), b = a.map((x) => x / 100 + rnd() * 40), z = a.map(() => rnd()), p = planSlices(n, null, { num: a }), col = (name, v) => Object.assign({ name, type: 'number' }, squeezeColumn({ num: v }, p)), R = { rows: n, bins: p.m, cols: [col('a', a), col('b', b), col('z', z)], marks: null };
  assert.match(pictureWords(R, { col: 'a', dir: 'asc' }, p.m).text, /^From the lowest a to the highest, average b goes from 2\d(\.\d)? to 5\d(\.\d)?$/);
  assert.equal(pictureWords(Object.assign({}, R, { cols: [R.cols[0], R.cols[2]] }), { col: 'a', dir: 'asc' }, p.m).focus, null);
}
console.log('PASS  whole-table picture counts');
