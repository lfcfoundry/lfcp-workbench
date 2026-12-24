# CODEX-2026.11.29: how Codex can help on LFCP Workbench

Written 10:36 AM Detroit (Sun Nov 29, 2026) by the Workbench repo-owner thread. Claude compute for the week is nearly gone and Claude work stops until Thursday 12.3. This file is self-contained: a Codex session should be able to start from it alone. Plain American English throughout.

Repo: `lfcfoundry/lfcp-workbench` (public). Hosted page and race tester: https://lfcfoundry.github.io/lfcp-workbench/laptop-race-tester/

State when this was written: main is `53ba193` (PR 201), tester version `2026.11.29.1006`, Pages deploy succeeded. 80 of 80 Node checks pass (`node tests/run.mjs`).

## Verification addendum (2026-11-30; current main `971b19f`)

This records local checks after the brief above was written. The report did not record the Workbench source SHA under test. These are functional checks and local diagnostics, not owner-laptop measurements or an old/new A/B gate. No tuning defaults were changed.

- The browsers ran one at a time: Firefox 161.0, Chromium 158.0.8127.36, and source-built WebKitGTK 2.52.6. For ordinary functional checks, report the browser version actually used; an exact match to the versions in older test instructions is needed only when a specific test depends on that pin. These results are not performance comparisons.
- `python3 tests/browser-run.py all selftest=1 90` passed in all three browsers. OPFS was available in Firefox and Chromium. WebKitGTK reported OPFS unavailable and ran in memory-only mode.
- The in-repository real-data race tester was version `2026.11.29.1006`. The following are median seconds in Workbench / DuckDB base / DuckDB threaded order: three successful runs except Chromium Taxi ZIP, which has two successful runs. They are local diagnostics, not an old/new comparison or owner-laptop result.

| Data set | Firefox 161.0 | Chromium 158.0.8127.36 |
|---|---:|---:|
| H6 | 1.85 / 4.98 / 7.43 | 2.29 / 5.02 / 7.04 |
| E-commerce (541,909 rows) | 1.02 / 2.83 / 3.52 | 1.52 / 2.52 / 3.32 |
| Taxi CSV (1,500,000 rows) | 1.88 / 5.91 / 5.03 | 2.27 / 5.67 / 4.00 |
| Taxi ZIP (1,500,000 rows) | 2.24 / 6.06 / 6.00 | 2.32 / 5.38 / 4.38* |
| H4 Wikimedia (15,324,510 rows) | 2.68 / 14.67 / 7.40 | 3.08 / 10.98 / 6.24 |

All successful source and saved row counts matched the tester's expected counts: H6 6,473 / 4,579; e-commerce 541,909 / 129,330; taxi CSV and ZIP 1,500,000 / 200,293; H4 15,324,510 / 3,769. Firefox completed all 56 `only=rf` jobs. *Chromium's first Taxi ZIP Workbench attempt hit the tester's 420-second watchdog; two later attempts completed.

- The external old/new A/B harness was unavailable at `/mnt/project-files/lfc-workbench/gate-harness-2026.11.29/`; its `/tmp/tcr` and `/tmp/fd` old/new build layouts were also absent. Parquet tests and canaries were not run. No phone was checked.
- The 80/80 Node gate reported above was not repeated. No code, app, or tuning files were changed.

## 1. What Workbench is

LFCP Workbench is a browser app for importing, querying and saving tabular data (CSV, zipped CSV, Parquet, gzip text, and LFCP files), local-first, no server. It stores data in LFC-pack columns in the browser's private file system (OPFS). The app is `app/` (page `app/index.html`, main worker `app/worker.js`, grid `app/app.js`) on the ingestion and query core in `src/` (notably `src/query/columnar.mjs`). Vendored builds are in `vendor/`.

The project goal: beat DuckDB-Wasm on **total time start to finish** for import, add column, filter, sort, summarize and Save, in a real browser, on real files. Workbench time is counted "when usable" (the time the owner can use the result), and the stored copy finishing later is shown separately. Chromium and Firefox come first. WebKitGTK (the Safari engine on Linux) must also pass every gate.

On the owner's 9:00 AM laptop run (tester `2026.11.29.0858`, Firefox 161, 16 threads) Workbench won every total: H6 1.92 s vs DuckDB 6.73 s, e-commerce 1.17 s vs 3.05 s, taxi CSV 1.57 s vs 6.44 s, taxi zip 2.19 s vs 6.75 s, H4 2.81 s vs 15.39 s. Individual Save steps on e-commerce and H4 are still lost to DuckDB (see section 3).

