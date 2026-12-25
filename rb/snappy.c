// Snappy raw block decoder for Parquet pages (own code from the public format description: https://github.com/google/snappy/blob/main/format_description.txt). MIT, Copyright (c) 2026 LFC Foundry.
// (Dec 23) fast paths: short literals and copies move 16 or 8 bytes at a time (the caller leaves 64 spare bytes after the output and the input sits before the output in memory),
// long ones use memory.copy. Build: clang --target=wasm32 -O3 -nostdlib -msimd128 -mbulk-memory -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=base -Wl,--export=unsnap -Wl,--strip-all snappy.c -o snappy.wasm
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned int u32; typedef unsigned long long u64;
extern u8 __heap_base;
u8 *base(void) { return &__heap_base; }
static inline void c16(u8 *o, const u8 *p) { wasm_v128_store(o, wasm_v128_load(p)); }
static inline void c8(u8 *o, const u8 *p) { u64 x; __builtin_memcpy(&x, p, 8); __builtin_memcpy(o, &x, 8); }
// src at s (n bytes), output to d (cap bytes). Returns output length, or -1 on a bad block.
int unsnap(const u8 *s, int n, u8 *d, int cap) {
  const u8 *p = s, *e = s + n; u32 len = 0; int sh = 0; u8 c;
  do { if (p >= e) return -1; c = *p++; len |= (u32)(c & 127) << sh; sh += 7; } while (c & 128);
  if ((int)len > cap) return -1;
  u8 *o = d, *oe = d + len;
  while (p < e) {
    u32 tag = *p++, l, off;
    switch (tag & 3) {
      case 0: l = tag >> 2;
        if (l < 16) { l++; if (p + l > e || o + l > oe) return -1; c16(o, p); p += l; o += l; continue; }
        if (l >= 60) { u32 nb = l - 59; if (p + nb > e) return -1; l = 0; for (u32 i = 0; i < nb; i++) l |= (u32)p[i] << (8 * i); p += nb; } l++;
        if (p + l > e || o + l > oe) return -1; __builtin_memcpy(o, p, l); p += l; o += l; continue;
      case 1: if (p >= e) return -1; l = ((tag >> 2) & 7) + 4; off = ((tag >> 5) << 8) | *p++; break;
      case 2: if (p + 2 > e) return -1; l = (tag >> 2) + 1; off = p[0] | (p[1] << 8); p += 2; break;
      default: if (p + 4 > e) return -1; l = (tag >> 2) + 1; off = p[0] | (p[1] << 8) | (p[2] << 16) | ((u32)p[3] << 24); p += 4;
    }
    if (off == 0 || off > (u32)(o - d) || o + l > oe) return -1;
    const u8 *q = o - off;
    if (off >= 16) { if (l <= 16) c16(o, q); else if (l <= 64) { for (u32 i = 0; i < l; i += 16) c16(o + i, q + i); } else __builtin_memcpy(o, q, l); }
    else if (off >= 8) { for (u32 i = 0; i < l; i += 8) c8(o + i, q + i); }
    else for (u32 i = 0; i < l; i++) o[i] = q[i];
    o += l;
  }
  return o == oe ? (int)len : -1;
}
