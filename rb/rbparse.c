// rbparse.c: the rebuild's CSV reader (one pass, file bytes -> typed columns of one shard).
// Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--export-memory
//        -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=__heap_base -Wl,--strip-all rbparse.c -o rbparse.wasm
// rbparse-shm.wasm (one memory shared by a helper's parts): the same with -Wl,--import-memory -Wl,--initial-memory=2162688 -Wl,--global-base=197632; its __heap_base is SHMTOP in owner.js.
// One call parses one byte range (whole lines). Every column follows the plan; a cell that breaks the plan stops the call and names the
// column and the kind it needs (widen), so the caller re-plans and parses the range again. The finished shard is laid out in ONE region
// (the "image") that the caller copies out with a single slice: no per-column copies.
// Kinds: 0 text, 1 dict (text with few distinct values: codes + labels), 2 whole (Int32 + null bits), 3 number (Float64, NaN empty),
// 4 date (Float64 epoch ms, NaN empty). Number fmt: 0 = the text is String(value); d>0 = the text is value.toFixed(d).
// Date fmt bits: type (0-3) 1 = YYYY-MM-DD, 2 = YYYY-MM-DD?HH:MM[:SS[.f]] ; 3 = M/D/YYYY[ H:MM[:SS]]
//   type 2: bit4 'T' separator (else space), bit5 seconds, bits 8-11 fraction digits, bit12 trailing Z
//   type 3: bit4 month 2 digits, bit5 day 2 digits, bit6 has time, bit7 hour 2 digits, bit8 seconds
// Copyright (c) 2026 LFC Foundry. MIT License.
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef int i32; typedef unsigned long long u64; typedef long long i64; typedef double f64;
#define EXPORT(n) __attribute__((export_name(n)))
#define MAXC 4096
extern unsigned char __heap_base;

static u32 ncols; static u8 D, ENC;   // ENC 0 utf-8, 1 windows-1252
static u8 kind[MAXC]; static u32 fmt[MAXC];
static u32 g_in, g_cap_in;            // input area
static u32 g_rows, g_widen_col, g_widen_kind, g_pad, g_trunc, g_err, g_hi, g_bad8;   // g_hi: a cell held bytes above 127; g_bad8: one was not valid UTF-8 (read as UTF-8 with U+FFFD, the caller decides)
EXPORT("had_high") u32 had_high(void){ return g_hi; }
EXPORT("bad_utf8") u32 bad_utf8(void){ return g_bad8; }

static inline u32 al16(u32 x){ return (x + 15) & ~15u; }
static u32 memsz(void){ return (u32)__builtin_wasm_memory_size(0) * 65536u; }
static int ensure(u32 end){ u32 sz = memsz(); if (end <= sz) return 1; u32 pages = (end - sz + 65535) / 65536; return __builtin_wasm_memory_grow(0, pages) != (unsigned long)-1; }

EXPORT("setup") void setup(u32 n, u32 d, u32 enc){ ncols = n; D = (u8)d; ENC = (u8)enc; }
EXPORT("set_col") void set_col(u32 c, u32 k, u32 f){ kind[c] = (u8)k; fmt[c] = f; }
// input area right after the heap base; 64 bytes of slack so 16-byte loads past the end are safe
EXPORT("input") u32 input(u32 len){ u32 a = al16((u32)&__heap_base); if (!ensure(a + len + 64)) return 0; g_in = a; g_cap_in = len; for (u32 i = 0; i < 64; i++) ((u8*)(a + len))[i] = 0; return a; }
EXPORT("widen_col") u32 widen_col(void){ return g_widen_col; }
EXPORT("widen_kind") u32 widen_kind(void){ return g_widen_kind; }
EXPORT("rows") u32 rows_(void){ return g_rows; }
EXPORT("padded") u32 padded(void){ return g_pad; }
// 1 = the bytes ended inside a quoted cell: this piece ends (or began) in the wrong place
static u32 g_open;
EXPORT("open_quote") u32 open_quote(void){ return g_open; }
EXPORT("truncated") u32 truncated(void){ return g_trunc; }

