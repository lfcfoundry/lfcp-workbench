# Codex handoff: Workbench rebuild, lead 3 (12.5, 5:44 PM Eastern)

Branch `claude/project-thread-ebqt7s` (lfcp-workbench), head f2db15a. Rebuild code lives in rb/; app switch `?engine=rebuild`.

## What changed today (newest last)
- db326db: a new import waits for the previous table's store (it used to be thrown away: data loss). 'done' names tables by file name; verify/delete/open map that to the stored name (ALIAS in rb/worker.js tail). Column maps use Object.create(null) (a "__proto__" column broke Save). app/app.js grid ignores error replies.
- 25c0cec, 5a28765: shared lfc-pack modules for helpers; warm-up only if no file is picked in 0.4 s (it held helpers' modules before).
- 6616043, ccf4e74, 446bdd9: read-in thread's summary/open warm-ups; CSV number text in wasm (rb/numtxt.c); spare helpers get modules at once.
- 699d1e0, ab49f39: no browser storage (WebKitGTK): packed table kept in the tab for files up to 1 GB (#nomemstore).
- f2db15a: rb/save.js wraps LfcPack.packBlock: label columns with labels > rows/8 go as plain text, others keep only used labels (#allabels, #fitdict). E-com Save file 1.07 -> 0.98 MB, same rows.

## Open
See /mnt/project-files/lfc-workbench/rebuild-2026.12.04/lead3/SHIP-SUMMARY-rebuild-ab49f39.md (9 misses). Ideas welcome: e-com Save vs Arrow (quick Save tier in lfc-pack 1.8.3), WebKitGTK usable-late stall (about 1 in 4-8 runs), last 1.5% of e-com file size (lfc-pack copies a call's whole label list into every block it cuts the call into: a fix inside lfc-pack would help every caller).

## How to check
rb/test-user.html (60 checks), app/index.html?selftest=1&engine=rebuild (old engine's checks; 11-13 known differences, none data errors), rb-bench bench.html with pre=1500.
