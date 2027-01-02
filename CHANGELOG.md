# Changelog

Copyright (c) 2026 LFC Foundry. MIT License.

What changed in LFCP Workbench, in plain words, newest first. The long version (numbers, browsers, test runs) is kept privately by the maintainers. Each tester build carries a version stamp `year.month.day.HHMM` (US Eastern).

## January 2

- **2027.01.02.0103**: Older Excel (.xls), binary Excel (.xlsb) and OpenDocument (.ods) sheets with a title line above the table now keep all their columns. Quotation marks, apostrophes, & and < in a cell show as themselves in the rows again; the saved data was always right.

## December 31

- **2026.12.31.1036**: Summaries with a very large number of groups by a text column, such as a total for every ID or company name, now show faster and use less memory.
- **2026.12.31.0334**: "Use row as column names" now works: the converted copy takes its names from the chosen row and leaves out that row and the ones above it. After a cell is changed, "First rows" shows the new value.
- **2026.12.31.0313**: Save writes LFCP format 4. Cells can be changed and undone, and a second window shows the same table. A very large .zip or .gz now asks before it is unpacked, and a damaged Parquet file gives a plain message.
- **2026.12.31.0213**: A damaged Parquet file is now turned down without the whole file being read first.
- **2026.12.31.0102**: Cancel now stops quickly while a zipped file is still unpacking, and error messages give the right line number when a quoted cell holds old-style line breaks.

## December 28

- **2026.12.28.2123**: The data view groups save, export and map actions by task. Column creation and summaries can be opened when needed, filter tips are tucked away, and hiding the row table leaves its actions available.
- **2026.12.28.1425**: Random samples now appear in random order. Each active row search has a clear Remove button, the table picture opens with its chart visible, and Add column explains the per-row change. You can also open the current rows in Netflow Map in a new tab; the table stays in this browser.

## December 26

- A file with two columns of the same name keeps every column's own values: after closing the page and through "Save as LFCP". The repeat is renamed (amount, amount_2) and the page says so (2026.12.26.1157).

## December 25

- **2026.12.25.1629**: New button, See every row as a dot. Pick two number or date columns, circle some dots, and the table, the summaries and Save use only those rows.
- **2026.12.25.1503**: The Workbench now runs on a rebuilt engine. Opening, sorting, filtering, summaries and Save finish sooner on every table we race.
- Your tables stay in this browser as before: tables and files saved by the earlier page open here.
- Dates like 12/31/2010 now sort and filter in calendar order; they used to follow the order of the letters.
- New buttons: Save as Parquet, Save as web page, Compare two files, Search every column, What sets these rows apart?, Rows worth a look, Put on a map (opens the United States map with your table; nothing is uploaded).
- Numbers from JSON files are exported the way the file wrote them (1.5e-07 stays 1.5e-07).
- The page is a larger download (2.8 MB, was 1.6 MB), so the first visit takes a little longer.

## December 24

- **2026.12.24.1955**: Excel (.xlsx, .xlsm, .xlsb, .xls) and OpenDocument (.ods) files keep the blank rows between data rows; they were dropped before. A very large .ods file no longer loses 1 or 2 rows, and an .ods row repeated several times comes out the right number of times. Files with blank rows open about 19% to 41% slower, and files without them 1% to 14% slower (3 test browsers, 300,000 rows).
- **2026.12.24.1916**: After quick sort or filter taps, the newest one wins, so the exported CSV matches the page.
- **2026.12.24.1842**: When browser storage is full, or the tab closes at a bad moment, the list of saved tables is no longer lost, and lost lists are found again.
- **2026.12.24.1817**: A table with one column of text such as "name 12" (also under a heading such as "full name" in a CSV or TSV file) is no longer split into two columns, which also lost its empty rows.
- **2026.12.24.1804**: A button under the table, "See the whole table as one picture", draws the table in its current sort and filter and says the main pattern in words.
- **2026.12.24.1725**: A table with only one column no longer loses its empty rows (CSV and TSV blank lines, SQLite, dBase and Stata empty values). Excel and OpenDocument blank rows are not covered yet. Spelling in the app and code is now American English.
- Tester page (2026.12.24.1010): /format4-tester/ now runs the newer trial format 4 reader and adds a practice table; the five test tables are unchanged.
- **2026.12.24.0931**: Export CSV now waits for a filter or sort that is still running. Before, an Export started at almost the same instant could write an older view, or a file where most rows were copies of one row. "Add column: first few letters" now keeps an emoji whole.
- Tester page (2026.12.24.0843): /format4-tester/ times how fast trial format 4 files open, on your own device.
- Live app (2026.12.24.0437): if the browser stops answering, or an import makes no progress for two minutes, the page says so and you can keep waiting or reload. A slow Save is no longer reported as failed after 30 seconds.
- Live app (2026.12.24.0432): a JSON or GeoJSON list that is cut off or broken at the end now says so and how many rows were read (it used to load without a word). Parquet files with two or more true/false columns now open instead of being refused.
- 2026.12.24.0227: Public page: a filter or sort made while Save is running now waits for the Save, so the saved file always holds the rows you saved.
- Live app (2026.12.24.0204): Save from JSON data no longer loses or changes values in a column that mixes numbers, text and true/false (text could come out empty, "00012" as 12).
- Live app (2026.12.24.0142): in Chromium, a Save tapped while a just-opened file is still being stored now finishes (it could wait forever).
- Live app (2026.12.24.0116): Summarize by a decimal column shows the group values with their decimal point again (304.75 was shown as 30475), also in the saved summary and the first-look chart.
- Live app (2026.12.24.0051): a Save that is just finishing can no longer be deleted when the list of saved tables refreshes.
- Live app (2026.12.24.0024): in Firefox, imports and Saves no longer get stuck when a background helper fails to start, and Save of a large table is faster (above about 500,000 rows).

## December 23
- Live app (2026.12.23.2212): a number filter on a whole-number column no longer keeps rows with an empty cell.
- Live app (2026.12.23.2001): columns named like "constructor" or "toString" keep their data in exports, filters, sorts, summaries and Save, including "__proto__".
- Live app (2026.12.23.1915): a Save in Firefox no longer freezes partway; if the browser ever stops answering during a Save, the page now says so.
- Live app (2026.12.23.1846): two tabs that finish imports at the same moment no longer drop saved tables from the list.
- Live app (2026.12.23.1816): tables with a date-time before 1970 can now be saved as LFCP (before, Save showed an error).
- Live app (2026.12.23.1744): a Save or CSV export tapped right after typing a filter now saves the filtered rows (before, it saved the rows shown before the filter).
- Live app (2026.12.23.1744): in Firefox, Save no longer stays on "Writing the LFCP format 3 file" forever (seen when Firefox reports itself as a phone).
- Live app (2026.12.23.1259): Save soon after opening a big table is fast again (taxi table, Save 3 s after opening: Chromium 0.11-0.41 s instead of 2.1-3.4 s, Firefox 0.10 s instead of 1.4-1.5 s, WebKitGTK 1.2 s instead of 3.2-4.1 s), and a Save tapped soon after a sort or filter no longer hangs.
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
