// savew.c: Save's row loops in WebAssembly (rb/save.js). Plain JS ran these loops uncompiled on the first Save of a page
// (e-commerce, first Save vs third: put-together 35-58 vs 10-19 ms in Chromium, 20-37 vs 11-12 in WebKitGTK); WebAssembly is compiled before it runs.
// Same output as the JS loops they replace, byte for byte.
// Build: clang --target=wasm32 -O3 -nostdlib -mbulk-memory -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576
//        -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=__heap_base -Wl,--strip-all savew.c -o savew.wasm
// Copyright (c) 2026 LFC Foundry. MIT License.
typedef unsigned char u8; typedef unsigned int u32; typedef int i32; typedef unsigned long long u64; typedef double f64;
#define EXPORT(n) __attribute__((export_name(n)))

static inline u32 hbytes(const u8 *p, u32 l) { u32 h = 2166136261u ^ l; for (u32 i = 0; i < l; i++) { h ^= p[i]; h *= 16777619u; } return h ^ (h >> 15); }
static inline int same(const u8 *a, const u8 *b, u32 l) { for (u32 i = 0; i < l; i++) if (a[i] != b[i]) return 0; return 1; }
static inline u32 hval(f64 x) { if (x != x) x = __builtin_nan(""); else if (x == 0) x = 0; u64 b = __builtin_bit_cast(u64, x); b ^= b >> 33; b *= 0xff51afd7ed558ccdull; b ^= b >> 29; return (u32)b; }
static inline int sameval(f64 a, f64 b) { return a == b || (a != a && b != b); }   // JS Map keys: NaN equals NaN, -0 equals 0

// One batch's dictionary column: the pieces' label tables joined by label (bytes, or by value for formatted dates: vals), first seen first,
// pieces in the order given. desc per piece (7 x u32): bytes, off (nl+1), nl, ids, P, m, vals (0 = none). Writes out[P[j]] = joined id.
// tab: cap u32 (a power of two, more than twice the labels), cleared here. uP/uL/uV: per joined label its bytes, length, value. re: max nl u32.
// Returns the joined label count; *tot = their total bytes.
EXPORT("join") u32 join(const u32 *desc, u32 np, u32 *out, u32 *tab, u32 cap, u32 *uP, u32 *uL, f64 *uV, u32 *re, u32 *tot) {
  __builtin_memset(tab, 0, cap * 4); u32 k = 0, sz = 0, mk = cap - 1;
  for (u32 q = 0; q < np; q++) { const u32 *d = desc + 7 * q; const u8 *B = (const u8 *)d[0]; const i32 *off = (const i32 *)d[1]; u32 nl = d[2]; const u32 *qi = (const u32 *)d[3]; const i32 *P = (const i32 *)d[4]; u32 m = d[5]; const f64 *V = (const f64 *)d[6];
    if (V) for (u32 t = 0; t < nl; t++) { f64 x = V[t]; u32 i = hval(x) & mk, g;
        for (;;) { u32 e = tab[i]; if (!e) { g = k++; tab[i] = g + 1; uP[g] = (u32)(B + off[t]); uL[g] = off[t + 1] - off[t]; uV[g] = x; sz += uL[g]; break; } g = e - 1; if (sameval(uV[g], x)) break; i = (i + 1) & mk; }
        re[t] = g; }
    else for (u32 t = 0; t < nl; t++) { const u8 *p = B + off[t]; u32 l = off[t + 1] - off[t], i = hbytes(p, l) & mk, g;
        for (;;) { u32 e = tab[i]; if (!e) { g = k++; tab[i] = g + 1; uP[g] = (u32)p; uL[g] = l; sz += l; break; } g = e - 1; if (uL[g] == l && same((const u8 *)uP[g], p, l)) break; i = (i + 1) & mk; }
        re[t] = g; }
    for (u32 j = 0; j < m; j++) out[P[j]] = re[qi[j]]; }
  *tot = sz; return k; }
// the joined labels end to end: bytes, start, end
EXPORT("emit") void emit(u32 k, const u32 *uP, const u32 *uL, u8 *bytes, i32 *start, i32 *end) { u32 o = 0; for (u32 g = 0; g < k; g++) { u32 l = uL[g]; __builtin_memcpy(bytes + o, (const u8 *)uP[g], l); start[g] = o; o += l; end[g] = o; } }
EXPORT("narrow8") void narrow8(const u32 *a, u32 n, u8 *o) { for (u32 i = 0; i < n; i++) o[i] = (u8)a[i]; }
EXPORT("narrow16") void narrow16(const u32 *a, u32 n, unsigned short *o) { for (u32 i = 0; i < n; i++) o[i] = (unsigned short)a[i]; }

