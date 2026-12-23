# Project status

## Current state

LFCP Workbench is a browser-based data multitool for ingestion, pipelining, and analysis. It has a working import page (`app/`) that imports local CSV, TSV and other formats into LFCP datasets in OPFS, with browsing, sort, filter, group-by, derived columns, CSV export, and Save to an LFCP file. There is no build step: the page is a classic Worker plus plain HTML. A hosted laptop race tester (`site/laptop-race-tester/`) races Workbench against DuckDB-Wasm on real files and is published through GitHub Pages. Statements in architecture documents distinguish established direction from proposals.

Browser coverage: Chromium and Firefox are the priority and are checked before every merge; WebKitGTK is checked too, but it has no OPFS, so there the page keeps data in memory for the tab. The 3-browser check, the 5% total-time rule and the alternating old/new comparison method are described in [`DEVELOPMENT.md`](DEVELOPMENT.md).

## Recent changes (2026-12-23)

- LFCP format 3: the live app opens format 3 files and Save downloads format 3, through a helper worker (`app/f3.js`) running LFC-pack 2.0. Its own browser copies stay format 1 (LFC-pack 1.4.1). Format 2 is retired and refused. Decimal columns are written as real decimals, so other readers (Python, Go) see 1.25, not 125. The Save is made ahead after 2 s of quiet; a Save tapped right after a step takes about twice as long (accepted by the owner).

## Recent changes (2026-12-03 to 2026-12-04)

- LFC-pack 1.4.1 (format-1 build) replaces 0.14.10 in the import and helper workers. The import copy, Parquet imports and Save pack without the number trial (same bytes as before, old speed); after a Save to browser storage and 3 s of quiet, an idle repack with the trial on makes the file smaller (e-commerce Save file 6.9% smaller, every cell identical) and stops at once on any page message. The older library stays for the tester links `lib=old` and `lib=cmp`.
- Save fixes: the Save builds its file in memory while the import stores; spare helper warm-up answers no longer count as Save blocks (this stalled Save on many-thread Firefox); the import's pack workers can hand over during a Save (Chromium Save 15% to 28% faster).
- Parquet: files with decimal columns show their table before the stored copy finishes; faster date text; the tester races DuckDB on Parquet.
- Small number sorts (65,536 filtered rows or fewer) take the full radix sort; the first group-by on a text key while the import stores builds its ids in a small wasm module (Chromium about 40% faster).
- Backed out: a JS version of the group-by ids (slower on a quiet machine). Not merged: idle warm-ups for all browsers (Firefox e-commerce about 7% slower); a Chromium-only version is gated and waits for the owner's laptop run.
- Details, gate numbers and test methods: `CODEX-2026.11.29.md`.

## Recent changes (2026-11-27 to 2026-11-28)

- Date filters compare epoch seconds, so date-only filters no longer shift with the browser time zone and run in tens of milliseconds.
- Save borrows the import's idle pack workers, gathers rows and writes with synchronous file handles, and warms up for a failed Save; on pages that are cross-origin isolated with 6 or more threads it uses parallel Save with shared memory (tables over 5 million rows skip the shared copies to keep memory down).
- Dictionary ids (text columns kept as codes when up to 35% of values are distinct) are on by default; number and date columns keep the 5% rule.
- Filters: the filter loops are warmed up at import start (not in Firefox), a dictionary filter plus a number filter run in one pass, and a rare-value filter switches to an exact-size pass after a 1,024-row sample.
- Parse helpers by device: phones with 6 or more threads and 8 GB use 4 parse helpers; Parquet pack helpers are capped at 4 per group above 8 threads, because 8 helpers ran out of memory on a 16-thread Firefox laptop.
- The tester raw lines show Save's own split (gather, pack, warm, parallel on or off).
## Completed work

