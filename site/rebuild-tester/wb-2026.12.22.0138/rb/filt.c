// rb/filt.c: filter kernels for the rebuild's helpers (WebAssembly SIMD). Same results as the plain JavaScript loops in rb/owner.js (maskFor, wholeMask, rowsFromMask).
// op: 0 gt, 1 gte, 2 lt, 3 lte, 4 eq, 5 ne. NaN (an empty cell) fails every compare except ne, as in JavaScript. Whole numbers are compared as doubles (exact for 32-bit values).
// Build: clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--strip-all filt.c -o filt.wasm
//   (FILT64 in rb/owner.js). FILT64S, for the memory shared by a helper's WebAssembly parts: the same with -Wl,--initial-memory=2162688 -Wl,--export=__heap_base -Wl,--import-memory
#include <wasm_simd128.h>
typedef unsigned char u8; typedef int i32; typedef unsigned int u32;
extern unsigned char __heap_base;
__attribute__((export_name("base"))) u32 base(void) { return (u32)&__heap_base; }
static inline v128_t cmpv(v128_t a, v128_t vv, int op) { switch (op) { case 0: return wasm_f64x2_gt(a, vv); case 1: return wasm_f64x2_ge(a, vv); case 2: return wasm_f64x2_lt(a, vv); case 3: return wasm_f64x2_le(a, vv); case 4: return wasm_f64x2_eq(a, vv); default: return wasm_f64x2_ne(a, vv); } }
static inline u8 cmpd(double x, int op, double v) { switch (op) { case 0: return x > v; case 1: return x >= v; case 2: return x < v; case 3: return x <= v; case 4: return x == v; default: return x != v; } }
static inline v128_t pack16(v128_t c0, v128_t c1, v128_t c2, v128_t c3, v128_t c4, v128_t c5, v128_t c6, v128_t c7) {   // 8 x (2 lanes of 64-bit all-ones/zero) -> 16 bytes of 1/0
  v128_t t0 = wasm_i8x16_shuffle(c0, c1, 0, 8, 16, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0), t1 = wasm_i8x16_shuffle(c2, c3, 0, 8, 16, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  v128_t t2 = wasm_i8x16_shuffle(c4, c5, 0, 8, 16, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0), t3 = wasm_i8x16_shuffle(c6, c7, 0, 8, 16, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  v128_t u0 = wasm_i8x16_shuffle(t0, t1, 0, 1, 2, 3, 16, 17, 18, 19, 0, 0, 0, 0, 0, 0, 0, 0), u1 = wasm_i8x16_shuffle(t2, t3, 0, 1, 2, 3, 16, 17, 18, 19, 0, 0, 0, 0, 0, 0, 0, 0);
  return wasm_v128_and(wasm_i8x16_shuffle(u0, u1, 0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23), wasm_i8x16_splat(1)); }
#define BODY(LD) \
  i32 r = 0; v128_t vv = wasm_f64x2_splat(v); \
  for (; r + 16 <= n; r += 16) { v128_t c[8]; for (int k = 0; k < 8; k++) c[k] = cmpv(LD(r + 2 * k), vv, op); \
    v128_t w = pack16(c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]); wasm_v128_store(m + r, wasm_v128_and(wasm_v128_load(m + r), w)); }
#define LDF(i) wasm_v128_load(x + (i))
#define LDI(i) wasm_f64x2_convert_low_i32x4(wasm_v128_load64_zero(x + (i)))
__attribute__((export_name("maskF64"))) void maskF64(const double *x, i32 n, i32 op, double v, u8 *m) { BODY(LDF) for (; r < n; r++) m[r] &= cmpd(x[r], op, v); }
__attribute__((export_name("maskI32"))) void maskI32(const i32 *x, i32 n, i32 op, double v, u8 *m) { BODY(LDI) for (; r < n; r++) m[r] &= cmpd((double)x[r], op, v); }
__attribute__((export_name("rows"))) i32 rows(const u8 *m, i32 n, i32 *out) {   // row numbers where the mask is 1, in order
  i32 k = 0, r = 0;
  for (; r + 16 <= n; r += 16) { u32 b = wasm_i8x16_bitmask(wasm_i8x16_ne(wasm_v128_load(m + r), wasm_i8x16_splat(0)));
    while (b) { out[k++] = r + __builtin_ctz(b); b &= b - 1; } }
  for (; r < n; r++) if (m[r]) out[k++] = r;
  return k;
}
// Count by a date column (Dec 22): dates held in ms that fall on whole days, counted as day numbers. Same results as dayRange and dayCount in rb/owner.js (no filter).
__attribute__((export_name("dayRange"))) i32 dayRange(const double *x, i32 n, double *R) {   // widens R[0] (lowest day) and R[1] (highest); 0 when a value is not on a whole day
  double lo = R[0], hi = R[1];
  for (i32 r = 0; r < n; r++) { double d = x[r] / 864e5; if (d != d) continue; if (d != __builtin_floor(d)) return 0; if (d < lo) lo = d; if (d > hi) hi = d; }
  R[0] = lo; R[1] = hi; return 1; }
__attribute__((export_name("dayCount"))) i32 dayCount(const double *x, i32 n, double lo, u32 *cnt) {   // cnt[day - lo]++ for every row; returns how many rows are empty
  i32 nn = 0; for (i32 r = 0; r < n; r++) { double d = x[r] / 864e5; if (d != d) nn++; else cnt[(i32)(d - lo)]++; } return nn; }
