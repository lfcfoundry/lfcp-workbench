# Changelog

Copyright (c) 2026 LFC Foundry. MIT License.

What changed in LFCP Workbench, in plain words, newest first. The long version (numbers, browsers, test runs) is kept privately by the maintainers. Each tester build carries a version stamp `year.month.day.HHMM` (US Eastern).

## December 23
- Live app: JSON lines files keep values inside nested objects (like "http":{"status":200}) and keys that first appear late in the file; before, those cells came out empty or were lost.
- Live app: SQLite tables whose key is written on its own line (like the Chinook sample) now load their ID columns instead of empty ones.
- Live app (2026.12.23.1039): opens LFCP format 3 files, and Save downloads format 3 (smaller, and decimals now read right in other programs). Format 2 files are refused with a plain message.
- The public Workbench page is now the current app: it opens Excel, Parquet, Arrow, SQLite, JSON and zipped files, not only CSV.
- Files the Workbench cannot read (DuckDB databases, .zst, .tar and similar) are now refused with a plain message instead of opening as garbage rows.
- Arrow and Feather files open again, and Excel files open in WebKitGTK.
- Parquet files with a text column of more than 65,535 different values open again.

## December 17
- Rebuild tester page (2026.12.17.0852): faster reopen of a saved table and the WebAssembly filter. The live app is unchanged.
- Rebuild tester page (2026.12.17.0407 and 2026.12.17.0109): now checks that every side gives the same answers, saves Arrow files compressed, and reopens in a fresh DuckDB.

## December 12
- Rebuild tester page (2026.12.12.1024): fairer races against DuckDB and Arrow.

## December 11
- Rebuild tester page: quick Save is the default Save; count-by-ID fix and faster saved-file reopen; Save fix for dates before 1970.

## December 5
- Fixed: summaries (sum, average, lowest, highest) on number columns with a fixed number of decimals were 10 or 100 times too big; they are right again.
- New separate rebuild tester page; stuck runs are marked after 90 seconds.

## December 3 to 4
- Save builds the file in memory while the import stores its copy; Save no longer stalls on many-thread devices; Parquet files with decimal columns show the table sooner; first group-by on a text key is faster.

## November 30
- Fixed a Save hang on an 8-thread Firefox laptop.
