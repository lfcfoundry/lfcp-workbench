const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error('Expected exactly one source marker for ' + label);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function gitBlobSha1(buffer) {
  const header = Buffer.from('blob ' + buffer.length + '\0');
  return crypto.createHash('sha1').update(header).update(buffer).digest('hex');
}

function instrumentWorker(source) {
  const start = 'async function importWithEncoding(m) {';
  const end = '\nasync function warmColumn';
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error('Could not locate importWithEncoding boundaries');

  const helper = "function __pr207CaptureImportStage(stage, error) { try { self.postMessage({ type: 'gateStageError', stage, at: new Date().toISOString(), message: String(error && error.message || error), stack: String(error && error.stack || '') }); } catch (_) {} }\n";
  let result = replaceOnce(source, start, helper + start, 'import function');
  const begin = result.indexOf(start);
  const finish = result.indexOf(end, begin);
  let body = result.slice(begin, finish);
  body = replaceOnce(body, start, start + " let __pr207Stage = 'import-before-finalization';", 'import stage variable');
  body = replaceOnce(body, 'await finishPacking();', "__pr207Stage = 'packing-finish'; await finishPacking();", 'packing finish');
  body = replaceOnce(body, 'await write(packer.finish());', "__pr207Stage = 'file-write'; await write(packer.finish());", 'final file write');
  body = replaceOnce(body, 'await writable.close(); closed = true; writable = null;', "__pr207Stage = 'file-close'; await writable.close(); closed = true; writable = null;", 'file close');
  body = replaceOnce(body, 'const v = await validate(name, rows);', "__pr207Stage = 'validation'; const v = await validate(name, rows);", 'validation');
  body = replaceOnce(body, 'await catEdit((cat) => { cat.push({ name, source: file.name, rows, bytes: outBytes, columns: cols, created: Date.now(), storage: STORAGE }); return cat; });', "__pr207Stage = 'catalog-update'; await catEdit((cat) => { cat.push({ name, source: file.name, rows, bytes: outBytes, columns: cols, created: Date.now(), storage: STORAGE }); return cat; });", 'catalog update');
  body = replaceOnce(body, 'if (view && view.live && view.name === name) { try { const f2 = await store.file(name), R2 = await LfcPack.open(f2); const L0 = view.live;', "if (view && view.live && view.name === name) { try { __pr207Stage = 'reopen-file'; const f2 = await store.file(name); __pr207Stage = 'reopen-lfcp'; const R2 = await LfcPack.open(f2); __pr207Stage = 'reopen-view'; const L0 = view.live;", 'reopen');
  body = replaceOnce(body, 'catch { /* keep reading the kept columns */ }', "catch (err) { __pr207CaptureImportStage(__pr207Stage, err); /* keep reading the kept columns */ }", 'reopen error capture');
  body = replaceOnce(body, '} catch (err) {\n    storingCopy = false;', '} catch (err) {\n    __pr207CaptureImportStage(__pr207Stage, err);\n    storingCopy = false;', 'import error capture');
  return result.slice(0, begin) + body + result.slice(finish);
}

function main(args) {
  if (args.length !== 3) throw new Error('Usage: node instrument-baseline-worker.cjs <baseline-worker.js> <worker.diagnostic.js> <expected-git-blob-sha>');
  const sourcePath = path.resolve(args[0]);
  const outputPath = path.resolve(args[1]);
  const expectedBlob = args[2];
  if (!/^[0-9a-f]{40}$/.test(expectedBlob)) throw new Error('Expected baseline Git blob SHA must be 40 lowercase hex characters');
  const tempRoot = path.resolve(os.tmpdir()) + path.sep;
  if (!outputPath.startsWith(tempRoot) || path.basename(outputPath) !== 'worker.diagnostic.js') {
    throw new Error('Diagnostic output must be named worker.diagnostic.js under the temporary root');
  }
  if (sourcePath === outputPath || path.basename(sourcePath) !== 'worker.js' || path.dirname(sourcePath) !== path.dirname(outputPath)) {
    throw new Error('Input must be the adjacent baseline worker.js and output must be a separate diagnostic copy');
  }
  const source = fs.readFileSync(sourcePath);
  const actualBlob = gitBlobSha1(source);
  if (actualBlob !== expectedBlob) throw new Error('Baseline worker Git blob mismatch: expected ' + expectedBlob + ', got ' + actualBlob);
  const instrumented = instrumentWorker(source.toString('utf8'));
  fs.writeFileSync(outputPath, instrumented, { flag: 'wx' });
  console.log('baseline blob ' + actualBlob);
  console.log('diagnostic worker ' + outputPath);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}

module.exports = { gitBlobSha1, instrumentWorker };
