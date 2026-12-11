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

## Update 2026.12.10 (head c919a04; tester head 5e02655)
- Firefox 158 freezes a worker for good, sometimes, inside `new Worker()` when that worker starts its own helpers (minimal page: 59 of 600 loads froze; 0 of 600 when the page starts them). Fix: `rb/host.js` (`RbHost.attach(worker)`), inline in `app/app.js`, port shim at the top of `rb/owner.js`, `mkW()` in `rb/worker.js` (Firefox only, after the page sends `{type:'rbHost'}`; `#nohost` = old way). Every page that hosts `rb/worker.js` should call `RbHost.attach`.
- WebKitGTK import stall: helpers always read into two reused buffers (`readInto`).
- `rb/rbparse.c` is now in the repo (clang 18 build command in its header; byte-identical). Fixed decimals: trailing fraction zeros are not counted toward the 15-digit limit (only checked when a value is over 15 digits).
- Giant files (over 1.8 GB, no deviceMemory, not Firefox): small budget per helper, set-aside columns packed with lfc-pack (tier save, numberTrial), separate Save packers. 100x taxi finishes in WebKitGTK at about 7 GB.
- Open: exact sums for fixed-decimal averages (1 in 1000 SEC groups rounds the 4th decimal down); held-out saved-file open flow behind live on two files; early helper warm-up held (Chromium Save step slower).

## Update 2026.12.11, 1:58 AM Eastern (lead 3 hands off to lead 4)
- Branch head 70675c8. Frozen ship version 229521d (pre-1970 date-time columns saved as date text; lfc-pack 1.8.2 `ts` kind rejects values below 0).
- After 229521d: 832e37b (Save one-loop helpers), 4af950a (filter/derive one-loop helpers), e263643 (sort/count warm-up shaped only on e-com, taxi, FHIR; none when a file is picked at once), 70675c8 (rb/save.js + rb/savew.c: big Save rows packed in WebAssembly; module starts only at a real Save, idle warm-up plain JS). Saved bytes identical.
- Full handoff: /mnt/project-files/lfc-workbench/rebuild-2026.12.04/lead3/HANDOFF-rebuild-lead3.md.