// ---- per-call areas (bump allocated after the input) ----
static u32 top;
static u32 take(u32 z){ u32 a = top; top = al16(top + z); return a; }
static f64* NUM[MAXC]; static i32* WH[MAXC]; static u8* NB[MAXC];   // number/date values, whole values + null bits
static u32* TS[MAXC]; static u32* TL[MAXC];                       // text: arena start + length per row (dict: code per row in TS)
static u32 nulls[MAXC]; static f64 mn[MAXC], mx[MAXC];
static u8* AR; static u32 ar, arcap;                                // byte arena for text cells and dictionary labels
// dictionaries
#define DMAX 65535u
static u32* DH[MAXC]; static u32 DHM[MAXC]; static u32* DLS[MAXC]; static u32* DLL[MAXC]; static u32 DN[MAXC]; static u32 DCAP[MAXC];

static inline u32 hashb(const u8* p, u32 l){ u64 h = 0x9E3779B97F4A7C15ull ^ l; u32 i = 0; for (; i + 8 <= l; i += 8) { u64 x; __builtin_memcpy(&x, p + i, 8); h = (h ^ x) * 0xff51afd7ed558ccdull; h ^= h >> 32; } u64 x = 0; for (u32 k = 0; i < l; i++, k += 8) x |= (u64)p[i] << k; h = (h ^ x) * 0xc4ceb9fe1a85ec53ull; h ^= h >> 29; return (u32)h; }
static inline void cpy(u8* d, const u8* s, u32 l){
  if (l >= 16) { u32 k = 0; for (; k + 16 <= l; k += 16) wasm_v128_store(d + k, wasm_v128_load(s + k)); if (k < l) wasm_v128_store(d + l - 16, wasm_v128_load(s + l - 16)); }
  else if (l >= 8) { u64 a, b; __builtin_memcpy(&a, s, 8); __builtin_memcpy(&b, s + l - 8, 8); __builtin_memcpy(d, &a, 8); __builtin_memcpy(d + l - 8, &b, 8); }
  else if (l >= 4) { u32 a, b; __builtin_memcpy(&a, s, 4); __builtin_memcpy(&b, s + l - 4, 4); __builtin_memcpy(d, &a, 4); __builtin_memcpy(d + l - 4, &b, 4); }
  else for (u32 q = 0; q < l; q++) d[q] = s[q];
}
// Windows-1252 bytes 0x80-0x9F as code points (0 = undefined in the standard: the WHATWG decoder maps them to the same C1 code point)
static const u16 W1252[32] = {0x20AC,0x81,0x201A,0x0192,0x201E,0x2026,0x2020,0x2021,0x02C6,0x2030,0x0160,0x2039,0x0152,0x8D,0x017D,0x8F,0x90,0x2018,0x2019,0x201C,0x201D,0x2022,0x2013,0x2014,0x02DC,0x2122,0x0161,0x203A,0x0153,0x9D,0x017E,0x0178};
static inline u32 put_cp(u8* o, u32 cp){ if (cp < 0x80) { o[0] = (u8)cp; return 1; } if (cp < 0x800) { o[0] = (u8)(0xC0 | (cp >> 6)); o[1] = (u8)(0x80 | (cp & 63)); return 2; } if (cp < 0x10000) { o[0] = (u8)(0xE0 | (cp >> 12)); o[1] = (u8)(0x80 | ((cp >> 6) & 63)); o[2] = (u8)(0x80 | (cp & 63)); return 3; } o[0] = (u8)(0xF0 | (cp >> 18)); o[1] = (u8)(0x80 | ((cp >> 12) & 63)); o[2] = (u8)(0x80 | ((cp >> 6) & 63)); o[3] = (u8)(0x80 | (cp & 63)); return 4; }
static inline int hi_any(const u8* p, u32 l){ u32 i = 0; for (; i + 16 <= l; i += 16) if (wasm_i8x16_bitmask(wasm_v128_load(p + i))) return 1; for (; i < l; i++) if (p[i] >= 0x80) return 1; return 0; }
// UTF-8 to UTF-8 with U+FFFD for each maximal invalid subpart (the WHATWG decoder's rule, so the text equals TextDecoder's)
static u32 utf8_fix(u8* o, const u8* p, u32 l){
  u32 i = 0, w = 0;
  while (i < l) {
    u8 c = p[i];
    if (c < 0x80) { o[w++] = c; i++; continue; }
    u32 need, cp, lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) { need = 1; cp = c & 0x1F; }
    else if (c >= 0xE0 && c <= 0xEF) { need = 2; cp = c & 0xF; if (c == 0xE0) lo = 0xA0; if (c == 0xED) hi = 0x9F; }
    else if (c >= 0xF0 && c <= 0xF4) { need = 3; cp = c & 7; if (c == 0xF0) lo = 0x90; if (c == 0xF4) hi = 0x8F; }
    else { o[w++] = 0xEF; o[w++] = 0xBF; o[w++] = 0xBD; i++; g_bad8 = 1; continue; }
    u32 k = 1;
    for (; k <= need; k++) { if (i + k >= l) break; u8 d = p[i + k]; if (d < lo || d > hi) break; lo = 0x80; hi = 0xBF; cp = (cp << 6) | (d & 63); }
    if (k <= need) { o[w++] = 0xEF; o[w++] = 0xBF; o[w++] = 0xBD; i += k; g_bad8 = 1; continue; }
    w += put_cp(o + w, cp); i += need + 1;
  }
  return w;
}
// The cell's final bytes (quotes removed, escapes undone, decoded) written at AR+ar; returns the length. esc = the cell holds "" pairs.
static inline u32 cell_bytes(const u8* s, u32 l, int esc){
  u8* o = AR + ar;
  if (!esc && (ENC == 0 ? !hi_any(s, l) : !hi_any(s, l))) { cpy(o, s, l); return l; }
  g_hi = 1; u8* t = o; u32 tl = l;
  if (esc) { u32 w = 0; for (u32 i = 0; i < l; i++) { o[w++] = s[i]; if (s[i] == 34) i++; } tl = w; s = o; if (!hi_any(s, tl)) return tl; t = o + tl; }   // unescaped copy first (then decoded after it, moved back)
  u32 w;
  if (ENC == 1) { w = 0; for (u32 i = 0; i < tl; i++) { u8 c = s[i]; if (c < 0x80) t[w++] = c; else if (c < 0xA0) w += put_cp(t + w, W1252[c - 0x80]); else w += put_cp(t + w, c); } }
  else w = utf8_fix(t, s, tl);
  if (t != o) for (u32 i = 0; i < w; i++) o[i] = t[i];
  return w;
}
// ---- number rules ----
static const f64 P10[23] = {1,1e1,1e2,1e3,1e4,1e5,1e6,1e7,1e8,1e9,1e10,1e11,1e12,1e13,1e14,1e15,1e16,1e17,1e18,1e19,1e20,1e21,1e22};
// whole: -?(0|[1-9]\d*) inside Int32, not "-0"
static inline int whole(const u8* b, u32 l, i32* out){
  u32 neg = b[0] == 45, p = neg; if (p >= l || l - p > 10) return 0;
  if (b[p] == 48) { if (l - p != 1 || neg) return 0; *out = 0; return 1; }
  i64 v = 0; for (; p < l; p++) { u32 d = (u32)b[p] - 48; if (d > 9) return 0; v = v * 10 + d; }
  if (neg) v = -v; if (v < -2147483648LL || v > 2147483647LL) return 0; *out = (i32)v; return 1;
}
// free number: -?(0|[1-9]\d*)(\.\d*[1-9])? at most 15 digits, not -0, not below 1e-6 in size: String(value) is the text
static inline int freenum(const u8* b, u32 l, f64* out){
  u32 neg = b[0] == 45, p = neg; if (p >= l) return 0;
  if (b[p] == 48 && p + 1 < l && b[p + 1] != 46) return 0;
  u32 digs = 0, dot = 0xffffffffu, last = 0; u64 v = 0;
  for (u32 q = p; q < l; q++) { u32 c = b[q]; if (c == 46) { if (dot != 0xffffffffu || q == p || q == l - 1) return 0; dot = digs; continue; } u32 d = c - 48; if (d > 9) return 0; if (++digs > 15) return 0; v = v * 10 + d; last = d; }
  f64 x = (f64)v;
  if (dot != 0xffffffffu) { if (last == 0) return 0; x = x / P10[digs - dot]; if (x != 0 && x < 1e-6) return 0; }
  else if (digs > 15) return 0;
  if (neg) { if (v == 0) return 0; x = -x; }
  *out = x; return 1;
}
// fixed number: -?(0|[1-9]\d*)\.\d{d}, at most 15 digits once the fraction's trailing zeros are left out, not -0.00: value.toFixed(d) is the text
// (247743590000000.0000 has 19 digits but is the whole number 247743590000000: exact, and toFixed(4) gives the text back)
static inline int fixednum(const u8* b, u32 l, u32 d, f64* out){
  u32 neg = b[0] == 45; if (l < neg + d + 2) return 0; u32 dot = l - d - 1; if (dot <= neg || b[dot] != 46) return 0;
  if (b[neg] == 48 && dot - neg > 1) return 0;
  u32 tz = 0; if (l - neg - 1 > 15) { while (tz < d && b[l - 1 - tz] == 48) tz++; if (l - neg - 1 - tz > 15) return 0; }   /* only long values pay for the trailing-zero count */
  u64 m = 0; for (u32 p = neg; p < l - tz; p++) { if (p == dot) continue; u32 g = (u32)b[p] - 48; if (g > 9) return 0; m = m * 10 + g; }
  if (neg && m == 0) return 0;
  f64 x = (f64)m / P10[d - tz]; *out = neg ? -x : x; return 1;
}
// ---- dates ----
static inline i32 dg(const u8* v, u32 a, u32 n){ i32 r = 0; for (u32 k = 0; k < n; k++) { u32 c = (u32)v[a + k] - 48; if (c > 9) return -1; r = r * 10 + (i32)c; } return r; }
static inline i64 days_civil(i32 y, i32 m, i32 d){ i32 yy = m <= 2 ? y - 1 : y; i32 era = (yy >= 0 ? yy : yy - 399) / 400; i32 yoe = yy - era * 400; i32 doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1; i32 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy; return (i64)era * 146097 + doe - 719468; }
static inline int ymd_ok(i32 y, i32 m, i32 d){ if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1) return 0; i32 dm = m == 2 ? ((y % 4 == 0 && (y % 100 != 0 || y % 400 == 0)) ? 29 : 28) : (m == 4 || m == 6 || m == 9 || m == 11) ? 30 : 31; return d <= dm; }
// a number of 1 or 2 digits (pad: exactly 2) at v[*p]; no leading zero when not padded
static inline i32 dvar(const u8* v, u32 l, u32* p, int pad){ u32 a = *p; if (a >= l) return -1; if (pad) { if (a + 2 > l) return -1; i32 r = dg(v, a, 2); *p = a + 2; return r; } u32 c0 = (u32)v[a] - 48; if (c0 > 9) return -1; if (a + 1 < l && (u32)v[a + 1] - 48 <= 9) { if (c0 == 0) return -1; *p = a + 2; return (i32)(c0 * 10 + v[a + 1] - 48); } *p = a + 1; return (i32)c0; }
static int date_ms(const u8* v, u32 l, u32 f, f64* out){
  u32 ty = f & 15; i32 y, mo, d, h = 0, mi = 0, s = 0, ms = 0;
  if (ty == 1 || ty == 2) {
    if (l < 10 || v[4] != 45 || v[7] != 45) return 0; y = dg(v, 0, 4); mo = dg(v, 5, 2); d = dg(v, 8, 2); if (y < 0 || mo < 0 || d < 0 || !ymd_ok(y, mo, d)) return 0;
    if (ty == 1) { if (l != 10) return 0; }
    else {
      u32 fw = (f >> 8) & 15, sec = (f >> 5) & 1, z = (f >> 12) & 1, want = 16 + (sec ? 3 : 0) + (fw ? fw + 1 : 0) + z;
      if (l != want || v[10] != ((f >> 4) & 1 ? 84 : 32) || v[13] != 58) return 0;
      h = dg(v, 11, 2); mi = dg(v, 14, 2); if (h < 0 || h > 23 || mi < 0 || mi > 59) return 0;
      u32 p = 16;
      if (sec) { if (v[16] != 58) return 0; s = dg(v, 17, 2); if (s < 0 || s > 59) return 0; p = 19; }
      if (fw) { if (v[p] != 46) return 0; p++; for (u32 k = 0; k < fw; k++) { u32 c = (u32)v[p + k] - 48; if (c > 9) return 0; if (k < 3) ms = ms * 10 + (i32)c; else if (c) return 0; } if (fw < 3) for (u32 k = fw; k < 3; k++) ms *= 10; p += fw; }
      if (z && v[p] != 90) return 0;
    }
  } else if (ty == 3) {
    u32 p = 0; mo = dvar(v, l, &p, (f >> 4) & 1); if (mo < 0 || p >= l || v[p] != 47) return 0; p++;
    d = dvar(v, l, &p, (f >> 5) & 1); if (d < 0 || p >= l || v[p] != 47) return 0; p++;
    if (p + 4 > l) return 0; y = dg(v, p, 4); p += 4; if (y < 0 || !ymd_ok(y, mo, d)) return 0;
    if ((f >> 6) & 1) {
      if (p >= l || v[p] != 32) return 0; p++; h = dvar(v, l, &p, (f >> 7) & 1); if (h < 0 || h > 23 || p >= l || v[p] != 58) return 0; p++;
      if (p + 2 > l) return 0; mi = dg(v, p, 2); p += 2; if (mi < 0 || mi > 59) return 0;
      if ((f >> 8) & 1) { if (p + 3 > l || v[p] != 58) return 0; s = dg(v, p + 1, 2); p += 3; if (s < 0 || s > 59) return 0; }
    }
    if (p != l) return 0;
  } else return 0;
  *out = (f64)(((days_civil(y, mo, d) * 24 + h) * 60 + mi) * 60 + s) * 1000.0 + ms; return 1;
}
// ---- field search ----
static inline u32 find2(const u8* s, u32 p, u8 a, u8 b){   // the input has slack and a sentinel (a newline) after the end
  v128_t va = wasm_i8x16_splat((int8_t)a), vb = wasm_i8x16_splat((int8_t)b);
  for (;; p += 16) { v128_t v = wasm_v128_load(s + p); u32 m = (u32)wasm_i8x16_bitmask(wasm_v128_or(wasm_i8x16_eq(v, va), wasm_i8x16_eq(v, vb))); if (m) return p + (u32)__builtin_ctz(m); }
}
static inline u32 find1(const u8* s, u32 p, u8 a){ v128_t va = wasm_i8x16_splat((int8_t)a); for (;; p += 16) { u32 m = (u32)wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_v128_load(s + p), va)); if (m) return p + (u32)__builtin_ctz(m); } }
static u32 count_nl(const u8* s, u32 l){ u32 n = 0, i = 0; v128_t nl = wasm_i8x16_splat(10); for (; i + 16 <= l; i += 16) n += (u32)__builtin_popcount((u32)wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_v128_load(s + i), nl))); for (; i < l; i++) n += s[i] == 10; return n; }

