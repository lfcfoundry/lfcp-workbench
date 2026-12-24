// LFCP format 4 build: helper-side reader core (one wasm instance per helper). Copyright (c) 2026 LFC Foundry. MIT License.
// Shared by f4-helper.js and the pass/fail gate.
// text bytes -> string: UTF-8, or (bytes that are not valid UTF-8) windows-1252, which gives every byte its own character. A leading U+FEFF is kept
const F4TD=new TextDecoder('utf-8',{ignoreBOM:true}),F4TF=new TextDecoder('utf-8',{ignoreBOM:true,fatal:true}),F4T1=new TextDecoder('windows-1252');
function f4bad(u,s){if(s.indexOf('\uFFFD')<0)return false;try{F4TF.decode(u);return false}catch(_){return true}}
// a number as text with at least d decimals (never rounds)
function f4num(v,d){const t=String(v);if(!d||t.indexOf('e')>=0)return t;const k=t.indexOf('.'),h=k<0?0:t.length-k-1;return h>=d?t:t+(k<0?'.':'')+'0'.repeat(d-h)}
function f4text(u){const s=F4TD.decode(u);return f4bad(u,s)?F4T1.decode(u):s}
const W8=[4,4,8,4,4];
const td8=new TextDecoder();
function C5(ex){const S={ex,pieces:[],ty:null,NC:0};
 S.start=function(ty){ex.reset();S.pg=null;S.srm=null;S.cpTmp=null;S.lmaps={};S.scr={};S.acct={raw:0,cols:0,rs:0,packed:0,fixed:0};S.ty=ty;S.NC=ty.length;S.tyP=ex.alloc(ty.length+8);S.tyP2=ex.alloc(ty.length+8);S.wordCols=new Set();ty.forEach((t,c)=>{if(t===3)S.wordCols.add(c)});new Uint8Array(ex.memory.buffer,S.tyP,S.NC).set(ty);ex.init(S.tyP,S.NC);S.outP=ex.alloc(4*S.NC);S.acct.fixed=ex.getBrk();S.endP=ex.alloc(8);S.pieces=[]};
 // u = bytes [a0,e0) of the file; a0 = start of this read; b = nominal end; first = piece starts at a row start; last = e0 is end of file
 S.piece=function(u,a0,b,first,last,idx,q0,tyO){let TP=S.tyP;const TY=tyO||S.ty;/* each piece starts from the guessed types, so a widening stays inside the piece it was needed in (same result as reading again) */if(!tyO)new Uint8Array(S.ex.memory.buffer,S.tyP,S.NC).set(S.ty);if(tyO){TP=S.tyP2;new Uint8Array(S.ex.memory.buffer,TP,S.NC).set(tyO);tyO.forEach((t,c)=>{if(t===3){S.wordCols.add(c);S.ex.ensureDict(c)}})}if(q0===undefined)q0=2;if(!first&&q0!==2&&u[0]===34)q0^=1;/* non-first pieces start one byte early (a-1), so a row starting exactly at a is not skipped */const ex=S.ex,NC=S.NC;let s=0;
  const T0=performance.now();const A16=x=>(x+15)&~15;
  // two reused work blocks per helper: one for the CSV piece, one for its parsed columns and row starts. Only the packed piece outlives them.
  const grab=(k,n)=>{const b=S.scr[k];if(b&&b.size>=n){return b.ptr}const sz=Math.ceil(n*1.1);S.scr[k]={ptr:ex.alloc(sz),size:sz};S.acct.raw+=sz;return S.scr[k].ptr};
  let at=0;const carve=n=>{const p=at;at+=A16(n);return p};const raw=grab('raw',u.length+128);const m8=new Uint8Array(ex.memory.buffer);m8.set(u,raw);const T1=performance.now();m8[raw+u.length]=10;
  if(!first)s=ex.firstRow(raw,u.length,q0);const n=u.length-s,lim=Math.min(n,Math.max(0,b-a0-s));let rows=1;if(ex.countnl)rows+=ex.countnl(raw+s,u.length-s);else for(let i=s;i<u.length;i++)if(m8[raw+i]===10)rows++;
  const T2=performance.now();const ptrs=new Uint32Array(NC);const w8=ex.setCap?[4,4,9,4,4]:W8;{let need=A16(4*rows+8)+64;for(let c=0;c<NC;c++)need+=A16(w8[TY[c]]*rows+8);at=grab('cols',need)}for(let c=0;c<NC;c++){ptrs[c]=carve(w8[TY[c]]*rows+8)}new Uint32Array(ex.memory.buffer,S.outP,NC).set(ptrs);
  const b0=new Uint32Array(ex.memory.buffer,ex.bads(),NC).slice();ex.slowClear();let rsp=0;if(ex.setRS&&S.inplace){rsp=carve(4*rows+8);ex.setRS(rsp)}const ty0=new Uint8Array(ex.memory.buffer,TP,NC).slice();ex.setLast(last?1:0);const T3=performance.now();const got=ex.parse(raw+s,lim,n,TP,NC,S.outP,rows,S.endP);const T4=performance.now();if(ex.setRS)ex.setRS(0);const tyA=Array.from(new Uint8Array(ex.memory.buffer,TP,NC));let wid=null;tyA.forEach((t,c)=>{if(t!==TY[c]){(wid=wid||[]).push(c);if(t===3)S.wordCols.add(c)}});const b1=new Uint32Array(ex.memory.buffer,ex.bads(),NC);const bd={};let anyBad=0;for(let c=0;c<NC;c++)if(b1[c]!==b0[c]){bd[c]=b1[c]-b0[c];anyBad=1}const end=new Uint32Array(ex.memory.buffer,S.endP,1)[0];ptrs.set(new Uint32Array(ex.memory.buffer,S.outP,NC));
  if(ex.overran()&&!last)return {overrun:1};
  // slow numbers: finish with Number()
  const ns=ex.slowN();let slowBad=0;const SL=[];if(ns){const L=new Uint32Array(ex.memory.buffer,ex.slowList(),4*ns).slice(),mk=ex.getBrk(),z=ex.slowText(0),o=ex.alloc(z+8);ex.slowText(o);const X=td8.decode(new Uint8Array(ex.memory.buffer,o,z)).split('\n');ex.setBrk(mk);const F=[];for(let j=0;j<ns;j++){const c=L[4*j+1],tx=X[j],v=Number(tx);SL.push([L[4*j],c,v,tx]);(F[c]||(F[c]=new Float64Array(ex.memory.buffer,ptrs[c],got)))[L[4*j]]=v;if(v!==v)slowBad++}}
  const pc={idx,ty:(wid?tyA:TY).slice(),wid,bd:anyBad?bd:null,cap:rows,rows:got,start:a0+s,end:a0+s+end,xc:ex.extraCells(),ns,slowBad,w:{}};S.pieces[idx]=pc;
  // pack now (text kept as words stays as codes until the word lists are merged), then the work block is free for the next piece
  const ty1=pc.ty.map(t=>t===3?5:t);ex.setEnd(raw+u.length);ex.setCap(rows);new Uint32Array(ex.memory.buffer,S.outP,NC).set(ptrs);new Uint8Array(ex.memory.buffer,S.tyP2,NC).set(ty1);
  const sz1=ex.packSize(S.tyP2,NC,S.outP,got);const d1=ex.alloc(sz1);pc.p1=d1;pc.L1=ex.pack(S.tyP2,NC,S.outP,got,d1);if(ex.getBrk()===A16(d1+sz1))ex.setBrk(A16(d1+pc.L1));/* give back the unused room the size guess reserved */S.acct.packed+=pc.L1;
  const X1=performance.now();const form={};{const pw=new Uint8Array(ex.memory.buffer,ex.pads(),NC),dv=new Uint8Array(ex.memory.buffer,ex.dps(),NC);for(let c=0;c<NC;c++){if(pc.ty[c]!==2)continue;if(pw[c]||dv[c])form[c]=[pw[c],dv[c]]}const nn=ex.nzN();if(nn){const L=new Uint32Array(ex.memory.buffer,ex.nzList(),2*nn),z={};for(let i=0;i<nn;i++){const c=L[2*i+1];if(pc.ty[c]===2)(z[c]=z[c]||[]).push(L[2*i])}form.nz=z}
   // cells that a number with this many decimals would not give back as typed: their own text is kept beside the number
   if(rsp){const odd=new Uint8Array(ex.memory.buffer,ex.odds(),NC).slice(),dq=new Uint8Array(ex.memory.buffer,ex.dps(),NC).slice(),ov={},SLC=new Set(),mk=ex.getBrk();const D=c=>dq[c]?dq[c]-1:0;
    const put=(c,r,t)=>{const o=ov[c]||(ov[c]={r:[],t:[],s:0});if(o.r.length&&o.r[o.r.length-1]>=r)o.s=1;o.r.push(r);o.t.push(t)};
    // flagged by the reader: over 15 digits, .5, 5., very small. The ones that need a look come back with their text
    const FL=[];let nf=ex.flN();if(nf){let cap=0;const lp=new Uint32Array(ex.memory.buffer,ex.flLen(),2*nf);for(let i=1;i<2*nf;i+=2)cap+=lp[i]+1;const o=ex.alloc(cap+8),vp=ex.alloc(8*nf+8),z=ex.flKeep(S.outP,S.tyP2,cap,o,vp);nf=ex.flN();const all=td8.decode(new Uint8Array(ex.memory.buffer,o,z)),L=new Uint32Array(ex.memory.buffer,ex.flList(),2*nf),len=new Uint32Array(ex.memory.buffer,ex.flLen(),2*nf),V=new Float64Array(ex.memory.buffer,vp,nf);let at=0;
     for(let i=0;i<nf;i++){const n=len[2*i+1],t=all.substring(at,at+n);at+=n+1;const c=L[2*i+1],d=D(c),v=V[i];if(!(d<2&&String(v)===t)&&f4num(v,d)!==t){SLC.add(c);FL.push(L[2*i],c,t)}}ex.setBrk(mk)}
    for(const [r,c,v,t] of SL)SLC.add(c);
    // zeros at the end: the text is the digits and the count of decimals
    const whole={};for(let c=0;c<NC;c++)if(odd[c]&&pc.ty[c]===2){const o=ex.alloc(4*got+8),n=ex.oddRows(ptrs[c],ptrs[c]+8*rows,got,D(c),o);if(n){const b=ex.alloc(26*n+48),z=ex.oddFmt(ptrs[c],ptrs[c]+8*rows,o,n,b),R=new Uint32Array(ex.memory.buffer,o,n).slice(),t=td8.decode(new Uint8Array(ex.memory.buffer,b,z-1));
      const nz=form.nz&&form.nz[c];if(!SLC.has(c)&&!nz)whole[c]=[R,t];else{const m=nz&&new Set(nz);t.split('\n').forEach((x,i)=>put(c,R[i],m&&m.has(R[i])?'-'+x:x))}}ex.setBrk(mk)}
    for(let i=0;i<FL.length;i+=3)put(FL[i+1],FL[i],FL[i+2]);
    for(const [r,c,v,t] of SL)if(pc.ty[c]===2){const d=D(c);if(!(d<2&&String(v)===t)&&f4num(v,d)!==t)put(c,r,t)}
    for(const c in ov){let {r,t,s}=ov[c];if(s){const e=[...new Map(r.map((x,i)=>[x,t[i]]))].sort((a,b)=>a[0]-b[0]);r=e.map(x=>x[0]);t=e.map(x=>x[1])}(form.tx=form.tx||{})[c]=[Uint32Array.from(r),t.join('\n')]}for(const c in whole)(form.tx=form.tx||{})[c]=whole[c]}}
  const X2=performance.now();S.index(pc);
  let DW=null;const WC=[];for(let c=0;c<NC;c++)if(pc.ty[c]===3)WC.push(c);
  if(S.jr&&S.disk&&!S.disk.full&&S.disk.used+pc.L1<=S.disk.budget){const tw=performance.now(),J=S.diskWrite([new Uint8Array(ex.memory.buffer,d1,pc.L1),...WC.map(c=>new Uint8Array(ex.memory.buffer,ptrs[c],4*got))]);S.jr.wt=(S.jr.wt||0)+performance.now()-tw;if(J)pc.jk=[J[0],Object.fromEntries(WC.map((c,k)=>[c,J[k+1]]))]}
  if(S.disk){if(S.disk.used+pc.L1>S.disk.budget&&!S.disk.full&&ex.getBrk()===A16(d1+pc.L1)&&(DW=S.diskWrite([new Uint8Array(ex.memory.buffer,d1,pc.L1),...WC.map(c=>new Uint8Array(ex.memory.buffer,ptrs[c],4*got))]))){const D=S.disk;pc.dk={off:DW[0],hdr:new Uint8Array(ex.memory.buffer,d1,4+8*NC).slice()};pc.wd={};WC.forEach((c,k)=>pc.wd[c]=DW[k+1]);D.spilled++;S.acct.packed-=pc.L1;ex.setBrk(d1);pc.p1=0}else S.disk.used+=pc.L1}
  if(!pc.dk)for(let c=0;c<NC;c++)if(pc.ty[c]===3){const w=ex.alloc(4*got+8);new Uint8Array(ex.memory.buffer).copyWithin(w,ptrs[c],ptrs[c]+4*got);pc.w[c]=w;S.acct.cols+=4*got}const tyNow=wid?tyA:TY;const differs=tyNow.some((t,c)=>t!==S.ty[c]);return {form,rows:got,xc:pc.xc,start:pc.start,end:pc.end,ns,bd:pc.bd,ty:differs?tyNow.slice():null,wid,tm:[T1-T0,T2-T1,T3-T2,T4-T3,performance.now()-T4,X1-T4,X2-X1]}};
 // block starts per column, for reading single cells
 S.index=function(pc){const NC=S.NC,got=pc.rows,d1=pc.p1;{const nb=Math.ceil(got/1024)||1;const ip=ex.alloc(4*nb+8);const v=new DataView(ex.memory.buffer);pc.bx=new Uint32Array(nb*NC);for(let c=0;c<NC;c++){if(pc.ty[c]===3)continue;ex.qIndex(d1+ex.colOff(d1,c),v.getUint8(d1+4+8*c),got,ip);pc.bx.set(new Uint32Array(ex.memory.buffer,ip,nb),nb*c)}ex.setBrk(ip)}};
 S.countq=function(u){const p=S.ex.alloc(u.length+8);new Uint8Array(S.ex.memory.buffer).set(u,p);return S.ex.countq(p,u.length)};
 S.finish=function(){const ex=S.ex,NC=S.NC,mem=ex.memory.buffer;const st=new DataView(mem,ex.stats(),NC*48);const stats=[];for(let c=0;c<NC;c++){const o=c*48;stats.push({isum:Number(st.getBigInt64(o,true)),dsum:st.getFloat64(o+8,true),mn:st.getFloat64(o+16,true),mx:st.getFloat64(o+24,true),imn:st.getInt32(o+32,true),imx:st.getInt32(o+36,true),nulls:st.getUint32(o+40,true)})}
  const bad=Array.from(new Uint32Array(mem,ex.bads(),NC));const fr=Array.from(new Uint32Array(mem,ex.fracs(),NC));const nw=new Uint32Array(mem,ex.nw(),NC).slice();
  const words={};const raw={};for(let c=0;c<NC;c++)if(S.wordCols.has(c)){const n=nw[c];const p=ex.alloc(ex.wordBytes(c)+8);ex.words(c,p);const m=new Uint8Array(ex.memory.buffer);const lens=new Uint32Array(ex.memory.buffer,p,n);const out=new Array(n);let q=p+4*n;/* plain letters only: read as one text and sent as one text with the lengths; the page cuts it (mergeWords) */let e=q,any=0;for(let i=0;i<n;i++)e+=lens[i];for(let i=q;i<e&&any<128;i++)any|=m[i];const all=any<128?F4TD.decode(m.subarray(q,e)):null;if(all!==null){words[c]={t:all,l:lens.slice()};continue}for(let i=0;i<n;i++){const u=m.subarray(q,q+lens[i]);let w=F4TD.decode(u);const bd=f4bad(u,w);if(bd)w=F4T1.decode(u);const qt=w.charCodeAt(0)===34;if(qt)w=w.slice(1,-1).replace(/""/g,'"');if(bd){let b=u.slice();if(qt){const o=[];for(let k=1;k<b.length-1;k++){o.push(b[k]);if(b[k]===34&&b[k+1]===34)k++}b=Uint8Array.from(o)}(raw[c]=raw[c]||[]).push([i,b])}out[i]=w;q+=lens[i]}words[c]=out}
  return {stats,bad,fr,words,raw,ragged:ex.raggedCount()}};
 S.remap=function(maps){for(const c in maps){const map=maps[c];let same=true;for(let i=0;i<map.length;i++)if(map[i]!==i){same=false;break}if(same)continue;for(const pc of S.pieces){if(!pc||pc.ty[c]!==3||pc.wd)continue;const a=new Uint32Array(S.ex.memory.buffer,pc.w[c],pc.rows);for(let i=0;i<a.length;i++){const v=a[i];if(v!==0x80000000)a[i]=map[v]}}}};
 S.packAll=function(maps){const ex=S.ex;let bytes=0;for(const pc of S.pieces){if(!pc)continue;const wc=pc.wd?Object.keys(pc.wd).map(Number):Object.keys(pc.w).map(Number);pc.wi={};wc.forEach((c,k)=>pc.wi[c]=k);if(!wc.length)continue;
   const k=wc.length;const mk=ex.getBrk();let src;
   if(pc.wd){src=wc.map(c=>{const p=ex.alloc(4*pc.rows+8);const a=new Uint32Array(ex.memory.buffer,p,pc.rows);S.disk.h.read(a,{at:pc.wd[c]});const map=S.mapOf?S.mapOf(pc,maps,c):maps&&maps[c];if(map)for(let i=0;i<a.length;i++){const v=a[i];if(v!==0x80000000)a[i]=map[v]}return p})}else src=wc.map(c=>pc.w[c]);
   const op=ex.alloc(4*k+8),tp=ex.alloc(k+8);new Uint32Array(ex.memory.buffer,op,k).set(src);new Uint8Array(ex.memory.buffer,tp,k).fill(3);ex.setCap(pc.rows);
   const sz=ex.packSize(tp,k,op,pc.rows);const d=ex.alloc(sz);pc.LW=ex.pack(tp,k,op,pc.rows,d);
   if(pc.wd){new Uint8Array(ex.memory.buffer).copyWithin(mk,d,d+pc.LW);pc.pW=mk;ex.setBrk((mk+pc.LW+15)&~15)}else{pc.pW=d;if(ex.getBrk()===((d+sz+15)&~15))ex.setBrk((d+pc.LW+15)&~15)}
   bytes+=pc.LW;S.acct.packed+=pc.LW}return bytes};
 // list codes of column c for a piece: kept in memory, or (piece in storage) looked up again in this helper's own list, then mapped to the merged list
 S.codes=function(pc,c){if(!(pc.dk||S.lean))return pc.cp[c];const ex=S.ex;const mk=ex.getBrk();const d=ex.alloc(8*pc.rows+8),rp=ex.alloc(8);const [P,cc]=S.colRef(pc,c);const kind=ex.unpack(P,cc,pc.rows,d,rp);const out=S.cpTmp.ptr;const r=ex.ladd(c,kind,d,rp,pc.rows,out,0);ex.setBrk(mk);if(r!==0)throw Error('list lookup '+r);ex.lremap(c,out,pc.rows,S.lmaps[c]);return out};
 // write a packed piece to the page file. When browser storage is full (or a test cap is reached), keep this and later pieces in memory instead
 S.diskWrite=function(parts){const D=S.disk;let n=0;for(const u of parts)n+=u.length;if(D.cap&&D.at+n>D.cap){D.full='cap';return null}
   const offs=[];let at=D.at;try{for(const u of parts){if(D.h.write(u,{at})!==u.length)throw Error('short write');offs.push(at);at+=u.length}}catch(e){D.full=String(e&&e.name||e);try{D.h.truncate(D.at)}catch(_){}return null}
   D.at=at;D.bytes+=n;return offs};
 // room to read one column of a piece kept in browser storage
 S.prepPages=function(){let mx=0;for(const pc of S.pieces){if(!pc||!pc.dk)continue;mx=mx||1;const h=new DataView(pc.dk.hdr.buffer);const n=h.getUint32(0,true);for(let c=0;c<n;c++)mx=Math.max(mx,h.getUint32(8+8*c,true))}if(mx&&(!S.pg||S.pg.size<mx+32)){S.pg={ptr:S.ex.alloc(mx+32),size:mx+32}}};
 S.page=function(pc,c){const ex=S.ex;const h=new DataView(pc.dk.hdr.buffer);const n=h.getUint32(0,true);let off=4+8*n;for(let k=0;k<c;k++)off+=h.getUint32(8+8*k,true);const sz=h.getUint32(8+8*c,true);if(!S.pg||S.pg.size<sz+32)throw Error('page room');
   const P=S.pg.ptr;const m8=new Uint8Array(ex.memory.buffer);new Uint32Array(ex.memory.buffer,P,1)[0]=1;m8.set(pc.dk.hdr.subarray(4+8*c,12+8*c),P+4);S.disk.h.read(new Uint8Array(ex.memory.buffer,P+12,sz),{at:pc.dk.off+off});return P};
 // where column c of a packed piece lives: [block, column index in that block]
 S.colRef=function(pc,c){return pc.ty[c]===3?[pc.pW,pc.wi[c]]:pc.p1?[pc.p1,c]:[S.page(pc,c),0]};
 return S}
function mergeWords(fins,ty){const maps=fins.map(()=>({})),glob={};for(let c=0;c<ty.length;c++)if(ty[c]===3||fins.some(f=>f.words[c])){const g=new Map();fins.forEach((f,h)=>{const ws=f.words[c]||[];const m=new Uint32Array(ws.length);ws.forEach((wd,i)=>{let k=g.get(wd);if(k===undefined){k=g.size;g.set(wd,k)}m[i]=k});maps[h][c]=m});glob[c]=[...g.keys()]}return {maps,glob}}
function widen(ty,bads){let any=false;const W=[2,3,3,4,4];const t2=ty.map((t,c)=>{if(bads[c]>0){any=true;return W[t]}return t});return any?t2:null}
if(typeof module!=='undefined')module.exports={C5,mergeWords,widen,W8};
