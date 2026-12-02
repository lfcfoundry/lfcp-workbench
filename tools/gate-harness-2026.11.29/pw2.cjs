const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const { hasCellFailure } = require('./cell-status.cjs');

const root = path.resolve(process.env.TCR_ROOT || '/tmp/tcr');
const tag = process.env.GATE_TAG || `${Date.now()}_${process.pid}`;
const logFile = path.resolve(process.env.GATE_LOG_FILE || path.join(root, `o2_pw_${tag}.jsonl`));
const serverLog = path.resolve(process.env.GATE_SERVER_LOG || path.join(root, `server_pw_${tag}.jsonl`));
const browserLog = path.resolve(process.env.BROWSER_LOG || path.join(root, `browser_pw_${tag}.log`));
const port = Number(process.env.PW_PORT || (9700 + process.pid % 200));
const waitMs = Number(process.env.PW_WAIT_MS || 70000);
const gotoTimeout = Number(process.env.PW_GOTO_TIMEOUT_MS || 30000);

(async () => {
  let server;
  let browser;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.mkdirSync(path.dirname(serverLog), { recursive: true });
    fs.mkdirSync(path.dirname(browserLog), { recursive: true });
    fs.writeFileSync(browserLog, '', { flag: 'wx' });
    const diagnostic = (...parts) => {
      const line = parts.map(String).join(' ');
      console.log(line);
      fs.appendFileSync(browserLog, line + '\n');
    };
    server = spawn('node', [path.join(root, 'srv2.cjs'), String(port), path.join(root, 'site2'), logFile], {
      env: { ...process.env, GATE_SERVER_LOG: serverLog }
    });
    server.stdout.on('data', (chunk) => process.stdout.write(`SERVER ${chunk}`));
    server.stderr.on('data', (chunk) => process.stderr.write(`SERVER ${chunk}`));
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (server.exitCode !== null) throw new Error(`gate server exited with ${server.exitCode}`);

    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
      args: ['--no-sandbox']
    });
    diagnostic('Chromium', browser.version());
    const page = await browser.newPage();
    page.on('console', (message) => diagnostic('CONSOLE', message.type(), message.text().slice(0, 500)));
    page.on('pageerror', (error) => diagnostic('PAGE_ERROR', error.stack || error.message));
    page.on('requestfailed', (request) => diagnostic('REQUEST_FAILED', request.method(), request.url(), request.failure()?.errorText));
    page.on('response', (response) => {
      if (response.status() >= 400) diagnostic('HTTP_ERROR', response.status(), response.request().method(), response.url());
    });
    page.on('crash', () => diagnostic('PAGE_CRASH'));

    const pageName = process.env.PAGE || 't.html';
    const query = process.argv[2] || '';
    await page.goto(`http://127.0.0.1:${port}/${pageName}${query}`, { timeout: gotoTimeout, waitUntil: 'load' });
    const started = Date.now();
    let complete = false;
    while (Date.now() - started < waitMs) {
      if (fs.existsSync(logFile) && fs.readFileSync(logFile, 'utf8').includes('"END":1')) {
        complete = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const eventText = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    console.log(eventText || 'No event log was created.');
    if (!complete) {
      const message = `RUNNER_TIMEOUT after ${waitMs} ms; event log preserved at ${logFile}`;
      console.error(message);
      fs.appendFileSync(browserLog, message + '\n');
      process.exitCode = 124;
    } else if (hasCellFailure(eventText)) {
      console.error(`CELL_FAILED; event log preserved at ${logFile}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error('RUNNER_ERROR', error.stack || error.message || error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server && server.exitCode === null) server.kill();
  }
})();
