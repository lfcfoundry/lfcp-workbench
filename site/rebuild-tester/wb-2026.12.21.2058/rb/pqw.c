// Parquet page encoders for the rebuild's Parquet export (rb/pqw.js). Own code from the public formats:
// Snappy block format https://github.com/google/snappy/blob/main/format_description.txt and
// Parquet RLE/bit-packed hybrid https://github.com/apache/parquet-format/blob/master/Encodings.md. MIT, Copyright (c) 2026 LFC Foundry.
// Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=16777216 -Wl,--export=__heap_base -Wl,--strip-all pqw.c -o pqw.wasm
typedef unsigned char u8; typedef unsigned int u32; typedef long long i64;
extern u8 __heap_base;
u8 *base(void) { return &__heap_base; }
static inline u32 ld32(const u8 *p) { u32 v; __builtin_memcpy(&v, p, 4); return v; }
static u32 htab[1 << 14];   // snappy hash table (positions)
static u8 *emit_lit(u8 *o, const u8 *s, u32 n) {
  u32 m = n - 1;
  if (m < 60) *o++ = (u8)(m << 2);
  else if (m < 256) { *o++ = 60 << 2; *o++ = (u8)m; }
  else if (m < 65536) { *o++ = 61 << 2; *o++ = (u8)m; *o++ = (u8)(m >> 8); }
  else { *o++ = 62 << 2; *o++ = (u8)m; *o++ = (u8)(m >> 8); *o++ = (u8)(m >> 16); }
  __builtin_memcpy(o, s, n); return o + n;
}
static u8 *emit_copy(u8 *o, u32 off, u32 len) {
  while (len >= 68) { *o++ = (63 << 2) | 2; *o++ = (u8)off; *o++ = (u8)(off >> 8); len -= 64; }
  if (len > 64) { *o++ = (59 << 2) | 2; *o++ = (u8)off; *o++ = (u8)(off >> 8); len -= 60; }
  if (len < 12 && off < 2048 && len >= 4) { *o++ = (u8)(1 | ((len - 4) << 2) | ((off >> 8) << 5)); *o++ = (u8)off; }
  else { *o++ = (u8)(2 | ((len - 1) << 2)); *o++ = (u8)off; *o++ = (u8)(off >> 8); }
  return o;
}
// Snappy raw block of s[0..n) into d (capacity at least 32 + n + n / 6). Returns the compressed length.
u32 snappy(const u8 *s, u32 n, u8 *d) {
  u8 *o = d; u32 v = n; while (v >= 128) { *o++ = (u8)(v | 128); v >>= 7; } *o++ = (u8)v;
  if (n < 17) { if (n) o = emit_lit(o, s, n); return (u32)(o - d); }
  for (u32 i = 0; i < (1 << 14); i++) htab[i] = 0;
  u32 ip = 0, lit = 0, limit = n - 8, skip = 32;
  while (ip < limit) {
    u32 w = ld32(s + ip), h = (w * 0x1e35a7bdu) >> 18, cand = htab[h]; htab[h] = ip;
    if (cand < ip && ip - cand < 65536 && ld32(s + cand) == w) {
      if (ip > lit) o = emit_lit(o, s + lit, ip - lit);
      u32 l = 4; while (ip + l < n && s[cand + l] == s[ip + l]) l++;
      o = emit_copy(o, ip - cand, l); ip += l; lit = ip; skip = 32;
      if (ip < limit) { htab[(ld32(s + ip - 1) * 0x1e35a7bdu) >> 18] = ip - 1; }
    } else { ip += (skip++ >> 5); }
  }
  if (lit < n) o = emit_lit(o, s + lit, n - lit);
  return (u32)(o - d);
}
typedef unsigned long long u64;
static u8 *put_uvar(u8 *o, u32 v) { while (v >= 128) { *o++ = (u8)(v | 128); v >>= 7; } *o++ = (u8)v; return o; }
static u8 *packgroups(u8 *o, const u32 *vals, u32 groups, int w) {
  for (u32 g = 0; g < groups; g++) { u64 acc = 0; int bits = 0; for (int k = 0; k < 8; k++) { acc |= (u64)vals[g * 8 + k] << bits; bits += w; while (bits >= 8) { *o++ = (u8)acc; acc >>= 8; bits -= 8; } } }
  return o;
}
#define LITMAX 8192
static u32 lit[LITMAX + 8];
static u8 *flush_lit(u8 *o, u32 *nl, int w, int final) {
  u32 n = *nl; if (!n) return o; if (final) while (n & 7) lit[n++] = 0;
  o = put_uvar(o, ((n >> 3) << 1) | 1); o = packgroups(o, lit, n >> 3, w); *nl = 0; return o;
}
// RLE/bit-packed hybrid of n values (bit width w <= 24) c[r[i]] (r == 0: c[i]). Runs of >= 16 equal values become RLE runs,
// everything else bit-packed in groups of 8 (a literal stretch is padded to 8 from the front of the next run). Returns bytes written.
u32 hybrid(const int *c, const int *r, u32 n, int w, u8 *d) {
  u8 *o = d; u32 i = 0, nl = 0, bw = (w + 7) >> 3;
  #define VAL(k) ((u32)(r ? c[r[k]] : c[k]))
  while (i < n) {
    u32 v = VAL(i), j = i + 1; while (j < n && VAL(j) == v) j++;
    u32 len = j - i;
    if (len >= 16) {
      u32 pad = (8 - (nl & 7)) & 7; for (u32 k = 0; k < pad; k++) lit[nl++] = v; len -= pad;
      o = flush_lit(o, &nl, w, 0);
      o = put_uvar(o, len << 1); for (u32 k = 0; k < bw; k++) *o++ = (u8)(v >> (8 * k));
    } else { for (u32 k = 0; k < len; k++) { lit[nl++] = v; if (nl >= LITMAX) o = flush_lit(o, &nl, w, 0); } }
    i = j;
  }
  o = flush_lit(o, &nl, w, 1);
  return (u32)(o - d);
}
// Definition levels (0/1, width 1) for n rows: nb = null bits (bit set = null) of the shard, read through r (0: rows 0..n-1).
// Writes the hybrid body (no length prefix) and returns its length; *nulls gets the null count.
u32 defs(const u8 *nb, const int *r, u32 n, u8 *d, u32 *nulls) {
  u32 z = 0; for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; z += (nb[x >> 3] >> (x & 7)) & 1; }
  *nulls = z; u8 *o = d;
  if (!z) { o = put_uvar(o, n << 1); *o++ = 1; return (u32)(o - d); }
  u32 g = (n + 7) >> 3; o = put_uvar(o, (g << 1) | 1);
  for (u32 k = 0; k < g; k++) { u32 b = 0; for (u32 t = 0; t < 8; t++) { u32 i = k * 8 + t; if (i < n) { u32 x = r ? (u32)r[i] : i; b |= (u32)(1 - ((nb[x >> 3] >> (x & 7)) & 1)) << t; } } *o++ = (u8)b; }
  return (u32)(o - d);
}
// PLAIN BYTE_ARRAY: n values from a text column (off / bytes), row i -> index r[i] (0: i); each as u32 length + bytes. Returns length.
u32 plain_text(const int *off, const u8 *b, const int *r, u32 n, u8 *d) {
  u8 *o = d; for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; u32 s = off[x], l = off[x + 1] - s; __builtin_memcpy(o, &l, 4); o += 4; __builtin_memcpy(o, b + s, l); o += l; }
  return (u32)(o - d);
}
// PLAIN BYTE_ARRAY of the dictionary entries 0..nd-1 (off has nd + 1 entries).
u32 plain_dict(const int *off, const u8 *b, u32 nd, u8 *d) { return plain_text(off, b, 0, nd, d); }
// PLAIN INT32 of v[r[i]] skipping rows whose null bit is set (nb == 0: no nulls). Returns the value count.
u32 plain_i32(const int *v, const u8 *nb, const int *r, u32 n, int *d) {
  u32 k = 0; for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; if (nb && ((nb[x >> 3] >> (x & 7)) & 1)) continue; d[k++] = v[x]; } return k;
}
// PLAIN DOUBLE of v[r[i]] skipping NaN. Returns the value count.
u32 plain_f64(const double *v, const int *r, u32 n, double *d) {
  u32 k = 0; for (u32 i = 0; i < n; i++) { double x = r ? v[r[i]] : v[i]; if (x != x) continue; d[k++] = x; } return k;
}
// PLAIN INT64 (epoch milliseconds) of v[r[i]] skipping NaN.
u32 plain_ms(const double *v, const int *r, u32 n, i64 *d) {
  u32 k = 0; for (u32 i = 0; i < n; i++) { double x = r ? v[r[i]] : v[i]; if (x != x) continue; d[k++] = (i64)x; } return k;
}
// PLAIN INT32 (days since 1970-01-01) of v[r[i]] (epoch ms) skipping NaN.
u32 plain_days(const double *v, const int *r, u32 n, int *d) {
  u32 k = 0; for (u32 i = 0; i < n; i++) { double x = r ? v[r[i]] : v[i]; if (x != x) continue; double q = x / 86400000.0; int f = (int)q; if ((double)f > q) f--; d[k++] = f; } return k;
}
// Null flags of a Float64 column through r: nb gets bit set = NaN. Returns the null count.
u32 nan_bits(const double *v, const int *r, u32 n, u8 *nb) {
  u32 z = 0; for (u32 i = 0; i < (n + 7) >> 3; i++) nb[i] = 0;
  for (u32 i = 0; i < n; i++) { double x = r ? v[r[i]] : v[i]; if (x != x) { nb[i >> 3] |= (u8)(1 << (i & 7)); z++; } }
  return z;
}
static inline int same(const u8 *a, const u8 *b, u32 l) { for (u32 k = 0; k < l; k++) if (a[k] != b[k]) return 0; return 1; }
// ---- dictionaries (small distinct counts): open addressing over a 2^17 table of entry numbers + 1 ----
static u32 tab[1 << 17];
#define DCAP 60000
// Distinct 4-byte values of v[0..n): codes[i] = entry number, dv[k] = k-th distinct value (first-seen order). Returns the entry count or -1 above DCAP.
int dict32(const u32 *v, u32 n, u32 *codes, u32 *dv) {
  for (u32 i = 0; i < (1 << 17); i++) tab[i] = 0; u32 nd = 0;
  for (u32 i = 0; i < n; i++) { u32 x = v[i], h = (x * 0x9E3779B1u) >> 15; for (;;) { u32 e = tab[h]; if (!e) { if (nd >= DCAP) return -1; dv[nd] = x; tab[h] = ++nd; codes[i] = nd - 1; break; } if (dv[e - 1] == x) { codes[i] = e - 1; break; } h = (h + 1) & ((1 << 17) - 1); } }
  return (int)nd;
}
int dict64(const u64 *v, u32 n, u32 *codes, u64 *dv) {
  for (u32 i = 0; i < (1 << 17); i++) tab[i] = 0; u32 nd = 0;
  for (u32 i = 0; i < n; i++) { u64 x = v[i]; u32 h = (u32)((x * 0x9E3779B97F4A7C15ull) >> 47); for (;;) { u32 e = tab[h]; if (!e) { if (nd >= DCAP) return -1; dv[nd] = x; tab[h] = ++nd; codes[i] = nd - 1; break; } if (dv[e - 1] == x) { codes[i] = e - 1; break; } h = (h + 1) & ((1 << 17) - 1); } }
  return (int)nd;
}
// Distinct strings of a text column through r (0: i): codes[i] = entry number, first[k] = position i of the entry's first row. Returns the entry count, or -1 above DCAP entries or dlimit bytes.
int dict_text(const int *off, const u8 *b, const int *r, u32 n, u32 *codes, u32 *first, u32 dlimit) {
  for (u32 i = 0; i < (1 << 17); i++) tab[i] = 0; u32 nd = 0, bytes = 0;
  for (u32 i = 0; i < n; i++) {
    u32 x = r ? (u32)r[i] : i, s = off[x], l = off[x + 1] - s; const u8 *p = b + s;
    u32 h = 2166136261u ^ l; for (u32 k = 0; k < l; k++) h = (h ^ p[k]) * 16777619u; h = (h * 0x9E3779B1u) >> 15;
    for (;;) { u32 e = tab[h];
      if (!e) { if (nd >= DCAP) return -1; bytes += l + 4; if (bytes > dlimit) return -1; first[nd] = i; tab[h] = ++nd; codes[i] = nd - 1; break; }
      u32 y = r ? (u32)r[first[e - 1]] : first[e - 1], s2 = off[y], l2 = off[y + 1] - s2;
      if (l2 == l && same(b + s2, p, l)) { codes[i] = e - 1; break; }
      h = (h + 1) & ((1 << 17) - 1); }
  }
  return (int)nd;
}
// ---- empty strings are written as nulls (as DuckDB does when it reads a CSV) ----
u32 nulls_text(const int *off, const int *r, u32 n, u8 *nb) {
  u32 z = 0; for (u32 i = 0; i < (n + 7) >> 3; i++) nb[i] = 0;
  for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; if (off[x + 1] == off[x]) { nb[i >> 3] |= (u8)(1 << (i & 7)); z++; } } return z;
}
u32 nulls_dict(const int *codes, const int *doff, const int *r, u32 n, u8 *nb) {
  u32 z = 0; for (u32 i = 0; i < (n + 7) >> 3; i++) nb[i] = 0;
  for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; int c = codes[x]; if (doff[c + 1] == doff[c]) { nb[i >> 3] |= (u8)(1 << (i & 7)); z++; } } return z;
}
u32 nonnull_text(const int *off, const int *r, u32 n, int *out) {
  u32 k = 0; for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; if (off[x + 1] != off[x]) out[k++] = (int)x; } return k;
}
u32 nonnull_dict(const int *codes, const int *doff, const int *r, u32 n, int *out) {
  u32 k = 0; for (u32 i = 0; i < n; i++) { u32 x = r ? (u32)r[i] : i; int c = codes[x]; if (doff[c + 1] != doff[c]) out[k++] = (int)x; } return k;
}
