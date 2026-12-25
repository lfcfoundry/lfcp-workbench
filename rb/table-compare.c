// table-compare.c: finds what differs between two table files (CSV and friends) without importing them.
// Copyright (c) 2026 LFC Foundry. MIT License.
// Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--initial-memory=1048576 -Wl,--max-memory=536870912
//        -Wl,-z,stack-size=65536 -Wl,--export=__heap_base -Wl,--strip-all table-compare.c -o table-compare.wasm
// scan   one piece of a file -> for each record a 64-bit value fingerprint (V), 24 more bits (W) and, when an ID is known, a 64-bit ID fingerprint (K).
//        A record's fingerprint is the SUM of its cells' fingerprints, each salted by the column's number in the FIRST file: moved columns do not matter,
//        nor do quotes round a cell, nor 1.0 against 1 in a number column. An empty or missing cell adds nothing.
// match  equal fingerprints between the two files, one hash part at a time.   cells: 32-bit fingerprints of every cell of chosen records.
#include <wasm_simd128.h>
#include <stdint.h>
#define X(n) __attribute__((export_name(n)))
typedef uint8_t u8; typedef uint32_t u32; typedef uint64_t u64;
#define MAXC 16384
#define M1 0x9E6C63D0876A9A47ull
#define M2 0xD6E8FEB86659FD93ull
#define M3 0xA0761D6478BD642Full
static u32 NC, D; static u64 salt[MAXC]; static int cmap[MAXC]; static u8 flag[MAXC];   // flag: 1 number column, 2 part of the ID
static u8 tmp[65536 + 16];
static u32 g_next, g_first, g_state, g_cols;
X("next") u32 next_(void){ return g_next; } X("first") u32 first_(void){ return g_first; }
static u32 g_only; X("only") void only(u32 x){ g_only = x; }
X("setup") void setup(u32 nc, u32 delim){ NC = nc > MAXC ? MAXC : nc; D = delim; }
X("col") void col(u32 c, int to, u32 f){ if (c >= MAXC) return; cmap[c] = to; flag[c] = (u8)f; u64 h = ((u64)(u32)(to + 1)) * M2; h ^= h >> 32; h *= M3; salt[c] = h ^ (h >> 29); }
static inline u64 rd(const u8 *p){ return *(const u64 __attribute__((aligned(1))) *)p; }
static inline u64 hs(const u8 *p, u32 n, u64 s){ const u32 n0 = n; u64 h = s; while (n > 8) { h = (h ^ rd(p)) * M1; h ^= h >> 32; p += 8; n -= 8; }
  u64 x = rd(p); if (n < 8) x &= (1ull << (n * 8)) - 1; h = (h ^ x) * M1; h ^= h >> 32; h = (h + n0) * M2; h ^= h >> 29; h *= M3; return h ^ (h >> 32); }
