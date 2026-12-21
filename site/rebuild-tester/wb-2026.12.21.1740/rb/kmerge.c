// kmerge.c: the coordinator's join of the helpers' text-key counts (Dec 19), and the first TOP groups by count (high first), then key bytes (low first).
// Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=__heap_base -Wl,--strip-all kmerge.c -o kmerge.wasm
typedef unsigned int u32; typedef int i32; typedef unsigned char u8;
#include <wasm_simd128.h>
static volatile v128_t SINK;   /* WebKitGTK compiles a function that uses SIMD at once instead of interpreting it first (Dec 11 research): one 16-byte store per call */
#define EXPORT(n) __attribute__((export_name(n)))
static u32 N; static double SUM;
// one helper's part: keys KB[KO[g]..KO[g+1]) (KB holds every part's bytes; base = this part's start), hashes KH, values FL (stride W). Groups: gA key start, gL length, gH hash, gp part, gg index, F (stride W).
EXPORT("kmerge") u32 kmerge(const u8* KB, const i32* KO, const u32* KH, const double* FL, u32 n, u32 W, i32 base, u32 pi, i32* tab, u32 cap, i32* gA, i32* gL, u32* gH, i32* gp, i32* gg, double* F, u32 n0) { SINK = wasm_i32x4_splat((int)n);
  u32 msk = cap - 1; N = n0; if (n0 == 0) for (u32 i = 0; i < cap; i++) tab[i] = -1;
  for (u32 g = 0; g < n; g++) { u32 h = KH[g]; i32 a = KO[g] + base, L = KO[g + 1] - KO[g]; u32 s = h & msk; const double* v = FL + (unsigned long)g * W;
    for (;;) { i32 t = tab[s];
      if (t < 0) { tab[s] = (i32)N; gA[N] = a; gL[N] = L; gH[N] = h; gp[N] = (i32)pi; gg[N] = (i32)g; double* f = F + (unsigned long)N * W; for (u32 k = 0; k < W; k++) f[k] = v[k]; N++; break; }
      if (gH[t] == h && gL[t] == L) { const u8* p = KB + gA[t]; const u8* q = KB + a; i32 i = 0; while (i < L && p[i] == q[i]) i++; if (i == L) { double* f = F + (unsigned long)t * W; for (u32 k = 0; k < W; k++) f[k] += v[k]; break; } }
      s = (s + 1) & msk; } }
  return N;
}
static const u8* KBs; static const i32 *gAs, *gLs; static const double* CN;
static int cmp(i32 x, i32 y) { double d = CN[y] - CN[x]; if (d > 0) return 1; if (d < 0) return -1; const u8* a = KBs + gAs[x]; const u8* b = KBs + gAs[y]; i32 la = gLs[x], lb = gLs[y], m = la < lb ? la : lb;
  for (i32 i = 0; i < m; i++) { int e = (int)a[i] - (int)b[i]; if (e) return e; } return la - lb; }
static unsigned long long be8(const u8* p) { unsigned long long x; __builtin_memcpy(&x, p, 8); return __builtin_bswap64(x); }
static unsigned long long pre(i32 i) { return gLs[i] >= 8 ? be8(KBs + gAs[i]) : ~0ull; }   /* a short worst key: no quick reject */
// cnt[i] = F[i*W], idx[i] = i, SUM = all counts; H = the first k groups in order (count high first, then bytes), returns how many
EXPORT("ktop") u32 ktop(const u8* KB, const i32* gA, const i32* gL, const double* F, u32 n, u32 W, double* cnt, u32* idx, i32* H, u32 k) { SINK = wasm_i32x4_splat((int)n);
  double s = 0; for (u32 i = 0; i < n; i++) { double c = F[(unsigned long)i * W]; cnt[i] = c; idx[i] = i; s += c; } SUM = s;
  KBs = KB; gAs = gA; gLs = gL; CN = cnt; u32 h = 0; if (k > n) k = n; i32 wi = -1; double wc = 0; unsigned long long wp = 0;
  for (u32 i = 0; i < n; i++) {
    if (h < k) { u32 j = h++; H[j] = (i32)i; while (j > 0) { u32 p = (j - 1) >> 1; if (cmp(H[j], H[p]) <= 0) break; i32 t = H[j]; H[j] = H[p]; H[p] = t; j = p; } continue; }
    if (H[0] != wi) { wi = H[0]; wc = cnt[wi]; wp = pre(wi); } if (cnt[i] < wc) continue; if (cnt[i] == wc && gLs[i] >= 8 && be8(KBs + gAs[i]) > wp) continue;   /* most keys lose on the first 8 bytes (Dec 21) */
    if (cmp((i32)i, H[0]) >= 0) continue; H[0] = (i32)i; u32 j = 0; for (;;) { u32 l = 2 * j + 1, r = l + 1, m = j; if (l < h && cmp(H[l], H[m]) > 0) m = l; if (r < h && cmp(H[r], H[m]) > 0) m = r; if (m == j) break; i32 t = H[j]; H[j] = H[m]; H[m] = t; j = m; } }
  // heap holds the k best with the worst on top: sort ascending by cmp (insertion sort is fine for k = 1000? use heap pops instead)
  for (u32 e = h; e > 1; e--) { i32 t = H[0]; H[0] = H[e - 1]; H[e - 1] = t; u32 j = 0, hh = e - 1; for (;;) { u32 l = 2 * j + 1, r = l + 1, m = j; if (l < hh && cmp(H[l], H[m]) > 0) m = l; if (r < hh && cmp(H[r], H[m]) > 0) m = r; if (m == j) break; i32 t2 = H[j]; H[j] = H[m]; H[m] = t2; j = m; } }
  return h;
}
EXPORT("ksum") double ksum(void) { return SUM; }
/* (Dec 21) is any fingerprint (kuniq) of this part already in the table of 32-bit tags? One call per helper; first = clear the table. 1 = yes */
EXPORT("kcross") u32 kcross(const unsigned long long* H, u32 n, u32* tab, u32 cap, u32 first) { SINK = wasm_i32x4_splat((int)n);
  if (first) __builtin_memset(tab, 0, (unsigned long)cap * 4); u32 msk = cap - 1;
  for (u32 i = 0; i < n; i++) { unsigned long long h = H[i]; u32 s = (u32)h & msk, t = (u32)(h >> 32) | 1; while (tab[s]) { if (tab[s] == t) return 1; s = (s + 1) & msk; } tab[s] = t; }
  return 0;
}
