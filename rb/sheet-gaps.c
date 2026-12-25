// Blank rows of a sheet (.xlsx, .ods), looked up in the memory of the sheet reader itself (app/worker.js, "Blank rows of a sheet"). No data, no stack in memory: nothing of the reader is touched
// but the list given for the answers. The same work is written in JavaScript next to it, for a browser without SIMD.
// Build: clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry,--import-memory,--strip-all,--global-base=16 -o sheet-gaps.wasm sheet-gaps.c
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned int u32;
#define EX(n) __attribute__((export_name(#n))) 
#define L(p) wasm_v128_load(p)
#define EQ(p, c) wasm_i8x16_eq(L(p), wasm_i8x16_splat(c))
#define IN static inline __attribute__((always_inline))

// is there a "table:number-rows-repeated" ? looked for as "-rows-r"
EX(rep) int rep(const u8 *p, u32 n) {
  const u8 *e = p + n; if (n < 48) { for (; p + 7 <= e; p++) if (p[0] == '-' && p[1] == 'r' && p[4] == 's' && p[5] == '-' && p[6] == 'r') return 1; return 0; }
  for (; p + 32 <= e; p += 16) { u32 m = wasm_i8x16_bitmask(wasm_v128_and(EQ(p, '-'), EQ(p + 5, '-'))); while (m) { const u8 *q = p + __builtin_ctz(m); if (q[1] == 'r' && q[4] == 's' && q[6] == 'r') return 1; m &= m - 1; } }
  for (; p + 7 <= e; p++) if (p[0] == '-' && p[1] == 'r' && p[4] == 's' && p[5] == '-' && p[6] == 'r') return 1;
  return 0;
}
// </row><row r="  : the place after it, or 0
IN int xm(const u8 *q) { return q[0] == '<' && q[1] == '/' && q[2] == 'r' && q[3] == 'o' && q[4] == 'w' && q[5] == '>' && q[6] == '<' && q[7] == 'r' && q[8] == 'o' && q[9] == 'w' && q[10] == ' ' && q[11] == 'r' && q[12] == '=' && q[13] == '"'; }
IN u32 num(const u8 *q, const u8 *e) { u32 v = 0; while (q < e && *q >= '0' && *q <= '9') v = v * 10 + (*q++ - '0'); return q < e && *q == '"' ? v : 0; }
// gaps of an .xlsx piece: pairs (lines before the gap, blank rows) into g; answers the number of pairs, or -1 when the rows do not add up to `lines`
EX(xgap) int xgap(const u8 *p, u32 n, u32 prev, u32 lines, u32 *g, u32 cap) {
  const u8 *e = p + n; u32 c = 0, k = 0, v;
#define ROW(q) { v = num(q, e); if (v <= prev) return -1; if (v - prev > 1) { if (k >= cap) return -1; g[2 * k] = c; g[2 * k + 1] = v - prev - 1; k++; } c++; prev = v; }
  if (n > 9 && p[0] == '<' && p[1] == 'r' && p[2] == 'o' && p[3] == 'w' && p[4] == ' ' && p[5] == 'r' && p[6] == '=' && p[7] == '"') ROW(p + 8)
  for (; p + 32 <= e; p += 16) { u32 m = wasm_i8x16_bitmask(wasm_v128_and(EQ(p + 1, '/'), EQ(p + 12, '='))); while (m) { const u8 *q = p + __builtin_ctz(m); m &= m - 1; if (q + 14 <= e && xm(q)) ROW(q + 14) } }
  for (; p + 14 <= e; p++) if (xm(p)) ROW(p + 14)
  return c == lines ? (int)k : -1;
}
// </table:table-row> and right after it <table:table-row
IN int same(const u8 *q, int row) { return q[0] == '<' && q[1] == '/' && q[2] == 't' && q[3] == 'a' && q[4] == 'b' && q[5] == 'l' && q[6] == 'e' && q[7] == ':' && q[8] == 't' && q[9] == 'a' && q[10] == 'b' && q[11] == 'l' && q[12] == 'e' && q[13] == '-' && q[14] == 'r' && q[15] == 'o' && q[16] == 'w' && q[17] == '>'; }
IN int start(const u8 *q) { return q[0] == '<' && q[1] == 't' && q[2] == 'a' && q[3] == 'b' && q[4] == 'l' && q[5] == 'e' && q[6] == ':' && q[7] == 't' && q[8] == 'a' && q[9] == 'b' && q[10] == 'l' && q[11] == 'e' && q[12] == '-' && q[13] == 'r' && q[14] == 'o' && q[15] == 'w'; }
IN const u8 *nextRow(const u8 *p, const u8 *e) {
  for (; p + 40 <= e; p += 16) { u32 m = wasm_i8x16_bitmask(wasm_v128_and(EQ(p + 1, '/'), EQ(p + 16, 'w'))); while (m) { const u8 *q = p + __builtin_ctz(m); m &= m - 1; if (q + 34 <= e && same(q, 0) && start(q + 18)) return q + 34; } }
  for (; p + 34 <= e; p++) if (same(p, 0) && start(p + 18)) return p + 34;
  return 0;
}
// office:value-type="
IN int val(const u8 *q) { return q[0] == 'o' && q[1] == 'f' && q[2] == 'f' && q[3] == 'i' && q[4] == 'c' && q[5] == 'e' && q[6] == ':' && q[7] == 'v' && q[8] == 'a' && q[9] == 'l' && q[10] == 'u' && q[11] == 'e' && q[12] == '-' && q[13] == 't' && q[14] == 'y' && q[15] == 'p' && q[16] == 'e' && q[17] == '=' && q[18] == '"'; }
// gaps of an .ods piece; g[0], g[1]: the blank rows still open before and after it, pairs from g[2] on
EX(ogap) int ogap(const u8 *p, u32 n, u32 lines, u32 *g, u32 cap) {
  const u8 *e = p + n; u32 c = 0, k = 0, pend = g[0]; if (n < 34 || !start(p)) return -1; p += 16;
  while (p) {
    const u8 *nx = nextRow(p, e), *z = nx ? nx - 34 : e, *t = p; u32 r = 1; while (t < e && *t != '>') { if (*t == '-' && t + 16 < e && t[1] == 'r' && t[4] == 's' && t[5] == '-' && t[6] == 'r') { const u8 *q = t; while (q < e && *q != '"' && *q != '>') q++; r = num(q + 1, e); if (!r) return -1; } t++; }
    if (t[-1] == '/') return -1; int has = 0; for (; t + 19 <= z; t++) if (*t == 'o' && val(t)) { has = 1; break; }
    if (has) { if (pend) { if (k >= cap) return -1; g[2 + 2 * k] = c; g[3 + 2 * k] = pend; k++; } pend = 0; c += r; } else pend += r;
    p = nx;
  }
  if (c != lines) return -1; g[1] = pend; return (int)k;
}
// where line g[0], g[2], ... of the CSV text ends (its place replaces the line number); a line break inside quotes ends no line. Answers how many were found
EX(ends) int ends(const u8 *p, u32 n, u32 *g, u32 k) {
  const u8 *b = p, *e = p + n; u32 seen = 0, i = 0; int q = 0; while (i < k && g[2 * i] == 0) i++; if (i >= k) return (int)k; u32 want = g[2 * i];
#define ONE(c, at) { if (c == '"') q = !q; else if (c == 10 && !q) { if (++seen == want) { g[2 * i] = (u32)((at) + 1 - b); if (++i >= k) return (int)k; want = g[2 * i]; } } }
  for (; p + 16 <= e; p += 16) { v128_t x = L(p); u32 m = wasm_i8x16_bitmask(wasm_i8x16_eq(x, wasm_i8x16_splat(10))), s = wasm_i8x16_bitmask(wasm_i8x16_eq(x, wasm_i8x16_splat('"')));
    if (!s) { if (q || !m) continue; u32 d = (u32)__builtin_popcount(m); if (seen + d < want) { seen += d; continue; } }
    m |= s; while (m) { const u8 *a = p + __builtin_ctz(m); m &= m - 1; ONE(*a, a) } }
  for (; p < e; p++) ONE(*p, p)
  return (int)i;
}
