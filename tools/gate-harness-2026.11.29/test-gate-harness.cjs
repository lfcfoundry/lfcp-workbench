const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildPathMap, getRoots } = require('./setup-gate.cjs');
const { createServer, parseArgs } = require('./ffserve.cjs');
const { hasCellFailure } = require('./cell-status.cjs');
const { gitBlobSha1, instrumentWorker } = require('./instrument-baseline-worker.cjs');

function rawRequest(port, method, requestPath, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method, path: requestPath, agent: false, headers: { Connection: 'close' } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.setTimeout(3000, () => request.destroy(new Error('request timed out: ' + method + ' ' + requestPath)));
    if (body != null) request.write(body);
    request.end();
  });
}

test('maps exact baseline and candidate arms to both documented roots', () => {
  assert.deepEqual(getRoots({ TCR_ROOT: '/tmp/unique-tcr', FD_ROOT: '/tmp/unique-fd' }), {
    tcr: '/tmp/unique-tcr', fd: '/tmp/unique-fd'
  });
  const paths = buildPathMap('/tmp/tcr', '/tmp/fd');
  assert.deepEqual(paths, {
    bw_old: { tcr: '/tmp/tcr/site2/bw_old', fd: '/tmp/fd/site/bw_old' },
    bw_new: { tcr: '/tmp/tcr/site2/bw_new', fd: '/tmp/fd/site/bw_new' }
  });
  assert.deepEqual(parseArgs(['4612', '/tmp/fd/site', '/tmp/fd/run.jsonl', '/tmp/tcr/site2/h4.txt']), {
    port: 4612,
    siteRoot: '/tmp/fd/site',
    logFile: '/tmp/fd/run.jsonl',
    csvFile: '/tmp/tcr/site2/h4.txt'
  });
});

test('distinguishes an ended failed cell from a successful cell', () => {
  assert.equal(hasCellFailure('{"END":1,"cellOk":false,"importType":"error"}\n'), true);
  assert.equal(hasCellFailure('{"END":1,"cellOk":true,"importType":"done"}\n'), false);
  assert.equal(hasCellFailure('{"END":1}\n'), false);
});

test('instruments only a diagnostic copy with import finalization stage errors', () => {
  const baseline = fs.readFileSync(path.resolve(__dirname, '../../app/worker.js'));
  const source = baseline.toString('utf8');
  const diagnostic = instrumentWorker(source);
  assert.equal(gitBlobSha1(baseline), gitBlobSha1(Buffer.from(source)));
  assert.equal(diagnostic.includes('__pr207CaptureImportStage(__pr207Stage, err)'), true);
  const stages = ['packing-finish', 'file-write', 'file-close', 'validation', 'catalog-update', 'reopen-file', 'reopen-lfcp', 'reopen-view'];
  let last = -1;
  for (const stage of stages) {
    assert.ok(diagnostic.includes("__pr207Stage = '" + stage + "'"), 'missing diagnostic stage ' + stage);
    const position = diagnostic.indexOf("__pr207Stage = '" + stage + "'");
    assert.ok(position > last, 'diagnostic stage order changed at ' + stage);
    last = position;
  }
  assert.equal(source.includes('__pr207CaptureImportStage'), false);
});

test('timestamps page and worker startup errors in the e-commerce diagnostic page', () => {
  const page = fs.readFileSync(path.resolve(__dirname, 't_ec.html'), 'utf8');
  assert.match(page, /workerStart:\{url:workerUrl,at:new Date\(\)\.toISOString\(\),elapsedMs:/);
  assert.match(page, /workerCreateError:\{url:workerUrl,message:/);
  assert.match(page, /pageError:event\.message,source:event\.filename,line:event\.lineno,at:new Date\(\)\.toISOString\(\),elapsedMs:/);
  assert.match(page, /w.onerror=\(e\)=>post\(\{werr:e\.message,source:e\.filename,line:e\.lineno,column:e\.colno,at:/);
});

test('WebKit server serves site files, the explicit CSV, and appends runner logs on loopback', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lfcp-wb-gate-test-'));
  const site = path.join(temp, 'site');
  const sibling = path.join(temp, 'site-sibling');
  fs.mkdirSync(site);
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(site, 'wt.html'), 'gate-page');
  fs.writeFileSync(path.join(sibling, 'secret.txt'), 'outside');
  const csv = path.join(temp, 'ecom.csv');
  const log = path.join(temp, 'run.jsonl');
  fs.writeFileSync(csv, 'a,b\n1,2\n');
  fs.writeFileSync(log, '');
  try { fs.symlinkSync(path.join(sibling, 'secret.txt'), path.join(site, 'linked-secret.txt')); } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }

  const server = createServer({ siteRoot: site, logFile: log, csvFile: csv });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
  });

  const address = server.address();
  assert.equal(address.address, '127.0.0.1');
  assert.equal((await rawRequest(address.port, 'GET', '/wt.html')).body, 'gate-page');
  assert.equal((await rawRequest(address.port, 'GET', '/data.csv')).body, 'a,b\n1,2\n');
  const post = await rawRequest(address.port, 'POST', '/log', '{"step":"END"}');
  assert.equal(post.status, 200);
  assert.equal(fs.readFileSync(log, 'utf8'), '{"step":"END"}\n');

  for (const escaped of ['/%2e%2e%2fsite-sibling/secret.txt', '/linked-secret.txt']) {
    const response = await rawRequest(address.port, 'GET', escaped);
    assert.ok(response.status === 400 || response.status === 404, escaped + ' returned ' + response.status);
    assert.notEqual(response.body, 'outside');
  }
});
