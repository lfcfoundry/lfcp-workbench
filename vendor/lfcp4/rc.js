// trial: recipe columns. F4RC.find(file) in a worker: quick F4D1 file in, same file with recipe columns out. F4RC.cell reader below is used by the helper too.
(function(root){'use strict';
const TD=new TextDecoder(),TE=new TextEncoder(),EMPTY=0xffffffff;
let CT;const crc32=u=>{if(!CT)CT=Uint32Array.from({length:256},(_,c)=>{for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;return c>>>0});let c=-1;for(let i=0;i<u.length;i++)c=(c>>>8)^CT[(c^u[i])&255];return~c>>>0};
const P10=[1,10,100,1e3,1e4,1e5,1e6,1e7,1e8,1e9,1e10,1e11,1e12];
// blocks of whole numbers -> f64 (NaN = empty)
function blocks(u,o,rows,out,at,div){const dv=new DataView(u.buffer,u.byteOffset,u.length);for(let b=0;b<rows;b+=1024){const m=Math.min(1024,rows-b);const lo=Number(dv.getBigInt64(o,true)),w=u[o+8],he=u[o+9];o+=16;const e=at+b;if(!w){out.fill(lo/div,e,e+m);continue}let nv=-1;
 if(w<=24){let bit=0,mx=-1;const L=u.length;for(let i=0;i<m;i++){const p=o+(bit>>>3);const x=(((u[p]|(p+1<L?u[p+1]:0)<<8|(p+2<L?u[p+2]:0)<<16|(p+3<L?u[p+3]:0)<<24)>>>(bit&7)))&((1<<w)-1);out[e+i]=x;if(x>mx)mx=x;bit+=w}nv=he?mx:-1}
 else{let bit=0,mx=-1;const M=(1n<<BigInt(w))-1n;for(let i=0;i<m;i++){let p=o+(bit>>>3),x=0n;for(let k=8;k>=0;k--)x=x<<8n|BigInt(p+k<u.length?u[p+k]:0);x=Number((x>>BigInt(bit&7))&M);out[e+i]=x;if(x>mx)mx=x;bit+=w}nv=he?mx:-1}
 for(let i=0;i<m;i++){const x=out[e+i];out[e+i]=x===nv?NaN:(x+lo)/div}o+=Math.ceil(m*w/32)*4}return o}
// whole numbers (f64, NaN = empty) -> blocks
function pack(v,a,rows){const parts=[];let tot=0;for(let b=0;b<rows;b+=1024){const m=Math.min(1024,rows-b);let lo=Infinity,hi=-Infinity,he=0;for(let i=0;i<m;i++){const x=v[a+b+i];if(x!==x)he=1;else{if(x<lo)lo=x;if(x>hi)hi=x}}if(lo===Infinity){lo=0;hi=0}const r=hi-lo+he;let w=0;if(lo===0&&hi===0&&he&&(()=>{for(let i=0;i<m;i++)if(v[a+b+i]===v[a+b+i])return false;return true})()){w=1}else while(r>=2**w)w++;const nv=w===1&&r===1&&lo===0&&hi===0?1:hi-lo+1;
  const u=new Uint8Array(16+Math.ceil(m*w/32)*4);new DataView(u.buffer).setBigInt64(0,BigInt(lo),true);u[8]=w;u[9]=he;let bit=0;if(w<=24){for(let i=0;i<m;i++){const x=v[a+b+i];const y=x!==x?nv:x-lo;let p=16+(bit>>>3),z=y*2**(bit&7);for(let k=0;k<5&&z>0;k++){u[p+k]|=z&255;z=Math.floor(z/256)}bit+=w}}else{for(let i=0;i<m;i++){const x=v[a+b+i];let z=BigInt(x!==x?nv:x-lo)<<BigInt(bit&7),p=16+(bit>>>3);while(z){u[p++]|=Number(z&255n);z>>=8n}bit+=w}}
  parts.push(u);tot+=u.length}const o=new Uint8Array(tot);tot=0;for(const p of parts){o.set(p,tot);tot+=p.length}return o}
const seg=(rows,ty,kind,sc,d)=>{const u=new Uint8Array(20+d.length),v=new DataView(u.buffer);v.setUint32(0,rows,true);v.setUint32(4,ty,true);v.setUint32(8,1,true);u[12]=kind;u[13]=sc;v.setUint32(16,d.length,true);u.set(d,20);return u};
const join=a=>{let n=0;for(const x of a)n+=x.length;const u=new Uint8Array(n);n=0;for(const x of a){u.set(x,n);n+=x.length}return u};
// reader over one file. get(ref) gives raw bytes
function reader(h,get){let N=h.rows,A=0,S0=0,S1=Infinity;const cache=new Map(),lists=new Map();const list=r=>{const key=r.join();let x=lists.get(key);if(!x)lists.set(key,x=list0(r));return x},list0=r=>{const u=get(r),dv=new DataView(u.buffer,u.byteOffset,u.length),n=dv.getUint32(0,true),L=new Uint32Array(n),O=new Uint32Array(n);let o=4+4*n;for(let i=0;i<n;i++){const l=dv.getUint32(4+4*i,true);L[i]=l;O[i]=o;if(l!==EMPTY)o+=l}return{u,L,O,n}};
 // stored cells of a column: {t:'n',v,sc,date} or {t:'t',u,L,O} (one length + place per row)
 function stored(c){const col=h.cols[c];if(col.t==='list'){const W=col.W,cs=[];let r0=0;for(const f of col.f){const n=(f[0]==='g'?f[3]:f[2])/W,a=Math.max(A,r0),b=Math.min(A+N,r0+n);if(a<b)cs.push(get(f).subarray((a-r0)*W,(b-r0)*W));r0+=n}const cd=join(cs);if(col.lt==='n'){const D=new Float64Array(get(col.list).slice().buffer),v=new Float64Array(N);for(let i=0;i<N;i++){let k=0;for(let j=0;j<W;j++)k+=cd[i*W+j]*2**(8*j);v[i]=k?D[k-1]:NaN}return{t:'n',v,sc:-1,date:col.ty===1}}const w=list(col.list),L=new Uint32Array(N),O=new Uint32Array(N);for(let i=0;i<N;i++){let k=0;for(let j=0;j<W;j++)k+=cd[i*W+j]*2**(8*j);L[i]=k?w.L[k-1]:EMPTY;O[i]=k?w.O[k-1]:0}return{t:'t',u:w.u,L,O}}
  let w=null;const ty=new Set(col.segs.map(s=>s[1])),isT=ty.has(3)||ty.has(4);if(isT&&[...ty].some(t=>t<3)||ty.has(1)&&ty.size>1)return null;if(ty.has(3))w=list(col.words);let r=0,v,L,O,us=[],tot=w?w.u.length:0,sc=0;if(isT){L=new Uint32Array(N);O=new Uint32Array(N)}else v=new Float64Array(N);
  let si=0;for(let fi=0;fi<col.f.length;fi++){const nk=col.fk?col.fk[fi]:Infinity;if(si+nk<=S0||si>=S1){si+=nk;continue}const u=get(col.f[fi]),dv=new DataView(u.buffer,u.byteOffset,u.length);let o=0;while(o<u.length){if(si<S0||si>=S1){o+=20+dv.getUint32(o+16,true);si++;continue}si++;const rows=dv.getUint32(o,true),t=dv.getUint32(o+4,true),k=u[o+12],s=u[o+13],n=dv.getUint32(o+16,true),d=o+20;
    if(t===3){const c=new Float64Array(rows);blocks(u,d,rows,c,0,1);for(let i=0;i<rows;i++){const x=c[i];if(x!==x)L[r+i]=EMPTY;else{L[r+i]=w.L[x];O[r+i]=w.O[x]}}}
    else if(t===4){let p=d+4*rows;const b=p;for(let i=0;i<rows;i++){const l=dv.getUint32(d+4*i,true);L[r+i]=l;O[r+i]=tot+p-b;if(l!==EMPTY)p+=l}us.push(u.subarray(b,p));tot+=p-b}
    else if(k===2){for(let i=0;i<rows;i++)v[r+i]=dv.getFloat64(d+8*i,true);sc=99}
    else{blocks(u,d,rows,v,r,P10[s]);if(s>sc)sc=s}r+=rows;o=d+n}}
  if(!isT)return{t:'n',v,sc,date:ty.has(1)};return{t:'t',u:us.length?join(w?[w.u,...us]:us):w.u,L,O}}
 function column(c){let x=cache.get(c);if(x)return x;const col=h.cols[c];x=stored(c);if(x)x.off=A;cache.set(c,x);return x}
 // look at pieces s0 to s1 only: rows a to a+n
 const win=(s0,s1,a,n)=>{cache.clear();S0=s0;S1=s1;A=a;N=n};
 return{column,cache,stored,win,lists}}
const run=(r,i)=>{if(r===undefined)return 0;if(typeof r==='number')return r;let k=0;for(const[a,b]of r){if(a>i)break;k=b}return k};
// how a number cell is shown (no dates, no kept texts: such columns are never parts)
const shown=(x,dp,pad)=>{let s=String(Math.abs(x));if(dp&&!s.includes('e')){const p=s.indexOf('.');const have=p<0?0:s.length-p-1;if(have<dp)s+=(p<0?'.':'')+'0'.repeat(dp-have)}if(pad)s=s.padStart(pad,'0');return x<0||Object.is(x,-0)?'-'+s:s};
// text of a column as {u,L,O}
const asText=(x,col)=>{if(x.t==='t')return x;if(x.txt)return x.txt;const N=x.v.length,L=new Uint32Array(N),O=new Uint32Array(N);let u=new Uint8Array(N*8+64),o=0;const ok=typeof(col.dp||0)==='number'&&typeof(col.pad||0)==='number';for(let i=0;i<N;i++){const y=x.v[i];if(y!==y){L[i]=EMPTY;continue}const s=shown(y,ok?col.dp:run(col.dp,i+(x.off||0)),ok?col.pad:run(col.pad,i+(x.off||0)));if(o+40>u.length){const n=new Uint8Array(u.length*2);n.set(u);u=n}O[i]=o;for(let k=0;k<s.length;k++)u[o++]=s.charCodeAt(k);L[i]=s.length}return x.txt={t:'t',u,L,O}};
// value of the recipe alone. numbers: f64 with NaN never (empty counts as 0); e = 1: empty when any input is empty
function guess(rc,column,N){const p=new Float64Array(N);if(rc.k==='sum'){for(const[c,f]of rc.a){const v=column(c).v;for(let i=0;i<N;i++){const x=v[i];p[i]+=x===x?x*f:0}}if(rc.c)for(let i=0;i<N;i++)p[i]+=rc.c}else{const a=column(rc.a[0]).v,b=column(rc.a[1]).v,q=rc.c;if(rc.k==='mul')for(let i=0;i<N;i++){const x=a[i]*q*b[i];p[i]=x-x===0?x:0}else for(let i=0;i<N;i++){const x=a[i]*q/b[i];p[i]=x-x===0?x:0}}return p}
const emptyIn=(rc,column,N)=>{const e=new Uint8Array(N);if(rc.e)for(const c of rc.k==='sum'?rc.a.map(x=>x[0]):rc.a){const v=column(c).v;for(let i=0;i<N;i++)if(v[i]!==v[i])e[i]=1}return e};
function apply(rc,left,column,N,h){
 if(rc.k==='cat'){const T=rc.a.map(a=>a===null?null:typeof a==='string'?TE.encode(a):asText(column(a),h.cols[a])),L=new Uint32Array(N),O=new Uint32Array(N);
  // a plain copy points at the other column's own bytes
  let cap=64;for(const t of T)if(!t)continue;else if(t.L){let s=0;for(let i=0;i<N;i++)if(t.L[i]!==EMPTY)s+=t.L[i];cap+=s}else cap+=t.length*N;const copy=T.length===1&&T[0]&&T[0].L;const u=new Uint8Array((copy?T[0].u.length:cap)+left.u.length+8);let o=0;if(copy){u.set(T[0].u);o=T[0].u.length}
  for(let i=0;i<N;i++){const l=left.L[i];if(l!==EMPTY){if(!l){L[i]=EMPTY;continue}const fill=left.u[left.O[i]]===43;if(!fill){O[i]=o;L[i]=l-1;const a=left.O[i]+1;for(let k=0;k<l-1;k++)u[o++]=left.u[a+k];continue}}
   if(copy){O[i]=T[0].O[i];L[i]=T[0].L[i];continue}
   const s=o;for(const t of T){if(!t){if(l!==EMPTY){const a=left.O[i]+1;for(let k=0;k<l-1;k++)u[o++]=left.u[a+k]}}else if(t.L){const n=t.L[i];if(n===EMPTY)continue;const a=t.O[i];for(let k=0;k<n;k++)u[o++]=t.u[a+k]}else for(let k=0;k<t.length;k++)u[o++]=t[k]}O[i]=s;L[i]=o-s}return{t:'t',u,L,O}}
 const p=guess(rc,column,N),e=emptyIn(rc,column,N),v=new Float64Array(N),r=left.v;
 // no d: steps are counted in last places of the f64 (0 = exactly the recipe)
 if(rc.d===undefined){const B=new BigInt64Array(v.buffer);v.set(p);for(let i=0;i<N;i++){const x=r[i];if(x!==x||x===0&&e[i])v[i]=NaN;else if(x)B[i]+=BigInt(x)}return{t:'n',v,sc:99}}
 const q=P10[rc.d];for(let i=0;i<N;i++){const x=r[i];v[i]=x!==x||x===0&&e[i]?NaN:(Math.floor(p[i]*q+.5)+x)/q}return{t:'n',v,sc:rc.d,date:!!rc.date}}

// ---------- finder. X = f4-shrink.wasm exports
function find(h,get,X,opt){const N=h.rows,R=reader(h,get),t0=performance.now(),K=[],log=[],PER=opt&&opt.per!==undefined?opt.per:.04,MOST=opt&&opt.window||1<<20;const T={dec:0,num:0,text:0,ver:0,size:0};
 const U8=(p,n)=>new Uint8Array(X.memory.buffer,p,n);const sz=(u,lv)=>{let n=0;for(let a=0;a<u.length||!a;a+=4<<20){const w=u.subarray(a,a+(4<<20)),p=X.malloc(w.length+16);U8(p,w.length).set(w);const bo=X.bound(w.length),o=X.malloc(bo);n+=X.compress(o,bo,p,w.length,lv||6,0)>>>0;X.free(p);X.free(o)}return n};
 let t=performance.now();const NC=h.cols.length;
 // windows of whole pieces, about a million rows each: memory follows the window, never the table
 const B=(h.cols.find(c=>c.segs)||{segs:[[N]]}).segs.map(s=>s[0]),WIN=[];for(let i=0,a=0;i<B.length;){let j=i,n=0;while(j<B.length&&(j===i||n+B[j]<=MOST))n+=B[j++];WIN.push([i,j,a,n]);a+=n;i=j}
 const m=Math.min(N,4096),S=new Uint32Array(m);{let s=12345;for(let i=0;i<m;i++){s=(Math.imul(s,1103515245)+12345)>>>0;S[i]=N<=4096?i:Math.floor((i+(s%1000)/1000)*N/m)}}const m2=Math.min(256,m);
 // a column that is a recipe already holds leftovers, not its values: it takes no part in the search
 for(let c=0;c<NC;c++){if(h.cols[c].rc)continue;const col=h.cols[c],k={c,x:null,y:null,w:null},text=[];let si=0;for(const[s0,s1,a0,n]of WIN){R.win(s0,s1,a0,n);const x=R.column(c);if(!x){k.x=null;break}if(!k.x){k.x={t:x.t,date:x.date,sc:x.sc};if(x.t==='n')k.y=new Float64Array(m)}else if(x.t==='n'&&x.sc>k.x.sc)k.x.sc=x.sc;for(;si<m&&S[si]<a0+n;si++){const i=S[si]-a0;if(k.y)k.y[si]=x.v[i];else{const l=x.L[i];text[si]=l===EMPTY?'':l>4096?'\0'+l:x.u.slice(x.O[i],x.O[i]+l)}}}
  if(!k.x)continue;k.w=i=>{if(k.y){const y=k.y[i];return y!==y?'':shown(y,run(col.dp,S[i]),run(col.pad,S[i]))}const u=text[i];return typeof u==='string'?u:TD.decode(u)};
  k.raw=col.f.reduce((a,r)=>a+(r[0]==='g'?r[3]:r[2]),0);let cost=0;for(const r of col.f)cost+=r[0]==='g'?r[3]*h.groups[r[1]][1]/h.groups[r[1]][2]:r[1];const w=col.words||col.list;if(w)cost+=w[0]==='g'?w[3]*h.groups[w[1]][1]/h.groups[w[1]][2]:w[1];k.cost=cost;K[c]=k;R.cache.clear();R.lists.clear();
  if(k.y){const d=new Set;let nn=0;for(let i=0;i<m;i++){const y=k.y[i];if(y===y){nn++;if(d.size<64)d.add(y)}}k.nn=nn;k.nd=d.size}else if(text.length>m2){const keep=new Set(Array.from({length:m2},(_,i)=>(i*m/m2)|0));for(let i=0;i<m;i++)if(!keep.has(i))text[i]=undefined}}
 T.dec=performance.now()-t;const tot=K.reduce((a,k)=>a+(k?k.cost:0),0),big=Math.max(1500,tot*0.0004);
 const cand=[];const add=(k,rc,hit)=>cand.push({c:k.c,rc,hit});
 const Num=K.filter(k=>k&&k.x.t==='n'&&k.nd>1);const isSum=(k,A,d)=>{let ok=0;const q=d===undefined?0:P10[d];for(let i=0;i<m;i++){const y=k.y[i];let p=A.c||0;for(const[j,f]of A.a){const v=K[j].y[i];p+=v===v?v*f:0}if(y!==y||(q?Math.abs(y-p)*q<.5:Math.abs(y-p)<=1e-12*Math.abs(y)))ok+=y===y?1:0}return ok/Math.max(1,k.nn)};
 // same number, minus the number, one minus the number; pairs a+b, a-b; robust least squares for longer sums
 t=performance.now();for(const k of Num){if(k.cost<big||k.nn<m*.02)continue;const d=k.x.date?0:k.x.sc<=6&&k.x.sc>=0?k.x.sc:undefined;let best={hit:.3};const P=Num.filter(j=>j!==k&&j.x.date===k.x.date);
  if(!k.x.date){for(const j of P)for(const[f,c]of[[1,0],[-1,0],[-1,1],[-1,100],[100,0],[.01,0]]){let ok=0,z=0;for(let i=0;i<256;i++){const s=(i*m)>>8,y=k.y[s],v=j.y[s];if(y!==y)continue;if(y)z++;const e=Math.abs(y-(v===v?v*f+c:c));if(e<=1e-9*Math.abs(y)+(d===undefined?0:.4/P10[d]))ok+=y?1:.01}if(z>20&&ok>z*.5){const A={a:[[j.c,f]],c},h=isSum(k,A,d);if(h>best.hit)best={hit:h,...A}}}
   if(best.hit<.95&&P.length>1){const Q=P.filter(j=>j.nn>m*.02).slice(0,150);const rows=[];for(let i=0;i<m&&rows.length<1500;i++)if(k.y[i]===k.y[i]&&(k.y[i]!==0||i%4===0))rows.push(i);
    let act=Q;for(let it=0;it<7&&act.length&&rows.length>act.length+30;it++){const w=it?wts:null,sol=lsq(k,act,rows,w);if(!sol)break;wts=sol.w;let sel=act.map((j,i)=>[j.c,Math.round(sol.b[i]),sol.b[i]]).filter(x=>Math.abs(x[1])===1&&Math.abs(x[2]-x[1])<.4).map(x=>[x[0],x[1]]);if(sel.length){let A={a:sel,c:0},h=isSum(k,A,d);if(h>best.hit)best={hit:h,...A}}if(it>=2){const n=act.filter((j,i)=>Math.abs(sol.b[i])>.3);if(n.length===act.length&&it>4)break;act=n}}
    if(best.a&&best.a.length>1)for(let ch=true;ch&&best.a.length>1;){ch=false;for(const x of best.a){const A={a:best.a.filter(y=>y!==x),c:best.c},h=isSum(k,A,d);if(h>=best.hit-.002){best={hit:h,...A};ch=true;break}}}}
   if(best.a){const e=nullRule(k,best.a.map(x=>x[0]));const rc={k:'sum',a:best.a};if(best.c)rc.c=best.c;if(d!==undefined)rc.d=d;if(e)rc.e=1;add(k,rc,best.hit)}
   // a x b, a / b
   if(best.hit<.9&&k.nd>40){const Q=P.filter(j=>j.nd>20);const rows=[];for(let i=0;i<m;i++)if(k.y[i])if(k.y[i]===k.y[i])rows.push(i);if(rows.length>60&&Q.length>1){rows.sort((a,b)=>Math.abs(k.y[b])-Math.abs(k.y[a]));rows.length=Math.min(160,rows.length);const n=rows.length,lg=j=>Float64Array.from(rows,i=>{const v=Math.abs(j.y[i]);return v?Math.log(v):NaN});const y=lg(k),L=Q.map(lg);let bp=null;
     for(let a=0;a<Q.length;a++)for(let b=0;b<Q.length;b++){if(a===b)continue;for(const sg of b>a?[1,-1]:[-1]){let bad=0,q=NaN,cnt=0,mn=Infinity,mx=-Infinity;const F=[];for(let i=0;i<12;i++){const x=y[(i*n/12)|0]-L[a][(i*n/12)|0]-sg*L[b][(i*n/12)|0];if(x===x)F.push(x)}if(F.length<8)continue;F.sort((p,q)=>p-q);const md=F[F.length>>1];if(F[F.length-2]-F[1]>.02)continue;let e=0,c=0;for(let i=0;i<n;i++){const x=y[i]-L[a][i]-sg*L[b][i];if(x===x){c++;e+=Math.min(.1,Math.abs(x-md))}}if(c<n*.6)continue;e/=c;if(e<.004&&(!bp||e<bp.e))bp={e,a:Q[a].c,b:Q[b].c,sg,md}}}
     if(bp){let c=Math.exp(bp.md);const p10=10**Math.round(Math.log10(c));if(Math.abs(c/p10-1)<.02)c=p10;else for(let g=0;g<5;g++){const r=Math.round(c*10**g)/10**g;if(r&&Math.abs(r/c-1)<.002){c=r;break}}const rc={k:bp.sg>0?'mul':'div',a:[bp.a,bp.b],c};if(d!==undefined)rc.d=d;if(nullRule(k,rc.a))rc.e=1;let ok=0;for(let i=0;i<m;i++){const y=k.y[i];if(y!==y)continue;const A=K[bp.a].y[i],B=K[bp.b].y[i];let p=bp.sg>0?A*c*B:A*c/B;if(p-p!==0)p=0;if(d!==undefined?Math.round(p*P10[d])===Math.round(y*P10[d]):p===y)ok++}add(k,rc,ok/k.nn)}}}}
  // near a neighbor: the difference is a small number
  if(d!==undefined&&k.x.sc>=0){let bn=null;for(const j of P){if(j.nd<20||j.nn<m*.5)continue;const D=[],Y=[];for(let i=0;i<256;i++){const s=(i*m)>>8;if(k.y[s]===k.y[s]&&j.y[s]===j.y[s]){D.push(Math.abs(k.y[s]-j.y[s]));Y.push(k.y[s])}}if(D.length<100)continue;const md=a=>a.sort((x,y)=>x-y)[a.length>>1];const c=md(Y);const sp=md(Y.map(x=>Math.abs(x-c)));const q=md(D);if(q<sp*.1&&(!bn||q<bn.q))bn={q,j}}if(bn){const rc={k:'sum',a:[[bn.j.c,1]],d};if(k.x.date)rc.date=1;if(nullRule(k,[bn.j.c]))rc.e=1;add(k,rc,0)}}}
 T.num=performance.now()-t;
 function nullRule(k,ins){let both=0,rk=0;for(let i=0;i<m;i++){const e=ins.some(c=>K[c].y[i]!==K[c].y[i]);const y=k.y[i]!==k.y[i];if(e&&y)both++;else if(e&&!y)rk++}return both>0&&rk===0}
 // text
 t=performance.now();
 const W=K.map(k=>k&&!k.x.date&&!h.cols[k.c].tx&&!h.cols[k.c].nz?Array.from({length:m2},(_,i)=>k.w((i*m/m2)|0)):null);const ds=W.map(w=>w?new Set(w).size:0);
 for(const k of K){if(!k||k.x.t!=='t'||k.cost<big||ds[k.c]<4)continue;const w=W[k.c],live=w.filter(x=>x).length;if(live<20)continue;const av=w.reduce((a,x)=>a+x.length,0)/live;if(av<3)continue;
  const part=(ts,dep)=>{const L=ts.filter(x=>x!==null);if(L.length<live*.5)return[null];const cn=new Map;for(const x of L)cn.set(x,(cn.get(x)||0)+1);let top=null;for(const[x,n]of cn)if(!top||n>top[1])top=[x,n];if(top[1]>.97*L.length)return top[0]?[top[0]]:[];
   if(dep<6){let b=null;for(let j=0;j<NC;j++){const q=W[j];if(!q||j===k.c||ds[j]<3)continue;let h=0,ln=0,q8=0;for(let i=0;i<ts.length;i++){if(i===24&&h<4&&ts.length>24)break;const x=ts[i];if(x&&q[i].length>1&&x.includes(q[i])){h++;ln+=q[i].length}}if(h<L.length*.8)continue;const s=ln/L.length;if(s>=2&&(!b||s>b.s||s===b.s&&K[j].x.t==='t'&&K[b.j].x.t==='n'))b={s,j}}
    if(b){const q=W[b.j],l=[],r=[];ts.forEach((x,i)=>{const p=x&&q[i].length>1?x.indexOf(q[i]):-1;if(p<0){l.push(null);r.push(null)}else{l.push(x.slice(0,p));r.push(x.slice(p+q[i].length))}});return[...part(l,dep+1),b.j,...part(r,dep+1)]}}return[null]};
  const a=part(w.map(x=>x||null),0);if(!a.some(x=>typeof x==='number'))continue;const nl=a.filter(x=>x===null).length;if(nl>1)continue;add(k,{k:'cat',a},1)}
 T.text=performance.now()-t;
 // make the leftover, check every row, weigh it
 const zip=u=>{const p=X.malloc(u.length+16);U8(p,u.length).set(u);const bo=X.bound(u.length),o=X.malloc(bo),n=X.compress(o,bo,p,u.length,3,0)>>>0,z=U8(o,n).slice(),c=X.crc32(o,n,0)>>>0;X.free(p);X.free(o);return[new Blob([z]),n,u.length,c]};
 const made=[];for(const z of cand){const k=K[z.c],rc=z.rc,col=h.cols[z.c];if(!col.segs)continue;const tys=new Set(col.segs.map(s=>s[1]===3?4:s[1]));if(tys.size>1)continue;rc.t=[...tys][0];
  t=performance.now();if(k.z0===undefined)k.z0=col.f.reduce((a,f)=>a+sz(get(f)),0)+(col.words||col.list?sz(get(col.words||col.list)):0);T.size+=performance.now()-t;R.lists.clear();
  // working a cell out costs time on every opening: keep a recipe only when the whole column gets smaller by at least this much per row (same limits as the row ordering)
  const need=Math.max(1000,k.z0*.15,N*(rc.k==='cat'?PER*3:PER));let own=0,hit=0,s=0,seen=0,why='';z.f=[];z.fk=[];z.segs=[];
  for(const[s0,s1,a0,n]of WIN){t=performance.now();R.win(s0,s1,a0,n);const x=R.column(z.c),r=left(rc,x,B.slice(s0,s1),n);if(!r){why='no';break}own+=r.own;if(own>N*.5&&rc.k==='cat'){why='no';break}const all=join(r.fr);
   {const hh={rows:n,cols:[{t:'packed',f:[0],segs:r.segs}]},L=reader(hh,()=>all).stored(0),y=apply(rc,L,R.column,n,h);let bad=0;if(x.t==='n'){const A=new BigInt64Array(x.v.buffer,x.v.byteOffset,n),Q=new BigInt64Array(y.v.buffer);for(let i=0;i<n;i++)if(A[i]!==Q[i]&&!(x.v[i]!==x.v[i]&&y.v[i]!==y.v[i]))bad++}else for(let i=0;i<n;i++){const l=x.L[i];if(l!==y.L[i]){bad++;continue}if(l===EMPTY)continue;const a=x.O[i],b=y.O[i];for(let g=0;g<l;g++)if(x.u[a+g]!==y.u[b+g]){bad++;break}}T.ver+=performance.now()-t;if(bad){log.push([col.n,rc.k,'BAD',bad]);why='bad';break}}
   t=performance.now();s+=sz(all);z.f.push(zip(all));z.fk.push(r.segs.length);z.segs.push(...r.segs);seen+=n;T.size+=performance.now()-t;
   if(seen<N&&seen>=N/4&&z.fk.length>1&&k.z0-s/seen*N<need*.5){why='small';z.save=k.z0-s/seen*N;break}}
  if(!why){z.save=k.z0-s;if(z.save<=need)why='small'}if(why){if(why==='small')log.push([col.n,rc.k,'small',+(z.save/N).toFixed(4)]);z.f=null;continue}z.own=own;z.z=s;made.push(z)}
 R.win(0,0,0,0);R.lists.clear();
 // the leftover of one window: null when this recipe can't be used there
 function left(rc,x,B,N){const fr=[];
  if(rc.k==='cat'){const T=rc.a.map(a=>a===null?null:typeof a==='string'?TE.encode(a):asText(R.column(a),h.cols[a])),ri=rc.a.indexOf(null);let r=0,own=0;
   for(const n of B){const L=new Uint32Array(n);let u=new Uint8Array(65536),o=0;const need=q=>{if(o+q>u.length){const y=new Uint8Array(Math.max(u.length*2,o+q));y.set(u);u=y}};
    for(let i=r;i<r+n;i++){const l=x.L[i],e=x.O[i];if(l===EMPTY){let any=false;if(rc.a.length===1&&T[0]&&T[0].L[i]===EMPTY){L[i-r]=EMPTY;continue}L[i-r]=0;continue}
      let ok=true,p=0,q=l;const eat=(t,back)=>{let n,a,b;if(t.L){n=t.L[i];if(n===EMPTY)n=0;a=t.O[i];b=t.u}else{n=t.length;a=0;b=t}if(q-p<n)return false;const s=e+(back?q-n:p);for(let y=0;y<n;y++)if(x.u[s+y]!==b[a+y])return false;if(back)q-=n;else p+=n;return true};
      const end=ri<0?T.length:ri;if(rc.a.length===1&&T[0].L&&T[0].L[i]===EMPTY)ok=false;for(let y=0;ok&&y<end;y++)ok=eat(T[y],false);if(ri>=0)for(let y=T.length-1;ok&&y>ri;y--)ok=eat(T[y],true);
      if(ok&&(ri>=0||p===q)){if(p===q)L[i-r]=EMPTY;else{const g=q-p;need(g+1);u[o++]=43;u.set(x.u.subarray(e+p,e+q),o);o+=g;L[i-r]=g+1}}else{own++;need(l+1);u[o++]=61;u.set(x.u.subarray(e,e+l),o);o+=l;L[i-r]=l+1}}
    const d=new Uint8Array((4*n+o+3)&~3);d.set(new Uint8Array(L.buffer));d.set(u.subarray(0,o),4*n);fr.push(seg(n,4,3,0,d));r+=n}
   return{fr,own,segs:B.map(n=>[n,4])}}
  const p=guess(rc,R.column,N),e=emptyIn(rc,R.column,N),v=new Float64Array(N);let hit=0;if(rc.d===undefined){const A=new BigInt64Array(x.v.buffer,x.v.byteOffset,N),Q=new BigInt64Array(p.buffer);for(let i=0;i<N;i++){const y=x.v[i];if(y!==y){v[i]=e[i]?0:NaN;continue}const g=A[i]-Q[i];if(g>9007199254740991n||g<-9007199254740991n)return null;v[i]=Number(g);if(!v[i]){if(e[i])return null;hit++}}}
  else{const q=P10[rc.d];for(let i=0;i<N;i++){const y=x.v[i];if(y!==y){v[i]=e[i]?0:NaN;continue}v[i]=Math.round(y*q)-Math.floor(p[i]*q+.5);if(Math.abs(v[i])>4e15||(Math.floor(p[i]*q+.5)+v[i])/q!==y)return null;if(!v[i]){if(e[i])return null;hit++}}}
  let r=0;for(const n of B){fr.push(seg(n,0,0,0,pack(v,r,n)));r+=n}return{fr,own:N-hit,segs:B.map(n=>[n,0])}}
 made.sort((a,b)=>b.save-a.save);const isR=new Set,used=new Set,take=[];const ins=rc=>rc.k==='sum'?rc.a.map(x=>x[0]):rc.a.filter(x=>typeof x==='number');h.cols.forEach((c,i)=>{if(c.rc){isR.add(i);ins(c.rc).forEach(x=>used.add(x))}});for(const z of made){const I=ins(z.rc);if(isR.has(z.c)||used.has(z.c)||I.some(i=>isR.has(i)))continue;isR.add(z.c);I.forEach(i=>used.add(i));take.push(z)}
 return{take,T,log,tot,ms:performance.now()-t0}}
let wts=null;function lsq(k,act,rows,w){const n=act.length+1,M=rows.length,sc=act.map(j=>{let s=0;for(const i of rows){const v=Math.abs(j.y[i]);if(v>s)s=v}return s||1});const A=new Float64Array(n*n),b=new Float64Array(n),x=new Float64Array(n);x[n-1]=1;w=w||new Float64Array(M).fill(1);for(let r=0;r<M;r++){const i=rows[r],q=w[r];for(let j=0;j<n-1;j++){const v=act[j].y[i];x[j]=v===v?v/sc[j]:0}for(let j=0;j<n;j++){const y=x[j]*q;if(!y)continue;b[j]+=y*k.y[i];for(let g=0;g<=j;g++)A[j*n+g]+=y*x[g]}}
 for(let j=0;j<n;j++)A[j*n+j]*=1+1e-10,A[j*n+j]+=1e-12;for(let j=0;j<n;j++){for(let g=0;g<=j;g++){let s=A[j*n+g];for(let q=0;q<g;q++)s-=A[j*n+q]*A[g*n+q];if(j===g){if(s<=0)s=1e-12;A[j*n+j]=Math.sqrt(s)}else A[j*n+g]=s/A[g*n+g]}}for(let j=0;j<n;j++){let s=b[j];for(let q=0;q<j;q++)s-=A[j*n+q]*b[q];b[j]=s/A[j*n+j]}for(let j=n-1;j>=0;j--){let s=b[j];for(let q=j+1;q<n;q++)s-=A[q*n+j]*b[q];b[j]=s/A[j*n+j]}
 const nw=new Float64Array(M);let sr=0;const E=new Float64Array(M);for(let r=0;r<M;r++){const i=rows[r];let e=k.y[i]-b[n-1];for(let j=0;j<n-1;j++){const v=act[j].y[i];if(v===v)e-=v/sc[j]*b[j]}E[r]=Math.abs(e)}const md=E.slice().sort()[M>>1]||1e-9;for(let r=0;r<M;r++)nw[r]=1/(E[r]/md*.5+1)**1.5;return{b:act.map((_,j)=>b[j]/sc[j]),w:nw}}
root.F4RC={find,reader,apply,guess,emptyIn,asText,pack,seg,join,crc32,P10,EMPTY,blocks,shown,run};

// one part of a file = exactly one zstd frame, whole, holding exactly the size the header says. Refused before any memory is taken: a made-up size must not reach the unzip code
function f4one(z,raw){const bad=()=>{throw Error('DAMAGED_FILE part')},n=z.length;if(!Number.isInteger(raw)||raw<0||raw>n*32768||raw>2147000000)bad();
 if(n<9||z[0]!==0x28||z[1]!==0xb5||z[2]!==0x2f||z[3]!==0xfd)bad();const d=z[4],sg=d&32,cs=d>>6?1<<(d>>6):sg?1:0;let p=5+(sg?0:1)+[0,1,2,4][d&3];if(p+cs>n)bad();
 if(cs){let v=0;for(let i=cs-1;i>=0;i--)v=v*256+z[p+i];if((cs===2?v+256:v)!==raw)bad()}p+=cs;
 for(;;){if(p+3>n)bad();const b=z[p]|z[p+1]<<8|z[p+2]<<16,t=b>>1&3;p+=3+(t===1?1:b>>3);if(t===3||p>n)bad();if(b&1)break}if(d&4)p+=4;if(p!==n)bad();return z}
root.f4one=f4one;
if(typeof document==='undefined'&&typeof importScripts==='function'&&typeof F4STEP==='undefined'&&self.name==='rc')onmessage=async e=>{try{const m=e.data,t0=performance.now();const X=(await WebAssembly.instantiate(m.mod,{env:{tick:()=>0,rest:()=>{}}})).exports;const rd=(a,b)=>new Uint8Array(new FileReaderSync().readAsArrayBuffer(m.file.slice(a,b)));
 const unz=(z,raw)=>{f4one(z,raw);const p=X.malloc(z.length+16);new Uint8Array(X.memory.buffer,p,z.length).set(z);const o=X.malloc(raw+16);if(!p||!o)throw Error('unz: no memory');if(X.decompress(o,raw,p,z.length)!==raw)throw Error('unz');const u=new Uint8Array(X.memory.buffer,o,raw).slice();X.free(p);X.free(o);return u};
 const zip=(u,lv)=>{const p=X.malloc(u.length+16);new Uint8Array(X.memory.buffer,p,u.length).set(u);const bo=X.bound(u.length),o=X.malloc(bo);const n=X.compress(o,bo,p,u.length,lv,0)>>>0;const z=new Uint8Array(X.memory.buffer,o,n).slice();const c=X.crc32(o,n,0)>>>0;X.free(p);X.free(o);return{z,c}};
 const hd=rd(0,12),dv=new DataView(hd.buffer),hz=dv.getUint32(4,true),hj=dv.getUint32(8,true),base=12+hz;const h=JSON.parse(TD.decode(unz(rd(12,base),hj)));if((h.need||[]).includes('ro')||Object.keys(h.more||{}).some(k=>k!=='at'&&k!=='ans')){postMessage({take:[],log:[]});return}   /* already in its final order, or extra parts (map shapes) that must stay: nothing to look for */const G=new Map;let GN=0;const get=r=>{if(r[0]==='g')return get(h.groups[r[1]]).subarray(r[2],r[2]+r[3]);let g=G.get(r[0]);if(g){G.delete(r[0]);G.set(r[0],g);return g}g=unz(rd(base+r[0],base+r[0]+r[1]),r[2]);G.set(r[0],g);GN+=g.length;for(const[k,u]of G){if(GN<=KEEP||k===r[0])break;G.delete(k);GN-=u.length}return g},KEEP=m.opt&&m.opt.keep||128<<20;
 const r=find(h,get,X,m.opt||{});const extra=[];let at=m.file.size-base;for(const z of r.take){const col=h.cols[z.c];for(const k of['words','list','lt','W','ty'])delete col[k];col.t='packed';col.rc=z.rc;col.f=z.f.map(q=>{const f=[at,q[1],q[2],q[3]];extra.push(q[0]);at+=q[1];return f});col.segs=z.segs;col.fk=z.fk}
 delete h.crc;delete h.more;if(r.take.length)h.need=[...new Set([...(h.need||[]),'rc'])];const j0=JSON.stringify(h).slice(0,-1),oj=TE.encode(j0+',"crc":'+crc32(TE.encode(j0))+'}'),oz=zip(oj,9).z,H=new Uint8Array(12),v=new DataView(H.buffer);H.set([70,52,68,49]);v.setUint32(4,oz.length,true);v.setUint32(8,oj.length,true);
 postMessage({blob:new Blob([H,oz,m.file.slice(base),...extra]),ms:performance.now()-t0,findMs:r.ms,T:r.T,log:r.log,tot:Math.round(r.tot),mem:X.memory.buffer.byteLength,take:r.take.map(z=>[h.cols[z.c].n,JSON.stringify(z.rc).slice(0,160),z.own,Math.round(z.save/1000),Math.round(z.z/1000)])})}catch(err){postMessage({err:String(err&&err.stack||err)})}};

})(self);
