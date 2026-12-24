#!/bin/sh
# Rebuilds app/f4.wasm from app/f4.c (Ubuntu clang 18.1.3 gives the same bytes).
cd "$(dirname "$0")/app" && clang --target=wasm32 -O3 -msimd128 -mbulk-memory -nostdlib -Wl,--no-entry -Wl,--export-dynamic -Wl,--export=__heap_base -o f4.wasm f4.c