static int widen(u32 c, u32 k){ g_widen_col = c; g_widen_kind = k; return 0; }
// one cell into column c (s, l = raw cell without the outer quotes; esc = holds "" pairs; quoted = it had quotes)
static inline int put(u32 c, u32 r, const u8* s, u32 l, int esc){
  u8 k = kind[c];
  if (k == 3 || k == 4 || k == 2) {
    if (l == 0) { if (k == 2) { WH[c][r] = 0; NB[c][r >> 3] |= (u8)(1u << (r & 7)); } else NUM[c][r] = __builtin_nan(""); nulls[c]++; return 1; }
    if (esc) return widen(c, 0);
    f64 x;
    if (k == 2) { i32 w; if (!whole(s, l, &w)) { f64 t; return widen(c, freenum(s, l, &t) ? 3 : 0); } WH[c][r] = w; x = w; }
    else if (k == 3) { if (fmt[c] ? !fixednum(s, l, fmt[c], &x) : !freenum(s, l, &x)) return widen(c, 0); NUM[c][r] = x; }
    else { if (!date_ms(s, l, fmt[c], &x)) return widen(c, 0); NUM[c][r] = x; }
    if (x < mn[c]) mn[c] = x; if (x > mx[c]) mx[c] = x; return 1;
  }
  if (ar + 3 * l + 8 > arcap) return widen(c, 255);   // arena full (cannot happen when sized from the input)
  u32 bl = cell_bytes(s, l, esc);
  if (l == 0) nulls[c]++;
  if (k == 0) { TS[c][r] = ar; TL[c][r] = bl; ar += bl; return 1; }
  // dictionary
  u32 h = hashb(AR + ar, bl), m = DHM[c], i = h & m;
  for (;;) { u32 e = DH[c][i]; if (!e) break; e--; if (DLL[c][e] == bl) { const u8* a = AR + DLS[c][e]; const u8* b = AR + ar; u32 q = 0; while (q < bl && a[q] == b[q]) q++; if (q == bl) { TS[c][r] = e; return 1; } } i = (i + 1) & m; }
  if (DN[c] >= DCAP[c]) return widen(c, 0);
  u32 e = DN[c]++; DLS[c][e] = ar; DLL[c][e] = bl; ar += bl; DH[c][i] = e + 1; TS[c][r] = e; return 1;
}