## 2. How to build, run and gate

There is no build step and no dependencies. Everything is static files.

- **Node checks (not speed):** `node tests/run.mjs` (80 checks). Needs about 1 GB free disk because it copies the site to `/tmp`. Never quote Node timing as a speed result.
- **Release flow:** every merge restamps FOUR files with a tester version `YYYY.MM.DD.HHMM` (Detroit time, `TZ=America/Detroit date +%Y.%m.%d.%H%M`): `app/app.js`, `app/index.html`, `site/laptop-race-tester/index.html`, and line 2 of `app/worker.js` (`/* build STAMP */`). Then copy `app/worker.js` (and any changed `src/*.mjs`) into `site/laptop-race-tester/wb/` and regenerate the list:
  `cd site/laptop-race-tester/wb && find . -type f ! -name files.txt | sed 's#^\./##' | sort > files.txt`
  The tester loads Workbench from that `wb/` mirror. If the mirror is stale the tester stops and says "Refresh the page (Ctrl+F5)".
- **Git rules:** commits as `git -c user.name=JNFoo -c user.email=45110762+JNFoo@users.noreply.github.com`; PR bodies say "Requested by the owner" (never the owner's real name); squash-merge. Thread branch name in Claude sessions was `claude/project-thread-tb9b0d`; Codex may use its own branch name.
- **After every merge:** check the Pages run for the merge SHA succeeded. Rerun a failed deploy at most ONCE (a second rerun fails with "Multiple artifacts named github-pages"; push the next merge instead). Then curl the live page, `wb/app/worker.js` (first 3 lines show `build ...`) and `wb/files.txt` with `?t=RANDOM` and confirm the new tester version.
- **The 3-browser gate (cloud):** harness scripts are saved in `tools/gate-harness-2026.11.29/` in this repo (`pw2.cjs` Chromium via Playwright, `run2*.sh` Firefox headless, `wkrun.py` WebKitGTK, gate scripts `w10.sh` taxi + e-commerce, `w12.sh` H6, `w13.sh` H4 + canaries, plus `srv2.cjs` and the `t_*.html` test pages). They expect `/tmp/tcr` and `/tmp/fd` layouts, two builds named `bw_old` (main) and `bw_new` (patch) under `/tmp/tcr/site2/` and `/tmp/fd/site/`, and real data files (taxi.csv, ecom.csv, exo.csv, h4.txt) which are the gunzipped copies of `site/laptop-race-tester/data/*`. Browsers were at `/root/browsers/` (Firefox 158, ungoogled Chromium 156, WebKitGTK 2.52.6 via xvfb). These paths are from the Claude cloud machine; adjust for Codex's machine.
- **Gate rules:** alternate old and new in the same session, 4 rounds minimum per browser (8 for anything that looks over 5%), report total time and Save step. Cloud noise is 10 to 20% on a 4-core box, so judge against an A/A arm and rerun any cell over 5% with more rounds before calling it real. Nothing more than 5% slower on total time merges without an owner decision.
- **The laptop race tester** (`site/laptop-race-tester/index.html`) is what the owner runs on a 16-thread Windows laptop (Firefox 161, Chrome 158) and an Android phone (Chrome 158). It prints a "Raw:" block with per-run JSON; read `save.ph` (Save's own split: wait, dates, init, sort, sortBy, warm, create, prep, loop, close, cat). `?auto=pqmem` runs the Parquet memory check.

## 3. Open tasks in priority order

1. **Read the owner's run on tester `2026.11.29.1006`** (may already be in the project chat). It carries: Save file made ahead (PR 201, `prepSave` in `app/worker.js`, about line 2729, called at the live view around line 2974), the sort-helper leg at 6 alternating runs a side, and the three-row-group Parquet leg at 3 runs. Check: (a) Firefox H6 total vs the 9:00 run (an early 4-round cloud run showed +14% that an 8-round rerun did not repeat, cloud median -8%); (b) `ph.create` should be about 0 and `ph.prep` 1 in Save raw lines; (c) e-commerce Save step.
2. **The two Save cells still lost to DuckDB:** e-commerce (Workbench 0.33 s vs DuckDB 0.31 s base, 0.26 s threaded) and H4 (0.11 s vs 0.01 s). The H4 Save is already tiny, so the gap is fixed costs: file make, footer check, catalog write. Work is in `exportLfcp` (`app/worker.js` about line 3536) and the catalog queue. The DuckDB thread's folder `/mnt/project-files/duckdb-race/part3-2026.11.29/` has its measurements and the harness it used.
3. **Sort-helper decision (off by default).** Import flag `sortHelper` computes the deferred full sort order on a helper thread (`sortHelperStart`, `ensureFullA`, `ph.sortBy` is `h` or `f`; `src/query/columnar.mjs` `fullSortJob`). The 9:00 AM laptop run was inconclusive (on 1.10/1.12 s vs off 1.44/1.12 s total, with one outlier). Read the new 6-run leg. Turn it on at 8+ threads only if the owner run shows a clean total-time gain with no cost, and that needs an owner card.
4. **Three-row-group Parquet +8% flag:** 16 threads, made-up three-row-group file (`site/laptop-race-tester/data/standin-3groups.parquet`, labeled stand-in), one run each: old 6.47 s, new 7.00 s. The default is `POOL_K_MAX = poolK > 0 ? Math.min(8, poolK) : hw > 8 && groups.length > 1 ? 4 : 8` in `parseParquet` (about line 4083). The new leg now runs it 3 times. If it holds above 5% on the laptop, try 8 helpers for multi-group files too. The old 8-helper out-of-memory on the owner's laptop (tester 1524, Firefox) is unexplained; revert to 4 on any crash report.
5. **Adopting the new LFCP format later:** the owner chose a full LFCP rewrite (see `/mnt/project-files/js-modules-research/lfcp-redesign-2026.11.29/`). Workbench should adopt it only after the format thread ships it; keep old files readable or refuse them cleanly. Do not start this without the format thread's release.
6. **Watch items:** H6 total was +5% on two noisy runs earlier; date seconds in parse helpers is on at 8+ threads (owner-approved); dictionary ids are off in Chrome, on in Firefox (owner choice).
7. **Housekeeping:** stray remote branch `claude/big-file-pack-worker` should be deleted by hand (cloud delete fails).

## 4. Long or compute-heavy gate runs Codex can take on

- A full 3-browser gate of any patch: `w10.sh` (taxi + e-commerce), `w12.sh` (H6), `w13.sh` (H4 + canaries), about 4 to 12 minutes each on 4 cores. Take the 8-round version when a cell is over 5%.
- The **6+ and 8+ thread paths** (parallel Save, date seconds, 8-helper Parquet, sort helper) cannot be verified on a 4-core box. If Codex has a machine with 16 threads and the three browsers, run the tester there (`?auto=...` modes are in `site/laptop-race-tester/index.html`) and compare with the owner's laptop numbers. The owner's laptop run remains the real test.
- Memory stress: `?auto=pqmem` (5 runs, one-group stand-in and real taxi Parquet), watching for failed runs.
- Held-out checks: any gain tuned on H6, e-commerce or taxi should also be run on a different file (the 232-column FY2025 assistance file was used by the DuckDB thread; SEC and SBA sets exist under `/mnt/project-files/` data folders).
- **The machine-restart trap (Claude cloud):** the cloud box reboots after about 13 minutes of idle and kills background jobs (it killed gate runs at 9:09 and 9:32 AM today). Run gates under `safe-run start NAME --min N --mem GB -- CMD` (`--min` is the timeout in minutes; a 4-minute timeout killed one run), keep the session busy with `safe-run wait NAME N`, and check `safe-run status NAME` for `DEAD (machine restarted ...)`. Resume with the same command, rerunning only the missing part. Also watch disk: the cloud disk filled once from old test builds; delete your own `/tmp` builds, never anything in `/mnt/project-files`.

## 5. Where to hunt bugs, and what a bug looks like

- **Save output differs from main:** compare saved files cell by cell (the harness has `cmpd.cjs` under `/mnt/project-files/duckdb-race/`). Footers differ per run (view name); cells must match. Look at wide tables (over 128 columns), text columns kept as numbers, dictionary ids, and date columns.
- **Import edge cases:** quoted newlines at chunk cuts, Latin-1 files (e-commerce is Latin-1), mixed number/text columns (the "m.collect / numTextCol" switch), 3-decimal columns that must stay numbers, empty strings, rows with more or fewer fields.
- **Races in Save and import:** Save starting while the import is still storing (`self.__lend`, `kept` workers), `prepSave` file made ahead and never used (an unused file must be removed; `orphans()` at `app/worker.js` line 28 should not list empty `.json.lfc` files), `list()` or `openView()` right after Save missing the entry (they wait for the catalog queue now; test this in all 3 browsers).
- **Firefox memory:** the 8-helper out-of-memory on a one-row-group Parquet; Wasm memory never shrinks, so reuse buffers.
- **Browser differences:** WebKitGTK starts new Workers with cold JavaScriptCore (new threads are slow), Chromium is slow with 64-bit remainder and float-to-int64 in hot loops, V8 plain arrays are about 10x slower than typed arrays.
- **Stale worker file:** GitHub Pages sends max-age=600, so a browser can keep an old `worker.js` for 10 minutes after a deploy. The tester now refuses to run on a mismatch, but always confirm the live worker's first lines before sending a link, and tell the owner to wait 10 minutes if a merge just happened.
- A bug looks like: a wrong row count (tester prints "Rows: N (expected N)"), "Save wrote N rows" not matching the filter count, a `werr` in a run, a failed run in the pqmem summary, or total time more than 5% worse in any browser.

## 6. The owner's rules (do not break)

- **Test browsers:** Chromium and Firefox first, WebKitGTK required in every gate. No Node speed figures, ever; only real-browser results.
- **Real data only.** The one exception is the made-up Parquet stand-in, which must be labeled as a memory stress test. Tuning on a training set is not a win until it is confirmed on held-out data and reported beside the training number.
- **Nothing more than 5% slower on total time** without an owner decision card. Merges are automatic only when: the result is invisible or 99.5% matching or an approved look, AND 3 browsers pass, AND nothing is over 5% slower, AND there is no new setting.
- **Redesigns and format rebuilds that raise quality and performance are chosen without a card** (owner rule 11.29), but still measure in 3 browsers and card a real loss.
- **Privacy:** never the owner's real name or device names in any public text (PR bodies, commits, code, files). Say "the owner". GitHub login `JNFoo` is fine.
- No characters above U+00FF in shipped files. American English. Credit outside ideas with a live-checked link. Say "I don't know" when true.
- In anything the owner reads, say "tester version" or "the new tester", never "stamp".
- One owner laptop run at a time, on a tester version that contains every pending fix and has passed the cloud gate, with the full link and what it does and does not include. Never merge while an owner run is in flight (a merge swaps the live build).
- Questions to the owner go on a decision card with your recommendation first, never in plain text.

## 7. How to report back

Lead with the result, then the numbers (total time per browser per file, new against old, rounds, A/A spread), then what you did not verify. Attach logs. Put new patch folders in `/mnt/project-files/lfc-workbench/NAME-DATE/` (a `.diff` on current main plus a README) so the repo owner thread can gate and merge them. For the DuckDB race details, read the Claude thread "Beat DuckDB on Save and import, part 3" and its handoff `/mnt/project-files/duckdb-race/HANDOFF-beat-duckdb-part3-2026.11.29.md`.

## Update 12.1 (Dec 1, 2026): e-commerce Workbench stall on the owner's Ryzen

- **What happened:** on the owner's 8-thread Linux machine (Firefox 161) the e-commerce Workbench run stalled for more than 420 s on tester version 2026.11.29.1006 (H6 was fine). Cloud Firefox 158 could not reproduce it. The main suspect is PR 201, the Save file made ahead (`prepSave` in `app/worker.js`), plus the Save answer no longer waiting for the catalog write.
- **What the diagnostics add (PR for tester version 2026.11.30.2203):** the stall line names the last step and the last Workbench message; the link `?auto=1&ds=ecom` runs only the e-commerce Workbench runs, each twice in fresh pages (Save fixes on, then off), with a 90 s limit; `wbx={"noSaveAhead":true}` passes the import flag that turns the made-ahead file off and restores the old catalog wait.
- **What to do with the result:** if the "off" runs finish and the "on" runs stall, revert the made-ahead Save file and the early Save answer by default (keep the code behind a flag), then look for the real cause in `prepSave`, `dropNextSave`, `store.create` and the catalog queue (`catEdit`) with Firefox on Linux. If both stall, the cause is elsewhere (storage quota: the owner had only 300 MB of storage in one run; the dictionary-ids run also stalled).
- **Standing rules added 11.30:** keep this file and the handoff current, with decisions and leads in the repo and not only in `/mnt/project-files`; keep docs and web pages updated. lfc-pack 1.1.0 is live in JS-modules and Workbench moves to its new API through the repo-owner thread (Thursday 12.3).

### Update 12.1, 11:10 PM Detroit (Mon Nov 30): the Save hang fix
- The owner's Ryzen run on tester version 2026.11.30.2203 confirmed the made-ahead Save file hangs Workbench (Save fixes on stalled or crashed 4 of 6 e-commerce runs, off finished 6 of 6; last step "Workbench save", last message `grouped`).
- Fix merged (PR 204, tester version 2026.11.30.2258): while an import is still storing its copy (`storingCopy` in `app/worker.js`), nothing is made ahead and a Save takes the pre-1006 path (own file, answers after the catalog write). The file is asked for when storing is done and after each Save or open. Cost: e-commerce Save in the race is back to about 11 to 17 ms slower (cloud Chromium e-commerce +5.4%); the owner approved it on a card.
- Unproven: the exact blocking call in Firefox 161. Cloud Firefox 158 never reproduced the hang (300 MB quota harness passed 8 of 8). A good Codex task: reproduce on a Linux Firefox 161 with 8 threads and a small OPFS quota, find what `store.create` or the sync access handle waits on, then try making the file earlier again with a guarded timeout.
- Pages note: the deploy for the PR 204 merge failed twice (deploy-pages step); never rerun more than once, push the next merge instead.

### Update 12.2 (Dec 1, 7:28 PM Detroit): hang fix confirmed
The owner's 8-thread Ryzen (Firefox 161) ran tester version 2026.11.30.2258: all 12 e-commerce Workbench runs finished, no stall or crash (race Save median 0.30 s, file create 7-24 ms, no made-ahead file during storing). The hang fix is confirmed. Still open: why the made-ahead file hangs on Firefox 161 (see the 11:10 PM note above), and whether it can be made ahead safely again to win back the 11-17 ms in the race Save.

### Update 12.3 (Thu Dec 3, 2:40 AM Detroit): Save in memory, PR 207 gate, lfc-pack 1.1.0 swap
- **Merged and live (PR 209, tester version 2026.12.03.0223):** while the import stores its copy, Save builds the file in memory (no OPFS call), footer-checks the bytes, answers, and queues the OPFS write plus catalog entry for after storing; list and open wait for the queue. Small-Save packer warmed at the live table (OPFS browsers only). Cloud gate, no cell over 5% slower: Chromium taxi +0.5% (Save -21%), e-commerce -6.5%, big file -13%; Firefox taxi -0.9%, e-commerce +1.3%, H6 +0.1% (8 rounds); WebKitGTK taxi -3.8%, e-commerce +0.7%. Owner Ryzen run not yet done. Flag `noMemSave` turns it off for testing.
- **Codex draft PR 207 (Save-ahead test):** default path passes the 3-browser gate (no loss), but it forks a test-only worker into the tester mirror. Left open; decision on a card.
- **lfc-pack 1.1.0 swap is NOT merged:** replacing vendored 0.14.10 with 1.1.0 (same format-1 calls) makes import+explore total 15-21% slower. Bisect (Chromium, 5 alternating rounds, taxi / e-commerce, vs 0.14.10): 0.26.15 -1.9% / +8.5%; 0.27.2 +15.6% / +21.2%; 0.27.2 with `globalThis.__NOM = true` +1.1% / +5.0%; 1.1.0 +21.3% / +21.9%; 1.1.0 with __NOM +8.7% / +15.4%. The 0.27 number-column trial costs about 15% on the import path; 1.x adds another 7-10%. Sent to the lfc-pack owner thread for 1.2.0. Re-gate 1.2.0 in 3 browsers before any swap (diff for the swap itself: vendor/lfcp/1.1.0 plus the three version-string edits in app/worker.js line 4, tools/build-single.mjs, tests/staged-columns.test.mjs, app/app.js).
- **Gate harness tips:** the cloud disk fills; set `TMPDIR=/dev/shm` for gate runs and tests (`node tests/run.mjs` copies the site to TMPDIR); build lean test sites in /dev/shm and symlink them into the harness site folders.
- **Good Codex tasks:** (1) reproduce the Firefox 161 made-ahead Save hang with a small OPFS quota; (2) 8-thread and 16-thread paths of Save in memory; (3) find what 1.x adds beyond the number trial (profile worker init and packBlock on taxi).

### Update 12.3, 7:21 PM Detroit: lfc-pack 1.3.x gates (trial ON, default)
- Vendored 0.14.10 to lfc-pack-format1.js 1.3.1 (29ca2e9e), alternating fresh pages, total time (Save in brackets): Chromium e-commerce +5.0% (+12.9%), taxi +11.2% (+3.1%); Firefox e-commerce +6.2% (+13.8%), taxi +8.8% (+8.8%); WebKitGTK e-commerce -4.8% (-24.6%), taxi +11.8% (+15.5%). 8 rounds Chromium/Firefox, 6 WebKitGTK. Over the 5% limit: swap not merged.
- Earlier steps: 1.3.0 trial off: Firefox e-commerce +1.6%, Chromium taxi -0.4%, Chromium e-commerce +6.3%. Workbench helpers are the same file as the import worker, so `self.__NOM = true;` before importScripts reaches them. Workbench Save uses packBlock + packStream in its own pool, not packColumnsParallel; it never reads summary/pyramids sections.
- Open leads: (1) cheaper number trial on the import path (taxi); (2) warm Save helpers (spareStart/warmSave exist; check they finish before Save on 4 cores); (3) format 2 Save is 47% smaller but its first Save in a page is slower (DuckDB thread notes in /mnt/project-files/duckdb-race/format2-save-2026.12.03/README.md).

## Update 12.3 (night): lfc-pack 1.4.1 swap, Save fast and shrink when idle

Decision (owner card on the lfc-pack thread, 12.3): Save writes without the number trial (0.14.10 speed) and the file is repacked smaller in the background while idle.

- Vendored lfc-pack 1.4.1 (vendor/lfcp/1.4.1, JS-modules d583519). The 0.14.10 copy stays only for the tester switch #lib=old (tester link lib=old, or lib=cmp to race both libraries in one run).
- worker.js passes { numberTrial: false } (NOTRIAL) to the internal import copy, Parquet imports (pqGroupJob) and Save. Size of those files is the same as 0.14.10 output. The trial costs about 14% of pack time.
- Idle repack (scheduleRepack in worker.js): after a Save to OPFS, once storing is done and 3 s pass with no page message (msgEpoch unchanged, no op running), the Save is repacked with the number trial on. If smaller and the view is unchanged, the library entry is replaced (created date kept) and the fast file removed. Any page message stops it and removes its file. E-commerce Save file 3,666,786 -> 3,414,279 bytes (-6.9%), every cell identical across 34 columns (Chromium and Firefox). WebKitGTK in the cloud test browser has no OPFS, so the repack cannot run there (by design: it only runs on OPFS).
- Hang guard: the Ryzen/Firefox 161 hang came from OPFS calls during the import's storing; the Save-in-memory change (PR 209) removed them. The repack never runs while storing.
- Gate vs main d7506ce, total time (cloud, alternating, 3 browsers): Chromium e-commerce +3.8%, taxi +1.9 to +2.5%; Firefox -0.7% to +0.7%, taxi -5.7% to +4.5%; WebKitGTK -8% to -16%, -2%. Chromium Save alone is +12 to +22% slower on taxi, offset by the faster import; the remaining gap is the number-free packer path in Save. Chromium same-versus-same check (identical build on both sides, 8 rounds): second copy -1.5% and -0.9%, so no false slowdown from position.
- Open: owner-device behavior of the repack (laptop run asked once), cheaper number packer from the lfc-pack thread, format 2 Save work on top later.

## Update 12.3 (late): the many-thread Firefox Save stall, root cause and fix

Owner's laptop run (Firefox 162, 16 reported threads) stalled at Workbench Save in both arms. Reproduced in cloud Firefox by faking hardwareConcurrency = 16 in the worker (4 spare helpers): stalled on main a420baa, on d7506ce and on fbdd095 (before PR 209), so it is older than the library swap.
Cause: spareStart sends each spare helper a warm-up packPlain with rid -1 (onmessage = no-op). A Save that takes the spare-helper path replaces onmessage with saveMsg; if a slow helper answers the warm-up after that, saveMsg counted it: pending went negative and results held a stray key -1 forever, so the final wait loop (while pending > 0 || results.size) never waited and never drained: an endless microtask loop that starved the worker. Fix: saveMsg ignores messages with rid < 0, and the final loop throws 'Save lost track of a packed block.' instead of spinning. Test with 16 faked threads in cloud Firefox: 5 of 5 Saves finish (about 700-790 ms); WebKitGTK and Chromium unchanged.
Lesson: test Save with a faked high thread count (Object.defineProperty(self.navigator, 'hardwareConcurrency', { get: () => 16 }) at the top of worker.js) in Firefox, not only the 4-core cloud default.

## Update 12.3 (night): Parquet shows the table first (owner card "Yes, show the table first", 10:20 PM)

From the DuckDB part 3 thread (details: lfc-workbench/parquet-show-first-2026.12.03/README.md in project files; numbers below are theirs). Parquet files with decimal (double) columns now take the staged live path (plan 'f' for a double column, doubles stay Float64Array in pqGroupJob chunk mode), so the table appears before the stored copy finishes, as for CSV: table ready 1.0-1.6 s (Firefox/Chromium) for the made-up 1-group and 3-group files, taxi about 2.0-2.3 s; stored files byte-identical to before, all cells match; the stored copy finishes 0.7-2 s later than before. Tester: Parquet legs time 'live' and report the stored time ('stored'); DuckDB is raced in Parquet races.
My checks on this build (cloud): Save after a Parquet import finishes in Firefox with 4 and with 16 faked threads, Chromium and WebKitGTK (1-group stand-in and the January 2024 yellow taxi Parquet), 80/80 tests. Test method for Parquet: /tmp/tcr/site2/t_pq.html (import, steps, Save) with ?f=<file>; /dev/shm fills with mozilla-temp dirs when Firefox runs are killed: delete them before the next run or the box runs out of memory.

## Update 12.3 (midnight): faster Parquet date text, and the owner's phone run

Owner phone run (Android Chrome 158, 7 threads, 8 GB, tester version 2026.12.03.2244, medians of 6 runs per arm): no stall. E-commerce total 917 ms (0.14.10) vs 918 (1.4.1); taxi 1375 vs 1458 ms (+6.0%, Save 321 vs 357, import 884 vs 912). Owner card: "Keep it, fix Save speed next". Open: the lfc-pack and DuckDB threads look at why the Save lend path gets no import workers with 1.4.1 (see lfc-workbench/save-gap-repro-2026.12.03/). The laptop stall-fix run has not come back yet.
pqDateText (from DuckDB part 3, parquet-fast-date-text-2026.12.03): digits written straight into bytes, one calendar lookup per day; same text (0 differences in 50,000+ values), same stored bytes. My gate vs 3f41cc1 (cloud, alternating, Parquet taxi and 1-group stand-in): table ready Chromium -24% and -11%, Firefox -17% and -8%, WebKitGTK -32% and -22%; total (done) -2% to -13% except Firefox 1-group +1.8% (noise).

## Update 12.4 (night): Save lend path yields (the Chromium Save gap)

Cause (found by the DuckDB part 3 thread): with lfc-pack 1.x packBlock never yields to the message queue, so the import's pack workers that came free during a Save could not hand over (their 'packed' messages waited until the Save ended): the Save packed every piece on its own thread. Fix: `if (lent) await yieldNow();` at the top of each Save batch (same bytes). My gate vs 522625e (cloud, alternating; Chromium 6 rounds, Firefox 4, WebKitGTK 2): total time Chromium e-commerce -6.2%, taxi -6.3% (Save -15% and -28%); Firefox +2.9% / -2.9%; WebKitGTK +2.9% / -10.5% (the WebKitGTK and Firefox e-commerce deltas are within their noise). Firefox with 16 faked threads: 4 of 4 Saves finish (707-806 ms).

## Update 12.4: first group-by on a text key builds ids from the kept bytes (Chromium)

From the DuckDB part 3 thread (groupby-text-ids-2026.12.04). In Chromium dictWide is off, so the first group-by on a text key decoded the whole key column into strings (e-commerce StockCode: 541,909 strings). The new live-view method textIds(name) builds ids straight from the kept chunk bytes (one hash per row, one decode per distinct value; distinct bytes that decode to the same text are merged, so groups equal the string groups). My check (cloud): same group table as the string path, unfiltered (4,070 groups) and with a Country filter (4,065), in Chromium, Firefox and WebKitGTK; Chromium first group-by 85-104 ms against 115-141 ms (3 alternating rounds); Firefox and WebKitGTK already used ids, unchanged (27-53 ms and 41 ms).

## Update 12.4 (1:15 AM): group-by text ids backed out, small number sorts take the full radix sort

PR 218 (group-by text ids) is backed out: its author's quiet-machine recheck and mine (Chromium e-commerce StockCode, first group-by after the storing finished, 3 alternating rounds: 30-42 ms against 22-25 ms on main) show it slower than main's string path; the earlier gain came from noise while the import was still storing. Lesson: time a first group-by after the storing has finished, not alongside it.
Small-sort (from DuckDB part 3, small-sort-full-2026.12.04): a number sort over 65,536 filtered rows or fewer now takes the radix full sort instead of the first-page heap (Chromium H4 3,769 rows: 18-19 ms cold heap against 7-8 ms by their measure; my H4 sort step was 37-54 ms against 35-57 ms, no loss). tests/first-page.test.mjs now accepts a missing first page for a small number sort.

## Update 12.4 (2:00 AM): wasm group-by ids; idle warm-ups dropped

Wasm group-by ids (from DuckDB part 3, groupby-wasm-ids-2026.12.04; the JS version of PR 218 was slower and is backed out): the first group-by on a text key while the import is still storing builds ids in a small wasm module (JS fallback kept). Chromium e-commerce StockCode, 6 alternating rounds, early group-by 55-98 ms against 103-181 ms on main, same group tables in every run; after the storing the view reads ids from the stored file, so no build uses this path then (level). My gate vs 7edbd80, total time: Chromium e-commerce +1.6%, taxi -0.6%; WebKitGTK e-commerce -3.9%; Firefox e-commerce +3.7% over 6 rounds on a path this change does not touch (inside Firefox's noise).
Dropped: idle-warmups (Save-packer and first-page warm-ups after 15 ms of quiet). Its three-way Firefox e-commerce run (6 rounds, rotating order) gave total time +10.5% against main, while the wasm patch alone was +3.7%, so the idle warm-ups cost about +7% in Firefox: over the 5% limit, not merged. The DuckDB thread can rework it (warm-ups still ahead of the first action in Chromium by their measure).
Heads-up from the DuckDB thread: a Save made after the import has finished storing takes a slower path in Chromium (e-commerce 430-554 ms against 329-375 during storing; taxi 778-893 against 520-577); they are working on keeping warm helpers for that Save.

## Update 12.4 (2:50 AM): state while the owner's laptop run is out

Live: main da85be2, tester version 2026.12.04.0148 (the owner's ONE laptop run tests this; no deploy until it comes back). Cloud proof of the Firefox many-thread Save fix on the exact live files (worker told it has 16 threads by one added line; the cloud has 4 real cores): Save finished 10 of 10 on e-commerce and 4 of 4 on taxi; the build from before the fix stalls in the same setup. Note Firefox's own dom.maxHardwareConcurrency pref can only lower the count, so the worker-side line is the stand-in.
Gated, not merged (waits for the owner's run so the live version stays put): idle warm-ups, Chromium only (DuckDB thread, idle-warmups-2026.12.04). My gate vs da85be2, total time (cloud, alternating; Chromium 6 rounds, Firefox 4, WebKitGTK 2): Chromium e-commerce -0.0%, taxi +1.7%; Firefox -2.0%, -2.7%; WebKitGTK +1.7%, -1.6% (all inside the limit; Save step Chromium +4.9% and -4.7%). Merge after the run: restamp the four files, mirror worker.js, files.txt, 80/80.
Test methods learned tonight: (1) a first group-by must be timed after the storing has finished, not alongside it, or the gain is noise; (2) Firefox with many threads is faked in the worker (Object.defineProperty on navigator.hardwareConcurrency, one line); (3) a rotating-order three-way Firefox e-commerce run separated a patch's cost (+7%) from another's (+3.7%); (4) kill leftover /dev/shm/mozilla-temp-* dirs between Firefox runs or the box runs out of memory; (5) the scratch gate scripts are copied to lfc-workbench/gate-harness-2026.11.29/night-12.4/ in project files.

## Update 12.5 (9:30 AM Detroit): summary decimals fix, tester version 2026.12.05.0930
- Bug: Summarize gave sum, average, lowest and highest 10x too big on a number column where every value has one decimal (1.5 + 2.5 showed 40), and 100x too big with two decimals. Mixed decimals were right. Wrong since Summarize was added (PR 36, 2026.11.14.1108).
- Cause: such columns are kept as whole numbers scaled by 10^decimals (src/ingest/infer.mjs); the group-by worked on the scaled numbers and never scaled the results back.
- Fix: one line in app/worker.js after the group-by divides sum/avg/min/max by 10^decimals for those columns (count and rate untouched). Found by the rebuild read-in thread's self-test.
- Checks: right numbers in Chromium 156, Firefox 158, WebKitGTK 2.52.6; Node tests 20 of 20; app self-test same as before (only the headless scroll check fails, as before). Taxi whole job in Chromium, 8 alternating runs: 2.64 s with the fix vs 2.67 s before; two identical copies of the old version differ by 1.8%.
- Owner card tap 12.5 9:27 AM: "Fix the live app now". Only this fix ships; the rebuild stays on its branch.
