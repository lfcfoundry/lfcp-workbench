// rb/place.c: CSV lines from each owner into view order (the coordinator's only per-line work in a sorted-view CSV export)
// clang --target=wasm32 -O3 -mbulk-memory -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=1048576 -Wl,--max-memory=4294967296 -Wl,-z,stack-size=65536 -Wl,--export=place -Wl,--export=base -Wl,--strip-all place.c -o place.wasm
typedef unsigned char u8;
extern unsigned char __heap_base;
unsigned base(void) { return (unsigned)&__heap_base; }
unsigned place(const u8 *own, int m, const int *const *lensP, const u8 *const *srcP, int *cur, unsigned *off, u8 *out) {
  u8 *o0 = out;
  for (int i = 0; i < m; i++) { int o = own[i]; int L = lensP[o][cur[o]++]; __builtin_memcpy(out, srcP[o] + off[o], L); off[o] += L; out += L; }
  return (unsigned)(out - o0);
}
