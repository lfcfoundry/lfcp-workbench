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
// Owner entry i: labels (g1[a1[i]], g2[a2[i]]) and W values (count, then per total 4 slots: value, seen, carry, scaled). ops[q]: 0 add, 1 lowest, 2 highest, 3 + 10 * decimals exact decimal add.
// Exact decimal totals (op 3): each value as whole hundredths, thousandths, ... (x * 10^decimals, rounded) is added to 'scaled' while that stays below 2^51 (exact);
// past that, the whole part goes to 'value' with the rounding error kept in 'carry' (two-sum of whole numbers: value + carry is exact) and only the decimals to 'scaled'. Total = (value + carry) * 10^decimals + scaled.
static double p10(int op) { double p = 1; for (int d = (op - 3) / 10; d > 0; d--) p *= 10; return p; }   /* op 3 + 10 * decimals */
static inline void sum2(double *a, double *c, double b) { double t = *a + b, e = (__builtin_fabs(*a) >= __builtin_fabs(b)) ? (*a - t) + b : (b - t) + *a; *a = t; *c += e; }
int merge(const int *a1, const int *a2, const int *g1, const int *g2, int NC2, int n, const double *flat, int W, const int *ops, int A, int *tab, double *F, int *K1, int *K2, int G) {
  for (int i = 0; i < n; i++) {
    int x = g1[a1[i]], y = g2[a2[i]], K = x * NC2 + y, o = tab[K]; const double *v = flat + (long)i * W;
    if (o < 0) { o = G++; tab[K] = o; K1[o] = x; K2[o] = y; double *f = F + (long)o * W; for (int k = 0; k < W; k++) f[k] = v[k]; continue; }
    double *f = F + (long)o * W; f[0] += v[0];
    for (int q = 0; q < A; q++) { int s = 1 + q * 4; if (ops[q] == 1) { if (v[s] < f[s]) f[s] = v[s]; } else if (ops[q] == 2) { if (v[s] > f[s]) f[s] = v[s]; } else if (ops[q] >= 3) { double P10 = p10(ops[q]); sum2(f + s, f + s + 2, v[s]); f[s + 2] += v[s + 2]; f[s + 1] += v[s + 1]; double u = f[s + 3] + v[s + 3]; if (__builtin_fabs(u) < 0x1p52) f[s + 3] = u; else { double w = __builtin_trunc(v[s + 3] / P10); sum2(f + s, f + s + 2, w); f[s + 3] += v[s + 3] - w * P10; } } else { f[s] += v[s]; f[s + 1] += v[s + 1]; } }
  }
  return G;
}
// One total over this shard's rows into the groups (g[r] = group): op 0 add, 1 lowest, 2 highest, 3 + 10 * decimals exact decimal add; acc[g*W+s] = value, acc[g*W+s+1] = cells seen (+2 carry, +3 scaled for op 3 and up).
void agg(const int *g, int m, const unsigned char *mask, const double *vf, const int *vi, const unsigned char *nb, int op, double *acc, int W, int s, double tot) {
  const double P10 = p10(op);
  if (op >= 3 && vf) {   /* exact decimal add, quick form: when every value of this call is below 2^51 / tot whole hundredths (tot: rows summed into acc over all calls), each is rounded once and added to 'scaled', which then cannot pass 2^51 */
    double mx = 0; for (int r = 0; r < m; r++) { if (mask && !mask[r]) continue; double x = vf[r]; if (x != x) continue; double ax = __builtin_fabs(x); mx = ax > mx ? ax : mx; }
    if (mx * P10 * tot < 0x1p51) { for (int r = 0; r < m; r++) { if (mask && !mask[r]) continue; double x = vf[r]; if (x != x) continue; double *a = acc + (long)g[r] * W + s; double y = x * P10; a[3] += (y + 0x1.8p52) - 0x1.8p52; a[1] += 1; } return; }
  }
  for (int r = 0; r < m; r++) {
    if (mask && !mask[r]) continue;
    double x; if (vi) { if (nb && ((nb[r >> 3] >> (r & 7)) & 1)) continue; x = vi[r]; } else { x = vf[r]; if (x != x) continue; }
    double *a = acc + (long)g[r] * W + s;
    if (op == 1) { if (x < a[0]) a[0] = x; } else if (op == 2) { if (x > a[0]) a[0] = x; } else if (op >= 3) { double y = x * P10; y = __builtin_trunc(y + (y >= 0 ? 0.5 : -0.5)); if (__builtin_fabs(y) < 0x1p51 && __builtin_fabs(a[3]) < 0x1p51) a[3] += y; else { double ip = __builtin_trunc(x); sum2(a, a + 2, ip); y = (x - ip) * P10; a[3] += __builtin_trunc(y + (y >= 0 ? 0.5 : -0.5)); } } else a[0] += x;
    a[1] += 1;
  }
}
// Whole-number key without empty cells (Dec 10): lowest and highest value (lh[0], lh[1]); then which values are present, as offsets from lo in order (ks), returns how many.
// seen must hold R = hi - lo + 1 zero bytes. Same answer as the JavaScript passes in keyCodes; JavaScript only names the present values.
void wrange(const int *v, int m, int *lh) { int lo = 2147483647, hi = -2147483647 - 1; for (int r = 0; r < m; r++) { int y = v[r]; if (y < lo) lo = y; if (y > hi) hi = y; } lh[0] = lo; lh[1] = hi; }
int wseen(const int *v, int m, int lo, u8 *seen, int R, int *ks) { for (int r = 0; r < m; r++) seen[(u32)(v[r] - lo)] = 1; int n = 0; for (int k = 0; k < R; k++) if (seen[k]) ks[n++] = k; return n; }