// 64 bytes at p: a bit for every delimiter or line end
static inline u64 mask64(const u8 *p, v128_t vd, v128_t vn){ u64 m = 0; for (int k = 0; k < 4; k++) { v128_t v = wasm_v128_load(p + k * 16); m |= (u64)wasm_i8x16_bitmask(wasm_v128_or(wasm_i8x16_eq(v, vd), wasm_i8x16_eq(v, vn))) << (k * 16); } return m; }
static inline const u8 *findq(const u8 *p, const u8 *e){ const v128_t q = wasm_i8x16_splat('"'); while (p < e) { u32 m = wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_v128_load(p), q)); if (m) { p += __builtin_ctz(m); return p < e ? p : e; } p += 16; } return e; }
X("lines") u32 lines(const u8 *p, u32 n){ const v128_t L = wasm_i8x16_splat('\n'); u32 i = 0, k = 0; for (; i + 16 <= n; i += 16) k += __builtin_popcount(wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_v128_load(p + i), L))); for (; i < n; i++) k += p[i] == '\n'; return k; }
// a number cell in its shortest spelling: 12.50 -> 12.5, 3.0 -> 3, .5 -> 0.5, -0 -> 0. Anything that is not a plain number stays as it is.
static inline u32 numcut(const u8 *s, u32 n){ u8 z = s[n - 1]; if (z != '0' && z != '.') return n; u32 i = 0; if (s[0] == '-') i = 1; if (i >= n) return n; u32 a = i; while (i < n && (u8)(s[i] - '0') < 10) i++; if (i >= n || s[i] != '.' || i == a) return n; const u32 dot = i; for (i++; i < n; i++) if ((u8)(s[i] - '0') > 9) return n; while (n > dot + 1 && s[n - 1] == '0') n--; if (n == dot + 1) n--; return n; }
struct cell { const u8 *p; u32 n; u32 raw; };
static inline struct cell norm(const u8 *s, u32 n, u32 f){ struct cell c = { s, n, n }; if ((f & 1) && n) { u32 m = numcut(s, n); c.n = m; if (m == 2 && s[0] == '-' && s[1] == '0') { c.p = s + 1; c.n = 1; } else if (s[0] == '.' && m > 1 && m < 32) { tmp[0] = '0'; for (u32 i = 0; i < m; i++) { u8 ch = s[i]; tmp[i + 1] = ch; } c.p = tmp; c.n = m + 1; } } return c; }
// The tokenizer as a macro-like inline function: walks records from a while they start before b; end = bytes there are; eof = the file stops at end.
// mode 0: fingerprints; 1: cells of each record as 32-bit fingerprints; 2: only count columns (g_cols of the last record)
static inline u32 walk(const u8 *p, u32 a, u32 b, u32 end, u32 eof, int mode, u32 cap, u32 *RS, u64 *V, u32 *W, u64 *K, u32 *cells, u32 nout){
  const v128_t vd = wasm_i8x16_splat((char)D), vn = wasm_i8x16_splat('\n'); u32 rows = 0, s = a; const u32 one = NC < 2;
  g_state = 0; u32 bb = s & ~63u; u64 m = mask64(p + bb, vd, vn) & (~0ull << (s & 63));
  while (s < b && s < end && rows < cap) { const u32 r0 = s; u64 v = 0, k = 0; u32 w = 0, t = 0, c = 0; if (mode == 1) for (u32 i = 0; i < nout; i++) cells[i] = 0; if (mode == 3) for (u32 i = 0; i < nout; i++) ((u64 *)cells)[i] = 0;
    for (;;) { const u8 *cp; u32 cn, e, plain = 1;
      if (p[s] == '"' && s < end) { const u8 *q = p + s + 1; u32 esc = 0; for (;;) { q = findq(q, p + end); if (q >= p + end) break; if (q + 1 < p + end && q[1] == '"') { esc = 1; q += 2; continue; } break; }
        if (q >= p + end) { if (!eof) goto more; q = p + end; }
        cp = p + s + 1; cn = (u32)(q - cp); plain = 0;
        u32 at = (u32)(q - p) + (q < p + end); if (at >= bb + 64) { bb = at & ~63u; m = mask64(p + bb, vd, vn); } m &= ~0ull << (at & 63);
        if (esc && cn < 65536) { u32 o = 0; for (u32 i = 0; i < cn; i++) { tmp[o++] = cp[i]; if (cp[i] == '"') i++; } cp = tmp; cn = o; }
        while (!m) { bb += 64; if (bb >= end) break; m = mask64(p + bb, vd, vn); }
        e = m ? bb + __builtin_ctzll(m) : end; if (e >= end) { e = end; if (!eof) goto more; }
        { u32 z = e; if (z > at && p[z - 1] == '\r') z--; if (z > at) { cp = p + s; cn = z - s; } }   // text after the closing quote: the cell is taken as written
      } else { while (!m) { bb += 64; if (bb >= end) break; m = mask64(p + bb, vd, vn); } e = m ? bb + __builtin_ctzll(m) : end; if (e >= end) { e = end; if (!eof) goto more; } cp = p + s; cn = e - s; }
      const int last = e >= end || p[e] == '\n'; if (last && plain && cn && cp[cn - 1] == '\r') cn--;
      if (last && !c && !cn && plain) { c = 0xffffffffu; }   // an empty line is no record
      else { if (mode != 2 && cn) { int to; u64 sl; u32 f; if (c < NC) { to = cmap[c]; sl = salt[c]; f = flag[c]; } else { to = 0; sl = (u64)(c + 1) * M3; f = 0; }
          if (to >= 0) { struct cell z = norm(cp, cn, f); const u64 h = hs(z.p, z.n, sl); if (mode == 0) { v += h; w += (u32)(((h ^ (h >> 31)) * M1) >> 32); if (f & 2) k += h; if (z.n != z.raw) t += (z.raw * 7 + c * 13 + 1); }
            else if (mode == 3) { if (!g_only || (f & 2)) { v += h; if (c < NC && (u32)to < nout) ((u64 *)cells)[to] = h; } }
            else if (c < NC && (u32)to < nout) { u32 q = (u32)h ^ (u32)(h >> 32); cells[to] = q ? q : 1; } } }
        c++; }
      if (m) m &= m - 1; s = e + 1; if (last) break; }
    if (c != 0xffffffffu) { if (mode == 0) { RS[rows] = r0; V[rows] = v; W[rows] = (w << 8) | (t ? (t & 255 ? t & 255 : 1) : 0); if (K) K[rows] = k; } else if (mode == 1) { cells += nout; } else if (mode == 3) V[rows] = v; else g_cols = c; rows++; }
    continue; more: s = r0; g_state = 1; break; }
  (void)one; g_next = s < end || !eof ? s : end; return rows; }
