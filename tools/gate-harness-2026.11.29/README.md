# LFCP Workbench three-browser gate

This repository-owned harness compares two exact Workbench commits using the same local data and browser versions. By default its output roots are `/tmp/tcr` and `/tmp/fd`; set `TCR_ROOT` and `FD_ROOT` to new, unique paths to keep earlier builds, data, and logs untouched. It uses and removes only a temporary staging directory under `/tmp`. It never edits a checkout, downloads data, or changes app files. Setup refuses to replace either configured output tree if it already exists.

## Requirements

- A clean Git checkout containing both source commits and this harness.
- Node.js, Python 3, `gzip`, `unzip`, `tar`, `xvfb-run`, and `dbus-run-session` already available.
- An installed `playwright-core` module and Chromium executable. Set `PLAYWRIGHT_MODULE` to its entry file if Node cannot resolve it normally. This setup does not install Node packages.
- Firefox, WebKitGTK and `WebKitWebDriver` already installed. Set executable paths as described below. Record the actual versions used; the versions in old cloud notes are historical.

## Prepare exact builds and data

Refresh refs before setup. Pass full commit SHAs, not moving branch names. For PR work, use current `main` as the guarded baseline and the PR branch head as the candidate. If main was merged into the PR branch, use the resulting PR head SHA.

```sh
git fetch origin main
BASE=$(git rev-parse origin/main)
CANDIDATE=$(git rev-parse HEAD)
TCR_ROOT=/tmp/tcr-pr207-unique FD_ROOT=/tmp/fd-pr207-unique \
  node tools/gate-harness-2026.11.29/setup-gate.cjs "$BASE" "$CANDIDATE"
```

Choose two new paths for each setup; do not remove, rename, or reuse existing roots. The same environment variables select roots for all shell runners and `wkrun.py`. The setup script copies its current harness files and pages into those roots, so no manual page placement is needed.

`setup-gate.cjs` archives `app/`, `src/` and `vendor/` from those exact commits into:

| Arm | Chromium/Firefox tree | WebKit tree |
| --- | --- | --- |
| guarded baseline | `/tmp/tcr/site2/bw_old` | `/tmp/fd/site/bw_old` |
| candidate | `/tmp/tcr/site2/bw_new` | `/tmp/fd/site/bw_new` |

The baseline uses `app/worker.js` from current main. For the candidate, setup replaces only the new build's `app/worker.js` with the PR's test-only `site/laptop-race-tester/wb/app/worker.js`. The gate pages send the test-only prepare-during-import flags only when `wb=bw_new`; they automatically resume the instrumented Save checkpoint. The production `app/worker.js` and its default `storingCopy` guard remain untouched.

It copies the runner scripts into `/tmp/tcr`, places the Chromium/Firefox test pages at the root of `/tmp/tcr/site2`, and places `wt.html` at the root of `/tmp/fd/site` for WebKit. It records source SHAs and data hashes in `/tmp/tcr/gate-setup.txt` and `/tmp/fd/gate-setup.txt`. Data comes only from `site/laptop-race-tester/data/` at the baseline SHA:

- `taxi.csv`: the single CSV entry in `taxi-1p5m.zip`.
- `ecom.csv`: gunzip `ecom-latin1.csv.gz`.
- `exo.csv`: gunzip `exo.csv.gz`.
- `h4.txt`: `project page views bytes\n`, then gunzip `pageviews-20240115-110000.gz`, then gunzip `pageviews-20240115-120000.gz`.

If either `/tmp/tcr` or `/tmp/fd` already exists, setup stops without changing it. Inspect and preserve existing contents; do not clear those paths to make setup pass.

## Focused harness checks

```sh
node --test tools/gate-harness-2026.11.29/test-gate-harness.cjs
```

The checks cover exact old/new path mapping, the WebKit static-file, CSV and log routes, loopback binding, and traversal/symlink escape rejection.

## Record browser versions and run the gate

Use the browsers already installed on the machine. The scripts accept explicit paths:

```sh
firefox --version
chromium --version
fish -c 'source ~/.config/fish/conf.d/lfcfoundry-js-modules.fish; pkg-config --modversion webkit2gtk-4.1; command -v WebKitWebDriver'
```

Run one gate script at a time. The documented sequence is taxi/e-commerce, H6, then H4 plus canaries. Each script alternates baseline and candidate; do not run browser cells concurrently.

```sh
fish -c 'source ~/.config/fish/conf.d/lfcfoundry-js-modules.fish; env FIREFOX_PATH=/usr/bin/firefox CHROMIUM_PATH=/usr/bin/chromium WEBKIT_WEBDRIVER_PATH=/path/to/WebKitWebDriver bash /tmp/tcr/w10.sh'
fish -c 'source ~/.config/fish/conf.d/lfcfoundry-js-modules.fish; env FIREFOX_PATH=/usr/bin/firefox CHROMIUM_PATH=/usr/bin/chromium WEBKIT_WEBDRIVER_PATH=/path/to/WebKitWebDriver bash /tmp/tcr/w12.sh'
fish -c 'source ~/.config/fish/conf.d/lfcfoundry-js-modules.fish; env FIREFOX_PATH=/usr/bin/firefox CHROMIUM_PATH=/usr/bin/chromium WEBKIT_WEBDRIVER_PATH=/path/to/WebKitWebDriver bash /tmp/tcr/w13.sh'
```

