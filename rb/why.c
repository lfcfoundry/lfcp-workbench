// Copyright (c) 2026 LFC Foundry. MIT License.
// Kernels for "what sets this group apart" (rb/why.js). No statics, no stack: every pointer is the caller's, so it can share any memory.
#include <wasm_simd128.h>
#include <stdint.h>
#define X(n) __attribute__((export_name(n)))
// value -> bin: code = 1 + number of edges <= v, 0 = empty. lut[cell] = edges certainly <= every value of that cell
static inline uint32_t bin(double v,const double*E,uint32_t m,const uint8_t*lut,double lo,double f){
  if(v!=v) return 0; double q=(v-lo)*f; uint32_t k=q>0?(q<1023?(uint32_t)q:1023):0; uint32_t c=lut[k]; while(c<m&&v>=E[c])c++; return c+1; }
X("encF") void encF(const double*v,uint32_t n,const double*E,uint32_t m,const uint8_t*lut,double lo,double f,uint8_t*o){ for(uint32_t i=0;i<n;i++)o[i]=bin(v[i],E,m,lut,lo,f); }
X("encI") void encI(const int32_t*v,uint32_t n,const uint8_t*nb,const double*E,uint32_t m,const uint8_t*lut,double lo,double f,uint8_t*o){ for(uint32_t i=0;i<n;i++)o[i]=(nb&&((nb[i>>3]>>(i&7))&1))?0:bin(v[i],E,m,lut,lo,f); }
X("hist") void hist(const uint8_t*c,uint32_t n,uint32_t*h){ uint32_t i=0; for(;i+4<=n;i+=4){h[c[i]]++;h[256+c[i+1]]++;h[512+c[i+2]]++;h[768+c[i+3]]++;} for(;i<n;i++)h[c[i]]++; for(i=0;i<256;i++)h[i]+=h[256+i]+h[512+i]+h[768+i]; }
X("histId") void histId(const uint8_t*c,const int32_t*id,uint32_t n,uint32_t*h){ uint32_t i=0; for(;i+4<=n;i+=4){h[c[id[i]]]++;h[256+c[id[i+1]]]++;h[512+c[id[i+2]]]++;h[768+c[id[i+3]]]++;} for(;i<n;i++)h[c[id[i]]]++; for(i=0;i<256;i++)h[i]+=h[256+i]+h[512+i]+h[768+i]; }
// all pairs of one block of sampled rows: col = nc columns of L codes each (code already times nothing), P = pairs (i, j, kj, out offset)
X("pairs") void pairs(const uint8_t*col,uint32_t L,uint32_t n,const uint32_t*P,uint32_t np,uint32_t*h){
  for(uint32_t p=0;p<np;p++,P+=4){ const uint8_t*a=col+P[0]*L,*b=col+P[1]*L; uint32_t k=P[2],*g=h+P[3],i=0;
    for(;i+4<=n;i+=4){ g[a[i]*k+b[i]]++; g[a[i+1]*k+b[i+1]]++; g[a[i+2]*k+b[i+2]]++; g[a[i+3]*k+b[i+3]]++; } for(;i<n;i++)g[a[i]*k+b[i]]++; } }
// rows whose code is in lo..hi, as bits
X("bits") void bits(const uint8_t*c,uint32_t n,uint32_t lo,uint32_t hi,uint16_t*o){ v128_t L=wasm_u8x16_splat(lo),W=wasm_u8x16_splat(hi-lo); uint32_t i=0;
  for(;i+16<=n;i+=16){ v128_t d=wasm_i8x16_sub(wasm_v128_load(c+i),L); *o++=wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_u8x16_min(d,W),d)); }
  if(i<n){ uint32_t w=0; for(uint32_t k=0;i+k<n;k++) w|=(uint32_t)((uint8_t)(c[i+k]-lo)<=hi-lo)<<k; *o=w; } }
X("and3") uint32_t and3(const uint8_t*a,const uint8_t*b,const uint8_t*c,uint32_t w){ v128_t T=wasm_i64x2_splat(0); uint32_t n=w*8,i=0;
  while(i+16<=n){ v128_t S=wasm_i64x2_splat(0); for(uint32_t k=0;k<31&&i+16<=n;k++,i+=16) S=wasm_i8x16_add(S,wasm_i8x16_popcnt(wasm_v128_and(wasm_v128_and(wasm_v128_load(a+i),wasm_v128_load(b+i)),wasm_v128_load(c+i)))); T=wasm_i32x4_add(T,wasm_u32x4_extadd_pairwise_u16x8(wasm_u16x8_extadd_pairwise_u8x16(S))); }
  uint32_t s=wasm_i32x4_extract_lane(T,0)+wasm_i32x4_extract_lane(T,1)+wasm_i32x4_extract_lane(T,2)+wasm_i32x4_extract_lane(T,3); if(i<n) s+=__builtin_popcountll(*(const uint64_t*)(a+i)&*(const uint64_t*)(b+i)&*(const uint64_t*)(c+i)); return s; }
X("eq16") void eq16(const uint16_t*c,uint32_t n,uint32_t x,uint16_t*o){ v128_t V=wasm_i16x8_splat(x); uint32_t i=0;
  for(;i+16<=n;i+=16) *o++=wasm_i8x16_bitmask(wasm_i8x16_narrow_i16x8(wasm_i16x8_eq(wasm_v128_load(c+i),V),wasm_i16x8_eq(wasm_v128_load(c+i+8),V)));
  if(i<n){ uint32_t w=0; for(uint32_t k=0;i+k<n;k++) w|=(uint32_t)(c[i+k]==x)<<k; *o=w; } }
X("eq32") void eq32(const uint32_t*c,uint32_t n,uint32_t x,uint16_t*o){ v128_t V=wasm_i32x4_splat(x); uint32_t i=0;
  for(;i+16<=n;i+=16){ v128_t a=wasm_i16x8_narrow_i32x4(wasm_i32x4_eq(wasm_v128_load(c+i),V),wasm_i32x4_eq(wasm_v128_load(c+i+4),V)),b=wasm_i16x8_narrow_i32x4(wasm_i32x4_eq(wasm_v128_load(c+i+8),V),wasm_i32x4_eq(wasm_v128_load(c+i+12),V)); *o++=wasm_i8x16_bitmask(wasm_i8x16_narrow_i16x8(a,b)); }
  if(i<n){ uint32_t w=0; for(uint32_t k=0;i+k<n;k++) w|=(uint32_t)(c[i+k]==x)<<k; *o=w; } }