// Parses input[0..len) (whole lines; a last line without a line break is taken too). Returns 1, or 0 with widen_col/widen_kind set.
EXPORT("parse") u32 parse(u32 len){
  const u8* s = (const u8*)g_in; u32 n = ncols;
  ((u8*)s)[len] = 10; ((u8*)s)[len + 1] = 34; ((u8*)s)[len + 2] = 10;   // sentinels: the field and quote searches always stop
  u32 cap = count_nl(s, len) + 2; g_rows = 0; g_pad = g_trunc = 0; g_open = 0; g_hi = g_bad8 = 0; g_widen_col = 0xffffffffu; g_widen_kind = 0;
  top = al16(g_in + len + 64);
  // sizes: arena 3x input (decoding can grow a byte to 3), per column arrays
  u32 need = 0;
  for (u32 c = 0; c < n; c++) { u8 k = kind[c]; need += k == 3 || k == 4 ? cap * 8 + 16 : k == 2 ? cap * 4 + (cap >> 3) + 48 : k == 1 ? cap * 4 + 16 + (8u << 0) : cap * 8 + 32; }
  for (u32 c = 0; c < n; c++) if (kind[c] == 1) { u32 dc = cap < DMAX ? cap : DMAX, hc = 16; while (hc < dc * 2) hc <<= 1; need += hc * 4 + dc * 8 + 64; }
  arcap = 3 * len + 64; need += arcap + 64 + n * 64;
  if (!ensure(top + need + 65536)) { g_err = 1; return widen(0, 254); }
  for (u32 c = 0; c < n; c++) {
    u8 k = kind[c]; nulls[c] = 0; mn[c] = __builtin_inf(); mx[c] = -__builtin_inf();
    if (k == 3 || k == 4) NUM[c] = (f64*)take(cap * 8);
    else if (k == 2) { WH[c] = (i32*)take(cap * 4); NB[c] = (u8*)take((cap >> 3) + 1); __builtin_memset(NB[c], 0, (cap >> 3) + 1); }
    else if (k == 1) { TS[c] = (u32*)take(cap * 4); u32 dc = cap < DMAX ? cap : DMAX, hc = 16; while (hc < dc * 2) hc <<= 1; DH[c] = (u32*)take(hc * 4); __builtin_memset(DH[c], 0, hc * 4); DHM[c] = hc - 1; DLS[c] = (u32*)take(dc * 4); DLL[c] = (u32*)take(dc * 4); DN[c] = 0; DCAP[c] = dc; }
    else { TS[c] = (u32*)take(cap * 4); TL[c] = (u32*)take(cap * 4); }
  }
  AR = (u8*)take(arcap); ar = 0;
  u32 p = 0, r = 0;
  while (p < len) {
    if (s[p] == 10 || (s[p] == 13 && s[p + 1] == 10)) { p += s[p] == 13 ? 2 : 1; continue; }   // empty line: skipped
    u32 c = 0;
    for (;;) {
      u32 fs, fe, nx; int esc = 0;
      if (s[p] == 34) {   // quoted cell
        u32 q = p + 1; fs = q;
        for (;;) { q = find1(s, q, 34); if (q >= len) { g_open |= 1; fe = len; nx = len; goto cell; } if (s[q + 1] == 34) { esc = 1; q += 2; continue; } break; }
        fe = q; nx = q + 1;
        if (s[nx] != D && s[nx] != 10 && !(s[nx] == 13 && s[nx + 1] == 10)) {   // text after the closing quote joins the cell as plain text: keep the raw cell as text (no quote handling)
          u32 e2 = find2(s, nx, D, 10); if (e2 > len) e2 = len; fs = p; fe = e2; if (fe > fs && s[fe - 1] == 13 && s[fe] == 10) fe--; nx = fe; esc = 0;
          // a raw cell holding quotes: stored as written (lenient read)
        }
      } else {
        fs = p; fe = find2(s, p, D, 10); if (fe > len) fe = len; nx = fe;
        if (fe > fs && s[fe] == 10 && s[fe - 1] == 13) fe--;
      }
    cell:
      if (c < n) { if (!put(c, r, s + fs, fe - fs, esc)) { g_rows = r; return 0; } }
      else if (fe > fs) g_open |= 2;   // a filled cell past the last column (read by open_quote(), bit 1): the caller must not drop it
      c++;
      if (nx < len && s[nx] == 13 && s[nx + 1] == 10) nx++;
      if (nx >= len || s[nx] == 10) { p = nx + 1; break; }
      p = nx + 1;   // delimiter
      if (p >= len) { if (c < n) { if (!put(c, r, s + p, 0, 0)) { g_rows = r; return 0; } c++; } break; }   // a trailing delimiter at the very end
    }
    if (c < n) { g_pad++; for (; c < n; c++) if (!put(c, r, s, 0, 0)) { g_rows = r; return 0; } }
    else if (c > n) g_trunc++;
    r++;
  }
  g_rows = r; return 1;
}

