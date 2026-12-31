// A damaged Parquet footer length must not make the heading check read the whole file.
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../app/worker.js', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('async function tellRenamed('), src.indexOf('async function importFile('));
const tellRenamed = new Function('loadCore', 'pqInit', 'arrowPlans', 'PQ', 'send', 'core', fn + '; return tellRenamed;')(async () => {}, () => {}, new Map(), { readFooter: () => ({ cols: [] }) }, () => {}, {});
async function reads(size, footer) {   // a pretend file: only its size and last 8 bytes matter
  const asked = [];
  await tellRenamed({ parquet: true, file: { size, slice(a) { const n = Math.min(size, -a); asked.push(n); const u = new Uint8Array(n); new DataView(u.buffer).setUint32(n - 8, footer, true); return { arrayBuffer: async () => u.buffer }; } } });
  return asked;
}
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + ' ' + JSON.stringify(got)); };
check('a footer longer than the file is not read', await reads(3000000, 4000000000), [1048576]);
check('a real large footer is still read', await reads(3000000, 2000000), [1048576, 2000008]);
check('a small footer needs one read', await reads(3000000, 500), [1048576]);
if (bad) process.exit(1);
