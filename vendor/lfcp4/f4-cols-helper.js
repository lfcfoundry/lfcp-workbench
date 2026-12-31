// LFCP format 4: a piece of the table from columns already held as numbers, codes and text (no CSV in between). Helper side; page side in f4-cols.js.
// Copyright (c) 2026 LFC Foundry. MIT License.
let F4X=null;const F4TT=new TextDecoder('utf-8',{ignoreBOM:true});
// m: {idx, rows, ty:[...], parts:[{n, cols:[{k, a, f, off, bytes}]}]}. Column kinds as in rb/f4cols.js of the Workbench. ty: 1 date, 2 number, 3 words, 4 text
function F4COLS(m){const ex=S.ex,NC=S.NC,got=m.rows,T0=performance.now(),A16=x=>(x+15)&~15;if(!F4X)F4X=new WebAssembly.Instance(new WebAssembly.Module(m.mod),{env:{memory:ex.memory}}).exports;
 const mem=()=>ex.memory.buffer,ty=m.ty,tw=S.tw||(S.tw={});
 // the packer keeps the most decimals of a column (and whether some number keeps its own 8 bytes) from its reader: one made-up row tells it
 const w8=[4,4,9,4,4],BASE=S.wb&&S.wb.rows>=got?S.wb.ptr:0;let p0=BASE;if(!p0){let need=0;for(let c=0;c<NC;c++)need+=A16(9*got+8);p0=ex.alloc(need+A16(8*got+8));S.wb={ptr:p0,rows:got};S.acct.raw+=need}
 const each=A16(9*S.wb.rows+8),ptrs=new Uint32Array(NC),tmp=p0+NC*each;for(let c=0;c<NC;c++)ptrs[c]=p0+c*each;
 if(!S.p10){S.p10=ex.alloc(23*8);new Float64Array(mem(),S.p10,23).set(Array.from({length:23},(_,k)=>Number('1e'+k)))}
 const top=new Uint8Array(NC),slow=[];
 for(let c=0;c<NC;c++){let at=0;const p=ptrs[c],t=ty[c];if(t===4)continue;
  if(t===3&&!tw[c])tw[c]={m:new Map(),l:[]};
  for(const P of m.parts){const x=P.cols[c],n=P.n;if(!n)continue;
   if(t===3){const W=tw[c],k=x.off.length-1,map=new Uint32Array(k),s=F4TT.decode(x.bytes),plain=s.length===x.bytes.length;const used=k>n?new Uint8Array(k):null;if(used)for(let i=0;i<n;i++)used[x.a[i]]=1;
     for(let i=0;i<k;i++){if(used&&!used[i])continue;const a=x.off[i],e=x.off[i+1];if(a===e){map[i]=0x80000000;continue}const v=plain?s.slice(a,e):F4TT.decode(x.bytes.subarray(a,e));let q=W.m.get(v);if(q===undefined){q=W.l.length;W.m.set(v,q);W.l.push(v)}map[i]=q}
     new Int32Array(mem(),tmp,n).set(x.a);const mk=ex.getBrk(),mp=ex.alloc(4*k+8);new Uint32Array(mem(),mp,k).set(map);F4X.remap(tmp,n,mp,p+4*at);ex.setBrk(mk)}
   else if(t===1)new Int32Array(mem(),p+4*at,n).set(x.a);
   else{if(x.k===0){new Int32Array(mem(),tmp,n).set(x.a);F4X.ints(tmp,n,p+8*at,p+8*got+at)}
    else{new Float64Array(mem(),tmp,n).set(x.a);const r=F4X.nums(tmp,n,x.f,p+8*at,p+8*got+at,S.p10)>>>0;if(r===0xffffffff)throw Error('NUMBER_FORM '+c);if(r&256)slow[c]=1;if((r&255)>top[c])top[c]=r&255}}
   at+=n}}
 {const row=ty.map((t,c)=>t===2?(slow[c]?'1e5':top[c]?'0.'+'0'.repeat(top[c]):''):'').join(',')+'\n',u=new TextEncoder().encode(row),mk=ex.getBrk(),r=ex.alloc(u.length+64),o=ex.alloc(4*NC+8),b=ex.alloc(16*NC+16),e=ex.alloc(8);new Uint8Array(mem(),r,u.length).set(u);new Uint32Array(mem(),o,NC).set(ptrs.map((_,c)=>b+16*c));
  new Uint8Array(mem(),S.tyP2,NC).set(ty.map(t=>t===4?3:t));ex.setRS(0);ex.slowClear();ex.setLast(1);ex.parse(r,u.length,u.length,S.tyP2,NC,o,1,e);ex.slowClear();ex.setBrk(mk)}
 const T1=performance.now(),pc={idx:m.idx,ty:ty.slice(),wid:0,bd:null,cap:got,rows:got,start:0,end:0,xc:0,ns:0,slowBad:0,w:{}};S.pieces[m.idx]=pc;
 ex.setCap(got);new Uint32Array(mem(),S.outP,NC).set(ptrs);new Uint8Array(mem(),S.tyP2,NC).set(ty.map(t=>t===3||t===4?5:t));
 const sz=ex.packSize(S.tyP2,NC,S.outP,got),tx=[];let more=0;for(let c=0;c<NC;c++)if(ty[c]===4){let b=0;for(const P of m.parts)b+=P.cols[c].bytes.length;tx[c]=(4*got+b+3)&~3;more+=tx[c]}
 const d0=ex.alloc(sz+more);let L=ex.pack(S.tyP2,NC,S.outP,got,d0);
 if(more){   // text: [length of every row (0xffffffff = empty)] then the letters, put in its place between the packed columns, last column first
  const H=4+8*NC,dv=()=>new DataView(mem(),d0,H),off=[];let o=H;for(let c=0;c<NC;c++){off[c]=o;o+=dv().getUint32(8+8*c,true)}let end=L+more;const u8=new Uint8Array(mem());
  for(let c=NC-1;c>=0;c--){const z=dv().getUint32(8+8*c,true);if(ty[c]!==4){end-=z;if(z)u8.copyWithin(d0+end,d0+off[c],d0+off[c]+z);continue}
   end-=tx[c];const q=d0+end,LN=new Uint32Array(mem(),q,got);let r=0,b=q+4*got;for(const P of m.parts){const x=P.cols[c],F=x.off;for(let i=0;i<P.n;i++){const l=F[i+1]-F[i];LN[r++]=l||0xffffffff}u8.set(x.bytes,b);b+=x.bytes.length}u8.fill(0,b,q+tx[c]);
   const h=dv();h.setUint8(4+8*c,3);h.setUint8(5+8*c,0);h.setUint32(8+8*c,tx[c],true)}L+=more}
 pc.p1=d0;pc.L1=L;ex.setBrk(A16(d0+L));S.acct.packed+=L;if(S.disk)S.disk.used+=L;
 const form={},fr=new Array(NC).fill(0),pw=new Uint8Array(mem(),ex.pads(),NC),dq=new Uint8Array(mem(),ex.dps(),NC).slice();for(let c=0;c<NC;c++){if(ty[c]===2&&(pw[c]||dq[c]))form[c]=[0,dq[c]];if(ty[c]===1)for(const P of m.parts)if(P.n)fr[c]=P.cols[c].f+1}
 // a number that keeps its own 8 bytes and would be shown with zeros it never had keeps its own text
 for(let c=0;c<NC;c++)if(slow[c]){const D=dq[c]?dq[c]-1:0;if(!D)continue;const R=[],t=[];let at=0;for(const P of m.parts){const x=P.cols[c];for(let i=0;i<P.n;i++){const v=x.a[i];if(x.k!==0&&v===v){const s=String(v);if(f4num(v,D)!==s){R.push(at+i);t.push(s)}}}at+=P.n}if(R.length)(form.tx=form.tx||{})[c]=[Uint32Array.from(R),t.join('\n')]}
 S.index(pc);for(let c=0;c<NC;c++)if(ty[c]===3){const w=ex.alloc(4*got+8);new Uint8Array(mem()).copyWithin(w,ptrs[c],ptrs[c]+4*got);pc.w[c]=w;S.acct.cols+=4*got}
 return{form,fr,rows:got,xc:0,start:0,end:0,ns:0,bd:null,ty:null,wid:0,tm:[T1-T0,performance.now()-T1]}}
