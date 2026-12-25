// Copyright (c) 2026 LFC Foundry. MIT License.
// rb/find.c: one search over every column (rb/find.js). Text is scanned 16 letters at a time for the first and last letter of the search, A to Z in either case; numbers and dates are
// written out as the screen shows them and scanned the same way. Nothing is kept here between calls.
// Build: clang --target=wasm32 -O3 -msimd128 -mbulk-memory -nostdlib -fno-builtin -Wl,--no-entry -Wl,--import-memory -Wl,--strip-all -Wl,-z,stack-size=0 -o find.wasm find.c   (its bytes sit in rb/find.js)
#include <wasm_simd128.h>
#include <stdint.h>
#define X(n) __attribute__((export_name(n)))
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32; typedef uint64_t u64; typedef int32_t i32; typedef int64_t i64;
static inline v128_t fold(v128_t v) { return wasm_v128_or(v, wasm_v128_and(wasm_u8x16_lt(wasm_i8x16_sub(v, wasm_i8x16_splat('A')), wasm_i8x16_splat(26)), wasm_i8x16_splat(0x20))); }
static inline u8 fo(u8 c) { return (u8)(c - 'A') < 26 ? c | 32 : c; }
// values [v0, v1), value v = t[off[v] .. off[v + 1]); flag[v] = 1 when it holds the search q (m bytes, already in small letters). Returns how many
X("scan") u32 scan(const u8 *t, const u32 *off, u32 v0, u32 v1, const u8 *q, u32 m, u8 *flag) {
  u32 k = 0, v = v0, p = off[v0], end = off[v1]; __builtin_memset(flag + v0, 0, v1 - v0); const v128_t F = wasm_i8x16_splat(q[0]), L = wasm_i8x16_splat(q[m - 1]);
  while (p < end) {
    u32 b = wasm_i8x16_bitmask(wasm_v128_and(wasm_i8x16_eq(fold(wasm_v128_load(t + p)), F), wasm_i8x16_eq(fold(wasm_v128_load(t + p + m - 1)), L))), np = p + 16;
    while (b) { u32 s = p + __builtin_ctz(b); b &= b - 1; if (s + m > end) { np = end; break; }
      u32 j = 1; while (j + 1 < m && fo(t[s + j]) == q[j]) j++; if (j + 1 < m) continue;
      while (off[v + 1] <= s) v++; if (s + m > off[v + 1]) continue;   /* runs over into the next value */
      flag[v] = 1; k++; u32 nx = off[v + 1]; if (nx - p < 16) b &= ~((1u << (nx - p)) - 1); else { np = nx; break; } }
    p = np; }
  return k; }
X("high") u32 high(const u8 *t, u32 n) { v128_t a = wasm_i8x16_splat(0); u32 i = 0; for (; i + 16 <= n; i += 16) a = wasm_v128_or(a, wasm_v128_load(t + i)); u32 r = wasm_i8x16_bitmask(a); for (; i < n; i++) r |= t[i] >> 7; return r; }
// different values of a column, in order of first sight: code per row. Gives up (cap + 1) past cap. tab: 2^bits places, all -1
X("uniq") u32 uniq(const u64 *x, u32 n, u16 *code, u64 *list, u32 cap, i32 *tab, u32 bits) {
  u32 k = 0, mask = (1u << bits) - 1; for (u32 r = 0; r < n; r++) { u64 v = x[r]; u32 h = (u32)((v * 0x9E3779B97F4A7C15ull) >> (64 - bits)); i32 c;
    while ((c = tab[h]) >= 0 && list[c] != v) h = (h + 1) & mask;
    if (c < 0) { if (k == cap) return cap + 1; c = tab[h] = k; list[k++] = v; } code[r] = c; }
  return k; }
// P10: 1, 10, ... 1e15, handed in by the caller (the module keeps no data and no stack of its own, since the helpers' WebAssembly parts share one memory)
static inline u8 *digs(u8 *o, u64 v, int w) { int k = 0; for (u64 t = v; t; t /= 10) k++; if (k < w) k = w; u8 *e = o + k, *p = e; while (v >> 32) { u64 z = v / 10; *--p = '0' + (u8)(v - z * 10); v = z; } u32 s = (u32)v; while (p > o) { u32 z = s / 10; *--p = '0' + (u8)(s - z * 10); s = z; } return e; }
// numbers as text. d >= 0: always d decimals (v.toFixed(d)); d < 0: as short as reads back the same (String(v)). NaN = empty. Returns the end of the text, or 0 when one value needs the slow way
X("num") u32 num(const double *x, u32 n, i32 d, u8 *out, u32 *off, const double *P10) {
  u8 *o = out; i32 g = 0; off[0] = 0;
  for (u32 r = 0; r < n; r++) { double v = x[r]; if (v == v) { double a = __builtin_fabs(v), k; i32 e = d;
      if (a >= 1e15) return 0;
      if (d >= 0) { double y = a * P10[d]; k = __builtin_floor(y + 0.5); if (k >= 1e15 || __builtin_fabs(y - k) > 1e-3) return 0; }
      else { if (a != 0 && a < 1e-6) return 0; e = g; k = __builtin_nearbyint(a * P10[e]); if (k / P10[e] == a) { while (e > 0) { double k2 = __builtin_nearbyint(a * P10[e - 1]); if (k2 / P10[e - 1] != a) break; e--; k = k2; } } else for (;;) { if (++e > 15) return 0; k = __builtin_nearbyint(a * P10[e]); if (k >= 1e15) return 0; if (k / P10[e] == a) break; } g = e; }
      if (v < 0) *o++ = '-'; u64 q = (u64)k; if (!e) o = digs(o, q, 1); else { u64 w = q / (u64)P10[e]; o = digs(o, w, 1); *o++ = '.'; o = digs(o, q - w * (u64)P10[e], e); } }
    off[r + 1] = o - out; }
  return o - out + 1; }
