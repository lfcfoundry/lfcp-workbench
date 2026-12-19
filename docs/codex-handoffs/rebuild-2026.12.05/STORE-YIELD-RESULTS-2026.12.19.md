# Background store warm-up yield test — 2026-12-19

Status: research handoff for review. This note and the focused harness are suitable for a documentation-only PR; the application experiments did not pass the cross-browser performance bar. The owner handoff flags user operations arriving while idle prepacking and Save warm-up run on the same owner workers.

## Test setup

- Dataset: the Workbench e-commerce CSV fixture, gzip-compressed (7.47 MB; 541,909 rows).
- Browser: headless ungoogled Chromium 156.0.8078.79, four owner workers.
- Comparison: two fresh-profile runs per build from the same local server, using the same page and exact sequence: import, first page, wait 350 ms, group summary, wait 350 ms, add an hour column, save as LFCP, reopen and compare the first page. The idle delay deliberately puts the next action just after the 300 ms background-idle timer.
- The page checks row counts, the summary sample, derived hour values, saved row count, and exact first-page readback. The per-owner `w` value is message-to-operation-start delay; `warm: 1` snapshots that the Save warm-up was active when the operation started.

Harness: [`test-store-yield.html`](../../../site/rebuild-tester/wb-2026.12.18.2120/rb/test-store-yield.html).

## Results

Median of the two paired runs, milliseconds:

| Stage | Current baseline | Experimental warm slices |
| --- | ---: | ---: |
| Import complete | 525 | 532 |
| First page request | 4 | 4 |
| Group summary | 243 | 239 |
| Add derived hour column | 54 | 29 |
| Save LFCP after derive | 128 | 144 |
| Full workflow through reopen | 1,821 | 1,804 |
| Background stored copy complete | 1,721 | 1,708 |

For helpers that reported warm-up active during derive, their start waits were 36–51 ms on baseline and 17–23 ms with the experiment. The summary step still overlapped ordinary piece packing and did not show a consistent response-time gain. The initial usable page and full workflow time were effectively unchanged. The derived-column step was about 25 ms quicker in this deliberately timed overlap, while the Save step was about 16 ms slower (about 12%); two runs are too few to establish that Save delta precisely, but it crosses the handoff's 5% slowdown guard.

Both builds returned the same 541,909-row summary and saved/reopened the derived data with exact first-page equality. The final LFCP output was about 3.94 MB in each build.

## What the code revealed

`packBlockColumns` calls `dictifyColumns` synchronously on the whole input slice before the packer's existing between-block `_hold` can run. Adding a yield hook there did not reliably shorten the work already in progress. The long derive waits instead lined up with `RbSave.warm`: it packs one 131,072-row sample on an owner while the stored-copy queue remains pending.

The experiment splits that warm sample into 32 slices of 4,096 rows and checks for active user work or an urgent Save between slices. This reduced the measured derive delay when the warm-up was active, but the Save timing needs more evidence and may be affected when user actions repeatedly interrupt warm-up. The result is not ready to ship: the overall load did not become substantially earlier, and the possible Save regression has not cleared the stated guard.

## Decision and next evidence

Keep this as a measurement candidate only; do not promote it or open a PR yet. A scheduling change is justified only if repeated paired runs show materially shorter waits for both summary and derived-column actions, unchanged first-page and total completion time, and Save/prepack completion within the 5% guard. Repeat the focused workflow in Firefox 158 and WebKitGTK 2.54.5 only after the Save tradeoff is resolved; no broader benchmark campaign was run here.

## Follow-up: owner-worker blocking, Dec 19

The earlier 350 ms e-commerce probe was not representative enough for the reported device loss. I re-used the same isolated baseline and harness, then added the handoff's 1.5 s pause and the local 1.5-million-row taxi ZIP (28 MiB compressed, 163 MiB CSV). Each run used four owners in pinned headless Chromium 156 or Firefox 158; the sequence imported, read a page, waited, grouped by location, waited, derived the pickup hour, saved LFCP, reopened it and checked exact first-page values. One run per arm/browser is directional evidence, not a stable benchmark campaign.

