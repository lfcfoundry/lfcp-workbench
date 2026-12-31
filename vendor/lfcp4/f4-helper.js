// LFCP format 4 build: helper worker. Import pieces, value lists, Save on its own pieces, open and checks.
// Copyright (c) 2026 LFC Foundry. MIT License.
importScripts('rc.js','f4-core.js','f4-safe-helper.js','f4-fold.js','f4-steps-helper.js','f4-load-helper.js','f4-order.js','f4-cols-helper.js');let S,Z;const TE=new TextEncoder(),TD={decode:f4text};
// checksum of a frame's squeezed bytes
function F4CRC(u){const ex=S.ex,p=ex.crcBuf();let c=0;for(let i=0;i<u.length;i+=65536){const s=u.subarray(i,i+65536);new Uint8Array(ex.memory.buffer,p,s.length).set(s);c=ex.crc(c,s.length)}return c>>>0}
onmessage=async e=>{try{await H(e)}catch(err){postMessage({err:String(err)+(err&&err.stack?' | '+err.stack:'')})   /* Firefox leaves the message out of the stack */}};
function readSlice(blob,a,e0){return new Uint8Array(new FileReaderSync().readAsArrayBuffer(blob.slice(a,e0)))}
// the same bytes through a stream into one kept buffer (Firefox: quicker than FileReaderSync)
let RB=null;async function readByob(blob,a,e0){const n=e0-a;let b=RB&&RB.byteLength>=n?RB:new ArrayBuffer(Math.ceil(n*1.1));RB=null;const rd=blob.slice(a,e0).stream().getReader({mode:'byob'});let at=0;while(at<n){const r=await rd.read(new Uint8Array(b,at,n-at));if(!r.value){break}b=r.value.buffer;if(r.done)break;at+=r.value.length}rd.releaseLock();if(at!==n)throw Error('READ_SHORT');RB=b;return new Uint8Array(b,0,n)}
function zin(u8){const a=Z.malloc(u8.length+1);if(!a)throw Error('no memory');new Uint8Array(Z.memory.buffer,a,u8.length).set(u8);return a}
let WL=0;const zc0=(u,l)=>zc(u,l);
function zc(u8,lv){const a=zin(u8),bo=Z.bound(u8.length),o=Z.malloc(bo);const n=Z.compress(o,bo,a,u8.length,lv,WL);const r=new Uint8Array(Z.memory.buffer,o,n).slice();Z.free(a);Z.free(o);return r}
function zsz(u8,lv){const a=zin(u8),bo=Z.bound(u8.length),o=Z.malloc(bo);const n=Z.compress(o,bo,a,u8.length,lv,0);Z.free(a);Z.free(o);return n}
const fcrc=(r,u)=>{if(r.length>3&&r[0]!=='g'&&F4CRC(u)!==r[3])throw Error('DAMAGED_FILE');return u};
// the unzipped bytes where they lie: use them inside f, before the next call
function zdAt(u8,raw,f){f4one(u8,raw);const a=zin(u8),o=Z.malloc(raw+1);try{if(!o)throw Error('no memory');const n=Z.decompress(o,raw,a,u8.length);if(n!==raw)throw new Error('decompress size '+n+' vs '+raw);return f(new Uint8Array(Z.memory.buffer,o,raw))}finally{Z.free(a);Z.free(o)}}
// at least the first `want` bytes of a frame (whole blocks); the rest is never unzipped. get(n) = the first n squeezed bytes
function zdHead(get,zlen,raw,want,f){f4one(get(zlen),raw);want=Math.min(want,raw);let n=Math.min(zlen,Math.max(65536,Math.ceil(zlen*(want+262144)/raw)));for(;;){const u8=get(n),cap=Math.min(raw,want+131072)+64,a=zin(u8),o=Z.malloc(cap);try{if(!o)throw Error('no memory');const k=Z.prefix(o,cap,a,n,want);if(Z.is_error(k)||k>raw)throw Error('decompress start');if(k>=want)return f(new Uint8Array(Z.memory.buffer,o,k))}finally{Z.free(a);Z.free(o)}if(n>=zlen)throw Error('decompress start');n=Math.min(zlen,n*4)}}
const zd=(u8,raw)=>zdAt(u8,raw,u=>u.slice());
function strList(arr,raw){if(!raw||!raw.length){/* plain letters only: one text, encoded once */const s=arr.join(''),b=TE.encode(s);if(b.length===s.length){const n=arr.length,u=new Uint8Array(4+4*n+b.length),dv=new DataView(u.buffer);dv.setUint32(0,n,true);for(let i=0;i<n;i++)dv.setUint32(4+4*i,arr[i]===null?0xffffffff:arr[i].length,true);u.set(b,4+4*n);return u}}const parts=arr.map(s=>s===null?null:TE.encode(s));/* raw = words whose own bytes are not UTF-8: [place, bytes] */for(const [i,b] of raw||[])parts[i]=b;let n=8+4*arr.length;for(const p of parts)if(p)n+=p.length;const u=new Uint8Array(n),dv=new DataView(u.buffer);dv.setUint32(0,arr.length,true);let o=4+4*arr.length;parts.forEach((p,i)=>{dv.setUint32(4+4*i,p?p.length:0xffffffff,true);if(p){u.set(p,o);o+=p.length}});return u.subarray(0,o)}
function readStrList(u){const dv=new DataView(u.buffer,u.byteOffset,u.length);const n=dv.getUint32(0,true);const out=new Array(n);let o=4+4*n;{let any=0;for(let i=o;i<u.length&&any<128;i++)any|=u[i];if(any<128){const s=TD.decode(u.subarray(o));let a=0;for(let i=0;i<n;i++){const L=dv.getUint32(4+4*i,true);if(L===0xffffffff)out[i]=null;else out[i]=s.slice(a,a+=L)}return out}}for(let i=0;i<n;i++){const L=dv.getUint32(4+4*i,true);if(L===0xffffffff)out[i]=null;else{out[i]=TD.decode(u.subarray(o,o+L));o+=L}}return out}
// decode one packed segment (u32 rows, u32 pieceType, u32 1, 8-byte column header, data). keep=true -> JS values out
function segDecode(u,o,keep,words,out){const ex=S.ex;const sv=new DataView(u.buffer,u.byteOffset+o);const rows=sv.getUint32(0,true),pty=sv.getUint32(4,true),sz=sv.getUint32(16,true);
 const mk=ex.getBrk();const p=ex.alloc(20+sz+64);new Uint8Array(ex.memory.buffer,p,20+sz).set(u.subarray(o,o+20+sz));const d=ex.alloc(8*rows+8),rp=ex.alloc(8);const kind=ex.unpack(p+8,0,rows,d,rp);let acc=0;
 if(kind===3){const q=new Uint32Array(ex.memory.buffer,rp,1)[0];const lens=new Uint32Array(ex.memory.buffer,q,rows);let at=q+4*rows;if(keep){const L2=lens.slice();for(let r=0;r<rows;r++){const L=L2[r];if(L===0xffffffff)out.push(null);else{out.push(TD.decode(new Uint8Array(ex.memory.buffer,at,L)));at+=L}}}else{for(let r=0;r<rows;r++){const L=lens[r];if(L!==0xffffffff)acc+=L}}}
 else{const D=new Float64Array(ex.memory.buffer,d,rows);if(keep){for(let r=0;r<rows;r++){const v=D[r];out.push(pty===3?(v!==v?null:words[v]):v)}}else{for(let r=0;r<rows;r++){const v=D[r];if(v===v)acc+=v}}}
 ex.setBrk(mk);return {next:o+20+sz,rows,acc}}

