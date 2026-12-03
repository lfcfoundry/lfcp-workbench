const fs = require('fs');
const http = require('http');
const path = require('path');

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function pathnameOf(requestUrl) {
  const raw = String(requestUrl || '').split('?', 1)[0];
  let pathname;
  try { pathname = decodeURIComponent(raw); } catch (_) { return null; }
  if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0')) return null;
  return pathname;
}

function siteFile(root, pathname) {
  const target = path.resolve(root, '.' + pathname);
  if (!inside(root, target)) return null;
  let real;
  try { real = fs.realpathSync(target); } catch (_) { return null; }
  if (!inside(root, real)) return null;
  try { return fs.statSync(real).isFile() ? real : null; } catch (_) { return null; }
}

function parseArgs(args) {
  if (args.length !== 4) throw new Error('Usage: node ffserve.cjs <port> <site-root> <log-file> <csv-file>');
  const port = Number(args[0]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be an integer from 1 to 65535');
  return { port, siteRoot: args[1], logFile: args[2], csvFile: args[3] };
}

function createServer({ siteRoot, logFile, csvFile }) {
  const root = fs.realpathSync(siteRoot);
  const csv = fs.realpathSync(csvFile);
  if (!fs.statSync(csv).isFile()) throw new Error('CSV path is not a regular file');
  const log = path.resolve(logFile);
  if (fs.existsSync(log) && !fs.statSync(log).isFile()) throw new Error('Log path is not a regular file');

  return http.createServer((request, response) => {
    const pathname = pathnameOf(request.url);
    if (!pathname) { response.writeHead(400).end(); return; }

    if (request.method === 'POST' && pathname === '/log') {
      const chunks = [];
      let size = 0;
      request.on('data', (chunk) => {
        size += chunk.length;
        if (size > 1024 * 1024) { response.writeHead(413).end(); request.destroy(); return; }
        chunks.push(chunk);
      });
      request.on('end', () => {
        fs.appendFile(log, Buffer.concat(chunks.concat([Buffer.from('\n')])), (error) => {
          if (error) { response.writeHead(500).end(); return; }
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ok');
        });
      });
      return;
    }

    if (request.method !== 'GET') { response.writeHead(405).end(); return; }
    const file = pathname === '/data.csv' ? csv : siteFile(root, pathname);
    if (!file) { response.writeHead(404).end(); return; }
    const types = {
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.json': 'application/json',
      '.mjs': 'text/javascript; charset=utf-8',
      '.wasm': 'application/wasm'
    };
    const stat = fs.statSync(file);
    response.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream'
    });
    fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
  });
}

if (require.main === module) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const server = createServer(options);
    server.listen(options.port, '127.0.0.1', () => console.log('WebKit gate server listening on 127.0.0.1:' + options.port));
    server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}

module.exports = { createServer, inside, parseArgs, pathnameOf, siteFile };