X("scan") u32 scan(const u8 *p, u32 a, u32 b, u32 end, u32 eof, u32 cap, u32 *RS, u64 *V, u32 *W, u64 *K){ g_first = a; return walk(p, a, b, end, eof, 0, cap, RS, V, W, K, 0, 0); }
X("cut") u32 cut(void){ return g_state; }   // 1: the last record goes on past the bytes given (next = where it starts)
X("cells") u32 cells(const u8 *p, u32 end, u32 rows, u32 *out, u32 nout){ return walk(p, 0, end, end, 1, 1, rows, 0, 0, 0, 0, out, nout); }
// Where does the first record at or after a start? Both readings are tried (a outside, a inside a quoted cell); the one whose next records have the header's number of columns wins.
// The caller checks the answer against where the piece before ended, so a wrong guess costs time, never a wrong result.
static int good(const u8 *p, u32 s, u32 end){ int k = 0; for (int i = 0; i < 4 && s < end; i++) { u32 r = walk(p, s, s + 1, end, 0, 2, 1, 0, 0, 0, 0, 0, 0); if (g_state) break; if (r && g_cols != NC) return -1; s = g_next; k++; } return k; }
X("start") u32 start(const u8 *p, u32 a, u32 end){ u32 s1 = a; while (s1 < end && p[s1 - 1] != '\n') s1++;
  int g1 = good(p, s1, end); if (g1 >= 2) return s1;
  u32 q = a; for (; q + 1 < end; q++) if (p[q] == '"') { if (p[q + 1] == '"') { q++; continue; } if (p[q + 1] == D || p[q + 1] == '\n' || p[q + 1] == '\r') break; }
  u32 s2 = q + 1; { u32 s = s2; int in = 0; for (; s < end; s++) { if (p[s] == '"') in ^= 1; else if (p[s] == '\n' && !in) break; } s2 = s + 1; } if (s2 >= end) return s1; int g2 = good(p, s2, end); return g2 > g1 ? s2 : s1; }
// Records sorted into 2^bits parts by the top bits of V, 16 bytes each (V, W, row) or 24 with K; at[] = first record of each part, at[parts] = rows
X("split") void split(u32 n, const u64 *V, const u32 *W, const u64 *K, u32 bits, u32 *at, u8 *out, const u32 *ids){ const u32 P = 1u << bits, sh = 64 - bits; for (u32 i = 0; i <= P; i++) at[i] = 0; 
  for (u32 i = 0; i < n; i++) at[(u32)(V[i] >> sh) + 1]++; for (u32 i = 0; i < P; i++) at[i + 1] += at[i]; const u32 st = K ? 24 : 16;
  for (u32 i = 0; i < n; i++) { u8 *o = out + (at[(u32)(V[i] >> sh)]++) * st; *(u64 *)o = V[i]; *(u32 *)(o + 8) = W[i]; *(u32 *)(o + 12) = ids ? ids[i] : i; if (K) *(u64 *)(o + 16) = K[i]; }
  for (u32 i = P; i > 0; i--) at[i] = at[i - 1]; at[0] = 0; }