// fast value list: hash the bytes / number bits straight from wasm memory, no JS string per value
function buildList(segs,lim){const ex=S.ex;let n=0;for(const s of segs)n+=new DataView(s.buffer,s.byteOffset).getUint32(0,true);
 const ids=new Uint32Array(n);let cap=1<<12;while(cap<lim*2+16)cap<<=1;cap=Math.min(cap,1<<26);let tab=new Int32Array(cap).fill(-1);let mask=cap-1;
 let isNum=null;let nd=0;let arena=new Uint8Array(1<<20),an=0;let koff=new Uint32Array(1024),klen=new Uint32Array(1024);let knum=new Float64Array(1024);const kb=new Uint32Array(2);const kf=new Float64Array(kb.buffer);
 const grow=()=>{const k2=koff.length*2;const a=new Uint32Array(k2);a.set(koff);koff=a;const b=new Uint32Array(k2);b.set(klen);klen=b;const c=new Float64Array(k2);c.set(knum);knum=c};
 let row=0;
 for(const s of segs){const dv=new DataView(s.buffer,s.byteOffset);const rows=dv.getUint32(0,true),sz=dv.getUint32(16,true);const mk=ex.getBrk();const p=ex.alloc(20+sz+64);new Uint8Array(ex.memory.buffer,p,20+sz).set(s.subarray(0,20+sz));const d=ex.alloc(8*rows+8),rp=ex.alloc(8);const kind=ex.unpack(p+8,0,rows,d,rp);
  if(kind===3){if(isNum===true)return null;isNum=false;const q=new Uint32Array(ex.memory.buffer,rp,1)[0];const lens=new Uint32Array(ex.memory.buffer,q,rows).slice();let tot=0;for(let r=0;r<rows;r++)if(lens[r]!==0xffffffff)tot+=lens[r];const by=new Uint8Array(ex.memory.buffer,q+4*rows,tot).slice();ex.setBrk(mk);let at=0;
   for(let r=0;r<rows;r++,row++){const L=lens[r];if(L===0xffffffff){ids[row]=0;continue}let h=2166136261;for(let i=0;i<L;i++)h=Math.imul(h^by[at+i],16777619);h=(h^(h>>>15))>>>0;let sl=h&mask;
    for(;;){const k=tab[sl];if(k<0){if(nd>=lim)return null;if(nd>=koff.length)grow();if(an+L>arena.length){let nl=arena.length*2;while(nl<an+L)nl*=2;const a2=new Uint8Array(nl);a2.set(arena.subarray(0,an));arena=a2}arena.set(by.subarray(at,at+L),an);koff[nd]=an;klen[nd]=L;an+=L;tab[sl]=nd;ids[row]=++nd;break}
     if(klen[k]===L){let eq=true;const o=koff[k];for(let i=0;i<L;i++)if(arena[o+i]!==by[at+i]){eq=false;break}if(eq){ids[row]=k+1;break}}sl=(sl+1)&mask}at+=L}}
  else{if(isNum===false)return null;isNum=true;const D=new Float64Array(ex.memory.buffer,d,rows).slice();ex.setBrk(mk);const U=new Uint32Array(D.buffer);
   for(let r=0;r<rows;r++,row++){const v=D[r];if(v!==v){ids[row]=0;continue}const lo=U[2*r],hi=U[2*r+1];let h=Math.imul(lo^Math.imul(hi,0x9e3779b1),0x85ebca6b);h=(h^(h>>>13))>>>0;let sl=h&mask;
    for(;;){const k=tab[sl];if(k<0){if(nd>=lim)return null;if(nd>=koff.length)grow();knum[nd]=v;kf[0]=v;koff[nd]=kb[0];klen[nd]=kb[1];tab[sl]=nd;ids[row]=++nd;break}
     if(koff[k]===lo&&klen[k]===hi){ids[row]=k+1;break}sl=(sl+1)&mask}}}}
 if(!nd)return null;
 // sorted list and new codes
 let keys,ord=new Uint32Array(nd);for(let i=0;i<nd;i++)ord[i]=i;
 if(isNum){const kv=knum.subarray(0,nd);ord=Array.from(ord).sort((a,b)=>kv[a]-kv[b]||(Object.is(kv[a],-0)?-1:0));keys=Array.from(ord,i=>kv[i])}
 else{const strs=new Array(nd);for(let i=0;i<nd;i++)strs[i]=TD.decode(arena.subarray(koff[i],koff[i]+klen[i]));ord=Array.from(ord).sort((a,b)=>strs[a]<strs[b]?-1:strs[a]>strs[b]?1:0);keys=ord.map(i=>strs[i])}
 const rank=new Uint32Array(nd+1);ord.forEach((k,i)=>rank[k+1]=i+1);for(let r=0;r<n;r++)ids[r]=rank[ids[r]];
 return {isNum,keys,ids,n}}

