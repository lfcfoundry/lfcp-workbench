/* Android Chrome gives one tab 128 GB of address room for WebAssembly and reserves each memory's full maximum up front (4 GB when the module names none). The rebuild holds about 110 small memories,
   so the 128 GB was gone after about 30, later ones got no room to grow, and a sort failed with "Unable to grow instance memory" (8 GB phone, Dec 23). Loaded first in each worker, on Android only:
   every memory names a smaller maximum (512 MB; 1 GB for one made by the page code), so all of them fit. No extra memory is used either way. #nowmax = off, #wmax = on everywhere (tests). */
(() => {
  const W = self.WebAssembly; if (!W || self.__memcap) return; self.__memcap = true;
  const CAP = 8192, OWN = 16384;   // 64 KB pages
  const leb = (b, p) => { let r = 0, s = 0, x; do { x = b[p++]; r += (x & 127) * 2 ** s; s += 7; } while (x & 128); return [r, p]; };
  const enc = (n) => { const o = []; do { const x = n % 128; n = Math.floor(n / 128); o.push(n ? x | 128 : x); } while (n); return o; };
  const cap = (src) => {   // the same module bytes with a smaller maximum in the memory section
    const b = src instanceof ArrayBuffer ? new Uint8Array(src) : new Uint8Array(src.buffer, src.byteOffset, src.byteLength); let p = 8;
    while (p < b.length) {
      const id = b[p], at = p; let len; [len, p] = leb(b, p + 1); const end = p + len; if (id !== 5) { if (id === 10) break; p = end; continue; }
      let n, ini, max = Infinity; [n, p] = leb(b, p); if (n !== 1) break; const fl = b[p++]; if (fl > 1) break;   // plain 32-bit memory only
      [ini, p] = leb(b, p); if (fl & 1) [max, p] = leb(b, p); if (max <= CAP || ini > CAP) break;
      const body = [1, 1, ...enc(ini), ...enc(CAP)], sec = [5, ...enc(body.length), ...body], o = new Uint8Array(b.length - (end - at) + sec.length);
      o.set(b.subarray(0, at)); o.set(sec, at); o.set(b.subarray(end), at + sec.length); return o;
    }
    return src;
  };
  const M0 = W.Module, C0 = W.compile.bind(W), I0 = W.instantiate.bind(W), Y0 = W.Memory;
  W.Module = new Proxy(M0, { construct: (T, [x, ...r]) => new T(cap(x), ...r) });
  W.compile = async (x, ...r) => C0(cap(x), ...r); W.instantiate = async (x, ...r) => I0(x instanceof M0 ? x : cap(x), ...r);
  if (W.instantiateStreaming) W.instantiateStreaming = async (r, ...a) => I0(cap(await (await r).arrayBuffer()), ...a); if (W.compileStreaming) W.compileStreaming = async (r, ...a) => C0(cap(await (await r).arrayBuffer()), ...a);
  W.Memory = new Proxy(Y0, { construct: (T, [d]) => new T(d && d.address !== 'i64' && !d.shared && (d.initial || 0) <= OWN && !(d.maximum <= OWN) ? { ...d, maximum: OWN } : d) });
})();
