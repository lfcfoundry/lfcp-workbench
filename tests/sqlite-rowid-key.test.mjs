// SQLite reader (app/worker.js makeSqlite): an INTEGER key written as a table constraint, PRIMARY KEY (x), is the rowid, so its values must come out (Chinook's TrackId, AlbumId, ...).
// Before the Dec 23 fix such key columns were read as empty. Also checks the inline form, a text key and a WITHOUT ROWID table still read as before. Node pass/fail only.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'app/worker.js'), 'utf8'), a = src.indexOf('function makeSqlite(readBlock)'), b = src.indexOf('// Fast path: table-leaf pages are decoded in wasm');
assert.ok(a > 0 && b > a, 'makeSqlite found in app/worker.js');
const makeSqlite = new Function(src.slice(a, b) + '\nreturn makeSqlite;')();
const dir = mkdtempSync(join(tmpdir(), 'sqk-')), fn = join(dir, 't.sqlite'), db = new DatabaseSync(fn);
db.exec(`CREATE TABLE [Track] ( [TrackId] INTEGER NOT NULL, [Name] NVARCHAR(200) NOT NULL, CONSTRAINT [PK_Track] PRIMARY KEY ([TrackId]) );
  CREATE TABLE inl (id INTEGER PRIMARY KEY, v TEXT);
  CREATE TABLE txt (code TEXT, v TEXT, PRIMARY KEY (code));
  CREATE TABLE big (id BIGINT, v TEXT, PRIMARY KEY (id));
  CREATE TABLE wr (k INTEGER, v TEXT, PRIMARY KEY (k)) WITHOUT ROWID;`);
for (let i = 1; i <= 300; i++) { db.prepare('INSERT INTO Track VALUES (?, ?)').run(i * 7, 'song ' + i); db.prepare('INSERT INTO inl VALUES (?, ?)').run(i * 3, 'x' + i); db.prepare('INSERT INTO txt VALUES (?, ?)').run('c' + i, 'y' + i); db.prepare('INSERT INTO big VALUES (?, ?)').run(i * 5, 'z' + i); db.prepare('INSERT INTO wr VALUES (?, ?)').run(i * 11, 'w' + i); }
db.close();
const bytes = new Uint8Array(readFileSync(fn)); rmSync(dir, { recursive: true });
const S = makeSqlite(async (o, l) => bytes.subarray(o, o + l)); await S.open();
const tabs = await S.tables(); const got = {};
for (const t of tabs) { let csv = ''; await S.exportCsv(t, (s) => { csv += s; }); got[t.name] = csv.trim().split('\n'); }
assert.equal(got.Track[0], 'TrackId,Name'); assert.equal(got.Track[1], '7,song 1'); assert.equal(got.Track[300], '2100,song 300');   // failed before: ",song 1"
assert.equal(got.inl[1], '3,x1'); assert.equal(got.txt[1], 'c1,y1'); assert.equal(got.big[1], '5,z1'); assert.equal(got.wr[1], '11,w1'); assert.equal(got.wr.length, 301);
console.log('sqlite-rowid-key: 5 tables, 1,500 rows read with their keys');
