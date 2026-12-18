# Codex handoff: Workbench rebuild, lead 7 (Dec 18 2026)

Branch `claude/project-thread-ebqt7s` (lfcp-workbench), head fb61ef3 (was 1c4159d), pushed 6:35 PM Detroit (Fri Dec 18) after the owner's tap ("Push all seven"). The rebuild code lives in rb/. Every change has a hash switch that brings back the old way.

## What landed (oldest first)
- 671b198 (reopen v3): in Chromium and Firefox, the warm-up runs after the spare helpers are ready (R24). The filter can start early while helpers are still starting. Kept number columns are handed to the helpers.
- 1addacc, 5715786: first summary. A one-column label count is built from counts the helpers send. The filter warm-up runs in pieces, and joins are plain loops. The big label counts are waited on only when they are coming for that column (#nolcwill).
- 8ec4b58: filter after reopen counts the rest of a kept number column without branches (#oldcnt2).
- 1384db4: WebKitGTK helpers send the big label counts at their last import step (#nolcearly).
- f80c763 (try 9): WebKitGTK practises the number count at page load. The sort warm-up after import runs in pieces that give way to any request (#nocwwarm, #rswone).
- ce52eed (try 15): WebKitGTK import helpers practise the filter kernels, number count and sort on made-up data at page load (#nopwk, #nopwkrs).
- fb61ef3: the helpers' number sort gathers keys inside the WebAssembly module (rb/rsort.c `gat`) and sorts with 11-bit digits (`rsort11`), practised with the sort warm-up. It covers 4,096 to 4,000,000 rows (#nogsort).

## Checks
- Self-test rb/test-user.html passed on every commit: Chromium 156 62/62, Firefox 158 62/62, WebKitGTK 2.54.5 61/61.
- Same-batch races against live and Arrow (e-commerce and taxi, 3 browsers): the whole job and the first summary win. Saved files are byte-identical.
- Chromium sort step: taxi 12/14.5 vs 24/19.5 ms, e-commerce 10/11 vs 17.5/16 ms. Firefox and WebKitGTK are level.

## Open
- The sort step still loses to Arrow in all 3 browsers. The owner set it aside on Dec 18. Arrow keeps only the best rows and moves the full sort into Save; trying that here moved 8-25% of cost into Save.
- Owner desktop run (8 threads, Firefox 162): "at most 4 helpers" gave a faster first page than the default 7 (0.906 vs 1.200 s). A local change (one helper per core on 8+ thread desktops, #allthreads = old way) needs real-device tester arms before any push.
- Desktop misses to hunt: taxi first summary vs DuckDB, e-commerce all-rows import vs live.

## What the website and docs need when the rebuild ships
- README: first summary and reopen speed-ups, practice at page load in WebKitGTK, WebAssembly sort gather.
- Short changelog line for users; full changelog with tester version and PR number.