- Established project purpose, intended browser-local/offline direction, architecture boundaries, and open decisions.
- Preserved the first LFCP feasibility spike at `experiments/lfcp-first-spike/`. It reads selected CSV, TSV, and JSONL files in bounded slices, writes through the pinned LFC-pack stream writer to OPFS, and displays a bounded sample/profile. It remains experimental.
- Preserved browser qualification harnesses and benchmark records under `experiments/lfcp-first-spike/validation/` and `benchmarks/results/`.
- Preserved the separate LFC-pack 0.4.19 empty-string flat-writer investigation under `experiments/diagnostics/` and `experiments/fixes/`, including source proposal, candidate artifacts, negative controls, tests, Phase 11 package, and Phase 12 issue draft.
- Preserved the Phase 14 readiness audit on the JS-modules Codex handoff branch. It marks the issue draft ready for submission and production integration NO-GO; no external submission is authorized by that status.
- Pinned LFC-pack 0.4.19/API 0 with provenance and notices under `vendor/lfcp/0.4.19/`.

## Experiments and evidence

The first spike has no standalone Git history. Its original source directory was retained outside this repository. A byte-preserved copy now lives at `experiments/lfcp-first-spike/original-standalone/`; the adjacent integrated experiment is retained separately, including its existing changes. The snapshot's LFC-pack artifact is kept as a duplicate rather than silently deduplicated, and its hash matches the canonical repository vendor artifact. See both READMEs for their respective paths and limits.

The LFC-pack investigation is a separate engineering workstream, not the entire Workbench product. Its evidence includes Phase 1–14 materials distributed across the project records and the JS-modules handoff. Browser qualification is limited to the reported Android Chrome environment; Firefox and WebKit remain unqualified. Candidate results do not establish production readiness or reproducible provenance for the historical upstream Wasm.

## Tests and verification

The repository has Node test files under `tests/` (run each with `node --test tests/NAME.test.mjs`) covering ingestion, queries, sort, export, decimals, dictionary and null planes, group-by and more, plus browser runs through `tests/browser-run.py`. CI is limited to two GitHub workflows: Pages (deploys the site and tester) and auto-release. There is no build command. Speed claims come from alternating old/new runs in Chromium, Firefox and WebKitGTK on the cloud test box and from owner runs on a laptop and an Android phone; the cloud box has 4 threads, so branches that need 6 or more threads are only verified by owner runs.

Run instructions and the results of migration-time checks are in [`DEVELOPMENT.md`](DEVELOPMENT.md). A test expected to reproduce a vendor defect must be interpreted using its documented expected result, not simply as a pass/fail indicator.

## Technical debt and limitations

- The Workbench does not provide SQL, planning, visual transformations, general expressions, or bounded whole-operation memory. Memory limits were hit in Firefox on very large files (Wikimedia 15.3 million rows, a one-row-group Parquet file), and the fixes are caps by row count and helper count, not a general memory budget.
- OPFS storage is origin-local and subject to browser permissions, quota, and eviction. There is no durable checkpoint/recovery contract or cross-browser guarantee.
- LFCP schema, compatibility, streaming, integrity, and completion semantics are unsettled.
- Browser evidence is narrow and does not establish production scale or broad compatibility.
- The canonical vendor build's historical Wasm build process is undocumented in the examined source snapshot. The proposed corrected candidate does not reproduce the old Wasm.
- The project has no dependency policy beyond the current pin, and its CI is limited to the Pages and auto-release workflows (no test workflow); Node tests and browser runs are run by hand before each merge.

## Open architectural decisions

See [`architecture/OPEN-DECISIONS.md`](architecture/OPEN-DECISIONS.md) for the evidence-backed list. High-impact unresolved topics include LFCP random access versus sequential streaming, durable writer completion and recovery, logical types and null/missing semantics, schema evolution, browser storage guarantees, vendor/conformance policy, LFCP-native query execution and SQL integration, and multi-window coordination.

## Suggested milestones

1. Audit the spike and define one representative ingestion and analysis workload with measurable correctness and resource expectations.
2. Decide the minimum LFCP read/write and batch contracts needed for that workload, recording alternatives and evidence in an ADR.
3. Build a small independently testable LFCP access layer and deterministic conformance fixtures without treating the prototype as production code.
4. Add an ingestion pipeline with explicit cancellation, errors, completion validation, and bounded-memory measurements.
5. Evaluate query/execution and presentation increments against real workloads before selecting SQL or visualization architecture.
6. Establish CI, supported browser/runtime policy, and a deliberate vendor update process.

These are recommendations for planning, not claims that the milestones are implemented or approved architectural decisions.
