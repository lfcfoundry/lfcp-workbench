// LFCP Workbench rebuild: number text for CSV export, the same bytes as the JS writer in rb/owner.js (cInt / cNum).
// Text goes to memory at BASE + at; each function returns the new end, or -1 when JS must write the value (String / toFixed).
typedef unsigned char u8; typedef unsigned long long u64; typedef unsigned int u32;
#define BASE 1048576
#define M ((u8 *)BASE)
static int wu(double d, int at) {   // d: a whole number, 0 <= d < 2^53
  if (d < 4294967296.0) { u32 t = (u32)d, u = t; int k = 1; while (u >= 10) { u /= 10; k++; } int e = at + k; do { u32 q = t / 10; M[--e] = (u8)(48 + t - q * 10); t = q; } while (t); return at + k; }
  u64 t = (u64)d, u = t; int k = 1; while (u >= 10) { u /= 10; k++; } int e = at + k; do { u64 q = t / 10; M[--e] = (u8)(48 + t - q * 10); t = q; } while (t); return at + k; }
static double jsround(double x) { double f = __builtin_floor(x); return x - f >= 0.5 ? f + 1 : f; }   // Math.round for x >= 0
static int frac(double q, int k, int at) { u32 t = (u32)q; M[at++] = 46;
  if (k == 3) { M[at++] = (u8)(48 + t / 100); t %= 100; M[at++] = (u8)(48 + t / 10); M[at++] = (u8)(48 + t % 10); } else if (k == 2) { M[at++] = (u8)(48 + t / 10); M[at++] = (u8)(48 + t % 10); } else M[at++] = (u8)(48 + t); return at; }
__attribute__((export_name("wi"))) int wi(double v, int at) { if (v < 0) { M[at++] = 45; v = -v; } return wu(v, at); }   // a safe integer (cInt)
__attribute__((export_name("n0"))) int n0(double v, int at) {   // cNum with no fixed decimals: String(v) for whole numbers and values with up to 3 decimals
  double a = v < 0 ? -v : v;
  if (a < 1e15 && __builtin_trunc(v) == v) return wi(v == 0 ? 0 : v, at);
  if (!(a < 1e12)) return -1;
  double p = 10; for (int k = 1; k <= 3; k++, p *= 10) { double s = jsround(a * p); if (s / p == a) { double ip = __builtin_floor(s / p), q = s - ip * p; if (v < 0) M[at++] = 45; at = wu(ip, at); return frac(q, k, at); } }
  return -1; }
__attribute__((export_name("nf"))) int nf(double v, int f, int at) {   // cNum with f = 1..3 decimals: toFixed(f), unless the value sits near a rounding tie
  int neg = v < 0; double a = neg ? -v : v, p = f == 1 ? 10 : f == 2 ? 100 : 1000, y = a * p, fl = __builtin_floor(y), fr = y - fl, d = fr - 0.5;
  if (!(y < 1e15) || !((d < 0 ? -d : d) > 1e-6 + y * 1e-12)) return -1;
  double s = fr > 0.5 ? fl + 1 : fl, ip = __builtin_floor(s / p), q = s - ip * p; if (neg) M[at++] = 45; at = wu(ip, at); return frac(q, f, at); }
