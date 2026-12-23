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
   Kept small, because Firefox copies what helpers send each other (3 ms a megabyte): key bytes (kb), key lengths as one byte (kl), counts (flat) only when some count is above 1. gs/bs[p] = first group / byte of pile p (np + 1 values).
   Returns 0 = done, all counts are 1 (no flat); 1 = done, with flat; 2 = a key is over 255 bytes: nothing written, the caller sends the plain answer */
EXPORT("kpile") u32 kpile(const u8* B, const i32* fA, const i32* fL, const u32* fH, const double* cnt, u32 Gn, u32 np, u8* kb, u8* kl, double* flat, u32* gs, u32* bs) { SINK = wasm_i32x4_splat((int)Gn);
  u32 ng[65], nb[65], big = 0, many = 0; for (u32 p = 0; p <= np; p++) ng[p] = nb[p] = 0;
#define PILE(h) ((((h) * 2654435769u) >> 16) * np >> 16)
  for (u32 g = 0; g < Gn; g++) { u32 p = PILE(fH[g]); ng[p]++; nb[p] += (u32)fL[g]; big |= (u32)fL[g]; many |= cnt[g] != 1; }
  if (big > 255) return 2;
  u32 a = 0, b = 0; for (u32 p = 0; p <= np; p++) { gs[p] = a; bs[p] = b; u32 x = ng[p], y = nb[p]; ng[p] = a; nb[p] = b; a += x; b += y; }
  for (u32 g = 0; g < Gn; g++) { u32 p = PILE(fH[g]), i = ng[p]++, o = nb[p], L = (u32)fL[g]; kl[i] = (u8)L; if (many) flat[i] = cnt[g]; __builtin_memcpy(kb + o, B + fA[g], L); nb[p] = o + L; }
  return many;
}
#include "kmerge.c"
/* (Dec 21) an ID column: is every key in this helper different? One 64-bit fingerprint per key (H, never 0) and a table of 32-bit tags; no key list, no byte-by-byte hash. Equal keys always get equal fingerprints.
   Returns the number of keys so far, or 0xFFFFFFFF as soon as a tag comes twice (almost always the same key) or a key is not plain ASCII: the caller then counts the usual way */
EXPORT("kuniq") u32 kuniq(const u8* B, const i32* S, const i32* E, const u8* M, u32 n, i32 base, u32* tab, u32 cap, unsigned long long* H, u32 g) { SINK = wasm_i32x4_splat((int)n);
  const unsigned long long K = 0x9E3779B97F4A7C15ull; u32 msk = cap - 1; unsigned long long hi = 0; if (g == 0) __builtin_memset(tab, 0, (unsigned long)cap * 4);
  for (u32 r = 0; r < n; r++) { if (M && !M[r]) continue; const u8* p = B + S[r] + base; u32 L = (u32)(E[r] - S[r]); unsigned long long h = L * K, w;
    while (L >= 8) { __builtin_memcpy(&w, p, 8); hi |= w; h = (h ^ w) * K; h ^= h >> 32; p += 8; L -= 8; }
    if (L) { w = 0; for (u32 i = 0; i < L; i++) w |= (unsigned long long)p[i] << (i * 8); hi |= w; h = (h ^ w) * K; h ^= h >> 32; }
    h *= K; h ^= h >> 29; if (!h) h = 1; H[g++] = h;
    u32 s = (u32)h & msk, t = (u32)(h >> 32) | 1; while (tab[s]) { if (tab[s] == t) return 0xFFFFFFFFu; s = (s + 1) & msk; } tab[s] = t; }
  return hi & 0x8080808080808080ull ? 0xFFFFFFFFu : g;
}
static unsigned long long bpre(const u8* p, i32 L) { unsigned long long x; if (L >= 8) { __builtin_memcpy(&x, p, 8); return __builtin_bswap64(x); } x = 0; for (i32 i = 0; i < L; i++) x |= (unsigned long long)p[i] << (56 - i * 8); return x; }
static int kcmpb(const u8* a, i32 la, const u8* b, i32 lb) { i32 m = la < lb ? la : lb; for (i32 i = 0; i < m; i++) { int e = (int)a[i] - (int)b[i]; if (e) return e; } return la - lb; }
/* the first k keys in byte order, kept in a heap of (start, length) with the last one on top, over several calls (h = how many are in it); not sorted */
EXPORT("kfirst") u32 kfirst(const u8* B, const i32* S, const i32* E, const u8* M, u32 n, i32 base, i32* PA, i32* PL, u32 h, u32 k) { SINK = wasm_i32x4_splat((int)n);
  unsigned long long top = h == k ? bpre(B + PA[0], PL[0]) : ~0ull;
  for (u32 r = 0; r < n; r++) { if (M && !M[r]) continue; i32 a = S[r] + base, L = E[r] - S[r]; const u8* p = B + a;
    if (h < k) { u32 j = h++; while (j > 0) { u32 q = (j - 1) >> 1; if (kcmpb(p, L, B + PA[q], PL[q]) <= 0) break; PA[j] = PA[q]; PL[j] = PL[q]; j = q; } PA[j] = a; PL[j] = L; if (h == k) top = bpre(B + PA[0], PL[0]); continue; }
    if (bpre(p, L) > top || kcmpb(p, L, B + PA[0], PL[0]) >= 0) continue;
    u32 j = 0; for (;;) { u32 c = 2 * j + 1; if (c >= k) break; if (c + 1 < k && kcmpb(B + PA[c + 1], PL[c + 1], B + PA[c], PL[c]) > 0) c++; if (kcmpb(B + PA[c], PL[c], p, L) <= 0) break; PA[j] = PA[c]; PL[j] = PL[c]; j = c; } PA[j] = a; PL[j] = L; top = bpre(B + PA[0], PL[0]); }
  return h;
}
/* one helper's part of a pile into the joined list (as kmerge, from the small form above; FL = 0: every count is 1) */
EXPORT("kjoin") u32 kjoin(const u8* KB, const u8* KL, const double* FL, u32 n, i32 base, u32 pi, i32* tab, u32 cap, i32* gA, i32* gL, u32* gH, i32* gp, i32* gg, double* F, u32 n0) { SINK = wasm_i32x4_splat((int)n);
  u32 msk = cap - 1; N = n0; if (n0 == 0) __builtin_memset(tab, 255, (unsigned long)cap * 4);
  i32 a = base; for (u32 g = 0; g < n; g++) { i32 L = KL[g]; const u8* q = KB + a; u32 h = 2166136261u; for (i32 i = 0; i < L; i++) h = (h ^ q[i]) * 16777619u; u32 s = h & msk; double c = FL ? FL[g] : 1;
    for (;;) { i32 t = tab[s];
      if (t < 0) { tab[s] = (i32)N; gA[N] = a; gL[N] = L; gH[N] = h; gp[N] = (i32)pi; gg[N] = (i32)g; F[N] = c; N++; break; }
      if (gH[t] == h && gL[t] == L) { const u8* p = KB + gA[t]; i32 i = 0; while (i < L && p[i] == q[i]) i++; if (i == L) { F[t] += c; break; } }
      s = (s + 1) & msk; }
    a += L; }
  return N;
}
