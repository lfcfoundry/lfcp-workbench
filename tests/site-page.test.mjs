// The published page (site/index.html) must be the one-file build of the current app. It fails when app/, src/ or the library changed and the page was not rebuilt.
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), tmp = mkdtempSync(join(tmpdir(), 'wb-page-'));
try {
  const out = join(tmp, 'index.html'), r = spawnSync(process.execPath, [join(root, 'tools/build-single.mjs'), out], { encoding: 'utf8' });
  if (r.status !== 0) { console.error('Error: the one-file build failed\n' + r.stderr); process.exitCode = 1; }
  else if (!readFileSync(out).equals(readFileSync(join(root, 'site/index.html')))) { console.error('Error: site/index.html is out of date. Run: node tools/build-single.mjs site/index.html'); process.exitCode = 1; }
  else console.log('PASS  published page matches the current app');
} finally { rmSync(tmp, { recursive: true, force: true }); }
