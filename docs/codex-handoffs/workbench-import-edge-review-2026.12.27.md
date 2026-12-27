# Claude handoff: Workbench import edge cases

**Requested by the owner.** Please reproduce these two import-path findings, make focused fixes on a Claude branch, and add regression coverage. This handoff contains no product-code changes.

## Review basis

- Repository: `lfcfoundry/lfcp-workbench`.
- Source baseline: `origin/main` at `70ee3fc60408246af3e50ed1541caaa415a8dd74` (fetched 2026-12-27).
- Static review only. No runtime reproduction or tests were run.

## P2 — Corrupt Parquet footer length can trigger a whole-file pre-read

`tellRenamed` reads the last 1 MiB, gets the footer length from those bytes, and if the footer does not fit in that buffer calls `m.file.slice(-fl - 8).arrayBuffer()` (`app/worker.js:2464-2472`). This path does not check that `fl + 8 <= m.file.size`. When the supplied length exceeds the file size, `Blob.slice` clamps its negative start to zero, so the precheck can request the whole file before `PQ.readFooter` validates it. A sufficiently large local Parquet file can cause avoidable memory pressure. The later Parquet parser contains a file-size guard (`app/worker.js:4660-4663`); make this precheck follow an equally strict bound and a sensible footer limit.

**Reproduce:** construct a small or medium Blob whose last eight bytes advertise a footer length larger than the file. Instrument the slice/read range and verify the precheck rejects it without requesting the whole Blob. Also cover a valid footer just below and above the 1 MiB-tail boundary.

## P3 — Duplicate/blank-header notice has an index-base mismatch

In `tellRenamed`, the early duplicate check names blank columns `column_` plus the zero-based index (`app/worker.js:2470`). The actual `cleanHeaders` rule uses one-based names (`src/ingest/delimited.mjs:78-86`) and then disambiguates collisions. For headers `['', 'column_1']`, the precheck considers `column_0` and `column_1` unique and returns early, while import normalization produces `column_1` and `column_1_2`. The table is still imported with unique names; the explanatory notice is lost.

**Reproduce:** feed the two-header example through the notice and import paths. Assert the notice lists the normalized name and the imported columns keep their values. Include blank columns at the beginning, middle, and end.

## Fix boundaries and checks

- Use the parser's canonical header-normalization function for both the notice and import path; avoid maintaining a second naming algorithm.
- Reject impossible/oversized Parquet footer lengths before requesting another Blob slice. Keep the valid large-footer path supported within documented limits.
- Add focused tests for malformed footer lengths, footer-boundary cases, duplicate names, blank names, and preserved column data.
- Run the repo's focused checks and report exact commands and outcomes. Do not make unrelated format or ingestion changes.
