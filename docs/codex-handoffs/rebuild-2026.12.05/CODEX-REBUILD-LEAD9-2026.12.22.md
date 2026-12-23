# Workbench rebuild, lead 9: tapped steps go ahead of background storing (2026.12.22)

Branch `claude/project-thread-ebqt7s`, on top of 60a1fb2. Live Workbench is unchanged until the owner taps a ship card. Older notes: CODEX-REBUILD-LEAD8-2026.12.18.md.

## The problem
- After an import the helpers store a packed copy of the table in quiet time. A step tapped about 0.6 s after the import waited for that work: collisions first summary 249 to 448 ms in Firefox and Chromium, live 21 to 30 ms.
- One background `LfcPack.packBlock` call holds a helper 0.1 to 0.7 s with no gap inside. Pauses between pieces, or the `#fgy` pause between inner blocks, cannot help.

## What changed (rb/owner.js, rb/worker.js)
- Packing for the stored copy runs in short-lived workers of its own (`usePk`, `dropPk` in worker.js; `packAway`, `pkServe`, `pkOff` in owner.js). A helper copies one piece's cells (a few ms) and sends them over a MessagePort. The same `packBlock` call runs on the same cells, so stored files are byte-identical. A Save that is waiting still packs in the helper. If a packer dies, the helper packs the piece itself. `#nopkaway` = old way, `#pkn=N` = how many packers.
- As many packers as helpers, less where the memory rule leaves no room. They end when the stored copy is made.
- Save's warm-up: 8 packs of 1,024 rows with gaps, stopped by a step (`#svw=KxN`, `#svw0` = one whole pack).
- The main worker's reading practice runs in pieces that wait while a step runs, and skips the number trial, which compiled a large module in one go (0.2 to 0.35 s in WebKitGTK; `#wemtry` = old way).
- WebKitGTK: the main worker's reading practice runs before a file is picked. After an import, the first new array it made set off the browser's memory clean-up, one block of 0.25 to 0.45 s that landed on whichever step came next (Filter, Sort or second summary). `#welate` = old way.
- The row copy's practice runs one call at a time (`#locwarm1` = all at once).

## Tried and dropped
- Spare helpers as packers: a reopen after Save got slower (taxi, Chromium 14-17 to 45-66 ms, Firefox 7-12 to 32-39).
- Fewer packers, or starting with few and adding more later: storing ended about 1.1 s later on taxi, and reopen got slower.
- Holding the main worker's practice until storing ends: reopen 84, 66 against 36, 20 ms.

## Results
Cloud machine, 4 threads, Chromium 156 / Firefox 158 / WebKitGTK 2.54.5 (no DMA-BUF), two copies of each build. Build 5077fc8 against 60a1fb2 and live. Middle run, ms, old -> new (live).

With a 0.6 s pause before every step (collisions and taxi 6 runs, e-commerce 4):

| Table, browser | First summary | Add Column | Whole job |
|---|---|---|---|
| Collisions, Chromium | 502 -> 63 (21) | 11 -> 53 (8) | 777 -> 390 (945) |
| Collisions, Firefox | 244 -> 54 (24) | 10 -> 41 (5) | 656 -> 487 (853) |
| Collisions, WebKitGTK | 163 -> 54 (36) | 93 -> 37 (8) | 599 -> 452 (2351) |
| Taxi, Chromium | 209 -> 91 (44) | 35 -> 41 (37) | 942 -> 779 (2117) |
| Taxi, Firefox | 218 -> 54 (31) | 32 -> 29 (58) | 1029 -> 891 (1916) |
| Taxi, WebKitGTK | 139 -> 55 (150) | 59 -> 50 (93) | 1390 -> 918 (3394) |
| E-commerce, Chromium | 219 -> 79 (72) | 20 -> 46 (39) | 537 -> 386 (1181) |
| E-commerce, Firefox | 56 -> 72 (8) | 12 -> 30 (26) | 549 -> 523 (1010) |
| E-commerce, WebKitGTK | 50 -> 73 (94) | 37 -> 31 (48) | 534 -> 483 (1650) |

Without pauses the whole job is within -16% to +5%.

Losses that stand: Add Column after a pause on collisions and e-commerce in Chromium and Firefox; e-commerce first summary after a pause in Firefox and WebKitGTK; Firefox collisions reopen after a pause 8 -> 20. The packers use the threads the step wants on a 4-thread machine; machines with more threads have not been measured. The first summary after a pause still loses to live in 7 of 9 cases.