// ---- the image: every column of the shard in one region, 8-byte aligned parts ----
// desc per column (u32 x 8): kind, aOff, aLen, bOff, bLen, cOff, cLen, count (nulls; dict: distinct) ; stats per column (f64 x 2): min, max
static u32 DESC[MAXC * 8]; static f64 STAT[MAXC * 2];
// label columns: rows per label (u32 x distinct) at CNTO[c] in the image, made while the codes are copied (the coordinator counts a one-column text filter from these)
static u32 CNTO[MAXC];
EXPORT("cnto") u32 cnto(void){ return (u32)CNTO; }
EXPORT("desc") u32 desc(void){ return (u32)DESC; }
EXPORT("stat") u32 stat(void){ return (u32)STAT; }
static inline u32 al8(u32 x){ return (x + 7) & ~7u; }
static u32 g_imglen;
EXPORT("image_len") u32 image_len(void){ return g_imglen; }
EXPORT("finish") u32 finish(void){   // returns the image's start; its size is image_len()
  u32 n = ncols, R = g_rows, sz = 0;
  for (u32 c = 0; c < n; c++) {
    u8 k = kind[c]; u32* d = DESC + c * 8; d[0] = k; d[7] = k == 1 ? DN[c] : nulls[c]; STAT[c * 2] = mn[c]; STAT[c * 2 + 1] = mx[c];
    if (k == 3 || k == 4) { d[1] = sz; d[2] = R * 8; sz = al8(sz + R * 8); d[3] = d[4] = d[5] = d[6] = 0; }
    else if (k == 2) { d[1] = sz; d[2] = R * 4; sz = al8(sz + R * 4); d[3] = sz; d[4] = nulls[c] ? (R + 7) >> 3 : 0; sz = al8(sz + d[4]); d[5] = d[6] = 0; }
    else if (k == 1) { u32 cw = DN[c] <= 65536 ? 2 : 4, lb = 0; for (u32 e = 0; e < DN[c]; e++) lb += DLL[c][e]; d[1] = sz; d[2] = R * cw; sz = al8(sz + R * cw); d[3] = sz; d[4] = lb; sz = al8(sz + lb); d[5] = sz; d[6] = (DN[c] + 1) * 4; sz = al8(sz + d[6]); CNTO[c] = sz; sz = al8(sz + DN[c] * 4); }
    else { u32 tb = 0; for (u32 r = 0; r < R; r++) tb += TL[c][r]; d[1] = sz; d[2] = tb; sz = al8(sz + tb); d[3] = sz; d[4] = (R + 1) * 4; sz = al8(sz + d[4]); d[5] = d[6] = 0; }
  }
  u32 base = al16(top);
  if (!ensure(base + sz + 64)) return 0;
  u8* I = (u8*)base;
  for (u32 c = 0; c < n; c++) {
    u8 k = kind[c]; u32* d = DESC + c * 8;
    if (k == 3 || k == 4) __builtin_memcpy(I + d[1], NUM[c], d[2]);
    else if (k == 2) { __builtin_memcpy(I + d[1], WH[c], d[2]); if (d[4]) __builtin_memcpy(I + d[3], NB[c], d[4]); }
    else if (k == 1) {
      u32* cn = (u32*)(I + CNTO[c]); __builtin_memset(cn, 0, DN[c] * 4);
      if (d[2] == R * 2) { u16* o = (u16*)(I + d[1]); for (u32 r = 0; r < R; r++) { u32 e = TS[c][r]; o[r] = (u16)e; cn[e]++; } } else { __builtin_memcpy(I + d[1], TS[c], R * 4); for (u32 r = 0; r < R; r++) cn[TS[c][r]]++; }
      u8* o = I + d[3]; i32* off = (i32*)(I + d[5]); u32 w = 0; for (u32 e = 0; e < DN[c]; e++) { off[e] = (i32)w; cpy(o + w, AR + DLS[c][e], DLL[c][e]); w += DLL[c][e]; } off[DN[c]] = (i32)w;
    } else {
      u8* o = I + d[1]; i32* off = (i32*)(I + d[3]); u32 w = 0; for (u32 r = 0; r < R; r++) { off[r] = (i32)w; cpy(o + w, AR + TS[c][r], TL[c][r]); w += TL[c][r]; } off[R] = (i32)w;
    }
  }
  g_imglen = sz; return base;
}
