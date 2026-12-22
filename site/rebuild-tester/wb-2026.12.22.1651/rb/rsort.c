// (Dec 17) radix sort of number keys for the helpers' sort (owner.js sortPartNum): stable, empties (NaN) last, 16-bit digits, passes whose digit is the same in every row are skipped.
// Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=rsort -Wl,--export=rsort11 -Wl,--export=gat -Wl,--export=base -Wl,--strip-all rsort.c -o rsort.wasm
#include <stdint.h>
#include <wasm_simd128.h>
static volatile v128_t SINK;   /* (Dec 21) one real SIMD store per call: WebKitGTK then compiles the function at once instead of interpreting it first, so the first sort is fast without practice */
extern unsigned char __heap_base;
uint32_t base(void) { return ((uint32_t)&__heap_base + 15) & ~15u; }
// in: key[n] f64, sid[n], row[n]; out (written over the same places): key, sid, row in sorted order. work: a,b u64[n], ia,ib u32[n], cnt u32[4*65536]
void rsort(double *key, int32_t *sid, int32_t *row, uint32_t n, int32_t sign, uint64_t *a, uint64_t *b, uint32_t *ia, uint32_t *ib, uint32_t *cnt) { SINK = wasm_i32x4_splat((int)n);
  for (uint32_t d = 0; d < 4 * 65536; d++) cnt[d] = 0;
  for (uint32_t i = 0; i < n; i++) { double v = key[i]; uint64_t u; if (v != v) u = ~(uint64_t)0; else { v = sign * v + 0.0; __builtin_memcpy(&u, &v, 8); u = (u >> 63) ? ~u : (u | ((uint64_t)1 << 63)); }
    a[i] = u; ia[i] = i; cnt[u & 0xffff]++; cnt[65536 + ((u >> 16) & 0xffff)]++; cnt[131072 + ((u >> 32) & 0xffff)]++; cnt[196608 + (u >> 48)]++; }
  for (int p = 0; p < 4; p++) { uint32_t *c = cnt + p * 65536, sh = p * 16; int one = 0; for (uint32_t d = 0; d < 65536; d++) if (c[d]) { one = c[d] == n; break; } if (one) continue;
    uint32_t s = 0; for (uint32_t d = 0; d < 65536; d++) { uint32_t t = c[d]; c[d] = s; s += t; }
    for (uint32_t i = 0; i < n; i++) { uint64_t u = a[i]; uint32_t j = c[(u >> sh) & 0xffff]++; b[j] = u; ib[j] = ia[i]; }
    uint64_t *t = a; a = b; b = t; uint32_t *ti = ia; ia = ib; ib = ti; }
  // gather: b and ib are free now (same size); write sorted key/sid/row through them
  double *K2 = (double *)b; int32_t *S2 = (int32_t *)ib, *R2 = (int32_t *)(void *)((char *)b + 0);
  (void)R2; for (uint32_t i = 0; i < n; i++) K2[i] = key[ia[i]]; for (uint32_t i = 0; i < n; i++) key[i] = K2[i];
  for (uint32_t i = 0; i < n; i++) S2[i] = sid[ia[i]]; for (uint32_t i = 0; i < n; i++) sid[i] = S2[i];
  for (uint32_t i = 0; i < n; i++) S2[i] = row[ia[i]]; for (uint32_t i = 0; i < n; i++) row[i] = S2[i];
}
// (Dec 18) gather + small sort for the helpers' sort of a few hundred thousand kept rows (owner.js sortPartNum, #nogsort = old way).
// gat: key/sid/row[at..at+m) from one block's number column x (rows r = idx[q], or q when idx is 0)
void gat(const double *x, const int32_t *idx, uint32_t m, int32_t id, double *key, int32_t *sid, int32_t *row, uint32_t at) { SINK = wasm_i32x4_splat((int)m);
  for (uint32_t q = 0; q < m; q++) { int32_t r = idx ? idx[q] : (int32_t)q; key[at + q] = x[r]; sid[at + q] = id; row[at + q] = r; } }
// rsort11: same order as rsort (stable, empties last), 11-bit digits (6 passes of 2048 buckets; passes whose digit is the same in every row are skipped). cnt u32[6*2048]
void rsort11(double *key, int32_t *sid, int32_t *row, uint32_t n, int32_t sign, uint64_t *a, uint64_t *b, uint32_t *ia, uint32_t *ib, uint32_t *cnt) { SINK = wasm_i32x4_splat((int)n);
  for (uint32_t d = 0; d < 6 * 2048; d++) cnt[d] = 0;
  for (uint32_t i = 0; i < n; i++) { double v = key[i]; uint64_t u; if (v != v) u = ~(uint64_t)0; else { v = sign * v + 0.0; __builtin_memcpy(&u, &v, 8); u = (u >> 63) ? ~u : (u | ((uint64_t)1 << 63)); }
    a[i] = u; ia[i] = i; for (int p = 0; p < 6; p++) cnt[p * 2048 + ((u >> (p * 11)) & 2047)]++; }
  for (int p = 0; p < 6; p++) { uint32_t *c = cnt + p * 2048, sh = p * 11; int one = 0; for (uint32_t d = 0; d < 2048; d++) if (c[d]) { one = c[d] == n; break; } if (one) continue;
    uint32_t s = 0; for (uint32_t d = 0; d < 2048; d++) { uint32_t t = c[d]; c[d] = s; s += t; }
    for (uint32_t i = 0; i < n; i++) { uint64_t u = a[i]; uint32_t j = c[(u >> sh) & 2047]++; b[j] = u; ib[j] = ia[i]; }
    uint64_t *t = a; a = b; b = t; uint32_t *ti = ia; ia = ib; ib = ti; }
  double *K2 = (double *)b; int32_t *S2 = (int32_t *)ib;
  for (uint32_t i = 0; i < n; i++) K2[i] = key[ia[i]]; for (uint32_t i = 0; i < n; i++) key[i] = K2[i];
  for (uint32_t i = 0; i < n; i++) S2[i] = sid[ia[i]]; for (uint32_t i = 0; i < n; i++) sid[i] = S2[i];
  for (uint32_t i = 0; i < n; i++) S2[i] = row[ia[i]]; for (uint32_t i = 0; i < n; i++) row[i] = S2[i];
}