X("rebase") void rebase(u8 *r, u32 n, u32 st, u32 add){ for (u32 i = 0; i < n; i++) *(u32 *)(r + i * st + 12) += add; }
// a, b: one part of each file. tab: mask+1 zeroed here; nx: na. Left over records go to oa / ob as (K lo, K hi, row) without K (0, 0, row); pairs (rowA, rowB) to pr when given.
// res: left in a, left in b, matched, matched but spelled differently
X("match") void match(const u8 *a, u32 na, const u8 *b, u32 nb, u32 st, u32 *tab, u32 mask, u32 *nx, u32 *oa, u32 *ob, u32 *pr, u32 *res){
  __builtin_memset(tab, 0, ((u64)mask + 1) * 4); u32 la = 0, lb = 0, mt = 0, td = 0;
#define VA(i) (*(const u64 *)(a + (i) * st))
#define WA(i) (*(const u32 *)(a + (i) * st + 8))
  for (u32 i = na; i-- > 0;) { const u64 h = VA(i); const u32 w = WA(i) >> 8; u32 t = (u32)(h >> 8) & mask; while (tab[t] && !(VA(tab[t] - 1) == h && WA(tab[t] - 1) >> 8 == w)) t = (t + 1) & mask; nx[i] = tab[t]; tab[t] = i + 1; }
  for (u32 j = 0; j < nb; j++) { const u8 *r = b + j * st; const u64 h = *(const u64 *)r; const u32 w = *(const u32 *)(r + 8); u32 t = (u32)(h >> 8) & mask; u32 c;
    while ((c = tab[t]) && !(VA((c & 0x7fffffffu) - 1) == h && WA((c & 0x7fffffffu) - 1) >> 8 == w >> 8)) t = (t + 1) & mask;
    if (c && !(c >> 31)) { const u32 i = c - 1; tab[t] = nx[i] ? nx[i] : (c | 0x80000000u); nx[i] = 0xffffffffu; if (pr) { pr[mt * 2] = *(const u32 *)(a + i * st + 12); pr[mt * 2 + 1] = *(const u32 *)(r + 12); } mt++; td += (u8)WA(i) != (u8)w; }
    else { u32 *o = ob + lb++ * 3; if (st == 24) { o[0] = *(const u32 *)(r + 16); o[1] = *(const u32 *)(r + 20); } else o[0] = o[1] = 0; o[2] = *(const u32 *)(r + 12); } }
  for (u32 i = 0; i < na; i++) if (nx[i] != 0xffffffffu) { const u8 *r = a + i * st; u32 *o = oa + la++ * 3; if (st == 24) { o[0] = *(const u32 *)(r + 16); o[1] = *(const u32 *)(r + 20); } else o[0] = o[1] = 0; o[2] = *(const u32 *)(r + 12); }
  res[0] = la; res[1] = lb; res[2] = mt; res[3] = td; }