static inline u8 *d2(u8 *o, u32 v) { o[0] = '0' + v / 10; o[1] = '0' + v % 10; return o + 2; }
static inline u8 *d12(u8 *o, u32 v, int two) { if (two || v > 9) return d2(o, v); *o++ = '0' + v; return o; }
// dates (ms since 1970) as text, the forms of RbParse.dateText. Years 1000 to 9999 only (else 0: the slow way)
X("date") u32 date(const double *x, u32 n, u32 f, u8 *out, u32 *off) {
  u8 *o = out; u32 t = f & 15; i64 ld = INT64_MIN; u32 Y = 0, M = 0, D = 0; off[0] = 0;
  for (u32 r = 0; r < n; r++) { double v = x[r]; if (v == v) { if (v < -30610224000000. || v >= 253402300800000. || v != __builtin_floor(v)) return 0;
      i64 ms = (i64)v, dy = ms >= 0 ? ms / 86400000 : -((-ms + 86399999) / 86400000); u32 s = (u32)(ms - dy * 86400000);
      if (dy != ld) { ld = dy; i64 z = dy + 719468; i64 era = z / 146097; u32 doe = (u32)(z - era * 146097), yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365, doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153; D = doy - (153 * mp + 2) / 5 + 1; M = mp < 10 ? mp + 3 : mp - 9; Y = (u32)(yoe + era * 400) + (M <= 2); }
      u32 ml = s % 1000; s /= 1000; u32 h = s / 3600, mi = s / 60 % 60, se = s % 60;
      if (t == 1 || t == 2) { o = d2(o, Y / 100); o = d2(o, Y % 100); *o++ = '-'; o = d2(o, M); *o++ = '-'; o = d2(o, D);
        if (t == 2) { *o++ = (f >> 4) & 1 ? 'T' : ' '; o = d2(o, h); *o++ = ':'; o = d2(o, mi); if ((f >> 5) & 1) { *o++ = ':'; o = d2(o, se); } u32 fw = (f >> 8) & 15; if (fw) { *o++ = '.'; for (u32 i = 0; i < fw; i++) *o++ = i == 0 ? '0' + ml / 100 : i == 1 ? '0' + ml / 10 % 10 : i == 2 ? '0' + ml % 10 : '0'; } if ((f >> 12) & 1) *o++ = 'Z'; } }
      else { o = d12(o, M, (f >> 4) & 1); *o++ = '/'; o = d12(o, D, (f >> 5) & 1); *o++ = '/'; o = d2(o, Y / 100); o = d2(o, Y % 100);
        if ((f >> 6) & 1) { *o++ = ' '; o = d12(o, h, (f >> 7) & 1); *o++ = ':'; o = d2(o, mi); if ((f >> 8) & 1) { *o++ = ':'; o = d2(o, se); } } } }
    off[r + 1] = o - out; }
  return o - out + 1; }
// rows whose value is flagged and which the other filters keep (keep[r] = 1): counted, and added to mask
X("mark2") u32 mark2(const u16 *c, const u8 *flag, const u8 *keep, u8 *mask, u32 n) { u32 k = 0; for (u32 r = 0; r < n; r++) { u8 f = flag[c[r]] & keep[r]; k += f; mask[r] |= f; } return k; }
X("mark4") u32 mark4(const u32 *c, const u8 *flag, const u8 *keep, u8 *mask, u32 n) { u32 k = 0; for (u32 r = 0; r < n; r++) { u8 f = flag[c[r]] & keep[r]; k += f; mask[r] |= f; } return k; }
X("mark") u32 mark(const u8 *flag, const u8 *keep, u8 *mask, u32 n) { u32 k = 0; for (u32 r = 0; r < n; r++) { u8 f = flag[r] & keep[r]; k += f; mask[r] |= f; } return k; }
X("sum") u32 sum(const u8 *m, u32 n) { u32 k = 0; for (u32 r = 0; r < n; r++) k += m[r]; return k; }
