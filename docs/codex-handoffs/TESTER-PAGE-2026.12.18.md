# Rebuild tester page: handoff for Codex (2026.12.18)

Scope: `site/rebuild-tester/` in this repo. Rules: never write the owner's real name (GitHub is JNFoo; PR text says "Requested by the owner"), no device names, no characters above U+00FF in shipped files, plain American English, say "tester version" not "stamp".

## What it is
A public page the owner runs on each device. It races the rebuilt Workbench against live Workbench, DuckDB-Wasm (1 thread and threads build), Arrow JS and Arquero on e-commerce and taxi data, first-page and all-rows modes, then prints a text report with whole-job medians, steps, Save, reopen and a same-answers check. Never publish Node speed numbers; speed comes only from real browsers.

## How it is built and published
- `site/rebuild-tester/index.html` is the page. Engine files live in a version-named folder `site/rebuild-tester/wb-<VERSION>/` (app, src, rb, vendor/lfcp, files.txt). It is made with `git archive` of the rebuild branch `claude/project-thread-ebqt7s` (pushed only by the rebuild lead).
- `wb-<VERSION>/rb/worker.js` line 1 is `/* build VERSION rebuild SHA */`. The page checks that stamp equals its own version (reads only the first 400 characters). Because the folder name changes every version, browsers fetch new files at once: no cache waits (owner rule, 8:13 PM).
- Publish: GitHub Pages workflow `Pages` runs on pushes to main touching `site/**`. After a merge, confirm the run succeeded, then that the live page and worker line 1 show the new version, then give the owner the link.
- Every changed file the owner gets needs a NEW version number (format YYYY.MM.DD.HHMM, Detroit time).
- Arm wiring in `index.html`: `RBW` (arm name to worker URL plus hash switch), `AR` (id, long label, short label), `buildRbJobs`. First-page mode adds arms with `main0.concat(...)`. Check with `node --check` on the extracted script before any launch (a stray ")" broke this three times).

