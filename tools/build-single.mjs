#!/usr/bin/env node
// Builds ONE self-contained .html file of the Workbench page (no server, no install; open by double-click).
// Usage: node tools/build-single.mjs OUT.html [--test]
// The page's CSP names the exact hashes of its inline script and style, so no 'unsafe-inline' is needed.
// --test lets the page POST its plain-text result to a loopback server (used by tests/browser-run.py --file).
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
  const only = ONE_SIDE[file] || ''; parts.push([only, '(function(){\n' + src + '\nObject.assign(__M, { ' + own.join(', ') + ' });\n})();']);
}
const inline = (code, dir) => code.replace(IMPORT_CALL, (_, from) => { addModule(posix.join(dir, from)); return 'Promise.resolve(self.__M)'; });
// '<!--' inside a string would upset the HTML parser; '<\!--' is the same string to JavaScript
const safe = (code) => code.replace(/<!--/g, '<\\!--');
const worker = safe(inline(rd('app/worker.js').replace(/^importScripts\(.*$/m, ''), 'app'));
const appSrc = safe(inline(rd('app/app.js'), 'app'));
const modsFor = (side) => safe('(function(){\nconst __M = {};\n' + parts.filter((x) => !x[0] || x[0] === side).map((x) => x[1]).join('\n') + '\nreturn __M;\n})()'), mods = modsFor('page'), workerMods = modsFor('worker');
// lfc-pack 1.4.1 keeps some maps keyed by column names in plain objects, where a column called "constructor" or "toString" already "exists": they are made without a prototype here (the vendored file stays as released).
const openMaps = (lib) => lib.replace(/(?<![\w.])(seen|cols|out|o|r|at|row|obj|m|map|idx|types|byKey|keyset|present)( = |=)\{\}(?=[,;])/g, '$1$2Object.create(null)');
const lfc = openMaps(rd('vendor/lfcp/1.4.1/lfc-pack-format1.js'));
const workerSrc = 'self.__M = ' + workerMods + ';\n' + lfc + '\n;\n' + worker;
for (const [n, t] of [['worker source', workerSrc], ['page script', appSrc], ['mods', mods]]) if (/<\/script|<!--|import\(\s*['"]\.|\bimportScripts\(['"]/i.test(t)) throw new Error(n + ' contains a sequence that cannot sit inside a script element');
const f3Src = safe(openMaps(rd('vendor/lfcp/2.0.0/lfc-pack.js')) + '\n;\n' + rd('app/f3.js').replace(/^importScripts\(.*$/m, ''));   // the format 3 helper (lfc-pack 2.0), started from a blob like the worker
if (/<\/script|<!--/i.test(f3Src)) throw new Error('format 3 helper source contains a sequence that cannot sit inside a script element');
const css = rd('app/app.css').trim();
const app = 'window.__M = ' + mods + ';\nwindow.__WORKER_URL = URL.createObjectURL(new Blob([document.getElementById("wsrc").textContent], { type: "text/javascript" }));\nwindow.__F3_URL = URL.createObjectURL(new Blob([document.getElementById("f3src").textContent], { type: "text/javascript" }));\n' + appSrc
// --autobig=N: the page runs the N MB big-file test by itself when it opens (a phone cannot add ?bigtest=N to a downloaded file)
const autoBig = (process.argv.find((a) => a.startsWith('--autobig=')) || '').slice(10);
const appFinal = autoBig ? app.replace('const bt = /[?&]bigtest=(\\d+)/.exec(location.search);', 'const bt = /[?&]bigtest=(\\d+)/.exec(location.search) || [0, ' + Number(autoBig) + '];') : app;
const h = (t) => "'sha256-" + createHash('sha256').update(t).digest('base64') + "'";
let html = rd('app/index.html');
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${h(appFinal)} 'wasm-unsafe-eval'; style-src ${h(css)}; worker-src blob:; connect-src ${test ? 'http://127.0.0.1:*' : "'none'"}; object-src 'none'; base-uri 'none'; form-action 'none'">`);
html = html.replace('<link rel="stylesheet" href="app.css">', '<style>' + css + '</style>').replace('<script defer src="app.js"></script>', '');
// a function replacement: the sources contain '$' sequences that a replacement string would expand
html = html.replace('</body>', () => '<script type="text/plain" id="wsrc">' + workerSrc + '</script>\n<script type="text/plain" id="f3src">' + f3Src + '</script>\n<script>' + appFinal + '</script>\n</body>');
writeFileSync(out, html);
console.log('wrote ' + out + ' (' + (html.length / 1024).toFixed(0) + ' KB)' + (test ? ' [test build]' : ''));
