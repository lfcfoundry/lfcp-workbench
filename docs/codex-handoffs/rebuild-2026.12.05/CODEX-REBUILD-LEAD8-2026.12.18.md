# Codex handoff: Workbench rebuild, lead 8 (Dec 18, 2026, 9:18 PM Detroit; updated Dec 19, 9:46 AM Detroit)

Requested by the owner: everything Codex needs to keep working on the rebuild if the Claude threads stop. Rules: never write the owner's real name (commits by JNFoo with a Co-Authored-By line, "Requested by the owner"); never name the owner's devices; any slowdown over about 5% in any step needs the owner's OK; nothing is pushed without the owner's OK.

## What is pushed (branch claude/project-thread-ebqt7s, head after this file: this docs commit on e4a4263)
- bb78d2b: big label counts sent at the last import step, and post-import sort practice in small pieces, in all browsers (old way: #lcwkonly, #rswwkonly).
- 5bad6d2: at most 4 helpers on every device (old rule threads-1 up to 12: #allthreads).
- 4380b6d: Chromium runs the made-up first-page read before the spare helpers' practice (fixes Chromium e-com reopen after Save, 75-150 ms down to 9 ms; old way #weafter).
- 56fa74a: docs. e4a4263: #big8 switch, OFF by default: files over 100 MB (#bigmb=N) get up to half the threads, at most 8, on 12+ thread machines. For owner device runs only.

- Pushed Dec 18 at 9:19 PM on owner taps: 649d701 (this handoff) and b910d49 (the timing lines below, as 9125189 cherry-picked; no behavior change).

## Local only (not pushed; bundle /mnt/project-files/lfc-workbench/rebuild-2026.12.04/lead8/lead8-2026.12.18.bundle)
- 9125189 (on e4a4263, branch l8-bigh): timing only, no behavior change. The summary answer (tm.hd) and the add column answer (tm.helpers) carry, per helper, w = ms the request waited before the helper started, ms = run time, pk/pq/idle = storing state. Self-test passed 62/62/61. A push card is open with the owner; if pushed after this docs commit, cherry-pick it.
- Dropped tries (no gain, keep for reference): 57d2c9e filter returns the first page's rows with its answer (FP1); 0f1f5cb number tests straight on the columns in JS (2x slower than the WebAssembly filter in Chromium taxi); 3418788 + 2ecf5d6 query answers with its first page in one reply (Chromium taxi filter 14-14.5 vs 13-13.5 ms, no gain).

## Results (owner devices, tester 2026.12.18.2000 and .2029, rebuild 4380b6d)
- Whole job (open, use, Save) wins every case against live Workbench, DuckDB-Wasm, Arrow JS and Arquero: 16-thread laptop Firefox 163 e-com first page 1.008-1.161 s vs live 2.07-2.41; taxi 1.39-1.45 vs live 1.99-2.04. Phone (Chrome 159, 7 threads) e-com 0.506 vs Arrow 1.000, taxi 0.745 vs live 1.337.
- Helper arms on the laptop (6, 8, no spares, idle practice after 2 s, no second sort warm-up) flipped between two runs: gaps under about 15% are run-to-run noise there. Defaults stay.

## Open losses (step level), with numbers
1. Taxi filter vs Arrow: cloud Chromium 13-14 vs 12 ms, cloud Firefox 12.5-13 vs 10 ms, phone 11 vs 9 ms. Stage timing (cloud Chromium): helpers 3.3-6 ms each (copy into WebAssembly memory ~1, mask ~1, kept-row list ~1, 13 pieces per helper); the coordinator waits 5-8 ms for all helpers; building the 60-row first page costs about 5 ms more. Ideas not yet tried: keep filtered number columns resident in WebAssembly memory (no copy), one fused kernel for two tests that writes kept rows directly, fewer bigger pieces per helper.
2. E-com add column on the laptop 97-112 ms vs live 48-52 (cloud 7-11 vs live 39; phone 40 vs Arrow 25, all-rows mode only 4-15). On the laptop, summary + add column end exactly when the stored copy finishes in 10 of 12 runs; likely a wait, not work. Timing lines 9125189 would show it on the device.
3. Taxi first summary on the laptop 47-75 ms vs live 29-35. Cloud: one helper often waits 11-15 ms for the request to arrive (message delivery, not practice work).
4. Taxi reopen from the saved list on the phone 64 vs live 59 ms.
5. Sort vs Arrow: set aside by the owner.

## Dec 19 device runs (tester 2026.12.18.2120, rebuild b910d49) and the cause of losses 2 and 3
- Phone (Chrome, 7 threads, 9:29 AM) and 16-thread laptop (Firefox 163, 9:35 AM): whole job wins 4 of 4 on both. Laptop e-com first page 0.545 s vs live 1.010, Arquero 1.126; taxi 0.701 vs live 1.195, DuckDB 2.874; all rows 0.513 / 0.679 vs live 0.845 / 1.173. Copies: lfc-workbench/rebuild-2026.12.04/rb-bench/owner-runs/ and lead8/owner-runs/. Do not compare across runs: the laptop ran about 2x faster on Dec 19 than on Dec 18.
- #big8 (8 helpers for files over 100 MB) is 26% SLOWER on laptop taxi (0.885 vs 0.701 s; first summary 70 vs 45 ms). Keep it off. The 6, 8 and old all-threads arms also lost on both tables.
- Step losses left: laptop e-com add column 33 vs live 29 and Arquero 27 ms; laptop taxi first summary 45 vs live 24 and DuckDB 14 ms; phone add column and first summary waits of 52-59 ms in some runs; phone taxi reopen from the list 67 vs live 53 ms.
- CAUSE (timing lines, both devices): the steps right after import arrive while every helper is in the middle of storing a piece of the table in the background (pump() in rb/owner.js; pk = piece being packed, idle = 0, stored = 0 in every run). One helper cannot start until its piece ends (w = 30-60 ms); the others start but finish at the same moment. On the laptop, e-com add column ends at 484 ms and storing ends at 485 ms. When no piece is running, the wait is 0-4 ms and the work 2-12 ms.
- FIX IDEA (owner chose "Leave it for Codex", Dec 19 9:46 AM): do not start a background store piece right after import or right after a step. Wait for a short real pause first (for example 100-150 ms with no request), or cut the store work into small slices that yield to a waiting request between slices. A Save that is waiting must still pack at once (the forced path). Race it on the device-style losses above in the 3 pinned browsers, two copies per build, 6-8 rounds, and watch import, Save and the whole job: storing later must not make Save slower.
- Dec 19 11:44 AM: Codex PR 243 (results note + rb/test-store-yield.html, no app code; targets main) tried smaller store pieces (8K: add column -17-25 ms but background store +7-10%, file +0.6%) and pausing storing during a foreground step (Firefox add column 11 vs 21 ms; Chromium summary +15%), 1-2 runs each. Lead 8 rebuilt the pause as switch #fgy (9c7c38e, pushed, OFF by default). Cloud Firefox 158, two copies, 6 rounds: no gain, because the device wait does not happen in the cloud (longest helper wait 2-5 ms). Next proof must come from an owner device tester arm with #fgy. Untried: wait for a real pause before starting a store piece.
- Dec 19 2:06 PM: 59653f5 PUSHED on owner tap: Firefox pauses storing during steps BY DEFAULT (#nofgy old way; #fgy turns it on elsewhere). Owner tester 2026.12.19.1145: laptop Firefox 163 e-com add column 61 vs 123 ms, steps after import 174 vs 259 ms (e-com), 277 vs 315 (taxi); desktop Firefox 162 taxi first summary 33 vs 76 ms, e-com level; watch desktop taxi Save 158 vs 149 ms. Desktop Chrome 159 with #fgy: level (e-com 0.555 vs 0.561 s, taxi 0.946 vs 0.971), so Chrome stays off until a phone run shows a gain. Open: desktop Chrome reopen from the saved list slower than live in 3 of 4 tables (taxi first page 66 vs 51 ms).
- Firefox note: e-com summary helper timing lines print empty on purpose (fast path with no helper parts).

## How to race (cloud, the 3 pinned browsers only: Firefox 158, ungoogled Chromium 156, WebKitGTK 2.54.5 "no DMA-BUF")
- Browsers: knowledge-base repo, branch browsers, run install.sh. Race page: zip-open-switch/harness/ship.html (fair-filter copy: lead8/runs/ship-fair-filter.html). Plain CSVs needed at /data/ecom.csv and /data/taxi.csv (unpack the repo's .gz and .zip).
- Build a commit into a site folder: lead7/runs-2026.12.18/mkbuild.sh NAME REF. Open /ship.html?arm=NAME&wb=NAME&wp=rb/worker.js&h=x&rm=first&prewait=1500&ds=taxi (add host=1 for Firefox/WebKitGTK; rivals: rival=arrow|duckdb|arquero). Two copies per build, 6-8 rounds, alternate order, judge the whole job; self-test /BUILD/rb/test-user.html?post=1 must pass 62/62/61.
- Speed numbers only from those browsers, never from Node. Owner devices decide device defaults (tester page https://lfcfoundry.github.io/lfcp-workbench/rebuild-tester/).