// Owner side, one dictionary column for a whole Save: every shard's codes in one array (row base rb[shard]; each code already offset by its
// shard's first label), every shard's labels in one byte array with one start per label (gs, nl+1 per shard laid end to end: gs[g], gs[g+1]).
// codes from shard s: add base. off: a shard's label offsets -> global starts (byte base bb).
EXPORT("addbase") void addbase(u32 *c, u32 n, u32 base) { for (u32 i = 0; i < n; i++) c[i] += base; }
EXPORT("starts") void starts(const i32 *off, u32 nd, u32 bb, u32 *gs, u32 *ge) { for (u32 v = 0; v < nd; v++) { gs[v] = bb + off[v]; ge[v] = bb + off[v + 1]; } }
// one piece: ids[i] = the piece's label number of row i (first seen first); lb = the global label of each piece label. seen: all -1 on entry and on return.
EXPORT("drows") u32 drows(const u32 *codes, const u32 *rb, i32 *seen, const i32 *sh, const i32 *row, u32 n, u32 *ids, u32 *lb) { u32 k = 0;
  for (u32 i = 0; i < n; i++) { u32 g = codes[rb[sh[i]] + row[i]]; i32 t = seen[g]; if (t < 0) { t = (i32)k; seen[g] = t; lb[k++] = g; } ids[i] = (u32)t; }
  for (u32 t = 0; t < k; t++) seen[lb[t]] = -1; return k; }
// the piece's labels end to end: bytes and offsets (k+1); returns the byte count
EXPORT("dlabels") u32 dlabels(const u32 *lb, u32 k, const u32 *gs, const u32 *ge, u8 *bytes, i32 *off) { u32 o = 0; off[0] = 0; for (u32 t = 0; t < k; t++) { u32 g = lb[t], s = gs[g], l = ge[g] - s; __builtin_memcpy(bytes + o, (const u8 *)s, l); o += l; off[t + 1] = (i32)o; } return o; }
EXPORT("dbytes") u32 dbytes(const u32 *lb, u32 k, const u32 *gs, const u32 *ge) { u32 o = 0; for (u32 t = 0; t < k; t++) o += ge[lb[t]] - gs[lb[t]]; return o; }
// Owner side, formatted dates (gFmt): every shard's values in one array (row base rb[shard]). One piece: ids[i] = the piece's number of row i's
// value (first seen first, NaN equals NaN, -0 equals 0); first[t] = the piece row where value t was first seen. tab: cap u32, a power of two over 2n.
EXPORT("fdedup") u32 fdedup(const f64 *vals, const u32 *rb, const i32 *sh, const i32 *row, u32 n, u32 *ids, u32 *tab, u32 cap, u32 *first) {
  __builtin_memset(tab, 0, cap * 4); u32 k = 0, mk = cap - 1;
  for (u32 i = 0; i < n; i++) { f64 x = vals[rb[sh[i]] + row[i]]; u32 j = hval(x) & mk, g;
    for (;;) { u32 e = tab[j]; if (!e) { g = k++; tab[j] = g + 1; first[g] = i; break; } g = e - 1; if (sameval(vals[rb[sh[first[g]]] + row[first[g]]], x)) break; j = (j + 1) & mk; }
    ids[i] = g; }
  return k; }
// 12.11 stage 1b (Save redesign): the rest of Save's row loops, so a first Save runs no cold JS row loop. Same output as the JS loops.
// put-together (packer side): one piece's values to their batch rows; text lengths to starts and ends; text bytes to their rows
EXPORT("sct32") void sct32(i32 *v, const i32 *q, const i32 *P, u32 m) { for (u32 j = 0; j < m; j++) v[P[j]] = q[j]; }
EXPORT("sct64") void sct64(f64 *v, const f64 *q, const i32 *P, u32 m) { for (u32 j = 0; j < m; j++) v[P[j]] = q[j]; }
EXPORT("prefix") void prefix(i32 *start, i32 *end, const i32 *len, u32 n) { i32 s = 0; for (u32 i = 0; i < n; i++) { start[i] = s; s += len[i]; end[i] = s; } }
EXPORT("ctext") void ctext(u8 *bytes, const u8 *QB, const i32 *ql, const i32 *start, const i32 *P, u32 m) { u32 x = 0; for (u32 j = 0; j < m; j++) { u32 l = (u32)ql[j]; __builtin_memcpy(bytes + start[P[j]], QB + x, l); x += l; } }
// gather (owner side): every shard's column in one array (row base rb[shard])
EXPORT("g32") void g32(const i32 *A, const u32 *rb, const i32 *sh, const i32 *row, u32 n, i32 *v) { for (u32 i = 0; i < n; i++) v[i] = A[rb[sh[i]] + row[i]]; }
EXPORT("g64") void g64(const f64 *A, const u32 *rb, const i32 *sh, const i32 *row, u32 n, f64 *v) { for (u32 i = 0; i < n; i++) v[i] = A[rb[sh[i]] + row[i]]; }
// text: gs/ge = global starts and ends of every shard row (row base rb); first the byte total, then bytes and lengths
EXPORT("gtcap") u32 gtcap(const u32 *gs, const u32 *ge, const u32 *rb, const i32 *sh, const i32 *row, u32 n) { u32 c = 0; for (u32 i = 0; i < n; i++) { u32 g = rb[sh[i]] + row[i]; c += ge[g] - gs[g]; } return c; }
EXPORT("gtext") void gtext(const u32 *gs, const u32 *ge, const u32 *rb, const i32 *sh, const i32 *row, u32 n, u8 *bytes, i32 *len) { u32 o = 0; for (u32 i = 0; i < n; i++) { u32 g = rb[sh[i]] + row[i], s = gs[g], l = ge[g] - s; __builtin_memcpy(bytes + o, (const u8 *)s, l); o += l; len[i] = (i32)l; } }
