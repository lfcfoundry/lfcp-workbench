// LFCP format 4: writes the background safety copy of a table, so the table's own helpers never wait for storage. Copyright (c) 2026 LFC Foundry. MIT License.
// One pair of files per helper, the same layout as f4-safe-helper.js writes (its jrec is used here).
let S = {}; importScripts('f4-safe-helper.js');
const F = [];
async function one(m) {
  if (m.t === 'open') { const d = await navigator.storage.getDirectory(), f = async (h, x) => (await d.getFileHandle('f4-imp-' + m.key + '-' + h + x, { create: true })).createSyncAccessHandle();
    for (let h = 0; h < m.H; h++) { JS = F[h] = { P: await f(h, '.pages'), X: null, xa: 0, seq: 0, lost: null, at: 0, start: 0, q: [], cap: m.cap }; JS.X = await f(h, '.index'); JS.X.truncate(0); JS.X.flush(); JS.P.truncate(0); jrec(1, m.meta); } }
  else if (m.t === 'put') { JS = F[m.h]; if (!JS.lost) try { if (JS.cap && JS.at + m.u.length > JS.cap) throw new Error('test cap'); if (JS.P.write(m.u, { at: JS.at }) !== m.u.length) throw new Error('short write'); JS.at += m.u.length;
      if (m.rec) { const [j, b] = m.rec; j.off = JS.start; j.offW = JS.start + j.L; j.end = JS.start = JS.at; JS.q.push([j, b]); } } catch (e) { JS.lost = 'STORAGE_FULL ' + (e && e.name || e); } }
  else if (m.t === 'end') {   // pages first, then the notes, then "finished"
    for (const f of F) { JS = f; if (!JS.lost) try { JS.P.flush(); } catch (e) { JS.lost = String(e); } } if (!F.some(f => f.lost)) { for (const f of F) { JS = f; JS.q.forEach(([j, b], i) => jrec(4, j, b, i < JS.q.length - 1)); } if (!F.some(f => f.lost)) { JS = F[0]; jrec(3, m.j); } } }
  const lost = F.map(f => f.lost).find(Boolean) || null, bytes = F.reduce((a, f) => a + f.at, 0); if (m.t === 'end' || m.t === 'close') for (const f of F) for (const k of ['P', 'X']) try { f[k].close(); } catch (_) {}
  return { n: m.n, lost, bytes };
}
let turn = Promise.resolve(); onmessage = e => { const m = e.data; turn = turn.then(() => one(m)).then(r => postMessage(r), x => postMessage({ n: m.n, lost: String(x && x.name || x) })); };
