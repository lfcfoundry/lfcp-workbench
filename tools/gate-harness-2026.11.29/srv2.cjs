const http = require('http');
const fs = require('fs');
const path = require('path');

const [, , port, root, logFile] = process.argv;
const serverLog = process.env.GATE_SERVER_LOG;
const siteRoot = fs.realpathSync(root);
fs.writeFileSync(logFile, '', { flag: 'wx' });
if (serverLog) fs.writeFileSync(serverLog, '', { flag: 'wx' });

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm'
};

function record(method, url, status, bytes) {
  if (!serverLog) return;
  fs.appendFileSync(serverLog, JSON.stringify({ time: new Date().toISOString(), method, url, status, bytes }) + '\n');
}

function inside(directory, target) {
  const relative = path.relative(directory, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function resolveSiteFile(requestPath) {
  let decoded;
  try { decoded = decodeURIComponent(requestPath); } catch (_) { return null; }
  if (decoded.includes('\\') || decoded.includes('\0')) return null;
  const target = path.resolve(siteRoot, '.' + decoded);
  if (!inside(siteRoot, target)) return null;
  let real;
  try { real = fs.realpathSync(target); } catch (_) { return null; }
  if (!inside(siteRoot, real)) return null;
  try { return fs.statSync(real).isFile() ? real : null; } catch (_) { return null; }
}

http.createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'POST') {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => { chunks.push(chunk); size += chunk.length; });
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      fs.appendFileSync(logFile, body.toString('utf8') + '\n');
      record('POST', url.pathname, 200, size);
      response.end('ok');
    });
    return;
  }

  if (request.method !== 'GET') {
    record(request.method, url.pathname, 405, 0);
    response.writeHead(405).end();
    return;
  }

  const file = resolveSiteFile(url.pathname);
  if (!file) {
      record('GET', url.pathname, 404, 0);
      response.statusCode = 404;
      response.end();
      return;
  }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      record('GET', url.pathname, 404, 0);
      response.statusCode = 404;
      response.end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp'
    });
    record('GET', url.pathname, 200, stat.size);
    fs.createReadStream(file).pipe(response);
  });
}).listen(Number(port), '127.0.0.1', () => console.log(`gate server listening on 127.0.0.1:${port}`));
