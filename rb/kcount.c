// kcount.c: count by one text column in a helper (Dec 19). Keys are byte ranges; FNV-1a 32-bit hash (the same as owner.js and worker.js byteKeysMerge).
// (kmerge.c is built in as well: a helper joins its own pile of a big summary.)
// Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=__heap_base -Wl,--export=kcount -Wl,--export=kout -Wl,--export=khi -Wl,--strip-all kcount.c -o kcount.wasm
// Memory (all set by the caller): B bytes; S,E i32[n] (cell start/end in B); M u8[n] mask or 0; tab i32[cap] (filled with -1 here); per group: fA i32, fL i32, fH i32, cnt f64.
typedef unsigned int u32; typedef int i32; typedef unsigned char u8;
#include <wasm_simd128.h>
static volatile v128_t SINK;   /* WebKitGTK compiles a function that uses SIMD at once instead of interpreting it first (Dec 11 research): one 16-byte store per call */
#define EXPORT(n) __attribute__((export_name(n)))
static u32 G, HI;
EXPORT("kcount") u32 kcount(const u8* B, const i32* S, const i32* E, const u8* M, u32 n, i32 base, i32* tab, u32 cap, i32* fA, i32* fL, u32* fH, double* cnt, u32 g0) { SINK = wasm_i32x4_splat((int)n);
  u32 msk = cap - 1; G = g0; u32 hi = HI;
  if (g0 == 0) { for (u32 i = 0; i < cap; i++) tab[i] = -1; hi = 0; }
  for (u32 r = 0; r < n; r++) {
    if (M && !M[r]) continue;
    i32 a = S[r] + base, b = E[r] + base; u32 h = 2166136261u;
    for (i32 i = a; i < b; i++) { u8 y = B[i]; hi |= y; h = (h ^ y) * 16777619u; }
    u32 s = h & msk;
    for (;;) { i32 g = tab[s];
      if (g < 0) { tab[s] = (i32)G; fA[G] = a; fL[G] = b - a; fH[G] = h; cnt[G] = 1; G++; break; }
      if (fH[g] == h && fL[g] == b - a) { const u8* p = B + fA[g]; const u8* q = B + a; i32 L = b - a, i = 0; while (i < L && p[i] == q[i]) i++; if (i == L) { cnt[g] += 1; break; } }
      s = (s + 1) & msk; } }
  HI = hi; return G;
}
// out: key bytes packed (kb), offsets (ko, G+1), flat counts at stride W; returns total key bytes; HI's top bit in the return's sign? no: hi via kout's last arg
EXPORT("kout") u32 kout(const u8* B, const i32* fA, const i32* fL, const double* cnt, u32 Gn, u8* kb, i32* ko, double* flat, u32 W) { SINK = wasm_i32x4_splat((int)Gn);
  u32 o = 0; for (u32 g = 0; g < Gn; g++) { ko[g] = (i32)o; const u8* p = B + fA[g]; i32 L = fL[g]; __builtin_memcpy(kb + o, p, (unsigned long)L); o += (u32)L; double* f = flat + (unsigned long)g * W; f[0] = cnt[g]; for (u32 k = 1; k < W; k++) f[k] = 0; }
  ko[Gn] = (i32)o; return o;
}
EXPORT("khi") u32 khi(void) { return HI; }

/* (Dec 21) a big answer goes out in np piles by hash, one for each helper, which then joins that pile from all helpers: the piles share no key, so the coordinator only picks the best rows.
   kb = all piles' bytes, ko = offsets inside each pile (each pile has its own extra end slot), gs/bs[p] = first group / byte of pile p (np + 1 values) */
EXPORT("kpile") u32 kpile(const u8* B, const i32* fA, const i32* fL, const u32* fH, const double* cnt, u32 Gn, u32 np, u8* kb, i32* ko, u32* kh, double* flat, u32* gs, u32* bs) { SINK = wasm_i32x4_splat((int)Gn);
  u32 ng[65], nb[65]; for (u32 p = 0; p <= np; p++) ng[p] = nb[p] = 0;
#define PILE(h) ((((h) * 2654435769u) >> 16) * np >> 16)
  for (u32 g = 0; g < Gn; g++) { u32 p = PILE(fH[g]); ng[p]++; nb[p] += (u32)fL[g]; }
  u32 a = 0, b = 0; for (u32 p = 0; p <= np; p++) { gs[p] = a; bs[p] = b; u32 x = ng[p], y = nb[p]; ng[p] = a; nb[p] = b; a += x; b += y; }
  for (u32 g = 0; g < Gn; g++) { u32 p = PILE(fH[g]), i = ng[p]++, o = nb[p]; ko[i + p] = (i32)(o - bs[p]); kh[i] = fH[g]; flat[i] = cnt[g]; __builtin_memcpy(kb + o, B + fA[g], (unsigned long)fL[g]); nb[p] = o + (u32)fL[g]; }
  for (u32 p = 0; p < np; p++) ko[gs[p + 1] + p] = (i32)(bs[p + 1] - bs[p]);
  return b;
}
#include "kmerge.c"