| Browser | Arm | Summary | Add hour | Save | Whole workflow | Background stored copy | Stored bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium 156 | 16K baseline | 188 ms | 39 ms | 263 ms | 4,365 ms | 3,571 ms | 14,795,076 |
| Chromium 156 | 8K outer slices | 199 ms | 22 ms | 272 ms | 4,407 ms | 3,921 ms | 14,885,686 |
| Firefox 158 | 16K baseline | 93 ms | 27 ms | 273 ms | 4,599 ms | 3,837 ms | 14,795,076 |
| Firefox 158 | 8K outer slices | 68 ms | 9 ms | 278 ms | 4,579 ms | 4,116 ms | 14,885,686 |

All four runs reopened the saved file with exact first-page equality and the expected 1.5-million-row summary. The 8K slice gives a useful 17–25 ms reduction in the add-column step and a 25 ms summary reduction in Firefox, but it does not improve summary in Chromium. Background persistence takes 7–10% longer and Save is 2–3% slower. Whole-workflow time is effectively tied. The output grows by 0.6%. The background completion regression crosses the handoff's 5% guard, so this is not a validated default change.

I also checked 12K outer slices and 1 MiB internal blocks. Neither gave a consistent cross-browser improvement: 12K still made background completion 6–11% slower; 1 MiB internal blocks had sharply different summary/derive timing across browsers and made Chromium Save 11% slower. Those were single-run diagnostics and were not retained as application defaults.

I then kept the 16K outer slices and tested the scheduling change alone: background packing now waits on the packer's existing `_hold` points when a normal foreground operation is active (the baseline only held for Save). Two baseline and two candidate taxi runs per browser all passed the same saved-file readback. Medians:

| Browser | Arm | Summary | Add hour | Save | Whole workflow | Background copy | Bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium 156 | Baseline | 179 ms | 45 ms | 264 ms | 4,381 ms | 3,592 ms | 14,795,076 |
| Chromium 156 | Foreground-yield candidate | 205 ms | 39 ms | 271 ms | 4,410 ms | 3,611 ms | 14,795,076 |
| Firefox 158 | Baseline | 89 ms | 21 ms | 274 ms | 4,648 ms | 3,843 ms | 14,795,076 |
| Firefox 158 | Foreground-yield candidate | 83 ms | 11 ms | 269 ms | 4,601 ms | 3,769 ms | 14,795,076 |

The candidate helps Firefox, but Chromium's summary regresses 15% and its add-column result is inconsistent across the two runs. Overall time and background persistence remain nearly flat in both browsers. This fails the cross-browser requirement; do not promote the change on this evidence. The full Workbench self-test passed 62/62 in Chromium 156 and Firefox 158. WebKitGTK 2.54.5 was not installed in the pinned local browser area, so it was not qualified.

The follow-up traced the blocking deeper than the initial label-dictionary hypothesis. In the taxi data, the 8K and 16K runs show helpers waiting while a background piece is active (`pk` non-negative). Adding a cooperative yield inside `dictifyColumns` did not reduce those waits; the parsed taxi columns are mostly typed arrays and byte-offset views, while `dictifyColumns` only scans ordinary string arrays. The current 1.8.3 packer validates columns and writes a synchronous flat block, then yields through `MessageChannel`/`_hold` between blocks. The remaining candidate is to make that validation and/or block writer cooperatively yield within a block while preserving its existing boundaries and bytes. That is a focused packer change, but it needs a separate compatibility and browser review before implementation.

**Decision:** no candidate has passed the cross-browser bar. The 8K/12K and 1 MiB switches trade one delay for another; the 16K foreground-yield change helps Firefox but regresses Chromium summary time. The documentation PR contains only this report and the harness; application experiments remain isolated for Claude to review separately.