// matchk: the ID is known, records are (K, W, row, V), split into parts by K. Equal records are matched first (by V and W), then what is left is paired by K. left: rows only. res as in match, res[4] = pairs.
X("matchk") void matchk(const u8 *a, u32 na, const u8 *b, u32 nb, u32 *tab, u32 mask, u32 *nx, u32 *oa, u32 *ob, u32 *pr, u32 *res){ const u32 st = 24, GONE = 0xffffffffu;
#define EA(i) (*(const u64 *)(a + (i) * st + 16))
  __builtin_memset(tab, 0, ((u64)mask + 1) * 4); u32 la = 0, lb = 0, mt = 0, td = 0, np = 0, nr = 0;
  for (u32 i = na; i-- > 0;) { const u64 v = EA(i); const u32 w = WA(i) >> 8; u32 t = (u32)(v >> 8) & mask; while (tab[t] && !(EA(tab[t] - 1) == v && WA(tab[t] - 1) >> 8 == w)) t = (t + 1) & mask; nx[i] = tab[t]; tab[t] = i + 1; }
  for (u32 j = 0; j < nb; j++) { const u8 *r = b + j * st; const u64 v = *(const u64 *)(r + 16); const u32 w = *(const u32 *)(r + 8); u32 t = (u32)(v >> 8) & mask, c;
    while ((c = tab[t]) && !(EA((c & 0x7fffffffu) - 1) == v && WA((c & 0x7fffffffu) - 1) >> 8 == w >> 8)) t = (t + 1) & mask;
    if (c && !(c >> 31)) { const u32 i = c - 1; tab[t] = nx[i] ? nx[i] : (c | 0x80000000u); nx[i] = GONE; mt++; td += (u8)WA(i) != (u8)w; } else ob[nr++] = j; }
  if (nr && mt < na) { __builtin_memset(tab, 0, ((u64)mask + 1) * 4);
    for (u32 i = na; i-- > 0;) if (nx[i] != GONE) { const u64 h = VA(i); nx[i] = 0; if (!h) continue; u32 t = (u32)(h >> 8) & mask; while (tab[t] && VA(tab[t] - 1) != h) t = (t + 1) & mask; nx[i] = tab[t]; tab[t] = i + 1; }
    for (u32 q = 0; q < nr; q++) { const u8 *r = b + ob[q] * st; const u64 h = *(const u64 *)r; u32 c = 0, t = (u32)(h >> 8) & mask; if (h) while ((c = tab[t]) && VA((c & 0x7fffffffu) - 1) != h) t = (t + 1) & mask;
      if (c && !(c >> 31)) { const u32 i = c - 1; tab[t] = nx[i] ? nx[i] : (c | 0x80000000u); nx[i] = GONE; pr[np * 2] = *(const u32 *)(a + i * st + 12); pr[np * 2 + 1] = *(const u32 *)(r + 12); np++; } else ob[lb++] = *(const u32 *)(r + 12); } }
  else for (u32 q = 0; q < nr; q++) ob[lb++] = *(const u32 *)(b + ob[q] * st + 12);
  for (u32 i = 0; i < na; i++) if (nx[i] != GONE) oa[la++] = *(const u32 *)(a + i * st + 12);
  res[0] = la; res[1] = lb; res[2] = mt; res[3] = td; res[4] = np; }
// cells of the records that start at off[0..n) (bytes from the piece's first byte)
X("cellsat") void cellsat(const u8 *p, u32 end, u32 eof, const u32 *off, u32 n, u32 *out, u32 nout){ for (u32 i = 0; i < n; i++) { u32 s = off[i]; walk(p, s, s + 1, end, eof, 1, 1, 0, 0, 0, 0, out + (u64)i * nout, nout); } }
// ID fingerprints whose low bits are 0: a small, fair slice of all IDs, to see whether they repeat
X("slice") u32 slice(const u64 *K, u32 n, u32 mask, u64 *out){ u32 o = 0; for (u32 i = 0; i < n; i++) if (!((u32)K[i] & mask)) out[o++] = K[i]; return o; }

// raw: whole records as they are written (line end left out), for two files with the same header. A quote opens a cell only at the cell's start, as in walk.
static inline u64 hl(const u8 *p, u32 n, u32 *w2){ const u32 n0 = n; u64 a = 0x243F6A8885A308D3ull, b = 0x13198A2E03707344ull, c = 0xA4093822299F31D0ull, d = 0x082EFA98EC4E6C89ull;
  while (n >= 32) { a = (a ^ rd(p)) * M1; b = (b ^ rd(p + 8)) * M2; c = (c ^ rd(p + 16)) * M3; d = (d ^ rd(p + 24)) * M1; a ^= a >> 32; b ^= b >> 32; c ^= c >> 32; d ^= d >> 32; p += 32; n -= 32; }
  if (n >= 16) { a = (a ^ rd(p)) * M1; b = (b ^ rd(p + 8)) * M2; a ^= a >> 32; b ^= b >> 32; p += 16; n -= 16; } if (n >= 8) { c = (c ^ rd(p)) * M3; c ^= c >> 32; p += 8; n -= 8; } if (n) { d = (d ^ (rd(p) & ((1ull << (n * 8)) - 1))) * M1; d ^= d >> 32; }
  u64 h = (a * M2) ^ n0; h ^= h >> 32; h = (h + b) * M3; h ^= h >> 31; h = (h + c) * M1; h ^= h >> 32; h = (h + d) * M2; h ^= h >> 32; u64 g = (h ^ (b >> 7) ^ (d << 9) ^ (a + c)) * M1; *w2 = (u32)(g >> 40); h *= M3; return h ^ (h >> 32); }
