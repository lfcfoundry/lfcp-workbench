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

Storing with nothing tapped ends later on taxi (6 runs): Chromium 3586 -> 3740 (+4%), Firefox 2737 -> 3200 (+17%), WebKitGTK 3083 -> 3669 (+19%). Import level. Stored files byte-identical, 9 of 9 (three tables, three browsers). Self-test 69/69, 69/69, 66/67 (the known import with no answer, below).

## Known problem, older than this change: a WebKitGTK import with no answer (blocks shipping)
- The self-test fails about 1 WebKitGTK run in 8 with "no answer in 120 s to import", on different checks. Seen on the old build (60a1fb2) and on an early build of this change, so this change did not bring it in.
- Loops of single imports do not show it: 354 with `hang.html`, 38 each with `cutloop.html`, on the old build.
- Not proven: `rbFlush` waits up to 120 s for an earlier store that never settles. Two places in owner.js can leave a helper's packing paused for good: `svHold` is not released when a Save ends while another step runs (`--busy === 0` is false), and a second `pjHold` inside 0.1 s loses the first one's `busy--`.

## How to race it
- Race page with a pause before every step: `rp.html ...&prewait=1500&thinkall=600`; collisions as the tester runs it: `&ds=nyc&tst=1&k=crash_date`. Quiet storing time: `&steps=none&hold=4000`. Stored-file fingerprint: `&sha=1`.
- Same against same: two copies of each build, alternating order.
