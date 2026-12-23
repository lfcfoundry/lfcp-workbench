// pinf: small raw-deflate decoder for WebAssembly (single stream first; parallel pieces next).
typedef unsigned int u32; typedef unsigned long long u64; typedef unsigned char u8; typedef unsigned short u16; typedef int i32;
#define EXPORT(n) __attribute__((export_name(n)))
extern unsigned char __heap_base;
static u32 heap_top = 0;
EXPORT("alloc") u32 alloc(u32 n){ if(!heap_top) heap_top=(u32)&__heap_base; heap_top=(heap_top+15)&~15u; u32 p=heap_top; heap_top+=n; u32 need=(heap_top+65535)>>16, have=__builtin_wasm_memory_size(0); if(need>have && __builtin_wasm_memory_grow(0,need-have)==(unsigned long)-1) return 0; return p; }
EXPORT("reset") void reset(void){ heap_top=0; }
static const u8* IN; static u32 inlen, ip; static u64 bb; static u32 bc; static u8* OUT; static u32 op, ocap; static int err;
static inline void refill(void){ if (ip + 8 <= inlen) { u64 w; __builtin_memcpy(&w, IN + ip, 8); bb |= w << bc; ip += (63 - bc) >> 3; bc |= 56; } else { while (bc <= 56) { u64 b = ip < inlen ? IN[ip] : 0; if (ip >= inlen + 8) err = 1; ip++; bb |= b << bc; bc += 8; } } }
static inline u32 bits(u32 n){ u32 v = (u32)(bb & ((1ull << n) - 1)); bb >>= n; bc -= n; return v; }
#define FB 10
typedef struct { u16 fast[1 << FB]; u16 count[16]; u16 sym[320]; } H;
static H LT, DT;
static int build(H* h, const u8* len, u32 n){
  for (u32 i = 0; i < 16; i++) h->count[i] = 0; for (u32 i = 0; i < n; i++) h->count[len[i]]++; h->count[0] = 0;
  u16 offs[16]; offs[1] = 0; for (u32 i = 1; i < 15; i++) offs[i + 1] = offs[i] + h->count[i];
  for (u32 i = 0; i < n; i++) if (len[i]) h->sym[offs[len[i]]++] = (u16)i;
  i32 left = 1; for (u32 l = 1; l <= 15; l++) { left <<= 1; left -= h->count[l]; if (left < 0) return -1; }
  for (u32 i = 0; i < (1u << FB); i++) h->fast[i] = 0;
  u32 code = 0, k = 0; for (u32 l = 1; l <= 15; l++) { for (u32 c = 0; c < h->count[l]; c++, k++, code++) { if (l <= FB) { u32 r = 0; for (u32 b = 0; b < l; b++) r |= ((code >> b) & 1) << (l - 1 - b); for (u32 f = r; f < (1u << FB); f += 1u << l) h->fast[f] = (u16)(h->sym[k] | (l << 9)); } } code <<= 1; }
  return left;
}
static u32 slow(H* h){ i32 code = 0, first = 0, index = 0; for (u32 l = 1; l <= 15; l++) { code |= (i32)bits(1); i32 c = h->count[l]; if (code - c < first) return h->sym[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; } err = 2; return 0; }
static inline u32 dec(H* h){ u32 e = h->fast[bb & ((1u << FB) - 1)]; if (e >> 9) { u32 l = e >> 9; bb >>= l; bc -= l; return e & 511; } return slow(h); }
static const u16 LB[29] = {3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258};
static const u8 LE[29] = {0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0};
static const u16 DB[30] = {1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577};
static const u8 DE[30] = {0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
static int codes(void){
  for (;;) {
    refill(); u32 s = dec(&LT);
    if (s < 256) { if (op >= ocap) { err = 3; return 1; } OUT[op++] = (u8)s; continue; }
    if (s == 256) return 0;
    s -= 257; if (s >= 29) { err = 4; return 1; }
    u32 len = LB[s] + bits(LE[s]); refill(); u32 d = dec(&DT); if (d >= 30) { err = 5; return 1; }
    u32 dist = DB[d] + bits(DE[d]); if (dist > op) { err = 6; return 1; } if (op + len + 8 > ocap) { err = 3; return 1; }
    u8* o = OUT + op; const u8* f = o - dist; op += len;
    if (dist >= 8) { u32 i = 0; do { u64 w; __builtin_memcpy(&w, f + i, 8); __builtin_memcpy(o + i, &w, 8); i += 8; } while (i < len); }
    else for (u32 i = 0; i < len; i++) o[i] = f[i];
  }
}
static int block(u32 type){
  u8 l[320];
  if (type == 1) { for (u32 i = 0; i < 144; i++) l[i] = 8; for (u32 i = 144; i < 256; i++) l[i] = 9; for (u32 i = 256; i < 280; i++) l[i] = 7; for (u32 i = 280; i < 288; i++) l[i] = 8; build(&LT, l, 288); for (u32 i = 0; i < 30; i++) l[i] = 5; build(&DT, l, 30); return codes(); }
  refill(); u32 nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4; static const u8 ord[19] = {16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};
  u8 cl[19]; for (u32 i = 0; i < 19; i++) cl[i] = 0; for (u32 i = 0; i < nc; i++) { refill(); cl[ord[i]] = (u8)bits(3); }
  H CT; build(&CT, cl, 19);
  u32 i = 0; while (i < nl + nd) { refill(); u32 s = dec(&CT); if (s < 16) l[i++] = (u8)s; else { u32 rep = 0, v = 0; if (s == 16) { if (!i) { err = 7; return 1; } v = l[i - 1]; rep = 3 + bits(2); } else if (s == 17) rep = 3 + bits(3); else rep = 11 + bits(7); if (i + rep > nl + nd) { err = 8; return 1; } while (rep--) l[i++] = (u8)v; } }
  build(&LT, l, nl); build(&DT, l + nl, nd); return codes();
}
// inflate in[0..n) into out (cap); returns bytes written, or 0xffffffff on error (err())
EXPORT("inflate") u32 inflate(u32 in, u32 n, u32 out, u32 cap){
  IN = (const u8*)in; inlen = n; ip = 0; bb = 0; bc = 0; OUT = (u8*)out; op = 0; ocap = cap; err = 0;
  for (;;) { refill(); u32 last = bits(1), type = bits(2);
    if (type == 0) { u32 drop = bc & 7; bits(drop); refill(); u32 len = bits(16), nlen = bits(16); if ((len ^ 0xffff) != nlen) { err = 9; break; } while (len && bc >= 8) { if (op >= ocap) { err = 3; break; } OUT[op++] = (u8)bits(8); len--; } u32 p = ip - (bc >> 3); if (p + len > inlen || op + len > ocap) { err = 10; break; } __builtin_memcpy(OUT + op, IN + p, len); op += len; ip = p + len; bb = 0; bc = 0; }
    else if (type == 3) { err = 11; break; } else if (block(type)) break;
    if (err) break; if (last) break; }
  return err ? 0xffffffffu : op;
}
EXPORT("err") u32 geterr(void){ return (u32)err; }

// ---------------- pieces: speculative decoding from a guessed block start (method of pugz and rapidgzip: see notes) ----------------
// The output starts with a virtual 32 KiB window of markers (256 + j). A back-reference into it copies markers; once the last
// 32 KiB of output holds no marker, decoding switches to plain bytes. The caller later replaces marker 256 + j with byte j of the
// previous piece's last 32 KiB.
static u16* O16; static u32 o16, c16, lastMark; static int mode16, track; static u32 textOnly, stopBit; static u32 inbase;
static inline u32 bitpos(void){ return ip * 8 - bc; }
static int codes16(void){
  for (;;) {
    refill(); u32 s = dec(&LT);
    if (s < 256) { if (textOnly && !((s >= 32 && s < 127) || s == 9 || s == 10 || s == 13 || s >= 128)) { err = 20; return 1; } if (o16 >= c16) { err = 3; return 1; } O16[o16++] = (u16)s; continue; }
    if (s == 256) return 0;
    s -= 257; if (s >= 29) { err = 4; return 1; }
    u32 len = LB[s] + bits(LE[s]); refill(); u32 d = dec(&DT); if (d >= 30) { err = 5; return 1; }
    u32 dist = DB[d] + bits(DE[d]); if (dist > o16) { err = 6; return 1; } if (o16 + len + 4 > c16) { err = 3; return 1; }
    u16* o = O16 + o16; const u16* f = o - dist; o16 += len;
    if (track) { for (u32 i = 0; i < len; i++) { u16 v = f[i]; if (v >= 256) lastMark = o16 - len + i; o[i] = v; } }
    else if (dist >= 4) { u32 i = 0; do { u64 w; __builtin_memcpy(&w, f + i, 8); __builtin_memcpy(o + i, &w, 8); i += 4; } while (i < len); }
    else for (u32 i = 0; i < len; i++) o[i] = f[i];
  }
}
static int block16(u32 type){
  u8 l[320];
  if (type == 1) { for (u32 i = 0; i < 144; i++) l[i] = 8; for (u32 i = 144; i < 256; i++) l[i] = 9; for (u32 i = 256; i < 280; i++) l[i] = 7; for (u32 i = 280; i < 288; i++) l[i] = 8; build(&LT, l, 288); for (u32 i = 0; i < 30; i++) l[i] = 5; build(&DT, l, 30); return mode16 ? codes16() : codes(); }
  refill(); u32 nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4; static const u8 ord[19] = {16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};
  if (nl > 286 || nd > 30) { err = 12; return 1; }
  u8 cl[19]; for (u32 i = 0; i < 19; i++) cl[i] = 0; for (u32 i = 0; i < nc; i++) { refill(); cl[ord[i]] = (u8)bits(3); }
  H CT; if (build(&CT, cl, 19) != 0) { err = 13; return 1; }
  u32 i = 0; while (i < nl + nd) { refill(); u32 s = dec(&CT); if (err) return 1; if (s < 16) l[i++] = (u8)s; else { u32 rep = 0, v = 0; if (s == 16) { if (!i) { err = 7; return 1; } v = l[i - 1]; rep = 3 + bits(2); } else if (s == 17) rep = 3 + bits(3); else rep = 11 + bits(7); if (i + rep > nl + nd) { err = 8; return 1; } while (rep--) l[i++] = (u8)v; } }
  if (!l[256]) { err = 14; return 1; }
  i32 a = build(&LT, l, nl); if (a < 0 || (a > 0 && textOnly)) { err = 15; return 1; }
  i32 b = build(&DT, l + nl, nd); if (b < 0) { err = 16; return 1; }
  return mode16 ? codes16() : codes();
}
static u32 res[8];
// Decode from bit 'start' of in[0..n) until the first block boundary at/after bit 'stop' (or the final block).
// out16 (cap16 u16) gets the marker part; out8 (cap8) the plain part (its first 32 KiB repeat the window at the switch).
// res: [0] end bit, [1] u16 count (incl. 32 KiB virtual window), [2] u8 count (incl. 32 KiB copied window), [3] final block seen, [4] err, [5] blocks
EXPORT("piece") u32 piece(u32 in, u32 n, u32 start, u32 stop, u32 out16, u32 cap16, u32 out8, u32 cap8){
  IN = (const u8*)in; inlen = n; ip = start >> 3; bb = 0; bc = 0; err = 0; refill(); bits(start & 7);
  O16 = (u16*)out16; c16 = cap16; for (u32 j = 0; j < 32768; j++) O16[j] = (u16)(256 + j); o16 = 32768; lastMark = 32767; mode16 = 1; textOnly = 0; track = start == 0;
  OUT = (u8*)out8; ocap = cap8; op = 0; u32 blocks = 0, fin = 0, endb = 0;
  for (;;) {
    u32 p = bitpos(); if (blocks && p >= stop) { endb = p; break; }
    if (mode16 && track && o16 - lastMark > 32768) { mode16 = 0; for (u32 j = 0; j < 32768; j++) OUT[j] = (u8)O16[o16 - 32768 + j]; op = 32768; }
    refill(); u32 last = bits(1), type = bits(2);
    if (type == 0) { u32 drop = bc & 7; bits(drop); refill(); u32 len = bits(16), nlen = bits(16); if ((len ^ 0xffff) != nlen) { err = 9; break; }
      while (len) { u32 v; if (bc >= 8) v = bits(8); else { refill(); v = bits(8); } if (mode16) { if (o16 >= c16) { err = 3; break; } O16[o16++] = (u16)v; } else { if (op >= ocap) { err = 3; break; } OUT[op++] = (u8)v; } len--; } }
    else if (type == 3) { err = 11; break; } else if (block16(type)) break;
    blocks++; if (err) break; if (last) { fin = 1; endb = bitpos(); break; }
  }
  res[0] = endb; res[1] = o16; res[2] = mode16 ? 0 : op; res[3] = fin; res[4] = (u32)err; res[5] = blocks; return (u32)res;
}
// First bit position in [from, to) where a dynamic block decodes cleanly as text and the next block header parses too.
EXPORT("find") u32 find(u32 in, u32 n, u32 from, u32 to, u32 scratch, u32 cap16){
  O16 = (u16*)scratch; for (u32 j = 0; j < 32768; j++) O16[j] = (u16)(256 + j);   // the virtual window is only read, so it is set once
  IN = (const u8*)in; inlen = n;
  for (u32 b = from; b < to; b++) {
    u32 by = b >> 3; if (by + 8 > n) break; u64 w; __builtin_memcpy(&w, IN + by, 8); w >>= (b & 7);
    if (w & 1) continue; if (((w >> 1) & 3) != 2) continue;   // not final, dynamic
    if (((w >> 3) & 31) > 29 || ((w >> 8) & 31) > 29) continue;   // at most 286 length codes and 30 distance codes
    ip = by; bb = 0; bc = 0; err = 0; refill(); bits(b & 7);
    bits(3); O16 = (u16*)scratch; c16 = cap16; o16 = 32768; lastMark = 32767; mode16 = 1; textOnly = 1; track = 0;
    if (block16(2) || err) continue;
    refill(); u32 t2 = (u32)((bb >> 1) & 3); if (t2 == 3) continue; if (t2 == 2) { bits(3); u32 nl = bits(5) + 257, nd = bits(5) + 1; if (nl > 286 || nd > 30) continue; }
    return b;
  }
  return 0xffffffffu;
}

// out[j] = p[j] < 256 ? p[j] : win[p[j] - 256]   (in place is fine: out may alias the start of p's bytes? no: separate buffer)
EXPORT("resolve") void resolve(u32 p, u32 n, u32 win, u32 out){ const u16* P = (const u16*)p; const u8* W = (const u8*)win; u8* O = (u8*)out;
  for (u32 j = 0; j < n; j++) { u32 v = P[j]; O[j] = v < 256 ? (u8)v : W[v - 256]; } }
// CRC-32 (zip polynomial), slice-by-8
static u32 CT8[8][256]; static int ctok = 0;
static void crcinit(void){ for (u32 n = 0; n < 256; n++) { u32 c = n; for (int k = 0; k < 8; k++) c = c & 1 ? (c >> 1) ^ 0xEDB88320u : c >> 1; CT8[0][n] = c; } for (u32 n = 0; n < 256; n++) { u32 c = CT8[0][n]; for (int k = 1; k < 8; k++) { c = CT8[0][c & 255] ^ (c >> 8); CT8[k][n] = c; } } ctok = 1; }
EXPORT("crc32") u32 crc32(u32 p, u32 n, u32 crc){ if (!ctok) crcinit(); const u8* s = (const u8*)p; u32 c = ~crc;
  while (n >= 8) { u32 a, b; __builtin_memcpy(&a, s, 4); __builtin_memcpy(&b, s + 4, 4); a ^= c; c = CT8[7][a & 255] ^ CT8[6][(a >> 8) & 255] ^ CT8[5][(a >> 16) & 255] ^ CT8[4][a >> 24] ^ CT8[3][b & 255] ^ CT8[2][(b >> 8) & 255] ^ CT8[1][(b >> 16) & 255] ^ CT8[0][b >> 24]; s += 8; n -= 8; }
  while (n--) c = CT8[0][(c ^ *s++) & 255] ^ (c >> 8); return ~c; }
// Streaming: decode from bit 'start' with a known window (out[0..wl) already holds up to 32 KiB of earlier output) until the
// first block boundary at/after bit 'stop' or the final block. res: [0] end bit, [1] bytes in out (incl. wl), [2] final, [3] err
EXPORT("chunk") u32 chunk(u32 in, u32 n, u32 start, u32 stop, u32 out, u32 wl, u32 cap){
  IN = (const u8*)in; inlen = n; ip = start >> 3; bb = 0; bc = 0; err = 0; refill(); bits(start & 7);
  OUT = (u8*)out; op = wl; ocap = cap; u32 fin = 0, endb = 0, blocks = 0;
  for (;;) {
    u32 p = bitpos(); if (blocks && p >= stop) { endb = p; break; }
    refill(); u32 last = bits(1), type = bits(2);
    if (type == 0) { u32 drop = bc & 7; bits(drop); refill(); u32 len = bits(16), nlen = bits(16); if ((len ^ 0xffff) != nlen) { err = 9; break; } while (len && bc >= 8) { if (op >= ocap) { err = 3; break; } OUT[op++] = (u8)bits(8); len--; } u32 q = ip - (bc >> 3); if (q + len > inlen || op + len > ocap) { err = 10; break; } __builtin_memcpy(OUT + op, IN + q, len); op += len; ip = q + len; bb = 0; bc = 0; }
    else if (type == 3) { err = 11; break; } else if (block(type)) break;
    blocks++; if (err) break; if (last) { fin = 1; endb = bitpos(); break; }
  }
  res[0] = endb; res[1] = op; res[2] = fin; res[3] = (u32)err; return (u32)res;
}
