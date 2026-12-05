# Codex handoff: Workbench rebuild engine (rb/), 2026.12.05

Branch `claude/project-thread-pu01d8`, newest e97f244. Open the app with `app/index.html?engine=rebuild`.

## What it is
A new engine for LFCP Workbench. Each helper ("owner") reads and keeps its own byte ranges of the CSV. The coordinator (rb/worker.js) keeps only metadata and merges small partial answers. No shared memory, so the same path works in Firefox, Chromium and WebKitGTK. Owners pre-pack their rows as LFCP blocks while idle, and Save stitches those blocks.

## Files
- rb/worker.js: coordinator (import, queries, page, CSV export, summaries, summary Save, Save, storing, cancel, progress).
- rb/owner.js: owner (parse, filters, sort, group, added columns, CSV lines, packing).
- rb/parse.js and rb/rbparse.wasm: CSV reader.
- rb/save.js: Save of a filtered or sorted view.
- rb/unpack.js: zip and .gz.
- rb/test-summary-reuse.html: test page.
- Anything not built yet goes to app/worker.js, the current engine.

## Tasks for Codex (act in this order)
1. Make the two-key count summary at least as fast as the current engine, which caches key ids between calls.
2. Make Chromium e-commerce whole-table Save right after import clearly faster than the current engine (0.50 vs 0.49 s now).
3. Add early first rows while reading, like the current engine's preview and early chart.
4. Exact sums for decimal columns: the current engine sums floats.

## Rules
- Keep every result identical to the current engine. Use tools under /mnt/project-files/lfc-workbench/rebuild-2026.12.04/tools/, or compare CSV export bytes.
- Measure only in Firefox 158, ungoogled Chromium 156 and WebKitGTK 2.52.6.
- In these long one-line files, never put a `//` comment mid-line; use /* */.
- Do not edit vendor/lfcp; lfc-pack comes from JS-modules.

## 4:12 AM Eastern, Dec 5 update
- bc24d88: CSV files whose range cut lands inside a quoted line break get a second pass with known quote states (readRange q0/q1), staying on the new reader.
- 3c0ba40: each import holds its own token; Cancel clears it, so a cancelled import that wakes later stops.
- 66535e7: Parquet files read by the rebuild (rb/pq.js, rb/snappy.c); falls back to the current engine for nested, decimal, time-zone and wide INT64 columns.
