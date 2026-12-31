# LFCP Workbench

Data multitool for ingestion, pipelining, and analysis.

**Use and test the latest version:** [Open LFCP Workbench](https://lfcfoundry.github.io/lfcp-workbench/)

LFCP Workbench is intended to become a browser-based environment for importing, exploring, querying, transforming, and visualizing structured data. Its foundational storage and interchange format is LFCFoundry Columnar Format (LFCP), developed in coordination with the Workbench as a consumer, producer, benchmark environment, and source of practical requirements.

## Project direction

**Established project direction:** The Workbench is a genuine browser application, local-first and offline-capable. It will not use Electron, Tauri, or a native desktop runtime. LFCP is foundational to the intended data architecture, with monolithic files and streaming workflows as design goals. Product limits must respect browser memory, storage quotas, security boundaries, and permissions.

**Proposed implementation direction:** Keep ingestion adapters, LFCP storage access, execution, persistence, and user interface as separate modules. Evolve the LFCP format, its library/API, streaming contracts, and the Workbench at their appropriate boundaries. The specific reader/writer contracts, logical schema, execution planner, and SQL integration remain open decisions in [`docs/architecture/OPEN-DECISIONS.md`](docs/architecture/OPEN-DECISIONS.md).

## Development stage

The repository now holds a working browser app and the documentation and experiments that led to it.

- **The app** is in [`app/`](app/) (page, worker, grid) on the ingestion core in [`src/`](src/). It imports local data files (the supported formats are listed in `app/README.md` and on the page) into LFCP datasets stored in OPFS where the browser has it, shows them in a window-rendered grid, sorts, filters, adds columns, groups, saves and exports. It runs on the vendored LFC-pack 0.14.10 ([`vendor/lfcp/0.14.10/`](vendor/lfcp/0.14.10/)). Details: [`app/README.md`](app/README.md).
- **The hosted page and the race tester** are in [`site/`](site/). `site/laptop-race-tester/` races the Workbench against DuckDB-Wasm on real files; its threaded DuckDB leg is restarted when the extension load hangs (see the tester page's NOTE lines).
- **The rebuild tester** is `site/rebuild-tester/`: it races the rebuilt Workbench (the engine in `site/rebuild-tester/wb-2026.12.22.2158/`) against today's live Workbench, DuckDB-Wasm, Arrow JS and Arquero on real files, one run per device. Tester version 2026.12.22.2158 (rebuild 96eaa4a) has helpers fetch query code early; version 2026.12.21.1740 (rebuild da5c144) brought faster quoted-line-break loading and ID-column summaries; version 2026.12.21.1515 (rebuild 9cd9b79) brought a faster first summary and first-letter add column; version 2026.12.21.1445 (rebuild 59653f5) added a first-letter filter for files where no text value repeats (with Loosen the rules) and report fixes; version 2026.12.19.1508 added a Loosen the rules checkbox, zip files and a memory-only mode for browsers without a storage folder (WebKitGTK) in Race your own file; version 2026.12.19.1407 added first-summary timing lines (before, each helper's reply, merge) and extra rebuild arms in first-page mode (practice runs off, shared-memory merge off, and in Firefox on e-commerce at most 4 and at most 6 helpers) to measure why the first summary and import trail live on a 16-thread laptop; it does not fix that loss. Times show to the millisecond and Arrow and Arquero copy columns out inside Save in all-rows mode, so the Save step is an equal comparison. A throwaway warm-up job now runs first and is left out of every table, so the first job of a run (slower on the owner's phone) no longer skews the numbers. It carries the rebuild's newer changes (rebuild 59653f5: faster reopen, first summary and number sort) with 4 helpers as the default on every device (rebuild 59653f5) and extra first-page arms on desktops and laptops (none on phones): the old default of threads minus one up to 12 helpers (#allthreads), at most 6 and 8 helpers on laptops, at most 6, 3 and 2 on desktops, and, and, on every device including phones, one first-page arm for background storing during steps (#fgy in Chrome and Safari engines, #nofgy the old way in Firefox). A third table, NYC motor vehicle collisions (150,000 rows, 29 columns, never tuned on), checks real-world performance on data the rebuild was not built around. On machines with 8 or fewer threads the no-spare-helpers, idle-practice and no-second-sort-warm-up arms are still there until the desktop has run them once. Raw lines now also print how long each helper waited and ran for the first summary and add column. Big label counts early (#lcearly) is now the default in every browser. Every arm line shows the import time and the first summary time, and the reopen-from-saved-list step is shown under each table. Chromium reopen after Save is back to about 9 ms (rebuild 59653f5). Start now turns itself off and shows a message at once while the page checks its files, the first two score panels compare the rebuild with the fastest outside rival (DuckDB, Arrow or Arquero, not live Workbench), and the engine files sit in a folder named with the tester version so a browser always fetches the new version and no cache wait is needed. Left out to keep the run short: the old number sort (#nogsort), no page-load practice (#nopwk), practice-off and merge-off. A "Race your own file" box lets you pick any comma-separated file (up to 400 MB) from your device: the page copies it into browser storage, picks a summary, new column, filter and sort from a sample of the first 3 MB (never tuned on your file), and races every engine on it.
- **The first experiment** stays in [`experiments/lfcp-first-spike/`](experiments/lfcp-first-spike/), frozen on LFC-pack 0.4.19 ([`vendor/lfcp/0.4.19/`](vendor/lfcp/0.4.19/)). It is not production code. Older pinned builds under `vendor/lfcp/` are kept for the tests and experiments that name them.

LFCP is expected to evolve; the current implementation and format are not frozen by this repository.

## Project map

- [`docs/architecture/`](docs/architecture/) — system boundaries and unresolved decisions.
- **Whole-table picture:** a button under the table squeezes every row now shown, in the current sort, into one picture of up to 40 bars per column, with the main pattern in words. Tap a column name to sort, slide to read, and jump from a spot in the picture to its rows. Rows with equal values in the sorted column share their average, empty cells are left out of averages and drawn in tan, and the counting runs in the background worker ([`src/picture/`](src/picture/)).
- **Data view (filters and sort):** whole-number and decimal columns are stored as numbers (decimals as exact scaled whole numbers, text kept when a cell would not read back unchanged), the top rows of a sort come back first through a typed top-N with block skipping, and `=a|b` keeps rows equal to any value. Details: [`app/README.md`](app/README.md); credits for the ideas borrowed from other projects: [`docs/CREDITS.md`](docs/CREDITS.md).
- [`docs/CREDITS.md`](docs/CREDITS.md) — the projects, papers and authors whose ideas our optimized parts build on, each with a link.
- [`docs/lfcp/`](docs/lfcp/) — Workbench-derived requirements and an evidence-based LFCP evolution process.
- [`experiments/`](experiments/) — prototypes that remain explicitly separate from production code.
- [`vendor/`](vendor/) — pinned third-party or shared build artifacts with provenance and notices.
- [`tests/fixtures/`](tests/fixtures/) — location and guidance for future reproducible validation fixtures.

No dependencies need to be installed to read this repository. The experiment's local run instructions are in its README; they apply only to that experimental page.

## Components and evidence

- `experiments/lfcp-first-spike/` — dependency-free feasibility prototype, with the integrated working copy and a byte-preserved `original-standalone/` snapshot of the standalone `data-workbench-spike`. The source directory had no Git history and remains preserved outside this repository. The original snapshot includes its own vendor copy; its hash matches the canonical vendor artifact.
- `experiments/diagnostics/` and `experiments/fixes/` — the separate LFC-pack 0.4.19 empty-string writer investigation, including source analysis, proposed correction, candidate JavaScript/Wasm, browser qualification, negative controls, and submission evidence. The candidate has not been integrated into production.
- `benchmarks/results/` — machine-readable experimental results and their interpretation. These are records, not a claim of broad browser qualification.
- `tests/` — Node.js regression programs for the LFC-pack workstream. `tests/fixtures/` documents the current fixture policy; no general-purpose Workbench test suite exists yet.
- `vendor/lfcp/0.4.19/` — immutable pinned LFC-pack artifact, provenance, and license notices.
- `docs/PROJECT-STATUS.md`, `docs/DEVELOPMENT.md`, and `docs/MIGRATION-INVENTORY.md` — current status, reproducibility instructions, and file-level migration inventory.

## Reproduce and test

No install or build step is required. The spike and browser qualification instructions are in their respective READMEs and [`docs/architecture/BROWSER-VALIDATION.md`](docs/architecture/BROWSER-VALIDATION.md). The focused Node.js regressions run from the repository root with:

```sh
node tests/lfcp-optimized-string-writer-fix.cjs
node tests/lfcp-variable-length-string-roundtrip.cjs
```

The second test is intentionally expected to demonstrate the defect against the pinned vendor in its default mode; consult the test comments and retained results before interpreting its exit status. Browser results are specific to the recorded Android Chrome environment. No general Workbench test command is established.

## Measured speed

Version 2026.12.25.1248 (the public page, 2026.12.25.1629, runs the same engine steps) against the page before it (2026.12.24.1955) and three rivals, on the cloud test machine (4 processors, one browser at a time: Chromium 156, Firefox 158, WebKitGTK 2.54.5), 2026-12-25. One job: open a CSV file, sort, filter, sum up and save. Middle run in seconds; 5 runs each, 13 for Chromium shop (new and page before), 2 in WebKitGTK.

| File, browser | Workbench | Page before | DuckDB-Wasm | Arrow JS | Arquero |
|---|---|---|---|---|---|
| Online shop, 541,909 rows, Chromium | 0.50 | 1.40 | 1.05 | 1.19 | 1.75 |
| Online shop, Firefox | 0.42 | 1.36 | 0.95 | 1.70 | 1.53 |
| Online shop, WebKitGTK | 0.72 | 2.25 | 1.50 | 1.11 | 1.83 |
| NYC taxi, 1,500,000 rows, Chromium | 0.83 | 2.54 | 1.68 | 3.67 | 6.64 |
| NYC taxi, Firefox | 0.80 | 2.29 | 1.71 | 5.02 | 5.58 |
| NYC taxi, WebKitGTK | 1.57 | 4.25 | 3.15 | 3.92 | 5.75 |

**Where it is slower.**
- Against the page before: sorting the shop file in Chromium (41 against 24 ms), summing it up in WebKitGTK (32 against 26 ms), the first visit (the page is 2.8 MB to download, was 1.6 MB: ready after 1.06 against 0.84 s on a 20 Mbit line), and storing a large file in the browser (done 1.5 s after opening, was about 1 s).
- Against the best rival, one step at a time: Arrow filters 12 to 32 ms sooner and saves 10 to 26 ms sooner (220 ms on taxi in WebKitGTK); DuckDB or Arquero sum up the taxi file 9 to 65 ms sooner; DuckDB sorts 14 to 15 ms sooner on shop in Chromium and taxi in WebKitGTK.

The page opens and saves LFCP format 4, opens formats 3 and 4, and refuses format 2 files with a plain message (open them with lfc-pack 1.8.9, save again).

## Maturity and limitations

Version 2026.12.31.0252 (tester version, Eastern; carries LFC-pack 1.4.1 for its own browser copies and Save writes LFCP format 4; format 3 files still open). The Workbench is a working import-and-explore app with no stable release yet. The spike demonstrates a narrow browser file-to-LFCP path and has significant storage, reader, recovery, and scale limits. LFCP architecture, schema, streaming contracts, and vendor update policy remain open; see [`docs/architecture/OPEN-DECISIONS.md`](docs/architecture/OPEN-DECISIONS.md).

The LFC-pack correction remains an isolated proposal. Its issue draft and Phase 11 evidence package are preserved, and the Phase 14 audit says the draft is ready for submission while production integration remains NO-GO. The Codex-to-Claude handoff is on the `codex/lfc-pack-0419-empty-string-investigation-handoff` branch in [JS-modules](https://github.com/lfcfoundry/JS-modules/tree/codex/lfc-pack-0419-empty-string-investigation-handoff). No maintainer communication has been sent.
