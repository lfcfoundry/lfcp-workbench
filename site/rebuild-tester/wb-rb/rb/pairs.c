// Two-key summary pass for the rebuild's owners (read-in thread). MIT, Copyright (c) 2026 LFC Foundry.
// Each row: pair number = r1[code1] * N2 + r2[code2]; slot[] maps a pair number to its group (-1 = new); cnt[group]++; g[row] = group (if asked).
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32;
extern u8 __heap_base;
u8 *base(void) { return &__heap_base; }
int pairs(const void *c1, int w1, const void *c2, int w2, const int *r1, const int *r2, int N2, int m, const u8 *mask, int *slot, int *gk, int *cnt, int G, int *g) {
  for (int r = 0; r < m; r++) {
    if (mask && !mask[r]) continue;
    u32 k1 = w1 == 2 ? ((const u16 *)c1)[r] : ((const u32 *)c1)[r];
    int pk = r1[k1] * N2;
    if (w2) { u32 k2 = w2 == 2 ? ((const u16 *)c2)[r] : ((const u32 *)c2)[r]; pk += r2[k2]; }
    int gi = slot[pk];
    if (gi < 0) { gi = G++; slot[pk] = gi; gk[gi] = pk; cnt[gi] = 0; }
    cnt[gi]++;
    if (g) g[r] = gi;
  }
  return G;
}
// Two-key summary: join the owners' partial groups (read-in thread). MIT, Copyright (c) 2026 LFC Foundry.
// Owner entry i: labels (g1[a1[i]], g2[a2[i]]) and W values (count, then per total: value, seen). ops[q]: 0 add, 1 lowest, 2 highest.
int merge(const int *a1, const int *a2, const int *g1, const int *g2, int NC2, int n, const double *flat, int W, const int *ops, int A, int *tab, double *F, int *K1, int *K2, int G) {
  for (int i = 0; i < n; i++) {
    int x = g1[a1[i]], y = g2[a2[i]], K = x * NC2 + y, o = tab[K]; const double *v = flat + (long)i * W;
    if (o < 0) { o = G++; tab[K] = o; K1[o] = x; K2[o] = y; double *f = F + (long)o * W; for (int k = 0; k < W; k++) f[k] = v[k]; continue; }
    double *f = F + (long)o * W; f[0] += v[0];
    for (int q = 0; q < A; q++) { int s = 1 + q * 2; if (ops[q] == 1) { if (v[s] < f[s]) f[s] = v[s]; } else if (ops[q] == 2) { if (v[s] > f[s]) f[s] = v[s]; } else { f[s] += v[s]; f[s + 1] += v[s + 1]; } }
  }
  return G;
}
// One total over this shard's rows into the groups (g[r] = group): op 0 add, 1 lowest, 2 highest; acc[g*W+s] = value, acc[g*W+s+1] = cells seen.
void agg(const int *g, int m, const unsigned char *mask, const double *vf, const int *vi, const unsigned char *nb, int op, double *acc, int W, int s) {
  for (int r = 0; r < m; r++) {
    if (mask && !mask[r]) continue;
    double x; if (vi) { if (nb && ((nb[r >> 3] >> (r & 7)) & 1)) continue; x = vi[r]; } else { x = vf[r]; if (x != x) continue; }
    double *a = acc + (long)g[r] * W + s;
    if (op == 1) { if (x < a[0]) a[0] = x; } else if (op == 2) { if (x > a[0]) a[0] = x; } else a[0] += x;
    a[1] += 1;
  }
}
