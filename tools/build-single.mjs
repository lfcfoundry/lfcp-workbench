#!/usr/bin/env node
// Builds ONE self-contained .html file of the Workbench page (no server, no install; open by double-click).
// Usage: node tools/build-single.mjs OUT.html [--test]
// The page's CSP names the exact hashes of its inline script and style, so no 'unsafe-inline' is needed.
// --test lets the page POST its plain-text result to a loopback server (used by tests/browser-run.py --file).
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join, resolve, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2]; const test = process.argv.includes('--test');
if (!out) { console.error('usage: node tools/build-single.mjs OUT.html [--test]'); process.exit(2); }
const rd = (p) => readFileSync(join(root, p), 'utf8');
// The ES modules under src/ are found by following the imports in app.js and worker.js, so a new module cannot be left out.
// Each one is wrapped in its own scope and hands its exports to one shared object, __M.
const IMPORT_CALL = /\bimport\(\s*'((?:\.\.\/src|\.\/)[^']*\.mjs)'\s*\)/g, IMPORT_LINE = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';.*$/gm;
const ONE_SIDE = { 'src/picture/panel.mjs': 'page', 'src/picture/squeeze.mjs': 'worker' };   // read by one side only: left out of the other, so the page starts with less code
const parts = [], seen = new Set(), names = new Set();
function addModule(file) {
  if (seen.has(file)) return; seen.add(file);
  let src = rd(file);
  src = src.replace(IMPORT_LINE, (_, list, from) => { addModule(posix.join(posix.dirname(file), from)); return 'const {' + list.replace(/\bas\b/g, ':') + '} = __M;'; });
  const own = [];
  src = src.replace(/^export (class|function|const|let|async function) (\w+)/gm, (_, kind, name) => { if (names.has(name) && !['formatScaled'].includes(name)) throw new Error(name + ' is exported by two modules'); names.add(name); own.push(name); return kind + ' ' + name; });
  if (/^\s*(import|export)\b/m.test(src)) throw new Error(file + ' has an import or export form this builder does not handle');
  parts.push([ONE_SIDE[file] || '', '(function(){\n' + src + '\nObject.assign(__M, { ' + own.join(', ') + ' });\n})();']);
}
const inline = (code, dir) => code.replace(IMPORT_CALL, (_, from) => { addModule(posix.join(dir, from)); return 'Promise.resolve(self.__M)'; });
// '<!--' inside a string would upset the HTML parser; '<\!--' is the same string to JavaScript
const safe = (code) => code.replace(/<!--/g, '<\\!--');
const worker = safe(inline(rd('app/worker.js').replace(/^importScripts\(.*$/m, ''), 'app'));

// ---- the rebuilt engine (rb/). Its files stay separate scripts inside the page: at start the page makes a blob address for each.
// Scripts a worker loads (importScripts) are looked up by name in self.__F, WebAssembly files come from base64 in self.__W, and every
// helper is started by the page (the rebuild's rbHost route), so no worker needs an address next to itself (a double-clicked file has none).
const have = (p) => existsSync(join(root, p));
const LEAF = { 'lfc-pack-format1.js': 'vendor/lfcp/1.8.3/lfc-pack-format1.js', 'save.js': 'rb/save.js', 'parse.js': 'rb/parse.js', 'unpack.js': 'rb/unpack.js', 'pq.js': 'rb/pq.js', 'json.js': 'rb/json.js', 'sqlite.js': 'rb/sqlite.js', 'pqw.js': 'rb/pqw.js', 'zip-open.js': 'vendor/zip-open/1.24.0/zip-open.js' };
if (have('vendor/parquet-open-0.1.0/parquet-open.js')) LEAF['parquet-open.js'] = 'vendor/parquet-open-0.1.0/parquet-open.js';   // quicker Parquet pages
for (const n of ['find.js', 'why.js', 'rules.js', 'edit.js', 'f4cols.js']) if (have('rb/' + n)) LEAF[n] = 'rb/' + n;   // read on the first search, or the first question about a filtered group
if (have('rb/memcap.js')) LEAF['memcap.js'] = 'rb/memcap.js';   // small memory maximums on Android
const CHILD = { 'owner.js': 'rb/owner.js', 'packer.js': 'rb/packer.js', 'jsonw.js': 'rb/jsonw.js', 'sqlitew.js': 'rb/sqlitew.js', 'worker.js': 'rb/worker.js' };
function rbSrc(file) {
  let c = inline(rd(file), 'rb');
  c = c.replace(/importScripts\('\.\.\/vendor\/lfcp\/' \+ .*?\+ '\/lfc-pack-format1\.js'/g, "importScripts('lfc-pack-format1.js'");   // the test switches that pick another library are not in the public page
  c = c.replace(/fetch\(new URL\('(\w+)\.wasm', self\.location\.href\)\)/g, "__wasm('$1')");
  c = c.replace(/new Worker\(new URL\('jsonw\.js', self\.location\.href\)\)/g, "mkW('jsonw.js')").replace(/new Worker\('packer\.js' \+ location\.hash\)/g, "mkW('packer.js' + location.hash)").replace(/new Worker\('\.\.\/app\/worker\.js'\)/g, "mkW('../app/worker.js', true)");
  c = c.replace(/importScripts\(new URL\('(?:\.\.\/vendor\/(?:zip-open\/|parquet-open-)[\d.]+\/)?([\w-]+\.js)', self\.location\.href\)\.href\)/g, "importScripts('$1')");
  c = c.replace(/fetch\(new URL\((\/noshm1\/.*?), self\.location\.href\)\)/g, "__wasm(($1).replace('.wasm', ''))");
  if (/fetch\(new URL\(|new URL\('[^)]*self\.location|new Worker\(new URL/.test(c)) throw new Error(file + ' still builds an address from its own location');
  return safe(c);
}
// A double-clicked file's workers may not load another script, so each worker's source carries every script it can load, in this order (memcap first: it must run before any memory is made)
const NEEDS = { 'owner.js': ['memcap.js', 'lfc-pack-format1.js', 'save.js', 'parse.js', 'unpack.js', 'pq.js', 'pqw.js', 'parquet-open.js', 'zip-open.js', 'find.js', 'why.js', 'rules.js', 'edit.js', 'f4cols.js'], 'packer.js': ['memcap.js', 'lfc-pack-format1.js', 'save.js'], 'jsonw.js': ['memcap.js'], 'sqlitew.js': ['memcap.js', 'lfc-pack-format1.js', 'sqlite.js'], 'worker.js': ['memcap.js', 'lfc-pack-format1.js', 'save.js', 'parse.js', 'unpack.js', 'pq.js', 'json.js', 'sqlite.js', 'pqw.js', 'zip-open.js', 'why.js', 'rules.js', 'edit.js'] };
const ANDROID = `((/Android/.test((self.navigator||{}).userAgent||'')||/[#,&]wmax/.test(self.location.hash))&&!/nowmax/.test(self.location.hash))`;
// Each script is stored in the page once; a helper's source is put together from these parts when the page starts
const RB = {}, PARTS = {}; for (const [n, f] of Object.entries(CHILD)) {
  const ids = NEEDS[n].filter((k) => LEAF[k]).map((k) => { const id = 'leaf-' + k; RB[id] ||= k === 'memcap.js' ? 'if' + ANDROID + '{\n' + rbSrc(LEAF[k]) + '\n}' : rbSrc(LEAF[k]); return id; });
  RB['rb-' + n] = rbSrc(f); PARTS[n] = [...ids, 'rb-' + n];
}
const WASM = {}; for (const f of readdirSync(join(root, 'rb'))) if (f.endsWith('.wasm')) WASM[f.slice(0, -5)] = readFileSync(join(root, 'rb', f)).toString('base64');
const PRE = `self.__ONE=1;self.__wasm=(n)=>Promise.resolve(new Response(Uint8Array.from(atob(self.__W[n]),(c)=>c.charCodeAt(0)),{headers:{'Content-Type':'application/wasm'}}));self.importScripts=()=>{};self.addEventListener('message',(e)=>{const k=e.data&&e.data.__kids;if(!k)return;e.stopImmediatePropagation();self.__kids={};for(const n in k)if(n!=='worker.js')self.__kids[n]=URL.createObjectURL(k[n]);});`;   // every script is already in the source
// helpers without their own port switch get one (owner.js and sqlitew.js have it)
const PORT = `{let port=null;const pm=self.postMessage.bind(self);self.postMessage=(m,t)=>port?port.postMessage(m,t):pm(m,t);self.addEventListener('message',(e)=>{if(!port&&e.data&&e.data.t==='__rbport'){e.stopImmediatePropagation();port=e.ports[0];port.onmessage=(x)=>self.onmessage&&self.onmessage(x);}});}`;
const appSrc = ['find-ui.js', 'why-ui.js', 'look-ui.js'].filter((n) => have('app/' + n)).map((n) => safe(rd('app/' + n)) + '\n;\n').join('') + safe(inline(rd('app/app.js'), 'app'));
const modsFor = (side) => safe('(function(){\nconst __M = {};\n' + parts.filter((x) => !x[0] || x[0] === side).map((x) => x[1]).join('\n') + '\nreturn __M;\n})()'), mods = modsFor('page'), workerMods = modsFor('worker');
// lfc-pack 1.4.1 keeps some maps keyed by column names in plain objects, where a column called "constructor" or "toString" already "exists": they are made without a prototype here (the vendored file stays as released).
const openMaps = (lib) => lib.replace(/(?<![\w.])(seen|cols|out|o|r|at|row|obj|m|map|idx|types|byKey|keyset|present)( = |=)\{\}(?=[,;])/g, '$1$2Object.create(null)');
const lfc = openMaps(rd('vendor/lfcp/1.4.1/lfc-pack-format1.js'));
const workerSrc = 'self.__M = ' + workerMods + ';\n' + lfc + '\n;\n' + safe(rd('rb/find.js')) + '\n;\n' + safe(rd('rb/findold.js')) + '\n;\n' + worker;
for (const [n, t] of [['worker source', workerSrc], ['page script', appSrc], ['mods', mods]]) if (/<\/script|<!--/i.test(t)) throw new Error(n + ' contains a sequence that cannot sit inside a script element');
const f3Src = safe(rd('vendor/lfcp/2.0.0/lfc-pack.js') + '\n;\n' + rd('app/f3.js').replace(/^importScripts\(.*$/m, ''));   // the format 3 helper (lfc-pack 2.0), started from a blob like the worker
if (/<\/script|<!--/i.test(f3Src)) throw new Error('format 3 helper source contains a sequence that cannot sit inside a script element');
for (const [n, t] of Object.entries(RB)) if (/<\/script|<!--/i.test(t)) throw new Error(n + ' contains a sequence that cannot sit inside a script element');
// LFCP format 4: its worker, the helpers that worker starts (each one's scripts put together), and its WebAssembly and practice file, packed (gzip, base64) and unpacked in the worker
const V4 = 'vendor/lfcp4/', f4js = (l) => l.map((n) => safe(rd(V4 + n)).replace(/^importScripts\([^;]*;/gm, '')).join('\n;\n');
const F4KIDS = { 'f4-helper.js': f4js(['rc.js', 'f4-core.js', 'f4-safe-helper.js', 'f4-fold.js', 'f4-steps-helper.js', 'f4-load-helper.js', 'f4-order.js', 'f4-cols-helper.js', 'f4-helper.js']), 'f4-squeeze.js': f4js(['f4-squeeze.js']), 'rc.js': f4js(['rc.js']), 'f4csv.js': 'self.__F4ONE1=1;self.document={};\n' + f4js(['f4.js']) + '\n;\n' + safe(rd('app/f4csv.js')) };
const F4DATA = Object.fromEntries(['f4.wasm', 'zstd-full.wasm', 'f4-shrink.wasm', 'f4cols.wasm', 'f4-practice.f4d'].map((n) => [n, gzipSync(readFileSync(join(root, V4 + n)), { level: 9 }).toString('base64')]));
const F4ONE = `self.document={};{const K=self.__F4KIDS,U={},W0=self.Worker;for(const n in K)U[n]=URL.createObjectURL(new Blob([K[n]],{type:'text/javascript'}));self.Worker=class extends W0{constructor(u,o){super(U[String(u).split('/').pop()]||u,o);}};const D=self.__F4DATA,get=async(n)=>new Uint8Array(await new Response(new Blob([Uint8Array.from(atob(D[n]),(c)=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
self.__F4ONE=async()=>({module:await WebAssembly.compile(await get('f4.wasm')),zmodule:await WebAssembly.compile(await get('zstd-full.wasm')),practice:new Blob([await get('f4-practice.f4d')])});self.__F4COLS=()=>get('f4cols.wasm');let s=null;self.__F4SMALL=()=>s||(s=get('f4-shrink.wasm').then((u)=>WebAssembly.compile(u)).then((zmodule)=>({zmodule})));}`;
const f4Src = f4js(['guess.js', 'f4.js', 'f4-squeeze.js', 'f4-small.js', 'f4-edits.js', 'f4-steps.js', 'f4-cols.js']) + '\n;\n' + safe(rd('app/f4.js'));
for (const [n, t] of [['f4 worker', f4Src], ...Object.entries(F4KIDS)]) if (/<\/script|<!--/i.test(t)) throw new Error(n + ' contains a sequence that cannot sit inside a script element');
// page scripts read on first use: kept as text, run when asked (each one's hash is in the page's security rule)
const UI = ['app/dots.js', 'app/dots-ui.js', 'app/pagekit.js', 'rb/table-compare.js', 'app/compare.js', 'app/edit-ui.js', 'vendor/lfcp4/f4-edits.js'].filter(have).map((n) => [n.replace(/^.*\//, ''), safe(rd(n))]);
const TCW = have('rb/table-compare-worker.js') ? safe(rd('rb/table-compare-worker.js')) : '';   // Compare two files: its helper, started from a blob like the others
for (const [n, t] of [...UI, ['table-compare-worker.js', TCW]]) if (/<\/script|<!--/i.test(t)) throw new Error(n + ' contains a sequence that cannot sit inside a script element');
// page side: blob addresses for every script, then the engine's worker sources with their lookup tables
const boot = `{const P=${JSON.stringify(PARTS)},T=(id)=>document.getElementById(id).textContent,B=(t)=>URL.createObjectURL(new Blob([t],{type:'text/javascript'}));const head=${JSON.stringify(PRE)}+'self.__W='+T('rbwasm')+';self.__M='+window.__Msrc+';\\n';const U={},BL={};for(const n of ${JSON.stringify(Object.keys(CHILD))}){BL[n]=new Blob([head+(n==='jsonw.js'||n==='packer.js'?${JSON.stringify(PORT)}:'')+P[n].map(T).join('\\n;\\n')],{type:'text/javascript'});U[n]=URL.createObjectURL(BL[n]);}U['../app/worker.js']=window.__WORKER_URL;window.__RB=U;if(!/Firefox\\//.test(navigator.userAgent)&&(/Chrome\\//.test(navigator.userAgent)||location.protocol!=='file:'))window.__KIDS=BL;}\n`;
const css = rd('app/app.css').trim();
const app = safe(rd('vendor/field-report/field-report.js')).replace(/<\/script/gi, '<\\/script') + '\n' + 'window.__Msrc = ' + JSON.stringify(workerMods) + ';\nwindow.__M = ' + mods + ';\nwindow.__WORKER_URL = URL.createObjectURL(new Blob([document.getElementById("wsrc").textContent], { type: "text/javascript" }));\n{ let u; Object.defineProperty(window, "__F3_URL", { get: () => u ||= URL.createObjectURL(new Blob([document.getElementById("f3src").textContent], { type: "text/javascript" })) }); }\n{const T=(id)=>document.getElementById(id).textContent,once=(k,f)=>{let u=null;Object.defineProperty(window,k,{get:()=>u||(u=URL.createObjectURL(new Blob(f(),{type:"text/javascript"})))});};once("__EDITS_URL",()=>[T("ui-f4-edits.js")]);once("__F4_URL",()=>["self.__F4KIDS={"+["f4-helper.js","f4-squeeze.js","rc.js","f4csv.js"].map((n)=>JSON.stringify(n)+":"+JSON.stringify(T("f4k-"+n))).join(",")+"};self.__F4DATA="+T("f4data")+";\\n"+T("f4one")+"\\n",T("f4src")]);}\n' + boot + appSrc
// --autobig=N: the page runs the N MB big-file test by itself when it opens (a phone cannot add ?bigtest=N to a downloaded file)
const autoBig = (process.argv.find((a) => a.startsWith('--autobig=')) || '').slice(10);
const appFinal = autoBig ? app.replace('const bt = /[?&]bigtest=(\\d+)/.exec(location.search);', 'const bt = /[?&]bigtest=(\\d+)/.exec(location.search) || [0, ' + Number(autoBig) + '];') : app;
const h = (t) => "'sha256-" + createHash('sha256').update(t).digest('base64') + "'";
let html = rd('app/index.html');
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${h(appFinal)} ${UI.map(([, t]) => h(t)).join(' ')} 'wasm-unsafe-eval'; style-src ${h(css)}; worker-src blob:; connect-src ${test ? 'http://127.0.0.1:*' : "'none'"}; object-src 'none'; base-uri 'none'; form-action 'none'">`);
html = html.replace('<link rel="stylesheet" href="app.css">', '<style>' + css + '</style>').replace('<script defer src="app.js"></script>', '').replace(/<script src="\.\.\/vendor\/field-report\/field-report\.js"><\/script>[^\n]*\n/, '');
// a function replacement: the sources contain '$' sequences that a replacement string would expand
// the sources of the format 4 and format 3 helpers are the last thing in the page: the page works before it has arrived (app.js waits for it when it is needed)
const LATE = new Set(['edit-ui.js', 'f4-edits.js']);
html = html.replace('</body>', () => Object.entries(RB).map(([n, t]) => '<script type="text/plain" id="' + n + '">' + t + '</script>\n').join('') + '<script type="text/plain" id="rbwasm">' + JSON.stringify(WASM) + '</script>\n' + UI.filter(([n]) => !LATE.has(n)).map(([n, t]) => '<script type="text/plain" id="ui-' + n + '">' + t + '</script>\n').join('') + '<script type="text/plain" id="tcwsrc">' + TCW + '</script>\n<script type="text/plain" id="wsrc">' + workerSrc + '</script>\n<script>' + appFinal + '</script>\n' + UI.filter(([n]) => LATE.has(n)).map(([n, t]) => '<script type="text/plain" id="ui-' + n + '">' + t + '</script>\n').join('') + Object.entries(F4KIDS).map(([n, t]) => '<script type="text/plain" id="f4k-' + n + '">' + t + '</script>\n').join('') + '<script type="text/plain" id="f4data">' + JSON.stringify(F4DATA) + '</script>\n<script type="text/plain" id="f4one">' + F4ONE + '</script>\n<script type="text/plain" id="f4src">' + f4Src + '</script>\n<script type="text/plain" id="f3src">' + f3Src + '</script>\n</body>');
writeFileSync(out, html);
console.log('wrote ' + out + ' (' + (html.length / 1024).toFixed(0) + ' KB)' + (test ? ' [test build]' : ''));