X("raw") u32 raw(const u8 *p, u32 a, u32 b, u32 end, u32 eof, u32 cap, u32 *RS, u64 *V, u32 *W){ const v128_t vq = wasm_i8x16_splat('"'), vn = wasm_i8x16_splat('\n'); u32 rows = 0, s = a, bb = s & ~63u; u64 m = mask64(p + bb, vq, vn) & (~0ull << (s & 63)); g_first = a; g_state = 0;
  while (s < b && s < end && rows < cap) { u32 e; for (;;) { while (!m) { bb += 64; if (bb >= end) break; m = mask64(p + bb, vq, vn); } if (!m) { e = end; break; } e = bb + (u32)__builtin_ctzll(m); m &= m - 1; if (e >= end) { e = end; break; } if (p[e] == '\n') break;
      if (e != s && p[e - 1] != D) continue;   // a quote inside a cell is only a character
      const u8 *q = p + e + 1; for (;;) { q = findq(q, p + end); if (q >= p + end) break; if (q + 1 < p + end && q[1] == '"') { q += 2; continue; } break; } if (q >= p + end) { e = end; break; }
      u32 at = (u32)(q - p) + 1; if (at >= bb + 64) { bb = at & ~63u; m = mask64(p + bb, vq, vn); } m &= ~0ull << (at & 63); }
    if (e >= end && !eof) { g_state = 1; break; } u32 z = e; if (z > s && p[z - 1] == '\r') z--; if (z > s) { RS[rows] = s; u32 w; V[rows] = hl(p + s, z - s, &w); W[rows] = w << 8; rows++; } s = e + 1; }
  g_next = s < end || !eof ? s : end; return rows; }
// value fingerprints of the records that start at off[0..n)
X("fpat") void fpat(const u8 *p, u32 end, const u32 *off, u32 n, u32 *RS, u64 *V, u32 *W, u64 *K){ for (u32 i = 0; i < n; i++) { u32 r = walk(p, off[i], off[i] + 1, end, 1, 0, 1, RS, V + i, W + i, K ? K + i : 0, 0, 0); if (!r) { V[i] = 0; W[i] = 0; if (K) K[i] = 0; } } }

// but1: for each record, its fingerprint WITHOUT each one of its cells (0 for an empty cell). Two records that differ in one cell share that number.
X("but1") void but1(const u8 *p, u32 end, const u32 *off, u32 n, u64 *out, u32 nout){ for (u32 i = 0; i < n; i++) { u64 v = 0, *o = out + (u64)i * nout; walk(p, off[i], off[i] + 1, end, 1, 3, 1, 0, &v, 0, 0, (u32 *)o, nout); for (u32 c = 0; c < nout; c++) o[c] = o[c] ? v - o[c] : 0; } }
// hits[c]: how many of b's records equal one of a's but for column c; hits[nout]: how many are equal altogether
X("but1hits") void but1hits(const u64 *a, u32 na, const u64 *b, u32 nb, u32 nout, u64 *tab, u32 mask, u32 *hits){ __builtin_memset(tab, 0, ((u64)mask + 1) * 8); for (u32 c = 0; c < nout; c++) hits[c] = 0;
  for (u64 i = 0; i < (u64)na * nout; i++) if (a[i]) { u32 t = (u32)(a[i] >> 20) & mask; while (tab[t] && tab[t] != a[i]) t = (t + 1) & mask; tab[t] = a[i]; }
  hits[nout] = 0; for (u32 r = 0; r < nb; r++) { u32 full = 0, hit = 0; const u64 *q = b + (u64)r * nout; for (u32 c = 0; c < nout; c++) { const u64 h = q[c]; if (!h) continue; full++; u32 t = (u32)(h >> 20) & mask; while (tab[t] && tab[t] != h) t = (t + 1) & mask; if (tab[t]) { hits[c]++; hit++; } }
    if (hit && hit == full && full > 1) { hits[nout]++; for (u32 c = 0; c < nout; c++) if (q[c]) hits[c]--; } } }   // equal in every cell: not a changed record
