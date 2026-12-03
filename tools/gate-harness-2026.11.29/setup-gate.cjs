const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { createGunzip } = require('zlib');

const HARNESS = __dirname;
const REPO = path.resolve(HARNESS, '../..');
function getRoots(env = process.env) {
  return {
    tcr: path.resolve(env.TCR_ROOT || '/tmp/tcr'),
    fd: path.resolve(env.FD_ROOT || '/tmp/fd')
  };
}
const { tcr: TCR, fd: FD } = getRoots();
const MAX_BUFFER = 256 * 1024 * 1024;

function buildPathMap(tcrRoot = TCR, fdRoot = FD) {
  return {
    bw_old: {
      tcr: path.join(tcrRoot, 'site2', 'bw_old'),
      fd: path.join(fdRoot, 'site', 'bw_old')
    },
    bw_new: {
      tcr: path.join(tcrRoot, 'site2', 'bw_new'),
      fd: path.join(fdRoot, 'site', 'bw_new')
    }
  };
}

function run(command, args, options = {}) {
  const result = execFileSync(command, args, {
    cwd: options.cwd,
    encoding: options.encoding,
    input: options.input,
    maxBuffer: options.maxBuffer || MAX_BUFFER,
    stdio: options.stdio
  });
  return result;
}

function resolveCommit(repo, ref) {
  if (!/^[0-9a-f]{40}$/.test(ref)) throw new Error('Pass a full 40-character commit SHA: ' + ref);
  return String(run('git', ['-C', repo, 'rev-parse', '--verify', ref + '^{commit}'], { encoding: 'utf8' })).trim();
}

function gitBlob(repo, ref, file) {
  return run('git', ['-C', repo, 'show', ref + ':' + file]);
}

function blobSha(repo, ref, file) {
  return String(run('git', ['-C', repo, 'rev-parse', ref + ':' + file], { encoding: 'utf8' })).trim();
}

function archiveTree(repo, ref, destination) {
  const archive = run('git', ['-C', repo, 'archive', '--format=tar', ref, 'app', 'src', 'vendor']);
  run('tar', ['-xf', '-', '-C', destination], { input: archive });
}

async function gunzipBlob(repo, ref, source, destination, append = false) {
  const compressed = gitBlob(repo, ref, source);
  await pipeline(
    Readable.from([compressed]),
    createGunzip(),
    fs.createWriteStream(destination, { flags: append ? 'a' : 'wx' })
  );
}

function extractTaxi(repo, ref, destination, stageRoot) {
  const zipPath = path.join(stageRoot, 'taxi-1p5m.zip');
  fs.writeFileSync(zipPath, gitBlob(repo, ref, 'site/laptop-race-tester/data/taxi-1p5m.zip'), { flag: 'wx' });
  const entries = String(run('unzip', ['-Z1', zipPath], { encoding: 'utf8' })).split(/\r?\n/).filter(Boolean);
  const files = entries.filter((name) => !name.endsWith('/'));
  if (files.length !== 1 || files[0].startsWith('/') || files[0].split(/[\\/]/).includes('..')) {
    throw new Error('Expected taxi-1p5m.zip to contain exactly one safe CSV entry; found: ' + entries.join(', '));
  }
  const entry = files[0];
  if (!/\.csv$/i.test(entry)) throw new Error('Taxi archive entry is not a CSV: ' + entry);
  fs.writeFileSync(destination, run('unzip', ['-p', zipPath, entry]), { flag: 'wx' });
  fs.unlinkSync(zipPath);
}

function sha256(file) {
  return String(run('sha256sum', [file], { encoding: 'utf8' })).split(/\s+/)[0];
}

function copyHarnessFiles(target) {
  for (const name of fs.readdirSync(HARNESS)) {
    const source = path.join(HARNESS, name);
    if (fs.statSync(source).isFile()) fs.copyFileSync(source, path.join(target, name));
  }
}

