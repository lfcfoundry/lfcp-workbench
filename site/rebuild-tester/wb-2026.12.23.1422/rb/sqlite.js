// LFCP Workbench rebuild: SQLite files read here, not by the current engine (Dec 23, thread "Open SQLite files fast with links").
// The reader below is the current engine's own (app/worker.js makeSqlite + its wasm leaf-page decoder, copied unchanged). Leaf pages go straight to CSV bytes in memory
// and stream into the rebuild's reader (rb/worker.js doImport), as an unpacked .gz does: no CSV file, no current engine. Every table's columns, row counts and links
// (declared foreign keys, and links found from the data when none are declared) are read at open and sent to the page.
'use strict';
self.RbSqlite = (() => {
  function makeSqlite(readBlock, blkBytes) {   // blkBytes (Dec 23): read size; the table list and page tree are read in 64 KB pieces, not 4 MB
    const BLK = blkBytes || 1 << 22; let blkNo = -1, blk = null, ps = 0, U = 0, enc = 1, walMode = false, npages = 0, fileSize = 0;
    async function page(n) {   // Uint8Array view of page n (1-based); cached 4 MB block
      const off = (n - 1) * ps, b = Math.floor(off / BLK), e = Math.floor((off + ps - 1) / BLK);
      if (b === e) { if (b !== blkNo) { blk = await readBlock(b * BLK, BLK); blkNo = b; } const sub = blk.subarray(off - b * BLK, off - b * BLK + ps); if (sub.length < ps) throw new Error('page ' + n + ' is past the end of the file'); return sub; }
      const r = await readBlock(off, ps); if (r.length < ps) throw new Error('page ' + n + ' is past the end of the file'); return r;
    }
    const u16 = (p, o) => (p[o] << 8) | p[o + 1], u32 = (p, o) => ((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0;
    function varint(p, o) { let v = 0; for (let i = 0; i < 8; i++) { const c = p[o + i]; v = v * 128 + (c & 127); if (c < 128) return [v, i + 1]; } return [v * 256 + p[o + 8], 9]; }   // 9th byte uses all 8 bits (exact up to 2^53)
    async function open() {
      const h = await readBlock(0, 100); if (h.length < 100 || String.fromCharCode(...h.subarray(0, 15)) !== 'SQLite format 3') throw new Error('This is not an SQLite database file.');
      ps = u16(h, 16); if (ps === 1) ps = 65536; if (ps < 512 || (ps & (ps - 1))) throw new Error('This SQLite file has an invalid page size.');
      U = ps - h[20]; enc = u32(h, 56) || 1; walMode = h[18] === 2 && h[19] === 2; npages = u32(h, 28);
      return { pageSize: ps, encoding: enc, wal: walMode, pages: npages, reserved: h[20] };
    }
    const dec8 = new TextDecoder('utf-8'), dec16 = (le) => new TextDecoder(le ? 'utf-16le' : 'utf-16be');
    async function payloadOf(p, o, plen, isIndex, tableLeafOnly) {   // returns the whole payload bytes, following overflow pages
      const maxLocal = isIndex ? ((U - 12) * 64 / 255 | 0) - 23 : U - 35, minLocal = ((U - 12) * 32 / 255 | 0) - 23;
      if (plen <= maxLocal) return p.subarray(o, o + plen);
      let local = minLocal + ((plen - minLocal) % (U - 4)); if (local > maxLocal) local = minLocal;
      const out = new Uint8Array(plen); out.set(p.subarray(o, o + local), 0); let got = local, next = u32(p, o + local);
      while (got < plen && next) { const op = await page(next); const take = Math.min(U - 4, plen - got); out.set(op.subarray(4, 4 + take), got); got += take; next = u32(op, 0); }
      return out;
    }
    function decodeRecord(b, ncol, rowid, aliasIdx, st) {   // -> array of JS values (null, number, bigint, string, Uint8Array length marker)
      const [hlen, hn] = varint(b, 0); const types = []; let o = hn; while (o < hlen) { const [t, n] = varint(b, o); types.push(t); o += n; }
      let d = hlen; const out = new Array(ncol).fill(null);
      for (let i = 0; i < types.length; i++) {
        const t = types[i]; let v = null, len = 0;
        if (t === 0) v = null; else if (t >= 1 && t <= 6) { len = t === 5 ? 6 : t === 6 ? 8 : t; if (len <= 6) { let x = b[d] & 128 ? -1 : 0; for (let k = 0; k < len; k++) x = x * 256 + b[d + k]; if (b[d] & 128) { x = 0; for (let k = 0; k < len; k++) x = x * 256 + b[d + k]; x -= Math.pow(2, 8 * len); } v = x; } else { let x = 0n; for (let k = 0; k < 8; k++) x = (x << 8n) | BigInt(b[d + k]); if (x >= (1n << 63n)) x -= (1n << 64n); v = (x >= -9007199254740991n && x <= 9007199254740991n) ? Number(x) : x; } }
        else if (t === 7) { len = 8; v = new DataView(b.buffer, b.byteOffset + d, 8).getFloat64(0, false); }
        else if (t === 8) v = 0; else if (t === 9) v = 1;
        else if (t >= 12) { if (t & 1) { len = (t - 13) >> 1; const sl = b.subarray(d, d + len); v = enc === 1 ? dec8.decode(sl) : dec16(enc === 2).decode(sl); } else { len = (t - 12) >> 1; v = null; st.blobs++; } }
        d += len; if (i < ncol) out[i] = v;
      }
      if (aliasIdx >= 0 && out[aliasIdx] === null) out[aliasIdx] = rowid;
      return out;
    }
    async function walkTable(root, onRecord, cols, aliasIdx, st, withoutRowid) {
      const stack = [root];
      const visit = async (n) => {
        const p = await page(n), hb = n === 1 ? 100 : 0, type = p[hb], nc = u16(p, hb + 3);
        if (type === 0x0d) { const base = hb + 8; for (let i = 0; i < nc; i++) { let o = u16(p, base + 2 * i); const [pl, a] = varint(p, o); o += a; const [rid, b2] = varint(p, o); o += b2; onRecord(decodeRecord(await payloadOf(p, o, pl, false), cols, rid, aliasIdx, st)); } }
        else if (type === 0x05) { const base = hb + 12; for (let i = 0; i < nc; i++) { const o = u16(p, base + 2 * i); await visit(u32(p, o)); } await visit(u32(p, hb + 8)); }
        else if (type === 0x0a) { const base = hb + 8; for (let i = 0; i < nc; i++) { let o = u16(p, base + 2 * i); const [pl, a] = varint(p, o); o += a; onRecord(decodeRecord(await payloadOf(p, o, pl, true), cols, 0, -1, st)); } }
        else if (type === 0x02) { const base = hb + 12; for (let i = 0; i < nc; i++) { let o = u16(p, base + 2 * i); const child = u32(p, o); o += 4; const [pl, a] = varint(p, o); o += a; await visit(child); onRecord(decodeRecord(await payloadOf(p, o, pl, true), cols, 0, -1, st)); } await visit(u32(p, hb + 8)); }
        else throw new Error('Unexpected SQLite page type ' + type + ' on page ' + n + '.');
      };
      await visit(root);
    }
    function parseCreate(sql) {   // column names and the rowid-alias column index from CREATE TABLE text
      const open = sql.indexOf('('); if (open < 0) return null; let depth = 0, close = -1, q = null;
      for (let i = open; i < sql.length; i++) { const c = sql[i]; if (q) { if (c === q) q = null; continue; } if (c === '"' || c === "'" || c === '`') q = c; else if (c === '[') q = ']'; else if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) { close = i; break; } } }
      if (close < 0) return null; const body = sql.slice(open + 1, close), segs = []; let cur = '', d2 = 0, q2 = null;
      for (const c of body) { if (q2) { cur += c; if (c === q2) q2 = null; continue; } if (c === '"' || c === "'" || c === '`') { q2 = c; cur += c; continue; } if (c === '[') { q2 = ']'; cur += c; continue; } if (c === '(') d2++; if (c === ')') d2--; if (c === ',' && d2 === 0) { segs.push(cur); cur = ''; } else cur += c; }
      segs.push(cur); const names = []; let alias = -1; const tail = sql.slice(close + 1);
      for (const sraw of segs) { const s = sraw.trim(); if (/^(constraint|primary\s+key|unique|check|foreign\s+key)\b/i.test(s)) continue;
        const m = /^(?:"((?:[^"]|"")*)"|`([^`]*)`|\[([^\]]*)\]|'([^']*)'|([^\s(]+))\s*([\s\S]*)$/.exec(s); if (!m) continue; const nm = (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2] ?? m[3] ?? m[4] ?? m[5]); const rest = m[6] || '';
        if (/^integer\s+primary\s+key\b(?!\s+desc)/i.test(rest) || /^integer\s+(?:constraint\s+\S+\s+)?primary\s+key\b/i.test(rest)) alias = names.length; names.push(nm); }
      return { names, alias, withoutRowid: /without\s+rowid/i.test(tail) };
    }
    async function tables() {   // sqlite_master rows -> [{name, root, sql}] for real tables
      const out = [], st = { blobs: 0 };
      await walkTable(1, (r) => { if (r[0] === 'table' && r[3] > 0 && typeof r[4] === 'string' && !/^sqlite_/i.test(r[1]) && !/^\s*create\s+virtual/i.test(r[4])) out.push({ name: r[1], root: Number(r[3]), sql: r[4] }); }, 5, -1, st);
      for (const t of out) { const c = parseCreate(t.sql); if (c) Object.assign(t, c); }
      return out.filter((t) => t.names && t.names.length);
    }
    async function leafPages(root) {   // number of leaf pages (walks interior pages only), a size estimate
      let level = [root], depth = 0;
      for (;;) { const p0 = await page(level[0]), hb = level[0] === 1 ? 100 : 0, t = p0[hb]; if (t === 0x0d || t === 0x0a) return level.length; const next = [];
        for (const n of level) { const p = await page(n), h = n === 1 ? 100 : 0, nc = u16(p, h + 3), base = h + 12; for (let i = 0; i < nc; i++) next.push(u32(p, u16(p, base + 2 * i))); next.push(u32(p, h + 8)); } level = next; if (++depth > 12) return level.length; }
    }
    const csvq = (s) => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    async function exportCsv(t, put) {
      const st = { blobs: 0, rows: 0 }; let buf = 'name'.length ? t.names.map(csvq).join(',') + '\n' : '';
      const nc = t.names.length;
      await walkTable(t.root, (r) => { let line = ''; for (let i = 0; i < nc; i++) { const v = r[i]; if (i) line += ','; if (v === null || v === undefined) continue; line += typeof v === 'string' ? csvq(v) : String(v); } buf += line + '\n'; st.rows++; if (buf.length > (1 << 20)) { put(buf); buf = ''; } }, nc, t.alias, st, t.withoutRowid);
      put(buf); return st;
    }
    return { open, tables, leafPages, exportCsv, walkTable, payloadOf, page, get info() { return { pageSize: ps, encoding: enc, reserved: ps - U }; } };
  }
  // Fast path: table-leaf pages are decoded in wasm (sq.c). wasmBytes: the compiled module bytes.
  async function leafList(S, t) { const { page } = S;
        let level = [t.root]; for (let d = 0; ; d++) { const p0 = await page(level[0]), hb = level[0] === 1 ? 100 : 0; if (p0[hb] === 0x0d) break; if (p0[hb] !== 0x05 || d > 12) throw new Error('Unexpected SQLite page type ' + p0[hb] + '.'); const next = []; for (const n of level) { const p = await page(n), h = n === 1 ? 100 : 0, c = (p[h + 3] << 8) | p[h + 4]; for (let i = 0; i < c; i++) { const o = (p[h + 12 + 2 * i] << 8) | p[h + 13 + 2 * i]; next.push(((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0); } next.push(((p[h + 8] << 24) | (p[h + 9] << 16) | (p[h + 10] << 8) | p[h + 11]) >>> 0); } level = next; }
    return level; }
  async function exportCsvFast(S, t, wasmBytes, putBytes, opt) {   // opt (Dec 23): { leaves: this range of leaf pages, noHeader }; wasmBytes may be a compiled module
    const { page, info } = S; let X; const ps = info.pageSize, U = ps - info.reserved;
    const inst = new WebAssembly.Instance(wasmBytes instanceof WebAssembly.Module ? wasmBytes : new WebAssembly.Module(wasmBytes), { env: { fmt_double: (x, dst) => { const s = String(x); const m = new Uint8Array(X.memory.buffer, dst, s.length + 1); for (let i = 0; i < s.length; i++) m[i] = s.charCodeAt(i); return s.length; } } }); X = inst.exports;
    const OUTCAP = 16 << 20, budget = 8 << 20, bp = Math.max(1, Math.floor(budget / ps)); const pg = X.alloc(bp * ps), out = X.alloc(OUTCAP);
    const nc = t.names.length; X.setup(pg, out, OUTCAP, ps, U, nc, t.alias >= 0 ? t.alias : 0xFFFFFFF, info.encoding);
    const flush = () => { const n = X.out_len(); if (n) { putBytes(new Uint8Array(X.memory.buffer, out, n).slice()); X.out_reset(); } };
    const enc = new TextEncoder(); if (!(opt && opt.noHeader)) putBytes(enc.encode(t.names.map((n) => (/[",\r\n]/.test(n) ? '"' + n.replace(/"/g, '""') + '"' : n)).join(',') + '\n'));
    // leaf pages in order (interior pages only are read here)
    const level = opt && opt.leaves ? opt.leaves : await leafList(S, t);
    let ovPtr = 0, ovCap = 0;
    for (let at = 0, nb = opt && opt.first ? Math.min(bp, opt.first) : bp; at < level.length; at += nb, nb = Math.min(bp, nb * 4)) {   /* opt.first: a few pages first, so the reader gets its first rows at once */
      const n = Math.min(nb, level.length - at); for (let i = 0; i < n; i++) new Uint8Array(X.memory.buffer, pg + i * ps, ps).set(await page(level[at + i]));
      let pi = 0, cell = 0;
      for (;;) {
        X.run(pi, n, cell); flush(); const s = X.get_status(); if (s === 0) break;
        if (s === 1) { pi = X.get_ov_page(); cell = X.get_ov_cell(); continue; }
        if (s === 3) {
          pi = X.get_ov_page(); cell = X.get_ov_cell(); const plen = X.get_ov_plen(), off = X.get_ov_off(), maxL = U - 35, minL = (((U - 12) * 32 / 255) | 0) - 23; let local = minL + ((plen - minL) % (U - 4)); if (local > maxL) local = minL;
          if (plen > ovCap) { ovCap = Math.max(plen, ovCap * 2, 1 << 16); ovPtr = X.alloc(ovCap); }
          const src = new Uint8Array(X.memory.buffer, pg + pi * ps + off, local).slice(); let got = local; const dstOv = () => new Uint8Array(X.memory.buffer, ovPtr, plen); dstOv().set(src, 0);
          const u32 = (p, o) => ((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0; let nx = u32(new Uint8Array(X.memory.buffer, pg + pi * ps + off + local, 4), 0);
          while (got < plen && nx) { const op = await page(nx), take = Math.min(U - 4, plen - got); dstOv().set(op.subarray(4, 4 + take), got); got += take; nx = u32(op, 0); }
          let r = X.emit_payload(ovPtr, plen, X.get_ov_rowid_lo(), X.get_ov_rowid_hi()); if (r === 1) { flush(); r = X.emit_payload(ovPtr, plen, X.get_ov_rowid_lo(), X.get_ov_rowid_hi()); } if (r) throw new Error('A row in this SQLite table could not be read.');
          cell++; continue;
        }
        throw new Error('This SQLite table has pages that could not be read (page type or size).');
      }
    }
    flush(); return { rows: X.get_rows(), blobs: X.get_blobs() };
  }

  const SQ_WASM = Uint8Array.from(atob('AGFzbQEAAAABNAhgAnx/AX9gAX8Bf2AIf39/f39/f38AYAABf2AAAGADf39/AX9gA39/fgF/YAR/f39/AX8CEgEDZW52CmZtdF9kb3VibGUAAAMREAECAwQDAwMDAwMDAwMFBgcEBQFwAQEBBQQBAIACBg8CfwFBgIoEC38AQYCKBAsH0gERBm1lbW9yeQIABWFsbG9jAAELX19oZWFwX2Jhc2UDAQVzZXR1cAACB291dF9sZW4AAwlvdXRfcmVzZXQABAlnZXRfYmxvYnMABQhnZXRfcm93cwAGCmdldF9zdGF0dXMABwtnZXRfb3ZfcGFnZQAIC2dldF9vdl9jZWxsAAkLZ2V0X292X3BsZW4ACgpnZXRfb3Zfb2ZmAAsPZ2V0X292X3Jvd2lkX2xvAAwPZ2V0X292X3Jvd2lkX2hpAA0DcnVuAA4MZW1pdF9wYXlsb2FkABAK3iwQXQEDf0EAIQFBAEEAKAK4iYCAACICQYCKhIAAIAIbQQ9qQXBxIgIgAGoiADYCuImAgAACQAJAIABB//8DakEQdiIAPwAiA00NACAAIANrQABBf0YNAQsgAiEBCyABC3AAQQAgATYCwImAgABBACAANgK8iYCAAEEAIAI2AsSJgIAAQQAgAzYCyImAgABBACAENgLMiYCAAEEAIAU2AtCJgIAAQQAgBjYC1ImAgABBAEEANgLYiYCAAEEAQQA2AtyJgIAAQQBBADYC4ImAgAALCwBBACgC2ImAgAALDQBBAEEANgLYiYCAAAsLAEEAKALciYCAAAsLAEEAKALgiYCAAAsLAEEAKALkiYCAAAsLAEEAKALoiYCAAAsLAEEAKALsiYCAAAsLAEEAKALwiYCAAAsLAEEAKAL0iYCAAAsLAEEAKAL4iYCAAAsLAEEAKAL8iYCAAAvlBwQHfwF+AX8BfkEAQQA2AuSJgIAAAkAgACABTw0AA0ACQEEAKAK8iYCAACIDQQAoAsiJgIAAIABsIgRqIgUtAABBDUYNAEEAIAA2AuiJgIAAQQBBAjYC5ImAgAAMAgsCQCACIAUtAANBCHQgBUEEai0AAHIiBk8NACADIAQgAkEBdGpqQQlqIQMDQCAFIANBf2otAABBCHQgAy0AAHIiB2oiCCwAACIJQf8Aca0hCkEBIQQCQAJAIAlBf0wNAEEBIQkMAQsgCkIHhiAILAABIgtB/wBxrYQhCkECIQkgC0F/Sg0AIApCB4YgCCwAAiILQf8Aca2EIQpBAyEJIAtBf0oNACAKQgeGIAgsAAMiC0H/AHGthCEKQQQhCSALQX9KDQAgCkIHhiAILAAEIgtB/wBxrYQhCkEFIQkgC0F/Sg0AIApCB4YgCCwABSILQf8Aca2EIQpBBiEJIAtBf0oNACAKQgeGIAgsAAYiC0H/AHGthCEKQQchCSALQX9KDQAgCkIHhiAILAAHIgtB/wBxrYQhCkEIIQkgC0F/Sg0AIApCCIYgCDEACIQhCkEJIQkLIAUgCSAHaiIJaiIILAAAIgdB/wBxrSEMAkAgB0F/Sg0AIAxCB4YgCCwAASIHQf8Aca2EIQxBAiEEIAdBf0oNACAMQgeGIAgsAAIiB0H/AHGthCEMQQMhBCAHQX9KDQAgDEIHhiAILAADIgdB/wBxrYQhDEEEIQQgB0F/Sg0AIAxCB4YgCCwABCIHQf8Aca2EIQxBBSEEIAdBf0oNACAMQgeGIAgsAAUiB0H/AHGthCEMQQYhBCAHQX9KDQAgDEIHhiAILAAGIgdB/wBxrYQhDEEHIQQgB0F/Sg0AIAxCB4YgCCwAByIHQf8Aca2EIQxBCCEEIAdBf0oNACAMQgiGIAgxAAiEIQxBCSEECyAEIAlqIQQCQCAKQQAoAsyJgIAAQV1qrVgNAEEAIAA2AuiJgIAAQQBBAzYC5ImAgABBACACNgLsiYCAAEEAIAo+AvCJgIAAQQAgBDYC9ImAgABBACAMNwP4iYCAAAwECwJAIAogBK18QQA1AsiJgIAAWA0AQQAgADYC6ImAgABBAEECNgLkiYCAAAwECwJAAkACQCAFIARqIAqnIAwQj4CAgABBf2oOAgABAgtBACAANgLoiYCAAEEAQQE2AuSJgIAAQQAgAjYC7ImAgAAMBQtBACAANgLoiYCAAEEAQQI2AuSJgIAAQQAgAjYC7ImAgAAMBAsgA0ECaiEDIAYgAkEBaiICRw0ACwtBACECIABBAWoiACABRw0ACyABIQALIAAgASAAIAFJGwuIIggEfwF+A38Bfgh/AX4EfAN/I4CAgIAAQSBrIgMkgICAgABBASEEAkAgAUEBdEEAKALYiYCAACIFakEAKALQiYCAACIGQQV0akHAAGpBACgCxImAgABLDQAgACwAACIEQf8Aca0hB0EBIQgCQCAEQX9KDQAgB0IHhiAALAABIgRB/wBxrYQhB0ECIQggBEF/Sg0AIAdCB4YgACwAAiIEQf8Aca2EIQdBAyEIIARBf0oNACAHQgeGIAAsAAMiBEH/AHGthCEHQQQhCCAEQX9KDQAgB0IHhiAALAAEIgRB/wBxrYQhB0EFIQggBEF/Sg0AIAdCB4YgACwABSIEQf8Aca2EIQdBBiEIIARBf0oNACAHQgeGIAAsAAYiBEH/AHGthCEHQQchCCAEQX9KDQAgB0IHhiAALAAHIgRB/wBxrYQhB0EIIQggBEF/Sg0AIAdCCIYgADEACIQhB0EJIQgLQQIhBCAHIAGtVg0AIAcgCK1UDQACQAJAAkAgCCAHpyIJTw0AIAYNAQtBACEKDAELIAIgAkI/hyIHhSAHfSELIANBfGohDCADQX9qIQ1BACEKIAkhDgNAIAAgCGoiBiwAACIEQf8Aca0hBwJAAkAgBEF/TA0AQQEhDwwBCyAHQgeGIAYsAAEiBEH/AHGthCEHQQIhDyAEQX9KDQAgB0IHhiAGLAACIgRB/wBxrYQhB0EDIQ8gBEF/Sg0AIAdCB4YgBiwAAyIEQf8Aca2EIQdBBCEPIARBf0oNACAHQgeGIAYsAAQiBEH/AHGthCEHQQUhDyAEQX9KDQAgB0IHhiAGLAAFIgRB/wBxrYQhB0EGIQ8gBEF/Sg0AIAdCB4YgBiwABiIEQf8Aca2EIQdBByEPIARBf0oNACAHQgeGIAYsAAciBEH/AHGthCEHQQghDyAEQX9KDQAgB0IIhiAGMQAIhCEHQQkhDwsCQAJAIAoNACAFIRAMAQtBACAFQQFqIhA2AtiJgIAAQQAoAsCJgIAAIAVqQSw6AAALAkACQAJAAkAgB0IAUg0AAkAgCkEAKALUiYCAAEYNACAQIQUgDiERDAQLAkAgAkJ/VQ0AQQAoAsCJgIAAIBBqQS06AAAgEEEBaiEQDAILIAJCAFINASADQTA6AABBASEEDAILAkACQAJAIAdCBlYNAAJAQQZBCCAHpyAHQgZRGyAHQgVRGyIFIA5qIhEgAU0NAEECIQQMCQsgBUEDcSEGIAAgDmoiEiwAAEEHdawhB0EAIQQCQCAFQX9qQQNJDQAgBUEMcSETQQAhBANAIAdCEIYgEiAEaiIFMQAAQgiGhCAFQQFqMQAAhEIQhiAFQQJqMQAAQgiGhCAFQQNqMQAAhCEHIBMgBEEEaiIERw0ACwsCQCAGRQ0AIAAgDiAEamohBQNAIAdCCIYgBTEAAIQhByAFQQFqIQUgBkF/aiIGDQALCwJAIAdCf1UNAEEAKALAiYCAACAQakEtOgAAIBBBAWohEAwCCyAHQgBSDQEgA0EwOgAAQQEhBAwCCwJAAkACQAJAAkACQAJAIAdCeXwiFEICVg0AAkACQAJAIBSnDgMAAQIACwJAIA5BCGoiESABTQ0AQQIhBAwRCwJAAkAgACAOaiIFMQAAQhCGIAVBAWoxAABCCIaEIAVBAmoxAACEQhCGIAVBA2oxAABCCIaEIAVBBGoxAACEQhCGIAVBBWoxAABCCIaEIAVBBmoxAACEQgiGIAVBB2oxAACEvyIVIBViDQAgFZogFSAVRAAAAAAAAAAAYyIOGyIWRAAAAAAAAPB/Yg0BC0EAIBVBACgCwImAgAAgEGoQgICAgABBACgC2ImAgABqIgU2AtiJgIAADA4LAkAgFkQAAAAAAAAAAGINAEEAIBBBAWoiBTYC2ImAgABBACgCwImAgAAgEGpBMDoAAAwOCyAWRAAANCb1awxDZg0DIBZE8WjjiLX45D5jDQNBACESQYCIgIAAIQVBASEEQQAhBgJAA0AgFiAFKwMAIheiIhhEAAA0JvVrDENmDQECQAJAIBhEAAAAAAAA4D+gIhiZRAAAAAAAAOBDY0UNACAYsCEHDAELQoCAgICAgICAgH8hBwsCQCAHuSAXoyAWYg0AQQAhEwJAIAdQDQADQCADIBNqIAcgB0IKgCIUQgp+fadBMHI6AAAgE0EBaiETIAdCCVYhBSAUIQcgBQ0ACwsCQAJAIA4NACAQIQUMAQtBACAQQQFqIgU2AtiJgIAAQQAoAsCJgIAAIBBqQS06AAALAkAgBg0AIBNBAUgNEUEAKALAiYCAACEQAkACQCATQQNxIgYNACATIQQMAQsgEyEEA0AgECAFaiANIARqLQAAOgAAIAVBAWohBSAEQX9qIQQgBkF/aiIGDQALCyATQQRJDQwDQCAQIAVqIgZBA2ogDCAEaiISLQAAOgAAIAYgEkEDai0AADoAACAGQQFqIBJBAmotAAA6AAAgBkECaiASQQFqLQAAOgAAIAVBBGohBSAEQX1qIQYgBEF8aiEEIAZBAUsNAAwNCwsCQAJAIBMgBmsiDkEBSA0AQQAoAsCJgIAAIRAgEyAGTA0KAkACQCAOQQNxDQAgEyESDAELIBMgEmpBA3EhDiATIRIDQCAQIAVqIA0gEmotAAA6AAAgBUEBaiEFIBJBf2ohEiAOQX9qIg4NAAsLIAYgE2tBfE0NAQwKC0EAKALAiYCAACIQIAVqIgRBMDoAAEEAIAVBAmoiBTYC2ImAgAAgBEEBakEuOgAAAkAgDkF/Sg0AIBAgBWpBMCAGIBNrIgRBASAEQQFKGyIE/AsAQQAgBSAEaiIFNgLYiYCAAAsgE0EBSA0LAkACQCATQQNxIgYNACATIQQMAQsgEyEEA0AgECAFaiANIARqLQAAOgAAIAVBAWohBSAEQX9qIQQgBkF/aiIGDQALCyATQQRJDQoDQCAQIAVqIgZBA2ogDCAEaiISLQAAOgAAIAYgEkEDai0AADoAACAGQQFqIBJBAmotAAA6AAAgBkECaiASQQFqLQAAOgAAIAVBBGohBSAEQX1qIQYgBEF8aiEEIAZBAUsNAAwLCwsDQCAQIAVqIhNBA2ogDCASaiIOLQAAOgAAIBMgDkEDai0AADoAACATQQFqIA5BAmotAAA6AAAgE0ECaiAOQQFqLQAAOgAAIAVBBGohBSASQXxqIhIgBkoNAAwJCwsgBEEBaiEEIBJBA2ohEiAFQQhqIQUgBkEBaiIGQRdHDQALC0EAIBVBACgCwImAgAAgEGoQgICAgABBACgC2ImAgABqIgU2AtiJgIAADA0LQQAgEEEBaiIFNgLYiYCAAEEAKALAiYCAACAQakEwOgAAIA4hEQwMC0EAIBBBAWoiBTYC2ImAgABBACgCwImAgAAgEGpBMToAACAOIREMCwtBAiEEIAdCDFQNDSAOIAdC9P///x98QgGIpyIZaiIRIAFLDQ0CQAJAIAdCAYNQDQAgGUUNAUEAIRMgACAOaiIaIQUgGSESA0BBASEEAkACQCAFLQAAQXZqIgYOIwEAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAABAAsgEyEECwJAAkAgBg4jAQAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAEACyAFQQFqIQUgBCETIBJBf2oiEg0BCwtBACgCwImAgAAhBgJAIAQNACAZQQNxIRNBACEEAkACQCAZQQRPDQAgECEFDAELIAYgEGohGyAZQXxxIRlBACEEA0AgGyAEaiIFIBogBGoiEi0AADoAACAFQQFqIBJBAWotAAA6AAAgBUECaiASQQJqLQAAOgAAIAVBA2ogEkEDai0AADoAACAZIARBBGoiBEcNAAsgECAEaiEFCwJAIBNFDQAgACAOIARqaiEEA0AgBiAFaiAELQAAOgAAIARBAWohBCAFQQFqIQUgE0F/aiITDQALC0EAIAU2AtiJgIAADA0LIAYgEGpBIjoAACAZQQFxIRsgEEEBaiEEQQAhEgJAIBlBAUcNAAwECyAZQX5xIQ5BACESA0ACQCAaIBJqIhMtAAAiBUEiRw0AIAYgBGpBIjoAACAEQQFqIQQgEy0AACEFCyAGIARqIAU6AAAgBEEBaiEFAkAgE0EBaiIQLQAAIhNBIkcNACAGIAVqQSI6AAAgBEECaiEFIBAtAAAhEwsgBiAFaiATOgAAIAVBAWohBCAOIBJBAmoiEkYNBAwACwtBAEEAKALciYCAAEEBajYC3ImAgAALIBAhBQwKC0EAIBVBACgCwImAgAAgEGoQgICAgABBACgC2ImAgABqIgU2AtiJgIAADAkLAkAgG0UNAAJAAkAgGiASaiITLQAAIhJBIkYNACAEIQUMAQsgBiAEakEiOgAAIARBAWohBSATLQAAIRILIAYgBWogEjoAACAFQQFqIQQLQQAgBUECaiIFNgLYiYCAACAGIARqQSI6AAAMCAsgECAFakEuOgAAIAVBAWohBQNAIBAgBWogAyAEakF+ai0AADoAACAFQQFqIQUgBEF/aiIEQQFKDQALC0EAIAU2AtiJgIAACyAQQX9qIQQCQANAIAQgBWotAAAiBkEwRw0BQQAgBUF/aiIFNgLYiYCAAAwACwsgBkEuRw0FIAVBf2ohBQtBACAFNgLYiYCAAAwECyAHIAdCP4ciFIUgFH0hB0EAIQQDQCADIARqIAcgB0IKgCIUQgp+fadBMHI6AAAgBEEBaiEEIAdCClQhBSAUIQcgBUUNAAsLQQAoAsCJgIAAIRMCQAJAIARBA3EiEg0AIAQhBiAQIQUMAQsgBCEGIBAhBQNAIBMgBWogDSAGai0AADoAACAFQQFqIQUgBkF/aiEGIBJBf2oiEg0ACwsCQCAEQQRJDQAgEyAFaiETIAwgBmohBEEAIRJBACAGayEQA0AgEyASaiIGIARBA2otAAA6AAAgBkEBaiAEQQJqLQAAOgAAIAZBAmogBEEBai0AADoAACAGQQNqIAQtAAA6AAAgBEF8aiEEIBAgEkEEaiISag0ACyAFIBJqIQULQQAgBTYC2ImAgAAMAgtBACEEIAshBwNAIAMgBGogByAHQgqAIhRCCn59p0EwcjoAACAEQQFqIQQgB0IKVCEFIBQhByAFRQ0ACwtBACgCwImAgAAhEwJAAkAgBEEDcSISDQAgBCEGIBAhBQwBCyAEIQYgECEFA0AgEyAFaiANIAZqLQAAOgAAIAVBAWohBSAGQX9qIQYgEkF/aiISDQALCwJAIARBBEkNACATIAVqIRMgDCAGaiEEQQAhEkEAIAZrIRADQCATIBJqIgYgBEEDai0AADoAACAGQQFqIARBAmotAAA6AAAgBkECaiAEQQFqLQAAOgAAIAZBA2ogBC0AADoAACAEQXxqIQQgECASQQRqIhJqDQALIAUgEmohBQtBACAFNgLYiYCAACAOIRELIApBAWohCkEAKALQiYCAACEGIA8gCGoiCCAJTw0BIBEhDiAKIAZJDQALC0EAKALAiYCAACESAkAgCiAGTw0AAkACQCAGIAprQQNxIg0NACAKIQQMAQsgCiEEA0ACQCAERQ0AIBIgBWpBLDoAACAFQQFqIQULIARBAWohBCANQX9qIg0NAAsLIAogBmtBfEsNAANAAkAgBEUNACASIAVqQSw6AAAgBUEBaiEFCyASIAVqIg1BrNgAOwAAIA1BAmpBLDoAACAFQQNqIQUgBiAEQQRqIgRHDQALC0EAIQRBACAFQQFqNgLYiYCAACASIAVqQQo6AABBAEEAKALgiYCAAEEBajYC4ImAgAALIANBIGokgICAgAAgBAsWACAAIAEgA61CIIYgAq2EEI+AgIAACwvAAQEAQYAIC7gBAAAAAAAA8D8AAAAAAAAkQAAAAAAAAFlAAAAAAABAj0AAAAAAAIjDQAAAAAAAavhAAAAAAICELkEAAAAA0BJjQQAAAACE15dBAAAAAGXNzUEAAAAgX6ACQgAAAOh2SDdCAAAAopQabUIAAEDlnDCiQgAAkB7EvNZCAAA0JvVrDEMAgOA3ecNBQwCg2IVXNHZDAMhOZ23Bq0MAPZFg5FjhQ0CMtXgdrxVEUO/i1uQaS0SS1U0Gz/CARAD3AQRuYW1lAAgHc3Eud2FzbQHFAREACmZtdF9kb3VibGUBBWFsbG9jAgVzZXR1cAMHb3V0X2xlbgQJb3V0X3Jlc2V0BQlnZXRfYmxvYnMGCGdldF9yb3dzBwpnZXRfc3RhdHVzCAtnZXRfb3ZfcGFnZQkLZ2V0X292X2NlbGwKC2dldF9vdl9wbGVuCwpnZXRfb3Zfb2ZmDA9nZXRfb3Zfcm93aWRfbG8ND2dldF9vdl9yb3dpZF9oaQ4DcnVuDwtlbWl0X3JlY29yZBAMZW1pdF9wYXlsb2FkBxIBAA9fX3N0YWNrX3BvaW50ZXIJCgEABy5yb2RhdGEAOAlwcm9kdWNlcnMBDHByb2Nlc3NlZC1ieQEMVWJ1bnR1IGNsYW5nETE4LjEuMyAoMXVidW50dTEpADkPdGFyZ2V0X2ZlYXR1cmVzAysLYnVsay1tZW1vcnkrD211dGFibGUtZ2xvYmFscysIc2lnbi1leHQ='), (c) => c.charCodeAt(0));

  const MAGIC = 'SQLite format 3', SQPAR = 4 << 20, SQWHOLE = 64 << 20, BAD = 'The SQLite file could not be read to the end (it may be damaged or cut short): '; let SQMOD = null;
  async function range(file, t, leaves, mod, noHeader, put) {   // one helper's part (rb/sqlitew.js)
    const S = makeSqlite(async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer())); await S.open(); return exportCsvFast(S, t, mod, put, { leaves, noHeader, first: 8 }); }
  async function is(f) { if (!f || f.size < 512) return false; const h = new Uint8Array(await f.slice(0, 16).arrayBuffer()); return String.fromCharCode(...h.subarray(0, 15)) === MAGIC; }
  // declared links: column-level REFERENCES t(c) and table-level FOREIGN KEY (a, b) REFERENCES t(c, d)
  const unq = (x) => { x = x.trim(); const m = /^(?:"((?:[^"]|"")*)"|`([^`]*)`|\[([^\]]*)\]|'([^']*)')$/.exec(x); return m ? (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2] ?? m[3] ?? m[4]) : x; };
  const ident = String.raw`(?:"(?:[^"]|"")*"|\x60[^\x60]*\x60|\[[^\]]*\]|'[^']*'|[^\s(),]+)`;
  function segments(sql) { const open = sql.indexOf('('), body = open >= 0 ? sql.slice(open + 1, sql.lastIndexOf(')')) : '';
    const segs = []; let cur = '', d = 0, q = null; for (const c of body) { if (q) { cur += c; if (c === q) q = null; continue; } if (c === '"' || c === "'" || c === '`') { q = c; cur += c; continue; } if (c === '[') { q = ']'; cur += c; continue; } if (c === '(') d++; if (c === ')') d--; if (c === ',' && d === 0) { segs.push(cur); cur = ''; continue; } cur += c; } segs.push(cur); return segs; }
  // a table-level PRIMARY KEY (x) on one column declared exactly INTEGER also makes x the rowid (SQLite's rule); the current engine's reader only knew the inline form, so such keys (Chinook's TrackId, ...) came out empty
  function tableKeyAlias(t) { if (t.alias >= 0 || t.withoutRowid) return; const segs = segments(t.sql || '');
    for (const s0 of segs) { const m = new RegExp(String.raw`^(?:constraint\s+` + ident + String.raw`\s+)?primary\s+key\s*\(([^)]*)\)`, 'i').exec(s0.trim()); if (!m) continue; const ks = m[1].split(',').map((x) => unq(x.replace(/\s+(asc|desc)\s*$/i, ''))).filter(Boolean); if (ks.length !== 1 || /\bdesc\s*$/i.test(m[1])) return;
      const i = t.names.findIndex((n) => n.toLowerCase() === ks[0].toLowerCase()); if (i < 0) return;
      for (const c0 of segs) { const c = c0.trim(); const mm = new RegExp('^(' + ident + String.raw`)\s*([\s\S]*)$`).exec(c); if (mm && unq(mm[1]).toLowerCase() === ks[0].toLowerCase() && /^integer\b/i.test(mm[2].trim()) && !/^integer\s*\(/i.test(mm[2].trim())) { t.alias = i; return; } } return; } }
  function declaredLinks(t) {
    const out = [], segs = segments(t.sql || '');
    const list = (s) => s.split(',').map(unq).filter(Boolean);
    const refRe = new RegExp(String.raw`references\s+(` + ident + String.raw`)\s*(?:\(([^)]*)\))?`, 'i');
    for (const s0 of segs) { const s = s0.trim();
      const fk = new RegExp(String.raw`^(?:constraint\s+` + ident + String.raw`\s+)?foreign\s+key\s*\(([^)]*)\)\s*`, 'i').exec(s);
      if (fk) { const r = refRe.exec(s.slice(fk[0].length)); if (r) out.push({ from: list(fk[1]), to: unq(r[1]), toCols: r[2] ? list(r[2]) : null }); continue; }
      if (/^(constraint|primary\s+key|unique|check)\b/i.test(s)) continue;
      const m = new RegExp('^(' + ident + ')').exec(s); if (!m) continue; const r = refRe.exec(s.slice(m[0].length)); if (r) out.push({ from: [unq(m[1])], to: unq(r[1]), toCols: r[2] ? list(r[2]) : null });
    }
    return out;
  }
  // leaf pages of a b-tree, each level's interior pages read side by side (one at a time, the table list for a 250 MB file took 0.3 s)
  async function leavesOf(rdb, ps, root) { let level = [root];
    for (let d = 0; d < 14; d++) { const p0 = await rdb((level[0] - 1) * ps, ps), t0 = p0[level[0] === 1 ? 100 : 0]; if (t0 === 0x0d || t0 === 0x0a) return level;   /* every leaf is on the same level: one page says so */
      const pgs = await Promise.all(level.map((n, j) => (j ? rdb((n - 1) * ps, ps) : p0))), next = [];
      for (let j = 0; j < level.length; j++) { const p = pgs[j], h = level[j] === 1 ? 100 : 0, ty = p[h]; if (p.length < ps) throw new Error('page ' + level[j] + ' is past the end of the file');
        if (ty === 0x0d || ty === 0x0a) return level; if (ty !== 0x05 && ty !== 0x02) throw new Error('Unexpected SQLite page type ' + ty + '.');
        const c = (p[h + 3] << 8) | p[h + 4]; for (let i = 0; i < c; i++) { const o = (p[h + 12 + 2 * i] << 8) | p[h + 13 + 2 * i]; next.push(((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0); } next.push(((p[h + 8] << 24) | (p[h + 9] << 16) | (p[h + 10] << 8) | p[h + 11]) >>> 0); }
      level = next; }
    throw new Error('This SQLite table is nested too deep.'); }
  /* Dec 23: links a file does not declare, found from names: a column (or columns) named as another table's key (its declared primary key, or its rowid column), or
     "<table>_id" / "<table>id" for a key named id. They are marked guess: true and are never used as links until the person keeps them. Only tables with no declared links get guesses. */
  function keyOf(t) { if (t.alias >= 0) return [t.names[t.alias]]; for (const s0 of segments(t.sql || '')) { const m = new RegExp(String.raw`^(?:constraint\s+` + ident + String.raw`\s+)?primary\s+key\s*\(([^)]*)\)`, 'i').exec(s0.trim()); if (m) return m[1].split(',').map((x) => unq(x.replace(/\s+(asc|desc)\s*$/i, ''))).filter(Boolean); }
    for (const s0 of segments(t.sql || '')) { const c = s0.trim(), mm = new RegExp('^(' + ident + String.raw`)\s+[^,]*\bprimary\s+key\b`, 'i').exec(c); if (mm && !/^(constraint|primary|unique|check|foreign)\b/i.test(c)) return [unq(mm[1])]; } return null; }
  function guessLinks(tables) {
    const keys = tables.map((t) => ({ t, k: keyOf(t) })).filter((x) => x.k && x.k.length), lc = (x) => String(x).toLowerCase(), sing = (x) => lc(x).replace(/ies$/, 'y').replace(/s$/, '');
    for (const t of tables) { if (t.links.length) continue; const have = new Set(t.names.map(lc));
      for (const { t: p, k } of keys) { if (p === t) continue; const own = keyOf(t); let from = null;
        if (k.every((c) => have.has(lc(c))) && !(own && own.length === k.length && own.every((c, i) => lc(c) === lc(k[i])))) from = k.map((c) => t.names.find((n) => lc(n) === lc(c)));   // same names, and not simply this table's own key
        else if (k.length === 1 && lc(k[0]) === 'id') { const want = [sing(p.name) + '_id', sing(p.name) + 'id']; const f = t.names.find((n) => want.includes(lc(n))); if (f) from = [f]; }
        if (from) t.links.push({ from, to: p.name, toCols: k.slice(), guess: true }); } } }
  async function open(file, want) {   // -> null when the rebuild should leave this file to the current engine
    const H = self.location ? self.location.hash : '', KW = !self.Worker && typeof self.mkW !== 'function' ? 0 : +((/sqk=(\d+)/.exec(H) || [])[1] || 3), ALL = !/sqlocal0/.test(H), mk = () => (typeof self.mkW === 'function' ? self.mkW('sqlitew.js') : new Worker('sqlitew.js'));
    const pool = file.size > SQPAR && KW > 1 ? Array.from({ length: KW }, mk) : [];   /* Dec 23: the reading helpers start now, beside the table list, so they are ready when the pages are known; unused ones end below */
    if (!SQMOD && pool.length) SQMOD = WebAssembly.compile(SQ_WASM);
    let whole = null; if (file.size <= SQWHOLE) whole = new Uint8Array(await file.arrayBuffer());   /* a file up to 64 MB is read in one go: its many small page reads (table list, page trees) were most of a small file's open */
    const rdb = whole ? async (o, l) => whole.subarray(o, Math.min(whole.length, o + l)) : async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer()), S = makeSqlite(rdb, 1 << 16); const info = await S.open(); const TM = (k) => { try { tmark(k); } catch (e) {} };
    let tables; try { tables = await S.tables(); TM('sqlist'); } catch (e) { pool.forEach((w) => w.terminate()); throw new Error('This SQLite file could not be read: ' + (e && e.message || e)); }
    if (!tables.length) { pool.forEach((w) => w.terminate()); throw new Error('This SQLite database has no tables with data to read.'); }
    await Promise.all(tables.map(async (t) => { tableKeyAlias(t); try { t.leafList = await leavesOf(rdb, info.pageSize, t.root); t.leaves = t.leafList.length; } catch { t.leaves = 0; t.leafList = null; } t.links = declaredLinks(t); }));
    let pick = want ? tables.find((t) => t.name === want) : null; if (!pick) pick = tables.reduce((a, b) => (b.leaves > a.leaves ? b : a), tables[0]);
    if (pick.withoutRowid || info.encoding !== 1) { pool.forEach((w) => w.terminate()); return null; }   // the fast decoder takes rowid tables in UTF-8 only; the current engine reads the rest
    guessLinks(tables);
    TM('sqtrees');
    for (const t of tables) for (const l of t.links) if (!l.toCols) { const p = tables.find((x) => x.name.toLowerCase() === l.to.toLowerCase()); if (p) l.toCols = p.alias >= 0 ? [p.names[p.alias]] : (/primary\s+key\s*\(([^)]*)\)/i.exec(p.sql || '') || [, ''])[1].split(',').map(unq).filter(Boolean); }
    const st = { rows: 0, blobs: 0 }, leaves = pick.leafList || await leafList(S, pick), bytes = leaves.length * info.pageSize;
    /* Dec 23: a table over SQPAR bytes is read by K helpers at once, each a range of leaf pages, so the page turning into CSV bytes runs beside the owners' reading (#sqk=N helpers, #sqk=1 = one, in this thread) */
    const K = KW < 2 ? 1 : Math.max(1, Math.min(KW, Math.ceil(bytes / SQPAR), leaves.length)); if (K === 1) pool.splice(0).forEach((w) => w.terminate());
    let stream;
    TM('sqleaf'); const D = makeSqlite(rdb); await D.open();   /* table pages: 4 MB reads */
    if (K === 1) stream = new ReadableStream({ start(ctl) {
      exportCsvFast(D, pick, SQ_WASM, (b) => ctl.enqueue(b), { leaves, first: 8 }).then((r) => { st.rows = r.rows; st.blobs = r.blobs; ctl.close(); }, (e) => ctl.error(new Error(BAD + (e && e.message || e)))); } });
    else { const mod = await (SQMOD ||= WebAssembly.compile(SQ_WASM)), ws = [], qs = [];
      const part = (k) => leaves.slice(Math.floor(leaves.length * k / K), Math.floor(leaves.length * (k + 1) / K));
      if (!ALL) { const q = { b: [], done: false, err: null, wake: null }; qs.push(q); const wk = () => { if (q.wake) { const f = q.wake; q.wake = null; f(); } };   /* range 0 here: no helper start before the first rows */
        exportCsvFast(D, pick, mod, (b) => { q.b.push(b); wk(); }, { leaves: part(0), first: 8 }).then((r) => { q.done = true; st.rows += r.rows; st.blobs += r.blobs; wk(); }, (e) => { q.err = String(e && e.message || e); wk(); }); }
      while (pool.length > K) pool.pop().terminate(); for (let k = ALL ? 0 : 1; k < K; k++) { const w = pool.shift() || mk(), q = { b: [], done: false, err: null, wake: null }; ws.push(w); qs.push(q);
        w.onmessage = (e) => { const d = e.data || {}; if (d.t === 'sqBytes') q.b.push(d.b); else if (d.t === 'sqDone') { q.done = true; st.rows += d.rows; st.blobs += d.blobs; } else if (d.t === 'sqErr') q.err = d.message; else return; if (q.wake) { const f = q.wake; q.wake = null; f(); } };
        w.postMessage({ t: 'sqRange', file, table: { names: pick.names, alias: pick.alias, root: pick.root }, leaves: part(k), mod, noHeader: k > 0 }); }
      let k = 0; const end = () => ws.forEach((w) => w.terminate());   /* qs in range order (#sqlocal0: range 0 in this thread) */
      stream = new ReadableStream({ async pull(ctl) { for (;;) { if (k >= K) { end(); ctl.close(); return; } const q = qs[k]; if (q.err) { end(); ctl.error(new Error(BAD + q.err)); return; } if (q.b.length) { ctl.enqueue(q.b.shift()); return; } if (q.done) { k++; continue; } await new Promise((r) => { q.wake = r; }); } }, cancel() { end(); } }); }
    const about = tables.map((t) => ({ name: t.name, columns: t.names, bytes: t.leaves * info.pageSize, links: t.links, root: t.root, alias: t.alias, withoutRowid: !!t.withoutRowid }));
    return { name: String(file.name).replace(/\.[^.]*$/, '') + '-' + pick.name.replace(/[^A-Za-z0-9_-]+/g, '_') + '.csv', stream, est: Math.max(65536, bytes), helpers: K, table: pick.name, tables: about, wal: info.wal, st };
  }


  /* Dec 23: a rowid table's leaf pages read straight into columns: text kept as UTF-8 bytes with start/end offsets (lfc-pack packs those as they are, so no JS string is made),
     numbers in Float64Arrays, record headers decoded in place, pages read 4 MB at a time. Cells that spill onto overflow pages take the reader's own path.
     (Making JS strings row by row took 2.3-3.7 s for SEC pre, 500,000 rows, most of it making strings and cleaning up after them.) */
  function ColStore() { this.n = 0; this.cap = 1024; this.kind = new Uint8Array(1024); this.num = new Float64Array(1024); this.st = new Int32Array(1024); this.en = new Int32Array(1024); this.buf = new Uint8Array(1 << 16); this.bl = 0; this.anyT = false; this.anyN = false; this.allInt = true; }
  ColStore.prototype.room = function () { if (this.n < this.cap) return; const c = this.cap * 2, g = (a, T) => { const b = new T(c); b.set(a); return b; }; this.kind = g(this.kind, Uint8Array); this.num = g(this.num, Float64Array); this.st = g(this.st, Int32Array); this.en = g(this.en, Int32Array); this.cap = c; };
  ColStore.prototype.text = function (b, a, len) { this.room(); if (this.bl + len > this.buf.length) { let c = this.buf.length * 2; while (c < this.bl + len) c *= 2; const nb = new Uint8Array(c); nb.set(this.buf.subarray(0, this.bl)); this.buf = nb; } this.buf.set(b.subarray(a, a + len), this.bl); const i = this.n++; this.kind[i] = 2; this.st[i] = this.bl; this.bl += len; this.en[i] = this.bl; this.anyT = true; };
  ColStore.prototype.number = function (v) { this.room(); const i = this.n++; this.kind[i] = 1; this.num[i] = v; this.st[i] = this.en[i] = this.bl; this.anyN = true; if (this.allInt && !Number.isSafeInteger(v)) this.allInt = false; };
  ColStore.prototype.none = function () { this.room(); const i = this.n++; this.kind[i] = 0; this.st[i] = this.en[i] = this.bl; };
  ColStore.prototype.setLastNumber = function (v) { const i = this.n - 1; if (this.kind[i] === 0) { this.kind[i] = 1; this.num[i] = v; this.anyN = true; if (this.allInt && !Number.isSafeInteger(v)) this.allInt = false; } };
  ColStore.prototype.type = function () { return this.anyT || !this.anyN ? 'string' : this.allInt ? 'integer' : 'number'; };
  ColStore.prototype.finishText = function () {   // numbers in a text column (SQLite lets a column hold both) become their text, as in the CSV path
    if (!this.anyN || !this.anyT && this.anyN) return; const te = new TextEncoder(), parts = []; let tot = 0, s = new Int32Array(this.n), e = new Int32Array(this.n);
    for (let i = 0; i < this.n; i++) { const piece = this.kind[i] === 1 ? te.encode(String(this.num[i])) : this.buf.subarray(this.st[i], this.en[i]); s[i] = tot; tot += piece.length; e[i] = tot; parts.push(piece); }
    const b = new Uint8Array(tot); let o = 0; for (const x of parts) { b.set(x, o); o += x.length; } this.buf = b; this.bl = tot; this.st = s; this.en = e; };
  ColStore.prototype.block = function (a, b, ty) { if (ty === 'string') return { bytes: this.buf.subarray(0, this.bl), start: this.st.subarray(a, b), end: this.en.subarray(a, b) }; const out = new Array(b - a); for (let i = a; i < b; i++) out[i - a] = this.kind[i] === 1 ? this.num[i] : null; return out; };
  async function readColumns(file, t, info) {
    const ps = info.pageSize, U = ps - info.reserved, nc = t.names.length, cols = t.names.map(() => new ColStore()), alias = t.alias, d16 = info.encoding === 1 ? null : new TextDecoder(info.encoding === 2 ? 'utf-16le' : 'utf-16be'), te = new TextEncoder();
    const rdb = async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer()), S = makeSqlite(rdb); await S.open(); const leaves = await leavesOf(rdb, ps, t.root); let blobs = 0;
    const maxL = U - 35, CH = Math.max(1, (4 << 20) / ps | 0);
    const rec = (b, o0, rowid) => {   // one record starting at b[o0]
      let o = o0, hlen = 0; for (let k = 0; k < 9; k++) { const c = b[o++]; hlen = hlen * 128 + (c & 127); if (c < 128) break; } const hend = o0 + hlen; let dpos = hend, i = 0;
      for (; o < hend; i++) { let ty = 0; for (let k = 0; k < 9; k++) { const c = b[o++]; ty = ty * 128 + (c & 127); if (c < 128) break; }
        const C = i < nc ? cols[i] : null; let len = 0;
        if (ty === 0) { if (C) C.none(); }
        else if (ty <= 6) { len = ty === 5 ? 6 : ty === 6 ? 8 : ty; let v; if (len <= 6) { let x = 0; for (let k = 0; k < len; k++) x = x * 256 + b[dpos + k]; if (b[dpos] & 128) x -= 2 ** (8 * len); v = x; } else { let x = 0n; for (let k = 0; k < 8; k++) x = (x << 8n) | BigInt(b[dpos + k]); if (x >= (1n << 63n)) x -= (1n << 64n); v = Number(x); } if (C) C.number(v); }
        else if (ty === 7) { len = 8; if (C) C.number(new DataView(b.buffer, b.byteOffset + dpos, 8).getFloat64(0, false)); }
        else if (ty === 8) { if (C) C.number(0); } else if (ty === 9) { if (C) C.number(1); }
        else if (ty >= 12) { if (ty & 1) { len = (ty - 13) / 2; if (C) { if (d16) { const u = te.encode(d16.decode(b.subarray(dpos, dpos + len))); C.text(u, 0, u.length); } else C.text(b, dpos, len); } } else { len = (ty - 12) / 2; blobs++; if (C) C.none(); } }
        else if (C) C.none();
        dpos += len; }
      for (; i < nc; i++) cols[i].none();   // columns added later (ALTER TABLE) are missing from old rows
      if (alias >= 0) cols[alias].setLastNumber(rowid); };
    for (let a = 0; a < leaves.length; a += CH) {
      const grp = leaves.slice(a, a + CH); let lo = grp[0], hi = grp[0]; for (const x of grp) { if (x < lo) lo = x; if (x > hi) hi = x; } const span = hi - lo + 1, big = span <= CH * 2 ? await rdb((lo - 1) * ps, span * ps) : null;
      for (const n of grp) { const p = big ? big.subarray((n - lo) * ps, (n - lo + 1) * ps) : await rdb((n - 1) * ps, ps), h = n === 1 ? 100 : 0; if (p[h] !== 0x0d) throw new Error('Unexpected SQLite page type ' + p[h] + ' on page ' + n + '.');
        const nCells = (p[h + 3] << 8) | p[h + 4];
        for (let c = 0; c < nCells; c++) { let o = (p[h + 8 + 2 * c] << 8) | p[h + 9 + 2 * c], pl = 0, rid = 0;
          for (let k = 0; k < 9; k++) { const x = p[o++]; pl = pl * 128 + (x & 127); if (x < 128) break; }
          for (let k = 0; k < 9; k++) { const x = p[o++]; if (k === 8) { rid = rid * 256 + x; break; } rid = rid * 128 + (x & 127); if (x < 128) break; }
          if (rid > 2 ** 53) rid = Number(BigInt.asIntN(64, BigInt(rid)));
          if (pl <= maxL) rec(p, o, rid); else rec(await S.payloadOf(p, o, pl), 0, rid); } } }
    return { cols, blobs, rows: cols.length ? cols[0].n : 0 };
  }
  /* Dec 23: a table read whole into columns and packed as an LFCP file (one reading helper, in the background, after the picked table is in). Each column's kind comes from its values:
     whole numbers -> integer, other numbers -> number, anything else -> text (numbers in a text column written as text). BLOBs are left empty, as in the CSV path. */
  async function packTable(file, t, meta0, popts) {
    const T0 = performance.now(), nc = t.names.length, st = { blobs: 0 }; let get, kinds, n;
    if (!t.withoutRowid && !/sqslowcols/.test(self.location ? self.location.hash : '')) { const S0 = makeSqlite(async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer())); const info = await S0.open(); const r = await readColumns(file, t, info); st.blobs = r.blobs; n = r.rows;
      kinds = r.cols.map((c) => c.type()); r.cols.forEach((c, i) => { if (kinds[i] === 'string') c.finishText(); }); get = (i, a, b) => r.cols[i].block(a, b, kinds[i]); }
    else { const S = makeSqlite(async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer())); await S.open(); const cols = t.names.map(() => []);   /* WITHOUT ROWID tables: the row-by-row walk */
      await S.walkTable(t.root, (r) => { for (let i = 0; i < nc; i++) { let v = r[i]; if (typeof v === 'bigint') v = Number(v); cols[i].push(v === undefined ? null : v); } }, nc, t.alias, st, t.withoutRowid);
      n = cols.length ? cols[0].length : 0; kinds = cols.map((c) => { let k = 'integer', any = false; for (const v of c) { if (v === null) continue; any = true; if (typeof v !== 'number') return 'string'; if (k === 'integer' && !Number.isSafeInteger(v)) k = 'number'; } return any ? k : 'string'; });
      cols.forEach((c, i) => { if (kinds[i] === 'string') for (let j = 0; j < c.length; j++) if (c[j] !== null && typeof c[j] !== 'string') c[j] = String(c[j]); }); get = (i, a, b) => cols[i].slice(a, b); }
    const T1 = performance.now();
    const used = new Set(), names = t.names.map((nm, i) => { let x = String(nm || 'column_' + (i + 1)).slice(0, 100), k = 2; while (used.has(x)) x = String(nm).slice(0, 95) + '_' + k++; used.add(x); return x; });
    const colMeta = names.map((nm, i) => ({ id: 'field-' + (i + 1), name: nm, type: kinds[i], nullable: true }));
    const meta = Object.assign({}, meta0, { tables: [Object.assign({ name: 'rows', rows: n, columns: colMeta }, meta0.table || {})] }); delete meta.table;
    const packer = LfcPack.packStream(Object.assign({}, popts, { meta })), out = [];
    for (let s0 = 0; s0 < n || (n === 0 && s0 === 0); s0 += 65536) { const o = {}; names.forEach((nm, i) => { o[nm] = get(i, s0, Math.min(n, s0 + 65536)); }); out.push(...packer.pushPacked(await LfcPack.packBlock(o, popts))); if (!n) break; }
    out.push(...packer.finish()); return { blob: new Blob(out, { type: 'application/octet-stream' }), rows: n, columns: colMeta, blobs: st.blobs, rd: Math.round(T1 - T0), pk: Math.round(performance.now() - T1) };
  }
  return { is, open, range, packTable, readColumns, makeSqlite };
})();