Storing with nothing tapped ends later on taxi (6 runs): Chromium 3586 -> 3740 (+4%), Firefox 2737 -> 3200 (+17%), WebKitGTK 3083 -> 3669 (+19%). Import level. Stored files byte-identical, 9 of 9 (three tables, three browsers). Self-test 69/69, 69/69, 66/67 on 5077fc8 (the import with no answer, fixed below), 69/69/67 on 2452987.

## Fixed: a WebKitGTK import that now and then never answered (older than this change)
- Sign: the self-test failed about 1 WebKitGTK run in 8 with "no answer in 120 s to import", on 60a1fb2 too. In 6 of 24 runs a helper was stuck for 6 s or longer; most recovered before the 120 s limit.
- Cause: not storing. The helper's own code arrived late (7.9 s and 120 s in two logged cases), at the moment a page timer ran. My reading: WebKitGTK passes a nested worker's scripts through the page's thread, and that thread sleeps through the delivery.
- Fix (rb/worker.js, WebKitGTK only): while a request from the page has no answer, the worker posts an empty `{type:'nudge'}` to the page after 60 ms, then 120, 240 and every 500 ms. A page that uses rb/worker.js must ignore message types it does not know (app.js does). `#nonudge` = off.
- Proof: 17 of 17 WebKitGTK self-tests clean, no helper later than 2.9 s (those are the test page's own busy moments). Self-test 69/69/67. Speed level: taxi import 702 -> 682 ms (20 runs), taxi whole job 983 -> 1006, collisions whole job 429 -> 433 (12 runs).
- Did not help: asking the helper itself to answer (it stuck again, run 8 of 9).
- Seen while reading, not fixed and not shown to matter: `svHold` in owner.js is not released when a Save ends while another step runs, and a second `pjHold` inside 0.1 s loses the first one's `busy--`. Either would pause that helper's storing for good.

## How to race it
- Race page with a pause before every step: `rp.html ...&prewait=1500&thinkall=600`; collisions as the tester runs it: `&ds=nyc&tst=1&k=crash_date`. Quiet storing time: `&steps=none&hold=4000`. Stored-file fingerprint: `&sha=1`.
- Same against same: two copies of each build, alternating order.

## Later the same morning (5879bfc)
- First summary by a date column: the main worker's join by days (`dayKeysMerge`, `bnTop`, `dayText`) ran in slow first-run code. `warmDays` practices it on made-up days 0.4 s after the page opens, only while no file is picked. `#nodaywarm` = off. Not in WebKitGTK, where it gave nothing (cricket dates 29.5 ms without, 33 with).
- Filter: the helper that holds block 0 sends the cells of its first kept rows with its count, so the first page needs no second ask (`FPG` in worker.js; `#nofp1` = off). About 1 to 2 ms on taxi, 0 to 1 ms on collisions.
- Race fix: the DuckDB arm now does the same job as Workbench (first 1,000 groups, ties by text, rows read out, summary before the filter). Before, it returned 10 groups after its filter and sort had already run.

First summary, middle ms, before / after / DuckDB-Wasm 2.0.1 on one thread:
| File, column | Firefox 158 | Chromium 156 | WebKitGTK 2.54.5 |
|---|---|---|---|
| Collisions, crash_date | 25 / 15 / 30.5 | 32.5 / 23.5 / 77.5 | 30 / 27.5 / 71.5 (practice on, since turned off) |
| Cricket (held out), start_date | 20 / 17.5 / 35 | 25 / 16 / 78.5 | 29.5 / 33 / none (practice since turned off) |
| Cricket, striker (text) | 13 / 13 / 34.5 | 11 / 12.5 / 70 | 25 / 24 / none |

- No DuckDB time in WebKitGTK on cricket: "Parquet file is likely corrupted" on reading its own saved file, 12 of 12 runs.
- Whole job with Save and reopen, practice off / on: collisions with the file picked at once 726 / 725.5 (Firefox), 638.5 / 646.5 (Chromium), 786.5 / 763.5 (WebKitGTK). Taxi 835 / 839.5, 804.5 / 810.5, 851.5 / 882.
- Self-test on 5879bfc: 69, 69 and 67 checks, none failed.
- Taxi filter against Arrow: Firefox 11 against 11.5, Chromium 13 against 12 (behind), WebKitGTK 14.5 against 17.5. Collisions filter 7.5 to 13 against 4 to 8.5 (behind in all three).
- First summary 0.6 s after an import still trails live on 4 threads: collisions 50, 46, 62 against 20, 18, 33 (Firefox, Chromium, WebKitGTK); taxi 56.5, 79.5, 39 against 27, 35, 96. The wait moves between message delivery, helpers and join from run to run, which fits packers and helpers sharing 4 threads. Not proven; needs a run on a device with more threads.

## Fix: Add Column stall in WebKitGTK (edbad96, on top of d7b089a)
- d7b089a: Add Column 0.6 s after a summary took 0.64 to 0.82 s in 5 of 30 WebKitGTK runs, 0 of 30 with `#nopkaway`. The helpers had answered in under 60 ms; the main worker was held.
- Cause: the page-load practice (`warmEarly`), cut short by a picked file, went on at the first quiet moment, and its memory clean-up landed on the next tap. The sooner the file is picked, the likelier: at 0.9 s the middle Add Column was 450 ms.
- Fix: in WebKitGTK the rest of the practice goes on only after 2.5 s with nothing asked (`weGap`, `#weq=MS`, `#weq=1` = old way).
- WebKitGTK 2.54.5, pushed / fixed, middle (worst) ms, 0.6 s pauses: Add Column on collisions, file picked at 0.9 s, 450 (652) / 51 (92), 14 runs each; at 1.5 s 53.5 (537) / 37.5 (73), 12 runs each. Whole job with Save and reopen: collisions 536 / 487, taxi 862 / 873.5, e-commerce 491 / 486, taxi picked at once 1548.5 / 1405.5. E-commerce reopen 9 / 12.
- Self-test 69, 69, 67 checks, none failed.
- Still open: taxi picked at once, one Filter of about 0.5 s in 10 runs on both sides (534 pushed, 455 fixed).
- Tried and dropped: ending the packers when a step is tapped (`#pkkill`): Chromium whole job with pauses 391.5 to 447 (collisions), 770 to 848 (taxi).

## Add Column after a pause, part 2: storing's own preparation (lead 10, on top of d8da10e)
- With 4 helpers (`#threads=5`) and a 0.6 s pause, Add Column on collisions took up to 0.5 s in Chromium. `#busylog` showed three jobs that ran in one go in quiet time:
  1. `RbParse.packCols` made a whole shard ready before its first piece was copied. Now `packColsGen` in steps of 2,048 rows (`packAwayGently` in rb/owner.js); a shard that changes meanwhile is made in one go as before.
  2. Save's practice packed all columns at once. Now 4 columns a pack, with a stop before each (`__WG` in rb/save.js).
  3. The main worker's reading practice packed 16,384 rows of 7 columns at once. Now column by column (`warmEarly` in rb/worker.js; WebKitGTK keeps the old way there). Without this part, Firefox's online shop Add Column went from 33.5 to 71 ms.
- `#nogently` = old way for all three.
- 0.6 s pauses, 8 runs a side, d8da10e / fix, middle ms. Add Column on collisions: Chromium 156 65 / 55.5, Firefox 158 27.5 / 14, WebKitGTK 2.54.5 51 / 28 (live 6.5, 4.5, 7). Taxi 37 / 35, 30 / 27, 47.5 / 38.5. Online shop 33 / 31, 26.5 / 28, 36.5 / 25.5.
- Slower after a pause: taxi filter Firefox 18 / 23, Chromium 15.5 / 20.5; taxi first summary Firefox 59 / 72.5; collisions filter 9 / 13.5 and Save 16 / 21.5 in Firefox.
- Without pauses the whole job is within about 5% (taxi repeated with 12 runs a side: Firefox 825.5 / 819, WebKitGTK 942 / 912). Storing ends within 3%. Stored files byte-identical, 9 of 9. Self-test 69, 69, 67 checks, none failed.
- For the next phone run: `#busylog` (gaps in the helpers and the main worker, with the jobs begun in them), `#askrev` (helpers asked last to first), and `tm` on the reply to a filter (each helper's wait and work).

## Lead 10, second part (Dec 22): sort soon after a filter, and the phone's slow shop filter
- `rb/worker.js` `prePack`, `rb/save.js` `saveView`/`stopJob`: the Save made ahead stops when a step comes in (message `svStop`; helpers drop unpacked pieces, late blocks are ignored). `#noprestop` = old way.
- `rb/worker.js` `fileOrder`: a filtered view's file order is built from whole runs for fresh imports too, and returns each helper's own list (`PS`, `PR`) so Save's plan copies it. `#oldfordi` = old way.
- `rb/owner.js` `rsWarmStep`/`rsWarmHalf`: Chromium's sort practice uses 2,048 rows, 4 rounds, the two sorts in separate tasks (was 8,192 rows, 3 rounds). `#rsbig` = old way. Firefox and WebKitGTK already use 128 rows.
- Phone run of Dec 22, 5:02 PM on f7fbbc7: 7 of 20 shop filters took 41-75 ms; one helper started 36-66 ms late, held by one practice round. `#nofp1` is not the cause.
- Sort 0.35 s after a filter, middle ms, before vs after (live): taxi WebKitGTK 157 vs 59 (30), Chromium 122 vs 59 (17), Firefox 202 vs 73 (17); e-commerce 91 vs 36 (29), 67 vs 41 (24), 116 vs 57 (18). Still behind live: building the row order and one pack already begun.

## Lead 10, third part (Dec 22): Save tapped soon after opening a file
- Cause: the workers that pack the stored copy shared the cores with the Save, and the Save made ahead yielded to steps with a 4 ms timer even after Save was tapped.
- `rb/worker.js` `pkHold`/`relAhead`/`relLate`: while a filtered or sorted view is saved, ahead or on a tap, those workers start no new block or piece. When a step stops the Save made ahead they go on at the next quiet moment, after 1 s, or when a whole-table Save needs them. `rb/owner.js` `pkHeld`, `pkServe`. `#nopkhold` = old way, `#nolaterel` = go on at once.
- `rb/save.js` `rushJob`, `yieldNow`: a tapped Save makes the ahead-made one stop yielding, and its yields use a message instead of a timer. `#norush` = old way.
- Filter, sort, Save 0.35 s apart right after opening, Save middle ms, before vs after (6 runs a side; WebKitGTK taxi 16): WebKitGTK e-commerce 350 vs 223, taxi 352 vs 252; Chromium taxi 153 vs 120; Firefox e-commerce 84 vs 45, taxi 133 vs 114, collisions 133 vs 73.
- Phone run of Dec 22, 7:21 PM on 84c3691: shop filter 5.5 ms middle, 20 worst (`#rsbig`: 5 of 10 runs over 30 ms), so the smaller sort practice is proven. Add Column on taxi after a 0.35 s pause took 185-239 ms in 4 of 8 rebuild runs; helpers were done in 19 ms, cause not proven.

## Lead 10, fourth part (Dec 22): sort and Save failing with "Cannot allocate Wasm memory" (Chromium)
- Chromium lets one tab hold about 124 WebAssembly memories. The helpers' sort practice made a new one in every round and dropped it (up to 8 per helper), so quick steps right after a file is picked ran out: e-commerce, 4 helpers, steps 0.35 s apart, 11 of 16 runs failed on a9369a8's code; f7fbbc7 failed 2 of 6 sorts.
- `rb/owner.js` `rsPrac`/`rsEnd`: one memory for all rounds, dropped at the end. `#rsleak` = old way. 0 of 28 runs failed (e-commerce, taxi, collisions).
- `rb/owner.js` `rsInst`: with no room left, a tapped sort uses the JavaScript radix sort. `#rsnomem` = test it (sort 82 vs 38 ms, same saved bytes). Set to 16 threads on the 4-core machine: 4 of 4 sorts failed with the first part alone, 0 of 8 with both.
- Still tight at 16 threads: counted 9-10 memories per helper (`MEMPER` in rb/worker.js says 9), 126 or so in all. Raising it costs a helper or two; measure on a real 16-thread machine first.

## Lead 10, fifth part (Dec 22): the main worker's practice waits for real quiet
- `rb/worker.js` `weGap`, `CEQ`: once a file is picked, the made-up reads that practice a reopen go on only after 1 s with nothing asked (Chromium, Firefox; WebKitGTK keeps 2.5 s). They held the main worker 54-141 ms in one piece and a first summary tapped 0.35 s after opening waited. After a Save they go on at once. `#ceq=1` = old way.
- `warmEarly`: the first two rounds go column by column until a Save. `#bigprac` = old way.
- Chromium, 4 helpers, steps 0.35 s apart, whole job before vs after (8 a side): e-commerce 574 vs 453 ms, collisions 549 vs 474, taxi 798 vs 744. Firefox 6 cases level except e-commerce with pauses 735 vs 477 (6 a side). Without pauses level.
- Cost: reopen 1.5 s after a Save with no pauses, Chromium taxi 19 vs 26 ms, e-commerce 17 vs 20, collisions 27 vs 22 (10 a side).

## Lead 10, sixth part (Dec 22): quiet-time jobs start later
- `rb/worker.js` `setIdle`, `HEAVYQ`: the helpers' quiet jobs and this thread's warm-ups start 1.5 s after the last answer, not 0.3 s; a step tapped 0.35 to 1.2 s after another met them. `#idle2=1` = old way.
- `PREF`: a view that is only filtered gets its Save made ahead 0.4 s later, because a sort usually comes next and threw that work away. `#prefilt=0` = old way.
- `SVH`: right after a Save the spare helpers and the reading practice start at once (a reopen often comes next). `#svh=0` = off. A new import resets `savedOnce`.
- Steps 0.35 s apart, whole job before vs after: Chromium (4 helpers, 8 a side) e-commerce 664 vs 527 ms, collisions 597 vs 471, taxi 1191 vs 871; Firefox (6) 737 vs 463, 748 vs 470, 1038 vs 845; WebKitGTK (6) 845 vs 699, 755 vs 682, 1310 vs 1012.
- Cost: a step at about 2 s can meet the jobs now. Chromium e-commerce first summary 19 vs 34 ms, sort 10 vs 16 (6 a side); taxi sort 15 vs 23 (10 a side). A Save 0.35 s after a filter is level (Firefox taxi 96 vs 143 with 5 a side did not repeat: 203 vs 179 with 10).

## Lead 10, seventh part (Dec 23): imports with every row right
- `app/worker.js`: files that are not text are refused with a plain message (`notTextKind`); Arrow and Feather open (shared label tables are copied); Excel and ODS open in WebKitGTK (large pieces are copied in parts); a text column with more than 65,535 different values opens from Arrow, and from Parquet files the older reader takes.
- Bug in every rebuild version up to 0a5b003, not in live: a CSV of several pieces with a few stray quotes (`12" pizza`) lost rows without a word (293,643 of 300,000 with one stray quote every 5,003 rows). The splitter counted every quote; the reader opens a quoted cell only when the quote is the first character of the cell. Also fixed: rows running more than 64 KB past a split were cut short; .gz and .zip CSVs were split at any line break, also one inside quotes.
- How it works now: `rb/rbparse.c` reports `open_quote` (the piece ended inside a quoted cell). The first piece begins at a row, so when no piece before the last ended open, and each piece began where the one before ended, every piece began at a row (`doImport`, rb/worker.js). Only on a miss the helpers scan the file once for the exact quote states (`qscan`, `RbUnpack.qEnd`) and it is read again; a .gz or .zip is unpacked again and cut with `Acc.rowEnd`.
- Dead end: working out the quote states of every piece up front (about 60 ns a quote) doubled the collisions import (0.28 to 0.56 s, Chromium).
- Dropping the old byte-by-byte quote count in JavaScript made imports 2-31% quicker (Chromium taxi usable 0.74 vs 0.85/0.90 s, collisions .gz 0.32 vs 0.44/0.38 s).
- `rbparse-shm.wasm` build flags are now in the header of `rbparse.c` (the committed file was reproduced byte for byte before the change). Its heap base moved 759120 -> 759136 (`SHMTOP`, owner.js).
- Test page: 176 files (row starts on splits, uneven rows, no last line break, stray quotes, cells up to 1,500,000 characters, line breaks in quotes, .gz and .zip copies), every cell compared.
- Tried and dropped: spare helpers one at a time until the first Save. Reopen after 0.35 s pauses was quicker (shop 8 vs 14-28 ms), but the taxi sort at 2.5 s pauses was slower (32 vs 21, then 31 vs 28.5 ms). Kept on local branch l10u only.
- Timing rule: pick the file 3 s after the page opens (`lst=1&prewait=3000`). A pick at 0.35 s falls just before the helpers are made ready and gives numbers no person sees; use it only to look for failures.

## Lead 10, eighth part (Dec 23): kept tables, and the timing goes back
- Bug in 0a5b003: `setIdle` told the helpers that the page is quiet only inside `heavy()`, after a look at `PKW`; those packers stay until the table is stored, and storing waits for that message. An imported table was never stored before a Save, and the next import waited for the whole store. The message now comes first.
- Two new checks in `rb/test-user.html` (`kept`): an imported table opens later with every cell without a Save; a second file opens about as quickly as the first.
- With storing working, the later timing (sixth part) is a win only for steps 0.35 s apart (Chromium whole job: e-commerce 455 vs 619 ms, taxi 979 vs 1194, collisions 411 vs 586) and a loss at 2 s (583 vs 421, 947 vs 746, 333 vs 316). `HEAVYQ`, `PREF` and `SVH` are off again; `#idle2=1200,prefilt=400,svh=3` = the later timing. The sixth part's 2 s and 4 s numbers were taken while storing never ran.