async function setup(baseRef, candidateRef) {
  const repo = String(run('git', ['-C', REPO, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' })).trim();
  const base = resolveCommit(repo, baseRef);
  const candidate = resolveCommit(repo, candidateRef);
  if (fs.existsSync(TCR) || fs.existsSync(FD)) {
    throw new Error('Refusing to replace a configured output root; choose new TCR_ROOT and FD_ROOT paths that do not exist.');
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'lfcp-wb-gate-'));
  const stagedTcr = path.join(staging, 'tcr');
  const stagedFd = path.join(staging, 'fd');
  const map = buildPathMap(stagedTcr, stagedFd);
  fs.mkdirSync(path.join(stagedTcr, 'site2'), { recursive: true });
  fs.mkdirSync(path.join(stagedFd, 'site'), { recursive: true });
  copyHarnessFiles(stagedTcr);
  for (const name of fs.readdirSync(HARNESS).filter((entry) => entry.endsWith('.html'))) {
    fs.copyFileSync(path.join(HARNESS, name), path.join(stagedTcr, 'site2', name));
  }
  for (const name of ['wkrun.py', 'wt.html', 'ffserve.cjs']) {
    fs.copyFileSync(path.join(HARNESS, name), path.join(stagedFd, name));
  }
  fs.copyFileSync(path.join(HARNESS, 'wt.html'), path.join(stagedFd, 'site', 'wt.html'));

  try {
    for (const [label, ref] of [['bw_old', base], ['bw_new', candidate]]) {
      fs.mkdirSync(map[label].tcr, { recursive: true });
      archiveTree(repo, ref, map[label].tcr);
      fs.mkdirSync(map[label].fd, { recursive: true });
      fs.cpSync(map[label].tcr, map[label].fd, { recursive: true, errorOnExist: true });
    }

    const candidateWorker = gitBlob(repo, candidate, 'site/laptop-race-tester/wb/app/worker.js');
    for (const marker of ['function saveAheadTestGate', '__saveAheadTestContinue', 'm.__saveAheadDuringCopy']) {
      if (!candidateWorker.includes(marker)) throw new Error('Candidate mirror worker is missing test-only marker: ' + marker);
    }
    fs.writeFileSync(path.join(map.bw_new.tcr, 'app', 'worker.js'), candidateWorker, { flag: 'w' });
    fs.writeFileSync(path.join(map.bw_new.fd, 'app', 'worker.js'), candidateWorker, { flag: 'w' });

    const dataRoot = path.join(stagedTcr, 'site2');
    extractTaxi(repo, base, path.join(dataRoot, 'taxi.csv'), staging);
    await gunzipBlob(repo, base, 'site/laptop-race-tester/data/ecom-latin1.csv.gz', path.join(dataRoot, 'ecom.csv'));
    await gunzipBlob(repo, base, 'site/laptop-race-tester/data/exo.csv.gz', path.join(dataRoot, 'exo.csv'));
    const h4 = path.join(dataRoot, 'h4.txt');
    fs.writeFileSync(h4, Buffer.from('project page views bytes\n'), { flag: 'wx' });
    await gunzipBlob(repo, base, 'site/laptop-race-tester/data/pageviews-20240115-110000.gz', h4, true);
    await gunzipBlob(repo, base, 'site/laptop-race-tester/data/pageviews-20240115-120000.gz', h4, true);

    const dataFiles = ['taxi.csv', 'ecom.csv', 'exo.csv', 'h4.txt'];
    const dataHashes = dataFiles.map((name) => name + '  ' + sha256(path.join(dataRoot, name))).join('\n');
    const metadata = [
      'LFCP Workbench gate setup',
      'guarded baseline: ' + base,
      'test-only candidate: ' + candidate,
      'data source commit: ' + base,
      'taxi source blob: ' + blobSha(repo, base, 'site/laptop-race-tester/data/taxi-1p5m.zip'),
      'e-commerce source blob: ' + blobSha(repo, base, 'site/laptop-race-tester/data/ecom-latin1.csv.gz'),
      'exoplanet source blob: ' + blobSha(repo, base, 'site/laptop-race-tester/data/exo.csv.gz'),
      'H4 part 1 blob: ' + blobSha(repo, base, 'site/laptop-race-tester/data/pageviews-20240115-110000.gz'),
      'H4 part 2 blob: ' + blobSha(repo, base, 'site/laptop-race-tester/data/pageviews-20240115-120000.gz'),
      '',
      dataHashes,
      ''
    ].join('\n');
    fs.writeFileSync(path.join(stagedTcr, 'gate-setup.txt'), metadata, { flag: 'wx' });
    fs.writeFileSync(path.join(stagedFd, 'gate-setup.txt'), metadata, { flag: 'wx' });

    fs.renameSync(stagedTcr, TCR);
    fs.renameSync(stagedFd, FD);
    console.log(metadata);
    console.log('baseline builds: ' + path.join(TCR, 'site2', 'bw_old') + ' and ' + path.join(FD, 'site', 'bw_old'));
    console.log('candidate builds (using the PR test-only mirror worker): ' + path.join(TCR, 'site2', 'bw_new') + ' and ' + path.join(FD, 'site', 'bw_new'));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    console.error('Usage: node setup-gate.cjs <baseline-full-sha> <candidate-full-sha>');
    process.exitCode = 2;
  } else {
    setup(args[0], args[1]).catch((error) => {
      console.error(error.message || error);
      process.exitCode = 1;
    });
  }
}

module.exports = { buildPathMap, getRoots, resolveCommit };