// near: no ID. A removed and an added record are one changed record when at least 60% of what is SPECIAL about them agrees: a value shared by many records says little, a rare one a lot.
// x, y: 32-bit cells; w[k] = weight of a value found k times. cand gets (score 0-65535, i, j); returns how many. Sorting and taking the best first is the caller's.
static inline u32 slot(u32 c, u32 h, u32 bits){ return ((h ^ ((c + 1) * 0x9E3779B1u)) * 0x85EBCA6Bu) >> (32 - bits); }
X("near") u32 near(const u32 *x, u32 na, const u32 *y, u32 nb, u32 no, u32 bits, const float *w, u32 *df, u32 *cnt, u32 *list, float *sb, u32 *seen, u32 *cs, u32 *cand, u32 cap){ const u32 size = 1u << bits; __builtin_memset(df, 0, size * 4); __builtin_memset(cnt, 0, (size + 2) * 4); u32 nc = 0;
  for (u32 i = 0; i < na; i++) for (u32 c = 0; c < no; c++) { u32 h = x[i * no + c]; if (h) df[slot(c, h, bits)]++; } for (u32 i = 0; i < nb; i++) { seen[i] = 0; for (u32 c = 0; c < no; c++) { u32 h = y[i * no + c]; if (h) { u32 s = slot(c, h, bits); df[s]++; cnt[s + 2]++; } } }
  for (u32 i = 0; i < size; i++) if (df[i] > na + nb) df[i] = na + nb;   // two common values can share a slot
  for (u32 i = 0; i < size; i++) cnt[i + 1] += cnt[i]; for (u32 i = 0; i < nb; i++) { float t = 0; for (u32 c = 0; c < no; c++) { u32 h = y[i * no + c]; if (h) { u32 s = slot(c, h, bits); list[cnt[s + 1]++] = i; t += w[df[s]]; } } sb[i] = t; }
  for (u32 i = 0; i < na; i++) { const u32 *a = x + i * no; float sa = 0; u32 k = 0, tried = 0, own = 0, *mine = cand + nc * 3; if (nc + 8 > cap) break; for (u32 c = 0; c < no; c++) if (a[c]) { u32 s = slot(c, a[c], bits), n = cnt[s + 1] - cnt[s]; sa += w[df[s]]; if (n) { u32 q = k++; while (q && cs[q * 2 - 2] > n) { cs[q * 2] = cs[q * 2 - 2]; cs[q * 2 + 1] = cs[q * 2 - 1]; q--; } cs[q * 2] = n; cs[q * 2 + 1] = s; } }
    for (u32 q = 0; q < k; q++) { const u32 n = cs[q * 2], s = cs[q * 2 + 1]; if (tried && tried + n > 400) break; for (u32 z = cnt[s]; z < cnt[s + 1]; z++) { const u32 j = list[z]; if (seen[j] == i + 1) continue; seen[j] = i + 1; tried++; const u32 *b = y + j * no; float g = 0; u32 un = 0; for (u32 e = 0; e < no; e++) { if (a[e] == b[e]) { if (a[e]) g += w[df[slot(e, a[e], bits)]]; } else un++; }
        const float top = sa > sb[j] ? sa : sb[j]; if (top > 0 && g >= top * 0.6f && un <= (no / 2 ? no / 2 : 1) ) { const u32 sc = (u32)(g / top * 65535.f); u32 at; if (own < 8) at = own++; else { at = 0; for (u32 q2 = 1; q2 < 8; q2++) if (mine[q2 * 3] < mine[at * 3]) at = q2; if (mine[at * 3] >= sc) continue; } mine[at * 3] = sc; mine[at * 3 + 1] = i; mine[at * 3 + 2] = j; } } } nc += own; }
  return nc; }
