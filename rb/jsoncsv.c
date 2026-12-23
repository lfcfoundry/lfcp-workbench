// jsoncsv: JSON lines, or a JSON array of objects, to CSV text for the rebuild reader. Copyright (c) 2026 LFC Foundry. MIT License.
// Requested by the owner (Dec 23): JSON read straight into the helpers instead of the current engine.
// Rows are objects; a member that is an object one level deep becomes dotted names ("trip":{"km":1} -> "trip.km"), as the current engine does.
// Strings lose their JSON escapes and are quoted by the rebuild reader's rules (rb/rbparse.c) when they hold a comma, a quote, a line break,
// a space at either end, or nothing; numbers, true and false are copied as written; null is an empty cell.
// Anything else (an array value, deeper nesting, a key seen twice, a key not in the header, broken JSON) sets an error bit, and the caller
// hands the file to the current engine.
// Build: clang --target=wasm32 -O3 -msimd128 -mbulk-memory -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=2097152 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--strip-all jsoncsv.c -o jsoncsv.wasm
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned int u32; typedef int i32;
#define EXPORT(n) __attribute__((export_name(n)))
extern u8 __heap_base;
#define MAXC 4096
#define HB 16384
#define E_DEEP 1
#define E_ARRAY 2
#define E_LATE 4
#define E_DUP 8
#define E_SYNTAX 16
#define E_COLS 32
#define E_TRUNC 64
#define E_KEY 128
static u32 ncol, kn, err, rowno, rows, learning, arrmode, arrstate, started;
static u8 keyb[1 << 20]; static u32 koff[MAXC + 1]; static i32 hb[HB];
static u32 stamp[MAXC], foff[MAXC], flen[MAXC]; static u8 tm[MAXC];
static u8 *inb, *outb, *scr; static u32 incap, carry, outcap, outn, scrcap, scrn;
static u32 htop;
static u8 *alloc(u32 n) { if (!htop) htop = (u32)&__heap_base; htop = (htop + 15) & ~15u; u32 need = htop + n, have = __builtin_wasm_memory_size(0) << 16; if (need > have) { if (__builtin_wasm_memory_grow(0, ((need - have) >> 16) + 1) < 0) return 0; } u8 *p = (u8 *)htop; htop += n; return p; }
static void cp(u8 *d, const u8 *s, u32 n) { __builtin_memcpy(d, s, n); }
static int grow(u8 **b, u32 *cap, u32 used, u32 need) { if (used + need <= *cap) return 1; u32 nc = *cap * 2; if (nc < used + need) nc = used + need + (1 << 20); u8 *n = alloc(nc); if (!n) return 0; cp(n, *b, used); *b = n; *cap = nc; return 1; }
EXPORT("in_ptr") u8 *in_ptr(u32 n) { if (!inb) { incap = (n + carry + (1 << 16)); if (incap < (4u << 20)) incap = 4u << 20; inb = alloc(incap); } if (carry + n > incap) { u32 nc = carry + n + (1 << 20); u8 *b = alloc(nc); if (!b) return 0; cp(b, inb, carry); inb = b; incap = nc; } return inb + carry; }
EXPORT("out_ptr") u8 *out_ptr(void) { return outb; }
EXPORT("out_len") u32 out_len(void) { return outn; }
EXPORT("errors") u32 errors(void) { return err; }
EXPORT("rows") u32 nrows(void) { return rows; }
EXPORT("ncols") u32 ncols(void) { return ncol; }
EXPORT("key_ptr") u8 *key_ptr(void) { return keyb; }
EXPORT("key_off") u32 key_off(u32 i) { return koff[i]; }
EXPORT("tmask") u32 tmask(u32 i) { return tm[i]; }
EXPORT("carry_len") u32 carry_len(void) { return carry; }
EXPORT("reset") void reset(u32 learn, u32 arr) { learning = learn; arrmode = arr; arrstate = 0; carry = 0; err = 0; started = 0; outn = 0; rows = 0; }
static u32 hash(const u8 *a, u32 n, const u8 *b, u32 m) { u32 h = 2166136261u; for (u32 i = 0; i < n; i++) h = (h ^ a[i]) * 16777619u; if (b) { h = (h ^ '.') * 16777619u; for (u32 i = 0; i < m; i++) h = (h ^ b[i]) * 16777619u; } return h; }
// column of key a (or a.b when b); adds it while learning
static i32 col(const u8 *a, u32 n, const u8 *b, u32 m) {
  u32 L = b ? n + 1 + m : n, h = hash(a, n, b, m) & (HB - 1);
  for (;;) { i32 c = hb[h] - 1; if (c < 0) break; u32 o = koff[c]; if (koff[c + 1] - o == L) { const u8 *k = keyb + o; int same = 1; for (u32 i = 0; i < n; i++) if (k[i] != a[i]) { same = 0; break; } if (same && b) { if (k[n] != '.') same = 0; else for (u32 i = 0; i < m; i++) if (k[n + 1 + i] != b[i]) { same = 0; break; } } if (same) return c; } h = (h + 1) & (HB - 1); }
  if (!learning) { err |= E_LATE; return -1; }
  if (ncol >= MAXC || ncol * 4 >= HB * 3) { err |= E_COLS; return -1; } if (kn + L > sizeof keyb) { err |= E_KEY; return -1; }
  cp(keyb + kn, a, n); if (b) { keyb[kn + n] = '.'; cp(keyb + kn + n + 1, b, m); } kn += L; koff[ncol + 1] = kn; hb[h] = ncol + 1; stamp[ncol] = 0; return ncol++;
}
static inline int ws(u8 c) { return c == 32 || c == 10 || c == 13 || c == 9; }
static void putu(u32 cp_, u8 **o) { u8 *q = *o; if (cp_ < 0x80) *q++ = cp_; else if (cp_ < 0x800) { *q++ = 0xC0 | (cp_ >> 6); *q++ = 0x80 | (cp_ & 63); } else if (cp_ < 0x10000) { *q++ = 0xE0 | (cp_ >> 12); *q++ = 0x80 | ((cp_ >> 6) & 63); *q++ = 0x80 | (cp_ & 63); } else { *q++ = 0xF0 | (cp_ >> 18); *q++ = 0x80 | ((cp_ >> 12) & 63); *q++ = 0x80 | ((cp_ >> 6) & 63); *q++ = 0x80 | (cp_ & 63); } *o = q; }
static int hex4(const u8 *p, u32 *v) { u32 x = 0; for (int i = 0; i < 4; i++) { u8 c = p[i]; x <<= 4; if (c >= '0' && c <= '9') x |= c - '0'; else if ((c | 32) >= 'a' && (c | 32) <= 'f') x |= (c | 32) - 'a' + 10; else return 0; } *v = x; return 1; }
#define NEED(k) do { if (p + (k) > e) return 2; } while (0)
// a string at p (p[0] == '"'): writes the cell to scr (quoted if the reader needs it), sets *fo/*fl; returns 0 ok, 2 incomplete, 1 error
static int str(const u8 **pp, const u8 *e, u32 *fo, u32 *fl) {
  const u8 *p = *pp + 1; u32 at = scrn; u8 *o = scr + at + 1, *o0 = o; int q = 0, dq = 0;
  for (;;) {
    { const u8 *s = p, *lim = p + 12 < e ? p + 12 : e; while (p < lim && *p != '"' && *p != '\\') { u8 c = *p; if (c == ',' || c == 10 || c == 13) q = 1; p++; } u32 n = p - s; cp(o, s, n); o += n; if (p < lim) goto stop; }   /* most strings are short: a few bytes one by one first */
    while (p + 16 <= e) {   /* 16 bytes at a time: the next quote or backslash, and whether a comma or line break comes before it */
      v128_t v = wasm_v128_load(p); u32 m1 = wasm_i8x16_bitmask(wasm_v128_or(wasm_i8x16_eq(v, wasm_i8x16_splat('"')), wasm_i8x16_eq(v, wasm_i8x16_splat('\\'))));
      u32 m2 = wasm_i8x16_bitmask(wasm_v128_or(wasm_i8x16_eq(v, wasm_i8x16_splat(',')), wasm_v128_or(wasm_i8x16_eq(v, wasm_i8x16_splat(10)), wasm_i8x16_eq(v, wasm_i8x16_splat(13)))));
      wasm_v128_store(o, v);
      if (m1) { u32 k = __builtin_ctz(m1); if (m2 & ((1u << k) - 1)) q = 1; p += k; o += k; goto stop; }
      if (m2) q = 1; p += 16; o += 16;
    }
    { const u8 *s = p; while (p < e && *p != '"' && *p != '\\') { u8 c = *p; if (c == ',' || c == 10 || c == 13) q = 1; p++; }
    u32 n = p - s; cp(o, s, n); o += n; }
    stop: if (p >= e) return 2;
    if (*p == '"') { p++; break; }
    NEED(2); u8 c = p[1];
    if (c == 'u') { NEED(6); u32 v; if (!hex4(p + 2, &v)) return 1; p += 6; if (v >= 0xD800 && v < 0xDC00) { NEED(6); u32 w; if (p[0] == '\\' && p[1] == 'u' && hex4(p + 2, &w) && w >= 0xDC00 && w < 0xE000) { p += 6; v = 0x10000 + ((v - 0xD800) << 10) + (w - 0xDC00); } else v = 0xFFFD; } else if (v >= 0xDC00 && v < 0xE000) v = 0xFFFD; if (v == '"') dq = 1; if (v == ',' || v == 10 || v == 13) q = 1; putu(v, &o); continue; }
    u8 r = c == 'n' ? 10 : c == 't' ? 9 : c == 'r' ? 13 : c == 'b' ? 8 : c == 'f' ? 12 : c == '"' || c == '\\' || c == '/' ? c : 0; if (!r) return 1;
    if (r == '"') dq = 1; if (r == 10 || r == 13) q = 1; *o++ = r; p += 2;
  }
  u32 n = o - o0; if (!n || o0[0] == ' ' || o0[n - 1] == ' ' || o0[0] == 9 || o0[n - 1] == 9) q = 1;
  if (dq) { u32 k = 0; for (u32 i = 0; i < n; i++) if (o0[i] == '"') k++; for (i32 i = n - 1, j = n - 1 + k; i >= 0; i--) { u8 c = o0[i]; o0[j--] = c; if (c == '"') o0[j--] = '"'; } n += k; q = 1; }
  if (q) { scr[at] = '"'; o0[n] = '"'; *fo = at; *fl = n + 2; scrn = at + n + 2; } else { *fo = at + 1; *fl = n; scrn = at + 1 + n; }
  *pp = p; return 0;
}
// one value at p for column c; returns 0 ok, 2 incomplete, 1 error
static int val(const u8 **pp, const u8 *e, i32 c) {
  const u8 *p = *pp; u32 fo = scrn, fl = 0; u8 t;
  if (*p == '"') { int r = str(&p, e, &fo, &fl); if (r) return r; t = 1; }
  else if (*p == 't') { NEED(4); if (p[1] != 'r' || p[2] != 'u' || p[3] != 'e') return 1; cp(scr + scrn, p, 4); fl = 4; scrn += 4; p += 4; t = 8; }
  else if (*p == 'f') { NEED(5); if (p[1] != 'a' || p[2] != 'l' || p[3] != 's' || p[4] != 'e') return 1; cp(scr + scrn, p, 5); fl = 5; scrn += 5; p += 5; t = 8; }
  else if (*p == 'n') { NEED(4); if (p[1] != 'u' || p[2] != 'l' || p[3] != 'l') return 1; p += 4; t = 16; }
  else { const u8 *s = p; int fr = 0, dg = 0; while (p < e) { u8 x = *p; if (x >= '0' && x <= '9') dg++; else if (x == '.' || x == 'e' || x == 'E') fr = 1; else if (x != '-' && x != '+') break; p++; } if (p >= e) return 2; if (p == s || !dg) return 1; u32 n = p - s; u8 *d = scr + scrn; cp(d, s, n);
    if (fr) { u32 dot = n, ex = 0; for (u32 i = 0; i < n; i++) { if (d[i] == '.') dot = i; else if (d[i] == 'e' || d[i] == 'E') ex = 1; } if (!ex && dot < n) { while (n > dot + 1 && d[n - 1] == '0') n--; if (n == dot + 1) { n = dot; fr = 0; } } }   /* 44.0 -> 44, 1.50 -> 1.5: the number as the current engine shows it (String(JSON.parse(x))) */
    if (n == 2 && d[0] == '-' && d[1] == '0') { d[0] = '0'; n = 1; }
    fl = n; scrn += n; t = fr ? 4 : dg > 15 ? 32 : 2; }
  if (c >= 0) { if (stamp[c] == rowno) { err |= E_DUP; return 1; } stamp[c] = rowno; foff[c] = fo; flen[c] = fl; tm[c] |= t; }
  *pp = p; return 0;
}
// a key string at p: raw bytes [*ks, *ks + *kl)
static int key(const u8 **pp, const u8 *e, const u8 **ks, u32 *kl) { const u8 *p = *pp + 1, *s = p; while (p < e && *p != '"') { if (*p == '\\') p++; p++; } if (p >= e) return 2; *ks = s; *kl = p - s; *pp = p + 1; return 0; }
#define SKIP() do { while (p < e && ws(*p)) p++; if (p >= e) return 2; } while (0)
// members of an object at p (p[0] == '{'); pre: the outer key when nested
static int obj(const u8 **pp, const u8 *e, const u8 *pre, u32 pn) {
  const u8 *p = *pp + 1; SKIP(); if (*p == '}') { *pp = p + 1; return 0; }
  for (;;) {
    if (*p != '"') return 1; const u8 *ks; u32 kl; int r = key(&p, e, &ks, &kl); if (r) return r; SKIP(); if (*p != ':') return 1; p++; SKIP();
    if (*p == '{') { if (pre) { err |= E_DEEP; return 1; } r = obj(&p, e, ks, kl); if (r) return r; }
    else if (*p == '[') { err |= E_ARRAY; return 1; }
    else { i32 c = pre ? col(pre, pn, ks, kl) : col(ks, kl, 0, 0); if (c < 0) return 1; r = val(&p, e, c); if (r) return r; }
    SKIP(); if (*p == ',') { p++; SKIP(); continue; } if (*p == '}') { *pp = p + 1; return 0; } return 1;
  }
}
// n new bytes were written at in_ptr(n); fin: no more bytes come. out: 1 = write CSV rows to out_ptr()/out_len() (cleared each call); 0 = only learn the keys.
// Returns the error bits (0 = fine).
EXPORT("run") u32 run(u32 n, u32 fin, u32 out) {
  const u8 *p = inb, *e = inb + carry + n; outn = 0;
  if (!started && e - p >= 3 && p[0] == 0xEF && p[1] == 0xBB && p[2] == 0xBF) p += 3;
  started = 1;
  for (;;) {
    while (p < e && (ws(*p) || (arrmode && arrstate == 1 && *p == ','))) p++;
    if (p >= e) break;
    if (arrmode && arrstate == 0) { if (*p != '[') { err |= E_SYNTAX; break; } arrstate = 1; p++; continue; }
    if (arrmode && arrstate == 1 && *p == ']') { arrstate = 2; p++; continue; }
    if (arrstate == 2 || *p != '{') { err |= E_SYNTAX; break; }
    rowno++; scrn = 0; if (scrcap < (u32)(e - p) * 2 + 64) { u32 nc = (u32)(e - p) * 2 + (1 << 20); u8 *b = alloc(nc); if (!b) { err |= E_KEY; break; } scr = b; scrcap = nc; }
    const u8 *q = p; int r = obj(&q, e, 0, 0);
    if (r == 2) break; if (r) { err |= E_SYNTAX; break; }
    p = q; rows++;
    if (out) { u32 need = scrn + ncol + 1; if (!grow(&outb, &outcap, outn, need)) { err |= E_KEY; break; } u8 *o = outb + outn;
      for (u32 c = 0; c < ncol; c++) { if (c) *o++ = ','; if (stamp[c] == rowno) { cp(o, scr + foff[c], flen[c]); o += flen[c]; } } *o++ = 10; outn = o - outb; }
  }
  if (err) return err;
  carry = e - p; if (carry && p != inb) __builtin_memmove(inb, p, carry);
  if (fin) { if (carry) err |= E_TRUNC; if (arrmode && arrstate != 2 && fin == 1) err |= E_TRUNC; }   /* fin 2: the end of a piece in the middle of an array */
  return err;
}
// learn keys from bytes that start mid-file: rows from the first line that starts with '{' (JSON lines and one-row-per-line arrays)
EXPORT("learn_at") u32 learn_at(u32 n) {
  const u8 *p = inb, *e = inb + n; u32 L = learning; learning = 1; u32 er = err;
  while (p < e) { while (p < e && *p != 10) p++; if (p >= e) break; p++; while (p < e && (*p == 32 || *p == 9 || *p == 13)) p++; if (p < e && *p == '{') break; }   /* a line that starts a row, also indented (pretty-printed arrays) */
  for (;;) { while (p < e && (ws(*p) || *p == ',')) p++; if (p >= e || *p != '{') break; rowno++; scrn = 0; if (scrcap < (u32)(e - p) * 2 + 64) { u32 nc = (u32)(e - p) * 2 + (1 << 20); u8 *b = alloc(nc); if (!b) break; scr = b; scrcap = nc; } const u8 *q = p; if (obj(&q, e, 0, 0)) break; p = q; }
  learning = L; u32 got = err & ~er; err = er; return got;
}
EXPORT("set_learning") void set_learning(u32 v) { learning = v; }
// a helper's own copy of the header: keys added in the same order, from raw bytes written at in_ptr(n)
EXPORT("add_key") i32 add_key(u32 n) { u32 L = learning; learning = 1; i32 c = col(inb + carry, n, 0, 0); learning = L; return c; }
// a piece that starts inside the array (after its "[")
EXPORT("set_inside") void set_inside(void) { arrstate = 1; started = 1; }
