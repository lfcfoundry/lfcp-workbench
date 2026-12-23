# Workbench import page (new code)

First page built on the new ingestion core in `../src/ingest/`, as a classic Worker plus a plain page (no build step). It is separate from `experiments/lfcp-first-spike/`, which stays frozen on LFC-pack 0.4.19.

**What it does:** imports a local data file (CSV and TSV of any size the browser can slice; also text, JSON, GeoJSON, NDJSON, XML, Excel and OpenDocument sheets, Feather and Arrow, dBase, Stata, SQLite, Parquet, gzip and zip; the page's file picker lists every type), skips blank lines, names the line of any error, suggests a type for each column without converting values, writes LFCP (LFC-pack 1.4.1 inside the page; LFCP format 3 Open and Save through LFC-pack 2.0.0), checks the end marker and the footer row count, and only then lists the dataset as saved. It can be cancelled, which removes the partial file.

**Where data lives:** OPFS when the browser has it (Firefox 158, Chromium 155). WebKitGTK 2.52.6 has no `navigator.storage`, so there the page keeps datasets in memory for the tab and says so on screen.

**Data view (grid):** Open a saved dataset to scroll it in a window-rendered grid. Click a column name to sort (low to high, high to low, off). Each column has one filter box: text finds matches anywhere; `>5`, `>=5`, `<5`, `<=5` compare by value for numbers and dates; `=text` and `!=text` match exactly; `=` finds empty cells; `!` finds filled cells. Empty cells always sort last. Text sorts by code point (capitals before lowercase). Logic lives in `../src/query/query.mjs` with Node tests.

**Buttons:** Import, Cancel, Run self-test (generates a messy 20,000-row CSV, imports it, reads every value back and compares), Copy results (plain-text report, no screenshots needed).

**Limits today:** Format 2 files are not opened (the page says to open them with lfc-pack 1.8.9, save again, and open the new file here); browsing holds only the footer and one block; filter and sort decode only the columns they use (up to 20,000,000 rows; tested at 18.2 million rows (800 MB), read one block at a time; other files fall back to decoding every row, up to 1,000,000 rows); blank-line skipping means a file with only one column cannot hold an empty value on its own line.

**Run it:** `python3 -m http.server 8080` from the repo root, then open `http://localhost:8080/app/index.html`. Browser checks: `python3 tests/browser-run.py firefox|chromium|webkit` (pass/fail, one browser at a time; see `docs/DEVELOPMENT.md`).

## Export CSV
The "Export CSV" button in the data view saves the rows now shown (filter and sort applied) as a CSV file named `<dataset>-view.csv`. Plain RFC 4180 with CRLF line ends, UTF-8, no byte-order mark, no spreadsheet-formula escaping, so our own reader gets back every value exactly. The file is built in the worker in batches of 5,000 rows and handed over as one Blob. Code: `src/export/csv.mjs`, `exportView` in `app/worker.js`. Checked by `tests/export.test.mjs` (Node) and one self-test check in the browser. Tick "Excel-friendly" to add a UTF-8 byte-order mark so Excel shows accented letters correctly; it is off by default, and the Workbench reads such files back identically.

## Save as web page
The "Save as web page" button writes the rows now shown (filter and sort applied) into one .html file that opens by itself in any browser, with no server or internet. The maker picks the columns (an unticked column is not in the file), a title, a message and an optional password. A second table saved in the same visit is offered a link by matching column; the linked pages download as one zip, and once unzipped into one folder each looks up or totals the other (computers; phones not tried). The reader can sort, filter, count, add notes and save a copy with the notes; in a locked page the notes are locked too. Code: `app/pagekit.js`, loaded only when the button is pressed. Import and Save are not touched.

## Import in pieces
For files of 48 MB and more, browsers with four or more cores cut the file into 8 MB pieces and let two helpers parse them at the same time while the import worker packs and writes in file order. A piece starts at the first line break after its cut, which is only a guess (the break may sit inside quotes). Each piece must end exactly where the next one started; if not, that piece is parsed again from the last verified spot, so the stored data is always identical to a one-thread import. Firefox uses pieces too since rows are built as text; before that, two helpers slowed each other down there. In Firefox the packed blocks are also made on two extra threads (LFC-pack 0.7.0 `packBlock` and `pushPacked`) and appended in file order; the other browsers pack on the import thread, because they showed no gain on the 4-core test machine.

## Whole-number columns
When a column's first 2,000 rows are all plain whole numbers (or empty), the Workbench stores those cells as numbers instead of text: files get about a fifth smaller and a number filter such as `id>=19990` decodes only the blocks whose stored number range can hold a match (a 7 million row file: about 1 second down to about 10 ms). Only plain whole numbers (an optional minus, no leading zeros, up to 15 digits, not `-0`) convert, so a cell reads back as exactly the same text; an empty cell is stored as null and still shows and exports as empty. A cell in such a column that is not a plain whole number (for example `n/a` or `007`) stays text. Decimal columns stay text, because `12.50` must stay `12.50`. Files imported before this change keep working and are read as before.

## Decimal columns
When a column's first 2,000 rows are plain decimals that all have the same number of digits after the point (1 to 9, such as `12.50`), the Workbench stores each cell that reads back exactly as a whole number scaled by 10^digits and shows it again as the same text. A cell that would not read back unchanged (`+1.5`, `.5`, `007.25`, `-0.00`, a different digit count, more than 15 digits) stays text, so nothing is ever rounded. On a 300 MB file of 7 million rows the stored file went from 8.0 MB to 3.4 MB and a score sort got 2x to 2.5x faster. The idea is the fixed-point DECIMAL type of Apache Parquet and DuckDB; credits and links are in [`../docs/CREDITS.md`](../docs/CREDITS.md).

## Fast sort of the top rows
Sorting a whole number or decimal column shows the best 1,000 rows first. The Workbench reads the column as a typed array, keeps the best rows in a small heap and skips whole 65,536-row blocks whose smallest or largest value cannot reach them, so the first rows come back without sorting millions of rows. The full order is built only when you scroll past row 1,000 or export. The order is the same as before: empty cells last, ties in file order. Code: `src/query/topn.mjs` (credits: DuckDB's top-N and Moerkotte's min/max zone maps, see [`../docs/CREDITS.md`](../docs/CREDITS.md)).

## One-of filter
`=a|b|c` in a filter box keeps rows whose cell equals any of the values (`=Name 3|Name 7`). Write `\|` for a literal bar. Empty values, as in `=a||b`, are an error. A single value works as before. On a column that is not loaded yet, LFC-pack finds the rows from row numbers alone (`anyOf`), which measured 5 to 10 times faster than decoding the column; a loaded column uses a Set check. Hover a filter box for a reminder.

## Block size
Imported data is stored in blocks of about 2 MB of row text (it was 256 KB at first, then 1 MB). Larger blocks compress better: a 300 MB CSV of 7 million rows is stored in 8.0 MB instead of 16.0 MB (50% smaller), and the import takes the same time within noise. A block is the unit that is decoded for the visible rows and the unit a number filter can skip, so a screen of rows now decodes a whole block (about 23,000 rows); fetching 30 rows from far-apart places took 5 to 9 ms on average, and sorts were unchanged within noise.

## Date filters on seconds
A date column keeps its values as epoch seconds (read from the kept bytes, after the import is done). A date filter (`>`, `>=`, `<`, `<=` with a bound such as `2024-01-15` or `2024-01-15 10:30:00`) is rewritten into a number filter on those seconds, using the same clock as the stored seconds (UTC), so a date-only filter no longer shifts with the browser time zone. On the 1.5 million row taxi file a date filter went from 300-400 ms to 20-50 ms. It is skipped for the sort column and for streamed views. Code: `tsFilters` and `useTsFilters` in `app/worker.js`.

## LFCP format 3 (open and Save)
The download from "Save as LFCP" is an LFCP format 3 file (lfc-pack 2.0): smaller than before (e-commerce 1.77 MB against 3.67 MB) and read the same way by the JavaScript, Python and Go readers. Decimal columns are written as real numbers (the format 1 files of earlier builds kept them as whole numbers scaled by 10^decimals, with the scale only in this browser's list, so outside readers saw 125 for 1.25).
- **Save made ahead:** once an open table has sat still for 2 seconds, the page builds the view's Save in memory (format 1, for this browser's list) and the format 3 helper packs it (for the download). A Save tapped after that keeps both as they are, so it packs nothing. A Save tapped while they are being made waits for them. Any filter, sort, added column or new table drops them; a Save tapped right after such a step packs as it goes, which takes about twice as long as before (it packs both formats).
- **Open:** a format 3 file (or the first table of a file holding several) chosen in Import is read by the format 3 helper and imported like a CSV. Format 2 files are refused with one plain sentence: format 2 is retired.
- **Kept in this browser:** the copy in this browser's saved list stays in format 1, which the grid browses, so filters, sorts and summaries run as before, and tables saved by earlier builds (2026.11.14.0941 and 2026.12.05.0930) keep opening.
- The helper is `f3.js`, with `../vendor/lfcp/2.0.0/` (see its PROVENANCE.md). It starts 1.5 s after a table opens, never at page load. The page's security policy adds `worker-src blob:` for lfc-pack 2.0's helper threads.

## Save to LFCP
Save packs the current view into an LFCP file. It borrows the import's idle pack workers while the table is live, gathers the rows and writes with synchronous file handles, and a failed Save reports the error instead of hanging. On pages that are cross-origin isolated with 6 or more threads, Save packs in parallel through shared memory (spare helpers: a quarter of the threads, 2 below 8 threads, up to 4). Tables over 5 million rows skip the shared copies and spare helpers: on the 15.3 million row Wikimedia file they cost memory and Firefox ran out of it, and its Save is one batch anyway. Test options: `noSaveHelpers`, `forceShared`.

## Dictionary ids
A text column with up to 35% distinct values is kept as dictionary ids (codes), which makes the first group-by and summarize faster. Number, integer and date columns keep the older 5% rule. It is on by default; pass `dictWide: false` to the import to turn it off (the tester has an on and off row).

## Filters
The filter loops are compiled at import start (skipped in Firefox, where they were already fast). A dictionary filter followed by a number filter (`>`, `>=`, `<`, `<=`) runs in one pass. A rare-value dictionary filter samples 1,024 rows and, when under about 10% pass, switches to an exact-size two-pass. Code: `src/query/columnar.mjs` (`runColumnQuery`, `codesFirst`, `codesNumFirst`, `primeFilters`).

## Helpers by device
Parse helpers follow the reported threads: 2 below 4 threads, on devices reporting under 8 GB, and on phones with fewer than 6 threads; 4 on phones with 6 or more threads and 8 GB; half the threads (4 to 8) on desktops. Parquet pack helpers per group are 4 above 8 threads (8 helpers ran out of memory on a 16-thread Firefox laptop; the test option `poolK` overrides). The numbers behind each choice are in the code comments next to `autoHelpers` and `POOL_K_MAX` in `app/worker.js`.

## Laptop race tester
`site/laptop-race-tester/` (published through GitHub Pages) races Workbench against DuckDB-Wasm base and threaded on real files, alternating runs in a fresh page, and prints a plain-text report to paste back. The stamp (`YYYY.MM.DD.HHMM`, Detroit time) is shown on the page. The raw lines include Save's own split (gather, pack, warm, parallel on or off). The page loads Workbench from `site/laptop-race-tester/wb/`, a copy of `app/`, `src/` and `vendor/` that must be updated with every change.