## Versions
- 2026.12.18.2029 LIVE (PR 241, rebuild 4380b6d): page fixes below.
- 2026.12.19.1145 and 2026.12.19.1407 LIVE (rebuild 59653f5; 1407 added the held-out NYC collisions table and the #fgy / #nofgy arms). 2026.12.19.1424 IN CLOUD CHECK (same rebuild 59653f5): adds "Race your own file" (pick any comma-separated file up to 400 MB). Code: `profileCsv` picks the steps from the first 3 MB sample (text key with no empty cells, a text value held by 3 to 60 percent of rows, a number column's median as the threshold, the number column with most distinct values for the sort), `installMine` builds the table named `mine` for every engine (Workbench, DuckDB SQL, Arrow in-page config via self.MINE_ARROW, Arquero via self.MINE_AQ). The picked file is copied to browser storage as lt-mine.csv; the profile lives in sessionStorage (ltMineSpec). Cloud finding: on a file with empty number cells (/mnt/project-files/lfc-workbench/rebuild-2026.12.04/rb-bench/syn-empty-numbers-2026.12.19.csv) the rebuild keeps 5,480 rows where live Workbench, DuckDB, Arrow and Arquero keep 4,946 (the true count): a rebuild filter bug to find.
- Default now: at most 4 helpers on every device (`#allthreads` brings back threads minus one up to 12).

## Worker switches (hash on worker URL)
`#owners=N`, `#allthreads`, `#nospare`, `#idle2=2000`, `#norswarm0`, `#lcearly` (default now), `#nogsort`, `#nopwk`, `#big8`.

## Owner's page asks from tonight (all in 2029)
1. Start reacts at once: no silent hang, no repeat taps (fix: `STARTING` guard, `busy(true)` and a message before `verifyBuild()`).
2. Results show as runs finish (per round and table).
3. Show how many tests are left overall ("test N of M" or progress bar).
4. The "share of the fastest rival" panel uses the fastest OUTSIDE rival (base, thr, arrow, aq), never live Workbench.
5. No cache waits: link goes out the moment the page is proven live.
6. Arrow and Arquero Save is fair (columns copied inside Save); steps show milliseconds.

## Known cloud notes
- Cloud test machine has 4 threads, so pretend thread counts are breakage checks only.
- WebKitGTK 2.54.5 in the cloud has no `navigator.storage`, so the page stops at its first storage call. Do not add a memory fallback (it would change what is timed). Check it on the owner's desktop.
- Known stalls in checks: live Workbench Save and DuckDB threads build.

## Owner runs
Saved (no device names) under `/mnt/project-files/lfc-workbench/rebuild-2026.12.04/rb-bench/owner-runs/`: desktop 1824 (Firefox 162, 8 threads, tester 1754), laptop 1858 (Firefox 163, 16 threads, tester 1754), phone 2051 (tester 2029), laptop 2049 (tester 2029). Charts: `.../rb-bench/charts-2026.12.18/`.
Findings: rebuild wins whole job in every cell on every device now; misses are first summary on desktop/laptop taxi and reopen from the saved list on taxi (phone, 0.064 vs 0.059 s). Four helpers is best for e-commerce; eight may help taxi on 16 threads.

## Still owed
- Merge card for 2051 (owner must tap; relayed taps are not approval).
- Chart redo per `/mnt/project-files/project-rules/CHART-RULES-2026.12.04.md`: headline stating the finding, rivals, taxi, laptop run vs rivals. Chromium filter and Save question is settled level in one same batch (lead 8): drop it.

- 2026.12.19.1508 (rebuild 59653f5, part 4): Race your own file gets (1) a Loosen the rules checkbox, off by default (a text value repeating at least twice is enough; the page prints how often the value appears; no first-letter fallback yet, the owner decides), (2) zip files (the one CSV inside is unzipped in memory, 400 MB cap after unzipping), (3) MEMORY-ONLY MODE when navigator.storage.getDirectory is missing (WebKitGTK) or ?mem=1: picked file and built-in tables are held as File objects in MEMF, hosted()/getTaxiCsv()/ownFile()/getMine() branch on MEM, runNext() continues in the same page instead of location.reload(), the reopen-from-saved-list step is skipped, and the report prints a MEMORY-ONLY line. Times from this mode are not comparable with storage-backed runs.

- 2026.12.21.1445 (rebuild 59653f5): first-letter fallback in profileCsv (loose only, when no repeated value fits; filter on the derived pfx column in Workbench, substr/charAt/substring in rivals). Fixed: key rbns was used twice, so every 'shared-memory merge off' line in earlier reports was really #nospare; idle2 listed twice; same-answers check ignored blank columns; memory-only report no longer says fresh page.

- 2026.12.21.1515: rebuild 9cd9b79 (faster first summary by text key, faster first-letter add column), first-page arm rbfb (#nofirstb-wkkcwarm) on desktops with 8 or fewer threads. Page otherwise as 2026.12.21.1445.

- 2026.12.21.1740: rebuild da5c144; arm rbfb now #nofirstb-wkkcwarm-nocutq-nofp-nopile (older ways).

- 2026.12.21.1840: rebuild b2b3cb4; arm rbqe (#noqearly) in first-page mode; rbat arm dropped on >8 threads.
- 2026.12.21.1951 (rebuild 9c194ab, adds a Firefox #uqwarm arm): the page passes the worker address to RbHost.attach so Firefox helpers start with the main worker; one first-page arm in Firefox (#nopre) is the old way; the #noqearly arm is gone (confirmed on the owner's laptop).
- 2026.12.21.2058 (rebuild ec28fe7, adds uq timing lines for the collisions count): reopen from the saved list runs 5 times per run (0.7 s after the list, 3 s gap in Firefox); one first-page arm #nolistpre; the #nopre and #uqwarm arms are gone.
- 2026.12.22.0138 (rebuild 60a1fb2): arms #nodayw and #nobncand; pause test has no open step, first summary follows the import after 0.6 s; pause test on collisions (0.6 s before every step; rebuild, live, compressed Arrow); faster count by date and two failed-import fixes; arm #notscnt on collisions; phones run the default and #fgy twice more; reopen from the saved list 3 times; #nolistpre arm gone.
- 2026.12.22.1119 (rebuild d7b089a): arms #nopkaway (also in the pause test), #nofp1, #nodaywarm (collisions); date-count and helper-count arms gone; the page ignores the WebKitGTK 'nudge' message.
- 2026.12.22.1300 (rebuild d7b089a): pause-test switch arms on collisions #pkn=1, #nospare, #svw=1x16 and all three, timed up to add column.
- 2026.12.22.1651 (rebuild f7fbbc7): on phones a short slow-filter hunt (e-commerce: rebuild, #busylog, #busylog,askrev, #nofp1,busylog, live, 5 runs each; collisions with 0.6 s pauses: rebuild, #nogently, live, 4 runs each); filter reply times (fltTm) and Add Column times (dvTm) are in Raw. Laptop and desktop list unchanged. #busylog arms are not headline speeds.
- 2026.12.22.1828 (rebuild 84c3691): phone list: e-commerce filter check (rebuild 10 whole jobs, #rsbig 10 up to filter, live 5), taxi with 0.35 s pauses up to Save (rebuild, #noprestop,oldfordi, live, 4 each; Save limited to 15 s, shown as no answer), taxi and collisions whole jobs (rebuild, live, 3 each). Collisions 0.6 s pause and busylog arms dropped from phones.
- 2026.12.22.2158 (rebuild 96eaa4a): short lists, phone 33 runs, computer 81; rebuild and live 3 runs a side, rivals and all-rows 2; settled old-way arms and collisions pause test dropped; shop and taxi with 0.35 s pauses; a Save that errors or returns no file is a failed run; Start button shows the run count.
- 2026.12.22.2259: page only (rebuild 96eaa4a unchanged). Floating progress bar with four boxes, pause table, outside rivals back on phones (42 runs), shorter copied results.
- 2026.12.22.2349: rebuild 0a5b003 (zip reader now included). Pause runs add the old-way arm #idle2=1,prefilt=0,svh=0 (shop 2 runs, taxi 4). Phone 42 runs, computer 69.
- Rebuild tester 2026.12.23.1040: rebuild 660185e; each file is picked 3 seconds after the page opens; taxi short-pause runs; shorter lists (27 phone runs).
- Rebuild tester 2026.12.23.1422: rebuild 0046fdc (phone memory fix, early Save fix); paused taxi runs first; switch arms #nopqwarm and #noinfl.