`wkrun.py` launches `ffserve.cjs` with `(port, site-root, log-file, CSV-file)`. The server binds only to `127.0.0.1`; it serves static files only from the real path under the supplied site root, maps `/data.csv` to the explicitly supplied CSV file, and appends page POSTs to the supplied log. It does not enable CORS or expose arbitrary local paths.

For an e-commerce-only diagnostic, run `diagnose-ecom.sh` from this checkout after setup. It runs Chromium and Firefox sequentially, first with a short smoke configuration if requested, then with A/A and alternating A/B rounds. A/A repeats the guarded baseline; A/B alternates the guarded baseline and candidate. Each cell gets unique event, browser, and server logs; existing logs are opened exclusively or appended only within that cell. The page records timestamped import progress and marks a cell failed if import or an operation returns an error. Chromium captures page console errors, page errors, failed requests, and HTTP errors. Firefox's page records console errors/warnings, uncaught errors, rejected promises, and worker errors into the event log; the runner also preserves Firefox stdout/stderr. The server records each HTTP method, path, status, and response size. Missing `END` is an explicit nonzero timeout; a completed but failed cell also exits nonzero, and both kinds of event logs are retained.

For a single Firefox baseline cell where an import error or wait needs stage detail, instrument a separate copy of the exact baseline worker inside a new temporary root. Do not overwrite `worker.js`:

```sh
BASELINE_BLOB=$(git rev-parse "$BASE:app/worker.js")
node tools/gate-harness-2026.11.29/instrument-baseline-worker.cjs \
  "$TCR_ROOT/site2/bw_old/app/worker.js" \
  "$TCR_ROOT/site2/bw_old/app/worker.diagnostic.js" \
  "$BASELINE_BLOB"
TCR_ROOT="$TCR_ROOT" RUN_TIMEOUT_SECS=90 FIREFOX_PATH=/usr/bin/firefox \
  GATE_LOG_FILE="$TCR_ROOT/worker-stage-firefox.txt" \
  GATE_SERVER_LOG="$TCR_ROOT/worker-stage-server.jsonl" \
  BROWSER_LOG="$TCR_ROOT/worker-stage-browser.log" \
  bash "$TCR_ROOT/run2e.sh" firefox worker-stage-firefox \
  'wb=bw_old&diagworker=1&nochart=1'
```

The script verifies the source blob against the selected baseline, writes only an adjacent `worker.diagnostic.js` beneath the system temp root, and labels failures around pack finish, write, close, validation, catalog update, and saved-file reopen. Each stage event includes the error message and stack. The e-commerce page separately timestamps page errors, worker construction, worker startup errors, and worker errors. If the worker request never reaches the server and no import-stage event is recorded, the trace has not entered the instrumented import path; retain that as an unresolved startup failure rather than attributing it to finalization.

```sh
TCR_ROOT=/tmp/tcr-pr207-unique \
  BROWSERS=chromium AA_ROUNDS=0 AB_ROUNDS=1 PW_WAIT_MS=30000 \
  RUN_TIMEOUT_SECS=30 bash tools/gate-harness-2026.11.29/diagnose-ecom.sh
TCR_ROOT=/tmp/tcr-pr207-unique \
  BROWSERS=firefox AA_ROUNDS=0 AB_ROUNDS=1 RUN_TIMEOUT_SECS=30 \
  bash tools/gate-harness-2026.11.29/diagnose-ecom.sh
```

For the full e-commerce diagnostic, leave `AA_ROUNDS=4` and `AB_ROUNDS=4` (the defaults). To stop at the first incomplete cell, keep `STOP_ON_INCOMPLETE=1` (the default). These diagnostics do not replace the full three-browser gate or an owner-device run.

The gate's original cloud scripts were written for older browser versions. A run on newer installed browsers is valid as a same-version comparison when both arms use those exact executables, but timing remains specific to those versions and this machine. If a runner rejects an installed version or a check fails, report that result as a diagnostic; do not call the gate passed.

## Acceptance and report

Follow `CODEX-2026.11.29.md`: at least four alternating rounds per browser, eight if a cell looks more than 5% slower; report total time, Save time, and A/A spread. A result more than 5% slower on total time needs an owner decision. These cloud/local results are not the owner's Ryzen/Firefox test.

Record exact source SHAs, commands, actual browser versions, per-file/per-browser results, A/A spread, logs and limitations in `/mnt/project-files/lfc-workbench/NAME-DATE/` as a README plus a diff against current main. Do not put temporary builds or data in Git.

PR 207's diagnostic record is also kept in this repository at `RESULTS-PR207-2026-12-01.md`; the external report directory was unavailable during that run. Keep generated builds, data and raw logs under `/tmp` only.