// one column of one piece as a segment: u32 rows, u32 type, u32 1, 8-byte column header, data
function segLen(pc,c0){const [P,c]=S.colRef(pc,c0);const mb=S.ex.memory.buffer;return 20+new DataView(mb,P+4+8*c,8).getUint32(4,true)}
function segBytes(pc,c0){const [P,c]=S.colRef(pc,c0);const mb=S.ex.memory.buffer;const ncol=new Uint32Array(mb,P,1)[0];const dv=new DataView(mb,P,4+8*ncol);let off=4+8*ncol;for(let k=0;k<c;k++)off+=dv.getUint32(8+8*k,true);const sz=dv.getUint32(8+8*c,true);
 const seg=new Uint8Array(20+sz);const sv=new DataView(seg.buffer);sv.setUint32(0,pc.rows,true);sv.setUint32(4,pc.ty[c0],true);sv.setUint32(8,1,true);seg.set(new Uint8Array(mb,P+4+8*c,8),12);seg.set(new Uint8Array(mb,P+off,sz),20);return seg}
let MG=[];async function H(e){const m=e.data;
 if(m.t==='init'){{const x=(await WebAssembly.instantiate(m.mod,{})).exports,w={};for(const k of Object.keys(x))w[k]=typeof x[k]==='function'?(...a)=>x[k](...a)>>>0:x[k];S=C5(w)}   /* addresses over 2 GB arrive as negative numbers without >>>0 */ Z=(await WebAssembly.instantiate(m.zmod,{env:{}})).exports;postMessage({ok:1});return}
 if(m.t==='mem'){postMessage({wasm:S.ex.memory.buffer.byteLength,zstd:Z.memory.buffer.byteLength,brk:S.ex.getBrk(),acct:S.acct,disk:S.disk?{spilled:S.disk.spilled,bytes:S.disk.bytes,inmem:S.disk.used,full:S.disk.full}:null});return}
 if(m.t[0]==='j'){if(S.pieces.some(p=>p&&(p.lz||p.z)))S.whole();await SAFE(m);return}
 if(m.t==='need'){postMessage({done:S.need(null,null,performance.now()+m.ms)});return}
 if(m.t==='start'){S.jr=null;S.wb=S.tw=S.p10=null;S.mapOf=null;if(JS.P)jclose();S.start(m.ty);S.ahead=null;S.inplace=!!m.inplace;
  // packed pieces past the memory budget go to a page file in browser storage (one per helper), read back one column at a time
  S.lean=!!m.disk;
  if(m.disk){let no='';if(!S.diskH)try{const root=await navigator.storage.getDirectory();const fh=await root.getFileHandle('f4-pages-'+(m.tag||0)+'-'+m.hid+'.bin',{create:true});S.diskH=await fh.createSyncAccessHandle()}catch(e){no=String(e&&e.name||e)||'full'}   /* no room for even an empty file, or no browser storage: everything stays in memory */
   if(S.diskH)S.diskH.truncate(0);S.disk={h:S.diskH,budget:m.disk*1048576,used:0,at:0,spilled:0,bytes:0,full:no||false,cap:(m.diskCap||0)*1048576}}else S.disk=null;
  postMessage({ok:1});return}
 // the next piece of this helper is fetched while this one is worked on (m.next), so reading and reading-in overlap
 if(m.t==='piece'){const len=m.blob.size;const A=m.first?m.a:m.a-1;let OV=262144,r,trd=0;const AH=S.ahead;S.ahead=null;for(;;){const e0=Math.min(len,m.b+OV);const tr0=performance.now();let u=null;if(AH&&OV===262144&&AH.a===A&&AH.e===e0){const g=await AH.p;if(g&&g.byteLength===e0-A)u=new Uint8Array(g)}if(!u){if(m.rd&&!S.noByob)try{u=await readByob(m.blob,A,e0)}catch(_){S.noByob=1}if(!u)u=readSlice(m.blob,A,e0)}trd+=performance.now()-tr0;
  if(m.next&&!S.ahead){const n=m.next,na=n.a-1,ne=Math.min(len,n.b+262144);S.ahead={a:na,e:ne,p:m.blob.slice(na,ne).arrayBuffer().catch(()=>null)}}
  r=S.piece(u,A,m.b,m.first,e0===len,m.idx,m.q0,m.tyO);if(!r.overrun)break;OV*=4}r.tm=[trd,...(r.tm||[])];if(S.jr)jpiece(r);postMessage(r);return}
 if(m.t==='count'){postMessage({q:S.countq(readSlice(m.blob,m.a,m.b))});return}
 if(m.t==='cols'){postMessage(F4COLS(m));return}if(m.t==='colsend'){const w={};for(const c in S.tw||{})w[c]=S.tw[c].l;S.tw=null;postMessage({words:w});return}
 if(m.t==='finish'){S.ahead=null;postMessage(S.finish());return}
 // hand the working copy's column segments to the page (copies; the helper keeps its own)
 if(m.t==='s'){F4STEP(m);return}
 if(m.t==='split'){F4SPLIT(m);return}if(m.t==='head'){F4HEAD(m);return}if(m.t==='load'){F4LOAD(m);return}
 if(m.t==='export'){S.need(m.c===undefined?null:[m.c]);S.prepPages();const out=[],tr=[];for(const pc of S.pieces){if(!pc)continue;const segs=[];for(let c=0;c<S.NC;c++){if(m.c!==undefined&&c!==m.c){segs.push(null);continue}const seg=segBytes(pc,c);segs.push(seg);tr.push(seg.buffer)}out.push({idx:pc.idx,rows:pc.rows,ty:pc.ty,segs})}postMessage({pieces:out},tr);return}
 // Save step 1 for one column: packed parts, or sorted value list + 1-4 byte codes when that squeezes smaller (judged at level lp)

 // ===== part 5 =====
 // fix 1: value lists made in the helper during the import, in wasm, right after packing
 if(m.t==='packw'){S.acct.brkPieces=S.ex.getBrk();S.remap(m.maps);S.packAll(m.maps);S.prepPages();S.acct.brkPackW=S.ex.getBrk();postMessage({ok:1});return}
 if(m.t==='lists'){let TU=0,TH=0,TS=0;S.need(m.cands);S.prepPages();const ex=S.ex;const t1=performance.now();const out=[],tr=[];const pcs=S.pieces.filter(Boolean);
  /* the codes of a column are 4 bytes a row: past 64 MB per helper they are worked out again when needed instead of kept */if(!S.lean)S.lean=!!S.disk||pcs.reduce((a,p)=>a+p.rows,0)*Math.max(m.all||0,m.cands.length)*4>67108864;
  {let mr=0;for(const pc of pcs)if(pc.dk||S.lean)mr=Math.max(mr,pc.rows,1);if(mr&&(!S.cpTmp||S.cpTmp.rows<mr))S.cpTmp={ptr:ex.alloc(4*mr+8),rows:mr};S.lmaps=S.lmaps||{}}
  for(const pc of pcs){pc.cp=pc.cp||{};for(const c of m.cands)pc.cp[c]=(pc.dk||S.lean)?S.cpTmp.ptr:ex.alloc(4*pc.rows+8)}
  const rowsH=pcs.reduce((a,p)=>a+p.rows,0);const LIMH=m.lfrac?Math.min(m.lim,Math.floor(rowsH*m.lfrac)):m.lim;for(const c of m.cands){const LM=ex.getBrk();ex.lbegin(c,LIMH);let ok=true,isNum=true,grows=0;
   for(const pc of pcs){if(!ok)break;{let r0=0,r;for(;;){const mk=ex.getBrk();const d=ex.alloc(8*pc.rows+8),rp=ex.alloc(8);const ta=performance.now();const [P,cc]=S.colRef(pc,c);const kind=ex.unpack(P,cc,pc.rows,d,rp);const tb=performance.now();isNum=kind!==3;r=ex.ladd(c,kind,d,rp,pc.rows,pc.cp[c],r0);TU+=tb-ta;TH+=performance.now()-tb;ex.setBrk(mk);if(r!==2)break;r0=ex.lrow();ex.lgrow(c);grows++}if(r===1)ok=false}}
   if(ok&&ex.lcount(c)>0){const td=performance.now();const p=ex.lsort(c);TS+=performance.now()-td;const keys=new Uint8Array(ex.memory.buffer,p,ex.lsize()).slice();out.push({c,ok:1,isNum,n:ex.lcount(c),keys,grows});tr.push(keys.buffer)}else if(ok){if(S.lean)ex.setBrk(LM);out.push({c,ok:1,n:0,grows})}else{if(S.lean)ex.setBrk(LM);out.push({c,ok:0})}}
  S.acct.brkLists=ex.getBrk();postMessage({lists:out,listMs:performance.now()-t1,split:[Math.round(TU),Math.round(TH),Math.round(TS)],per:out.map(o=>[o.c,o.ok,o.n||0,o.grows||0])},tr);return}
 // global positions in, then a squeeze sample of the first piece both ways (packed vs list codes)
 if(m.t==='lmap'){const t0=performance.now();const ex=S.ex;S.need(m.cols.map(x=>x.c));S.prepPages();Z.tune(0,0,0,0);WL=0;const pcs=S.pieces.filter(Boolean).sort((a,b)=>a.idx-b.idx);const res=[];
  for(const x of m.cols){const mp=ex.alloc(4*x.map.length+8);new Uint32Array(ex.memory.buffer,mp,x.map.length).set(x.map);S.lmaps[x.c]=mp;for(const pc of pcs)if(!(pc.dk||S.lean))ex.lremap(x.c,pc.cp[x.c],pc.rows,mp);
   let totP=0,totR=0;for(const pc of pcs){totP+=segLen(pc,x.c);totR+=pc.rows}
   const pc=pcs.find(p=>p.rows);if(!pc){res.push({c:x.c,pRaw:1,pZ:0,cRows:0,cZ:0,totP,totR});continue}const seg=segBytes(pc,x.c);const pZ=zsz(seg,m.lp);const mk=ex.getBrk();const dst=ex.alloc(pc.rows*x.W+8);ex.wcodes(S.codes(pc,x.c),pc.rows,x.W,dst);const cZ=zsz(new Uint8Array(ex.memory.buffer,dst,pc.rows*x.W),m.lp);ex.setBrk(mk);
   res.push({c:x.c,pRaw:seg.length,pZ,cRows:pc.rows,cZ,totP,totR})}
  const lz=(m.lz||[]).map(j=>{const n=Math.min(j.u8.length,1<<20);const zs=zsz(j.u8.subarray(0,n),m.lp);return {c:j.c,est:Math.round(zs*j.u8.length/n),raw:j.u8.length}});
  postMessage({res,lz,ms:performance.now()-t0});return}
 // fix 4: Save in the helpers on the pieces they hold; frames per run of consecutive pieces, no copy to the page first
 if(m.t==='save2'){const t0=performance.now();S.need(m.cols.map(x=>x.c));S.prepPages();
  // big tables: squeezed frames go straight to an output file in browser storage; the page builds the download from slices of it
  let OUT=null;if(m.toDisk){let h=null;try{const root=await navigator.storage.getDirectory();const fh=await root.getFileHandle('f4-out-'+(m.tag||0)+'-'+(m.gen||0)+'-'+m.hid+'.bin',{create:true});h=await fh.createSyncAccessHandle();if(!m.append)h.truncate(0);OUT={h,at:m.append?h.getSize():0}}catch(_){if(h)h.close();throw Error('STORAGE_FULL')}}
  const zc=(u,lv)=>{const z=zc0(u,lv);z.crc=F4CRC(z);if(!OUT)return z;let wr=0;if(!(m.outCap&&OUT.at+z.length>m.outCap*1048576)){try{wr=OUT.h.write(z,{at:OUT.at})}catch(_){}}   /* a full disk throws or writes less */
   if(wr!==z.length){try{OUT.h.truncate(0)}catch(_){}OUT.h.close();throw Error('STORAGE_FULL')}const r={fo:OUT.at,length:z.length,crc:z.crc};OUT.at+=z.length;return r};const TR=(z)=>{if(!OUT)tr.push(z.buffer)};const groups=[];let gb=[],gn=0;const gclose=()=>{if(!gn)return;const u=new Uint8Array(gn);let k=0;for(const a of gb){u.set(a,k);k+=a.length}const z=zc(u,m.LV);groups.push({z,crc:z.crc,raw:gn});gb=[];gn=0};const gput=(c,first,meta,u)=>{if(gn&&gn+u.length>m.gmax)gclose();frames.push({c,first,meta,g:groups.length,at:gn,len:u.length});gb.push(u);gn+=u.length;if(gn>=m.gmax)gclose()};const tn=m.tune||{s:0,h:0,c:0,m:0,w:0};Z.tune(tn.s,tn.h,tn.c,tn.m);WL=tn.w;const ex=S.ex;const pcs=S.pieces.filter(Boolean).sort((a,b)=>a.idx-b.idx);const frames=[],tr=[];
  for(const x of m.cols){let acc=[],accN=0,first=-1,prev=-2,meta=[];
   const flush=()=>{if(!accN)return;const u=new Uint8Array(accN);let k=0;for(const a of acc){u.set(a,k);k+=a.length}if(m.small&&accN<m.small){gput(x.c,first,meta,u)}else{const z=zc(u,m.LV);frames.push({c:x.c,first,raw:accN,z,crc:z.crc,meta});TR(z)}acc=[];accN=0;meta=[];first=-1};
   for(const pc of pcs){if(pc.idx!==prev+1)flush();prev=pc.idx;if(first<0)first=pc.idx;
    if(x.mode==='l'){const cpp=S.codes(pc,x.c);const mk=ex.getBrk();const dst=ex.alloc(pc.rows*x.W+8);ex.wcodes(cpp,pc.rows,x.W,dst);acc.push(new Uint8Array(ex.memory.buffer,dst,pc.rows*x.W).slice());ex.setBrk(mk);accN+=pc.rows*x.W}
    else{const sb=segBytes(pc,x.c);acc.push(sb);accN+=sb.length;meta.push([pc.rows,pc.ty[x.c]])}
    if(accN>=m.chunk)flush()}flush()}
  gclose();for(const g of groups)TR(g.z);
  const extras=(m.extras||[]).map(j=>{const u=j.words?strList(j.words,j.raw):j.u8;const z=zc(u,m.LV);TR(z);return {id:j.id,z,crc:z.crc,raw:u.length}});
  if(OUT){try{OUT.h.flush()}catch(_){OUT.h.close();throw Error('STORAGE_FULL')}OUT.h.close()}postMessage({frames,groups,extras,ms:performance.now()-t0},tr);return}

 // merge the 4 helpers' sorted lists for some columns (in wasm)
 if(m.t==='merge'){const t0=performance.now();MG=[];const ex=S.ex;const out=[],tr=[];
  for(const x of m.cols){const mk=ex.getBrk();const k=x.lists.length;const lp=ex.alloc(4*k+8),cp=ex.alloc(4*k+8);let tot=0,totB=0;const cnt=[];
   x.lists.forEach((u,h)=>{const p=ex.alloc(u.length+8);new Uint8Array(ex.memory.buffer,p,u.length).set(u);new Uint32Array(ex.memory.buffer,lp,k)[h]=p;const n=x.isNum?u.length/8:new Uint32Array(u.buffer,u.byteOffset,1)[0];cnt.push(n);new Uint32Array(ex.memory.buffer,cp,k)[h]=n;tot+=n;totB+=u.length});
   const mp=ex.alloc(4*tot+8),op=ex.alloc(totB+16);const tm0=performance.now();let n=ex.lmerge(k,x.isNum?1:0,lp,cp,mp,op);const tm1=performance.now();if(m.twice)n=ex.lmerge(k,x.isNum?1:0,lp,cp,mp,op);MG.push([x.c,x.isNum?'n':'s',tot,Math.round(tm1-tm0),Math.round(performance.now()-tm1)]);const bytes=new Uint8Array(ex.memory.buffer,op,ex.lsize()).slice();const all=new Uint32Array(ex.memory.buffer,mp,tot);const maps=[];let o=0;for(const c of cnt){maps.push(all.slice(o,o+c));o+=c}
   ex.setBrk(mk);out.push({c:x.c,n,bytes,maps});tr.push(bytes.buffer,...maps.map(a=>a.buffer))}
  postMessage({cols:out,ms:performance.now()-t0,mg:MG},tr);return}

 // parse check: the same column from two imports (one-pass widening vs the old read-again), value by value
 if(m.t==='cmp'){const A=[],Bv=[];for(const s of m.segA)segDecode(s,0,true,m.wA,A);for(const s of m.segB)segDecode(s,0,true,m.wB,Bv);let same=0,norm=0,wrong=Math.abs(A.length-Bv.length);const ex=[];
  for(let r=0;r<Math.min(A.length,Bv.length);r++){const a=A[r],b=Bv[r];if(typeof a===typeof b&&(a===b||(typeof a==='number'&&(Object.is(a,b)||(a!==a&&b!==b))))){same++;continue}
   const num=x=>x===null?NaN:typeof x==='number'?x:Number(x);const na=num(a),nb=num(b);if((a===null||(typeof a==='number'&&a!==a))&&(b===null||(typeof b==='number'&&b!==b))){same++;continue}
   if(typeof a!==typeof b&&na===nb){norm++;if(ex.length<2)ex.push(['n',r,String(a),String(b)]);continue}wrong++;if(ex.length<5)ex.push([r,String(a),String(b)])}
  postMessage({c:m.c,n:A.length,same,norm,wrong,ex});return}
 if(m.t==='fold'){const r=foldCol(m);const tr=[];for(const f of r.frames)tr.push((f.z||f.u).buffer);for(const k of ['nz','tx','list','words'])if(r[k]&&r[k].z)tr.push(r[k].z.buffer);postMessage(r,tr);return}
 if(m.t==='foldg'){const r=foldGroup(m);postMessage(r,[r.z.buffer]);return}
 if(m.t==='unz'){const r=zd(m.u8,m.raw);postMessage({u8:r},[r.buffer]);return}
 if(m.t==='z'){const t0=performance.now();const tn=m.tune||{s:0,h:0,c:0,m:0,w:0};Z.tune(tn.s,tn.h,tn.c,tn.m);WL=tn.w;const r=zc(m.u8,m.lv);postMessage({id:m.id,z:r,raw:m.u8.length,ms:performance.now()-t0},[r.buffer]);return}
 // open: decode frames straight from the picked file. units: [{col, fi}] ; keep=false -> every value decoded, not kept
 if(m.t==='open'){const t0=performance.now();const h=m.h,base=m.base;const gcache=new Map();let vals=0,sum=0,bytesRead=0;const lists=new Map();
  const raw=r=>{bytesRead+=r[1];return zd(fcrc(r,readSlice(m.blob,base+r[0],base+r[0]+r[1])),r[2])};const fr=r=>{if(r[0]!=='g')return raw(r);let g=gcache.get(r[1]);if(!g){g=raw(h.groups[r[1]]);gcache.set(r[1],g)}return g.subarray(r[2],r[2]+r[3])};
  const pcm={};for(const [ci,fi] of m.units){const tu=performance.now();const col=h.cols[ci];if(!fi){if(col.nz)raw(col.nz);if(col.tx)raw(col.tx)}
   if(col.t==='list'){let keys=lists.get(ci);if(!keys){const lb=fr(col.list);keys=col.lt==='n'?new Float64Array(lb.slice().buffer):readStrList(lb);lists.set(ci,keys)}const u=fr(col.f[fi]);const n=u.length/col.W;
    if(col.lt==='n'){const D=new Float64Array(n);for(let r=0;r<n;r++){let code=0;for(let k=0;k<col.W;k++)code|=u[r*col.W+k]<<(8*k);code>>>=0;D[r]=code===0?NaN:keys[code-1];if(code)sum+=D[r]}}
    else{const C=new Uint32Array(n);for(let r=0;r<n;r++){let code=0;for(let k=0;k<col.W;k++)code|=u[r*col.W+k]<<(8*k);C[r]=code>>>0;sum+=C[r]}}vals+=n}
   else{if(col.words&&!lists.has(ci))lists.set(ci,readStrList(fr(col.words)));const u=fr(col.f[fi]);let o=0;while(o<u.length){const r=segDecode(u,o,false,null,null);o=r.next;vals+=r.rows;sum+=r.acc}}pcm[ci]=(pcm[ci]||0)+performance.now()-tu}
  postMessage({vals,sum,bytesRead,ms:performance.now()-t0,top:Object.entries(pcm).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([c,t])=>[h.cols[c].n.slice(0,24),h.cols[c].t[0]+(h.cols[c].lt||''),Math.round(t)])});return}
 // open2: work units are byte ranges of the file. items: [{k:'f',ci,fi,r}|{k:'g',gi,r,parts:[[ci,fi,at,len]]}], r=[offset,zlen,raw].
 // Reads are joined when frames sit close together (one read for many frames); a shared squeeze is unpacked once.
 if(m.t==='open2'){const t0=performance.now();const h=m.h,base=m.base;let vals=0,sum=0,tR=0,tZ=0,tD=0,nR=0;const lists=new Map();
  const items=m.items.slice().sort((a,b)=>a.r[0]-b.r[0]);const runs=[];for(const it of items){const a=it.r[0],e=a+it.r[1];const L=runs[runs.length-1];if(L&&a-L.e<=(m.gap||262144)&&e-L.a<=(m.span||(16<<20))){L.e=Math.max(L.e,e);L.items.push(it)}else runs.push({a,e,items:[it]})}
  const keysOf=(ci,bytesOf)=>{let k=lists.get(ci);if(!k){const col=h.cols[ci];const lb=bytesOf(col.list);k=col.lt==='n'?new Float64Array(lb.slice().buffer):readStrList(lb);lists.set(ci,k)}return k};
  const one=(ci,u)=>{const col=h.cols[ci];const td=performance.now();
   if(col.t==='list'){const n=u.length/col.W;if(col.lt==='n'){const keys=keysOf(ci,rawRef);const D=new Float64Array(n);for(let r=0;r<n;r++){let code=0;for(let k=0;k<col.W;k++)code|=u[r*col.W+k]<<(8*k);code>>>=0;D[r]=code===0?NaN:keys[code-1];if(code)sum+=D[r]}}
    else{keysOf(ci,rawRef);const C=new Uint32Array(n);for(let r=0;r<n;r++){let code=0;for(let k=0;k<col.W;k++)code|=u[r*col.W+k]<<(8*k);C[r]=code>>>0;sum+=C[r]}}vals+=n}
   else{if(col.words&&!lists.has(ci))lists.set(ci,readStrList(rawRef(col.words)));let o=0;while(o<u.length){const r=segDecode(u,o,false,null,null);o=r.next;vals+=r.rows;sum+=r.acc}}tD+=performance.now()-td};
  // a list or word block another unit points at: read it on its own (small)
  const gcache=new Map();function rawRef(r){if(r[0]==='g'){let g=gcache.get(r[1]);if(!g){const R=h.groups[r[1]];const t1=performance.now();const z=readSlice(m.blob,base+R[0],base+R[0]+R[1]);nR++;tR+=performance.now()-t1;const t2=performance.now();g=zd(fcrc(R,z),R[2]);tZ+=performance.now()-t2;gcache.set(r[1],g)}return g.subarray(r[2],r[2]+r[3])}
   const t1=performance.now();const z=readSlice(m.blob,base+r[0],base+r[0]+r[1]);nR++;tR+=performance.now()-t1;const t2=performance.now();const u=zd(fcrc(r,z),r[2]);tZ+=performance.now()-t2;return u}
  for(const it of items)if(it.ci!==undefined&&!it.fi)for(const k of ['nz','tx'])if(h.cols[it.ci][k])rawRef(h.cols[it.ci][k]);
  for(const run of runs){const t1=performance.now();const buf=readSlice(m.blob,base+run.a,base+run.e);nR++;tR+=performance.now()-t1;
   for(const it of run.items){const z=buf.subarray(it.r[0]-run.a,it.r[0]-run.a+it.r[1]);const t2=performance.now();const u=zd(fcrc(it.r,z),it.r[2]);tZ+=performance.now()-t2;
    if(it.k==='f')one(it.ci,u);else{gcache.set(it.gi,u);for(const [ci,fi,at,len] of it.parts)one(ci,u.subarray(at,at+len))}}}
  postMessage({vals,sum,ms:performance.now()-t0,tR,tZ,tD,nR,runs:runs.length});return}
 // every-value check for one column: values from the file against values from the working copy segments
 if(m.t==='chk'){const h=m.h,base=m.base,col=h.cols[m.c];const gcache=new Map();const raw=r=>zd(fcrc(r,readSlice(m.blob,base+r[0],base+r[0]+r[1])),r[2]);const fr=r=>{if(r[0]!=='g')return raw(r);let g=gcache.get(r[1]);if(!g){g=raw(h.groups[r[1]]);gcache.set(r[1],g)}return g.subarray(r[2],r[2]+r[3])};
  // stream both sides a frame / a piece at a time (a whole 76M-row column as JS values does not fit a helper)
  let keysAll=null,keysW=null,tyB=col.ty===1?1:2;const used=new Set(),usedW=new Set();function* gotGen(){if(col.t==='list'){const lb=fr(col.list);const keys=col.lt==='n'?new Float64Array(lb.slice().buffer):readStrList(lb);keysAll=keys;for(const f of col.f){const u=fr(f);const n=u.length/col.W;for(let r=0;r<n;r++){let code=0;for(let k=0;k<col.W;k++)code|=u[r*col.W+k]<<(8*k);code>>>=0;if(m.orph&&code)used.add(code-1);yield code===0?(col.lt==='n'?NaN:null):keys[code-1]}}}
   else{const words=col.words?readStrList(fr(col.words)):null;keysW=words;for(const f of col.f){const u=fr(f);let o=0;while(o<u.length){const part=[],y=new DataView(u.buffer,u.byteOffset+o).getUint32(4,true);o=segDecode(u,o,true,words,part).next;tyB=y;yield* part}}}}
  const nz=new Set();if(col.nz){const u=raw(col.nz),a=new Uint32Array(u.slice().buffer);let r=0;for(let i=0;i<a.length;i++)nz.add(r+=a[i])}const wz=new Set(m.nz||[]);
  // Two copies of one table can be cut at other rows, so a cell can be a number in one and text in the other. What counts is the text the person sees: both sides are written out the way the page shows them wherever value, type or format differ
  const txa=new Map(),txb=new Map();if(m.tx)m.tx.r.forEach((r,i)=>txa.set(r,m.tx.t[i]));if(col.tx){const u=raw(col.tx).slice(),n=new Uint32Array(u.buffer,0,1)[0],g=new Uint32Array(u.buffer,4,n),t=f4text(u.subarray(4+4*n)).split('\n');let r=0;if(t.length!==n&&n)throw Error('TX '+n);for(let i=0;i<n;i++)txb.set(r+=g[i],t[i])}if(m.clean&&m.exp)for(const r of m.exp.rows)if(txb.has(r))throw Error('TX old text of an edited cell, row '+r);
  const curs=x=>{if(!Array.isArray(x))return()=>x;let k=0,y;return r=>{while(k<x.length&&x[k][0]<=r)y=x[k++][1];return y}},fa={},fb={};for(const k of['dp','pad','fs']){fa[k]=curs(m.fmt&&m.fmt[k]);fb[k]=curs(col[k])}
  const asShown=(v,ty,d,w,f,x,r)=>{if(typeof v!=='number')return v;if(x.size){const t=x.get(r);if(t!==undefined&&Object.is(Number(t),v))return t}if(ty===1&&Number.isInteger(v)&&!Object.is(v,-0)&&v>=-62135596800&&v<=253402300799)return new Date(v*1000).toISOString().slice(0,19).replace('T',' ')+(f?'.'+'0'.repeat(f):'');return F4RC.shown(v,d,w)};
  const over=(it)=>{const mp=new Map();if(it)for(let i=0;i<it.rows.length;i++)mp.set(it.rows[i],it.vals[i]);return mp};const pat=over(m.pat),exp=over(m.exp);const nn=v=>v===null||v!==v;let row=0;const G=gotGen();let checked=0,wrong=0;const ex=[];
  for(const s of m.segs){const want=[],tyA=new DataView(s.buffer,s.byteOffset).getUint32(4,true);segDecode(s,0,true,m.words,want);for(let r=0;r<want.length;r++){const nx=G.next();let a=want[r];if(nx.done){wrong++;continue}let b=nx.value;if(wz.size&&wz.has(checked+r)&&a===0)a=-0;if(nz.size&&nz.has(checked+r)&&b===0)b=-0;if(m.orph&&keysW&&typeof b==='string')usedW.add(b);if(exp.size&&exp.has(row))a=exp.get(row);if(pat.size&&pat.has(row))b=pat.get(row);const at=row++,ed=exp.has(at)||pat.has(at);if(nn(a)&&nn(b))continue;let ok=typeof a==='number'?Object.is(a,b):a===b;if(!ed&&!nn(a)&&!nn(b)){const da=fa.dp(at),db=fb.dp(at),pa=fa.pad(at),pb=fb.pad(at),sa=fa.fs(at),sb=fb.fs(at);if(!ok||typeof a==='number'&&(tyA!==tyB||(da||0)!==(db||0)||(pa||0)!==(pb||0)||(sa||0)!==(sb||0)||txa.has(at)||txb.has(at)))ok=(a=asShown(a,tyA,da,pa,sa,txa,at))===(b=asShown(b,tyB,db,pb,sb,txb,at))}if(!ok){wrong++;if(ex.length<3)ex.push([checked+r,String(a),String(b)])}}checked+=want.length}
  while(!G.next().done)wrong++;
  let orph=0;if(m.orph&&keysW)for(const k of keysW)if(k!==null&&!usedW.has(k))orph++;if(m.orph&&keysAll)keysAll.forEach((k,i)=>{if(k!==null&&k===k&&!used.has(i))orph++});postMessage({c:m.c,checked,wrong,ex,orph});return}
}
