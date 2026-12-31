/* LFCP format 4: numbers held as decimals -> the reader's own form (a whole number and a count of decimals). Works in f4.wasm's memory. Copyright (c) 2026 LFC Foundry. MIT License.
   clang -O3 -msimd128 --target=wasm32 -nostdlib -Wl,--no-entry -Wl,--import-memory -Wl,--strip-all (must have no data part: check) -o f4cols.wasm f4cols.c */
#include <stdint.h>
/* the table of 1, 10, 100 ... 1e22 comes from the caller: a table in here would land on top of the memory f4.wasm uses */
/* f = fixed decimals (0 = the shortest text). Returns the most decimals used, +256 when some number keeps its own 8 bytes, or 0xffffffff when a fixed number does not come back. An empty cell is not a number. */
__attribute__((export_name("nums"))) uint32_t nums(const double*v,uint32_t n,uint32_t f,int64_t*mv,uint8_t*kv,const double*T){ uint32_t top=0,slow=0; const double F=T[f];
  for(uint32_t i=0;i<n;i++){ double x=v[i]; if(x!=x){ mv[i]=0; kv[i]=255; continue; }
    if(f){ double y=__builtin_nearbyint(x*F); if(!(__builtin_fabs(y)<9007199254740992.0)||y/F!=x) return 0xffffffffu; mv[i]=(int64_t)y; kv[i]=(uint8_t)f; continue; }
    if(__builtin_fabs(x)<9007199254740992.0&&__builtin_trunc(x)==x){ mv[i]=(int64_t)x; kv[i]=0; continue; }
    uint32_t k=1; for(;k<=20;k++){ double t=T[k],y=__builtin_nearbyint(x*t); if(!(__builtin_fabs(y)<1e15)){ k=99; break; } if(y/t==x&&(k<=6||__builtin_fabs(y)>=T[k-6])){ mv[i]=(int64_t)y; break; } }
    if(k>20){ *(double*)&mv[i]=x; kv[i]=254; slow=256; } else { kv[i]=(uint8_t)k; if(k>top)top=k; } }
  if(f)top=f; return top+slow; }
/* whole numbers, empty = the smallest one */
__attribute__((export_name("ints"))) void ints(const int32_t*a,uint32_t n,int64_t*mv,uint8_t*kv){ for(uint32_t i=0;i<n;i++){ int32_t x=a[i]; int e=x==(int32_t)0x80000000; mv[i]=e?0:x; kv[i]=e?255:0; } }
/* codes through a list */
__attribute__((export_name("remap"))) void remap(const uint32_t*a,uint32_t n,const uint32_t*map,uint32_t*o){ for(uint32_t i=0;i<n;i++) o[i]=map[a[i]]; }
