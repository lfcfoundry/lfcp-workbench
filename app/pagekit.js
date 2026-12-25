// pagekit.js - "Save as web page": the rows now shown become one .html file that opens by itself.
// Loaded only when that button is pressed (nothing here runs at start-up, import or Save).
// Three parts: CORE (packing, lock), READER (what the saved page runs) and the maker panel.
// CORE and READER are written as functions and copied into the saved page as text, so keep them ASCII only.
(function () {
'use strict';
const CORE = function () {
// ---- core: runs on the page and in a blob helper. Data stays exactly as in the source text.
const TE=new TextEncoder(),TD=new TextDecoder();
const pipe=async(u8,T)=>{ // no Blob here: WebKitGTK helpers of a page opened from disk cannot read Blobs
  const c=new T('deflate-raw'),w=c.writable.getWriter();w.write(u8).catch(()=>{});w.close().catch(()=>{});const r=c.readable.getReader(),l=[];for(;;){const{done,value}=await r.read();if(done)break;l.push(value)}return cat(l)};
const squeeze=u=>pipe(u,CompressionStream),unsqueeze=u=>pipe(u,DecompressionStream);
function parseCSV(t){ // returns {names, cols:[[text]]}; quoted fields, CRLF
  const rows0=[];let i=t.charCodeAt(0)===0xFEFF?1:0,n=t.length,row=[],cols=null,names=null,c=0;
  const put=v=>{if(cols){if(c<cols.length)cols[c].push(v);c++}else row.push(v)};
  const end=()=>{if(!cols){names=row;cols=names.map(()=>[]);c=0}else{if(c===1&&cols.length>1&&cols[0][cols[0].length-1]===''){cols[0].pop();c=0;return}while(c<cols.length)cols[c++].push('');c=0}};
  while(i<n){
    if(t.charCodeAt(i)===34){let j=i+1,q=false;for(;;){j=t.indexOf('"',j);if(j<0){j=n;break}if(t.charCodeAt(j+1)===34){q=true;j+=2;continue}break}
      let v=t.slice(i+1,j);if(q)v=v.replace(/""/g,'"');put(v);i=j+1;const k=t.charCodeAt(i);if(k===44){i++;if(i===n){put('');end()}continue}if(k===13)i++;if(t.charCodeAt(i)===10)i++;end();continue}
    let j=i,k=0;while(j<n&&(k=t.charCodeAt(j))!==44&&k!==10)j++;
    let v=t.slice(i,k===10&&t.charCodeAt(j-1)===13?j-1:j);put(v);i=j+1;if(j>=n||k===10)end();else if(i===n){put('');end()}
  }
  return{names,cols};
}
const NUM=/^-?(0|[1-9]\d*)(\.\d+)?$/;
function planes(v,w){const n=v.length,o=new Uint8Array(n*w);for(let b=0;b<w;b++){const s=8*b,p=b*n;for(let i=0;i<n;i++)o[p+i]=(v[i]>>>s)&255}return o}
function unplanes(o,n,w){const v=w===1?o:w===2?new Uint16Array(n):new Uint32Array(n);if(w>1)for(let b=0;b<w;b++){const s=8*b,p=b*n;for(let i=0;i<n;i++)v[i]|=o[p+i]<<s}return v}
const wid=m=>m<256?1:m<65536?2:4;
async function packCol(name,a){
  const n=a.length;let d=-1,num=true,any=false,mn=Infinity,mx=-Infinity;const v=new Float64Array(n);
  for(let i=0;i<n;i++){const s=a[i];if(s===''){v[i]=NaN;continue}
    const p=s.indexOf('.'),q=p<0?0:s.length-p-1;if(d<0)d=q;if(q!==d||s.length>15||!NUM.test(s)||s==='-0'||(s[0]==='-'&&+s===0)){num=false;break}
    any=true;const x=Math.round(+s*10**d);v[i]=x;if(x<mn)mn=x;if(x>mx)mx=x}
  if(num&&any&&mx-mn<4294967290){
    const c=new Uint32Array(n);for(let i=0;i<n;i++)c[i]=v[i]!==v[i]?0:v[i]-mn+1;
    const w=wid(mx-mn+1);let best=await squeeze(planes(c,w)),delta=0;
    if(w>1){const e=new Uint32Array(n);let p=0;for(let i=0;i<n;i++){const z=(c[i]-p)|0;e[i]=(z<<1)^(z>>31);p=c[i]}const y=await squeeze(planes(e,4));if(y.length<best.length){best=y;delta=1}}
    return{h:{n:name,k:'n',d,mn,mx,w,delta},b:[best]};
  }
  const m=new Map();for(let i=0;i<n;i++){const s=a[i];if(!m.has(s))m.set(s,0)}
  const words=[...m.keys()].sort((x,y)=>x<y?-1:x>y?1:0);words.forEach((s,i)=>m.set(s,i));
  const c=new Uint32Array(n);for(let i=0;i<n;i++)c[i]=m.get(a[i]);const w=wid(words.length);
  return{h:{n:name,k:'t',w,u:words.length},b:[await squeeze(TE.encode(JSON.stringify(words))),await squeeze(planes(c,w))]};
}
async function keyOf(pw,salt){const k=await crypto.subtle.importKey('raw',TE.encode(pw),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
const cat=l=>{let n=0;for(const x of l)n+=x.length;const o=new Uint8Array(n);n=0;for(const x of l){o.set(x,n);n+=x.length}return o};
async function packTable(names,cols,meta){const hs=[],bs=[];for(let i=0;i<names.length;i++){const r=await packCol(names[i],cols[i]);r.h.l=r.b.map(x=>x.length);hs.push(r.h);bs.push(...r.b)}
  return seal(meta,{rows:cols[0]?cols[0].length:0,cols:hs},cat(bs),'')}
async function seal(meta,head,body,pw){const h=TE.encode(JSON.stringify({...meta,...head}));const l=new Uint8Array(4);new DataView(l.buffer).setUint32(0,h.length);const plain=cat([l,h,body]);
  if(!pw)return cat([new Uint8Array([0]),plain]);
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  return cat([new Uint8Array([1]),salt,iv,new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await keyOf(pw,salt),plain))])}
async function openSealed(u,pw){let p,key=null;if(u[0]===0)p=u.subarray(1);else{key=await keyOf(pw,u.subarray(1,17));p=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:u.subarray(17,29)},key,u.subarray(29)))}
  const n=new DataView(p.buffer,p.byteOffset).getUint32(0);return{head:JSON.parse(TD.decode(p.subarray(4,4+n))),body:p.subarray(4+n),key}}
async function openCols(head,body){let o=0;const n=head.rows;return Promise.all(head.cols.map(async h=>{const p=h.l.map(l=>{const x=body.subarray(o,o+l);o+=l;return x});
  if(h.k==='n'){const c=unplanes(await unsqueeze(p[0]),n,h.delta?4:h.w);if(h.delta){let a=0;for(let i=0;i<n;i++){const z=c[i];a=(a+((z>>>1)^-(z&1)))|0;c[i]=a}}return{...h,c}}
  const[a,b]=await Promise.all([unsqueeze(p[0]),unsqueeze(p[1])]);return{...h,words:JSON.parse(TD.decode(a)),c:unplanes(b,n,h.w)}}))}
const cell=(h,i)=>{const c=h.c[i];if(h.k==='t')return h.words[c];return c===0?'':((c-1+h.mn)/10**h.d).toFixed(h.d)};
// ---- raw bytes inside a windows-1252 page: 4 of 256 byte values need two bytes, so about 1.6% extra (base64 adds 33%)
const W1252='\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';
function toRaw(u){let x=0;for(let i=0;i<u.length;i++){const b=u[i];if(b===0||b===13||b===60||b===61)x++}const o=new Uint8Array(u.length+x);x=0;for(let i=0;i<u.length;i++){const b=u[i];if(b===0||b===13||b===60||b===61){o[x++]=61;o[x++]=b+64}else o[x++]=b}return o}
function fromRaw(s){const t=new Uint8Array(65536);for(let i=0;i<256;i++)t[i]=i;for(let i=0;i<32;i++)t[W1252.charCodeAt(i)]=128+i;const n=s.length,o=new Uint8Array(n);let j=0;for(let i=0;i<n;i++){const c=s.charCodeAt(i);o[j++]=c===61?s.charCodeAt(++i)-64:t[c]}return o.subarray(0,j)}
async function check(u){return[...new Uint8Array(await crypto.subtle.digest('SHA-256',u))].slice(0,8).map(x=>x.toString(16).padStart(2,'0')).join('')}
// ---- notes: a locked page keeps them locked with the same password (same key as the table), never as plain text
const b64=u=>{let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s)};
async function sealNotes(nt,key){if(!key)return JSON.stringify(nt);const iv=crypto.getRandomValues(new Uint8Array(12));
  return 'L:'+b64(cat([iv,new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,TE.encode(JSON.stringify(nt))))]))}
async function openNotes(s,key){if(!key)return JSON.parse(s||'{}');if(!s||s.slice(0,2)!=='L:')return{};const u=Uint8Array.from(atob(s.slice(2)),c=>c.charCodeAt(0));
  return JSON.parse(TD.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:u.subarray(0,12)},key,u.subarray(12))))}
};
const READER = function () {
const $=(q,r=document)=>r.querySelector(q),el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const nf=n=>n.toLocaleString('en-US'),mb=n=>n<1e6?Math.max(1,Math.round(n/1e3))+' KB':(n/1e6).toFixed(1)+' MB';
const slot=$('#D'),SUM=slot.getAttribute('data-sum');let H,C,N,ord=null,F={},S=null,notes={},BYTES,KEY=null;
// the page's own parts, kept so that it can write a new copy of itself
const save=(b,n)=>{const a=el('a');a.href=URL.createObjectURL(b);a.download=n;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),6e4);window.lastBlob=b};
const build=(raw,sum,title,nt)=>pageBlob({css:$('style').textContent,core:$('#core').textContent,ui:$('#ui').textContent,csp:$('meta[http-equiv]').content},raw,sum,title,nt,slot.getAttribute('data-links'));
// ---------------- reader side
async function reader(){const u=fromRaw(slot.textContent);
  if(await check(u)!==SUM){const m=el('main','mk');m.append(el('h1','','This file was changed on the way'),el('p','sub','A mail or web program rewrote it, so the table inside cannot be trusted. Ask for it again inside a zip file.'));document.body.append(m);return}
  BYTES=u;let r;
  if(u[0]===1){const m=el('main','mk lock');m.innerHTML='<h1>This table is locked</h1><p class=sub>Type the password the sender gave you.</p><form><input id=pw type=password autofocus><button class=go>Open</button></form><p class=out id=out></p>';document.body.append(m);
    r=await new Promise(ok=>$('form').onsubmit=async e=>{e.preventDefault();$('#out').textContent='Opening...';try{ok(await openSealed(u,$('#pw').value))}catch{$('#out').textContent='That password does not open it.'}});m.remove()}
  else r=await openSealed(u);
  KEY=r.key;notes=await openNotes(slot.getAttribute('data-notes'),KEY);H=r.head;N=H.rows;C=await openCols(H,r.body);document.title=H.title;ui();window.openedAt=performance.now();if(slot.hasAttribute('data-links'))follow()}
// ---- links to other pages in the same folder
// A neighbor page is opened in a hidden, sealed-off frame and only hands over its packed data. This page checks that data against
// the fingerprint taken when the link was made, so nothing else from the neighbor is used. A locked neighbor's data stays locked
// until its password is typed here.
const neighborBytes=file=>new Promise((ok,no)=>{const f=el('iframe','nb');f.setAttribute('sandbox','allow-scripts');f.src=encodeURI(file);
  const done=()=>{clearInterval(t);clearTimeout(z);removeEventListener('message',on);f.remove()};
  const on=e=>{if(e.source===f.contentWindow&&e.data&&e.data.lfc instanceof Uint8Array){done();ok(e.data.lfc)}};addEventListener('message',on);
  const t=setInterval(()=>f.contentWindow&&f.contentWindow.postMessage('lfc-data','*'),50),z=setTimeout(()=>{done();no()},6000);document.body.append(f)});
const askPw=(file,u)=>new Promise(ok=>{const f=el('form','ln pwf'),i=el('input'),b=el('button','','Open it');i.type='password';i.setAttribute('aria-label','Password for '+file);f.append(el('span','',file+' is locked. Its password: '),i,b);$('section').before(f);
  f.onsubmit=async e=>{e.preventDefault();try{const r=await openSealed(u,i.value);f.remove();ok(r)}catch{i.value='';i.placeholder='not that one'}}});
// the filling is done in short slices so that typing and scrolling keep working meanwhile
const tick=()=>new Promise(r=>{const m=new MessageChannel();m.port1.onmessage=()=>{m.port1.close();r()};m.port2.postMessage(0)});
async function each(n,fn){let t=performance.now();for(let a=0;a<n;a+=1000){for(let k=a,e=Math.min(n,a+1000);k<e;k++)fn(k);if(performance.now()-t>8){await tick();t=performance.now()}}}
async function pick(head,body,names){let o=0;const out=new Map(); // only the neighbor's columns that are needed, one at a time
  for(const h of head.cols){const len=h.l.reduce((a,b)=>a+b,0);if(names.includes(h.n)&&!out.has(h.n)){out.set(h.n,(await openCols({rows:head.rows,cols:[h]},body.subarray(o,o+len)))[0]);await tick()}o+=len}return out}
// for each of my rows, what its value in col leads to (-1: nothing). Worked out once per different value.
async function follows(col,byText){const memo=new Map(),to=new Int32Array(N);await each(N,k=>{let j=memo.get(col.c[k]);if(j===undefined){j=byText.get(cell(col,k));if(j===undefined)j=-1;memo.set(col.c[k],j)}to[k]=j});return to}
async function taken(name,src,to){const c=new Uint32Array(N);
  if(src.k==='n'){await each(N,k=>{c[k]=to[k]<0?0:src.c[to[k]]});return{n:name,k:'n',d:src.d,mn:src.mn,c}}
  const words=src.words[0]===''?src.words:['',...src.words],off=words.length-src.words.length;await each(N,k=>{c[k]=to[k]<0?0:src.c[to[k]]+off});return{n:name,k:'t',words,u:words.length,c}}
async function numbers(name,v,d){let mn=Infinity,mx=-Infinity;await each(N,k=>{if(v[k]<mn)mn=v[k];if(v[k]>mx)mx=v[k]});const c=mx-mn<4294967290?new Uint32Array(N):new Float64Array(N); // very large totals (sorted by value instead)
  await each(N,k=>{c[k]=v[k]-mn+1});return{n:name,k:'n',d,mn,c}}
function addColumns(list){for(const h of list){h.from=true;const i=C.push(h)-1;W.push(colWidth(h));headCell(h,i);$('#hd').lastChild.classList.add('from')}widen();draw()}
let LINKS=[];const note_=[];
function say(t){let m=$('#ln');if(!m){m=el('p','ln sub');m.id='ln';$('section').before(m)}m.textContent=t}
function linkify(){const hd=$('#hd').children;for(const l of LINKS){const i=C.findIndex(h=>h.n===l.col&&!h.from);if(i<0)continue;
  for(const r of $('#rw').children){const d=r.children[i+1];if(!d||d.firstElementChild||!d.textContent)continue;const a=el('a','',d.textContent);a.href=encodeURI(l.file)+'#'+encodeURIComponent(l.key)+'='+encodeURIComponent(d.textContent);d.replaceChildren(a)}}
  C.forEach((h,i)=>{if(h.from&&hd[i+1])hd[i+1].classList.add('from')})}
function filterFromAddress(){const at=/^#([^=]+)=(.*)$/.exec(location.hash);if(!at)return;const i=C.findIndex(h=>h.n===decodeURIComponent(at[1]));if(i<0)return;
  F[i]='='+decodeURIComponent(at[2]);$('#hd').children[i+1].querySelector('input').value=F[i];apply()}
// on a page that others point at, the side list opens on who has the most: the first total, else the count
function ranking(){const h=C.find(h=>h.from&&h.name==='total')||C.find(h=>h.from&&h.name==='count');if(!h||h.k!=='n')return;
  const label=C.find(c=>!c.from&&c.k==='t'&&c.u===N&&!LINKS.some(l=>l.col===c.n))||C[0],v=r=>h.c[r]?h.c[r]-1+h.mn:0,top=Array.from({length:N},(_,r)=>r).sort((a,b)=>v(b)-v(a)).slice(0,14),a=$('#as'),mx=Math.max(1,v(top[0]));
  window.P=null;a.innerHTML='';a.append(el('h2','','Highest '+h.n));for(const r of top){const b=el('div','bar'),i=el('i');i.style.width=Math.max(0,v(r))/mx*100+'%';b.append(el('span','',cell(label,r)),el('em','',cell(h,r)),i);a.append(b)}}
async function follow(){
  try{LINKS=await openNotes(slot.getAttribute('data-links'),KEY)}catch{return}
  if(!Array.isArray(LINKS)||!LINKS.length)return;
  filterFromAddress();linkify();new MutationObserver(linkify).observe($('#rw'),{childList:true});
  const add=[],looked=[],totals=[];
  for(const l of LINKS){const i=C.findIndex(h=>h.n===l.col&&!h.from);if(i<0)continue;
    try{say('Looking up '+l.file+'...');const u=await neighborBytes(l.file);
      if(await check(u)!==l.sum){note_.push(l.file+' has changed since this page was made, so its details are not shown.');continue}
      const r=u[0]===1?await askPw(l.file,u):await openSealed(u),n=r.head.rows,T=await pick(r.head,r.body,[l.key,...(l.total||l.show)]),key=T.get(l.key),byText=new Map();
      if(l.total){ // the neighbor's rows point at mine: count and add them up
        const group=new Map(),of=new Int32Array(n),first=[];await each(n,k=>{let g=group.get(key.c[k]);if(g===undefined){g=first.length;first.push(k);group.set(key.c[k],g)}of[k]=g});
        await each(first.length,g=>{byText.set(cell(key,first[g]),g)});const to=await follows(C[i],byText);
        const count=new Float64Array(first.length),v=new Float64Array(N);await each(n,k=>{count[of[k]]++});await each(N,k=>{v[k]=to[k]<0?0:count[to[k]]});
        add.push(Object.assign(await numbers(l.name+' count',v,0),{name:'count'}));
        for(const c of l.total){const src=T.get(c);if(!src||src.k!=='n')continue;const sum=new Float64Array(first.length),w=new Float64Array(N);
          await each(n,k=>{if(src.c[k])sum[of[k]]+=src.c[k]-1+src.mn});await each(N,k=>{w[k]=to[k]<0?0:sum[to[k]]});add.push(Object.assign(await numbers(c+' in '+l.name,w,src.d),{name:'total'}))}
        totals.push(l.file)
      }else{ // my rows point at the neighbor's: look up its columns
        await each(n,k=>{byText.set(cell(key,k),k)});const to=await follows(C[i],byText);
        for(const c of l.show){const src=T.get(c);if(src)add.push(await taken(C.some(h=>h.n===c)?l.name+' '+c:c,src,to))}
        looked.push(l.file)}
    }catch{note_.push(l.file+' was not found in this folder. Put it next to this page to see its details.')}}
  if(add.length){addColumns(add);
    note_.unshift('Shaded columns '+[looked.length&&'are looked up in '+looked.join(' and '),totals.length&&(looked.length?'and ':'')+'add up '+totals.join(' and ')].filter(Boolean).join(' ')+'. Tap a blue value to open its rows there.')}
  if(note_.length)say(note_.join(' '));else $('#ln')&&$('#ln').remove();if(add.length){linkify();if(!Object.keys(F).length&&![...document.querySelectorAll('#hd input')].some(f=>f.value))ranking()}window.linkedAt=performance.now()}

const RH=30;
const colWidth=h=>Math.max(110,Math.min(260,30+8.2*Math.max(h.n.length,h.k==='t'?avg(h):6)));
const widen=()=>{$('#hd').style.width=$('#sp').style.width=$('#rw').style.width=W.reduce((a,b)=>a+b,40)+'px'};
function headCell(h,i){const d=el('div','h'+(h.k==='n'?' num':''));d.style.width=W[i]+'px';const t=el('button','',h.n);t.title='Sort by '+h.n;t.onclick=()=>{S=S&&S.i===i?(S.d>0?{i,d:-1}:null):{i,d:1};panel(i);apply()};const f=el('input');f.placeholder=h.k==='n'?'>5':'find';f.setAttribute('aria-label','Filter '+h.n);let q;f.oninput=()=>{clearTimeout(q);q=setTimeout(()=>{f.value?F[i]=f.value:delete F[i];apply()},120)};d.append(t,f);$('#hd').append(d)}
function ui(){const b=document.body;b.className='rd';b.insertAdjacentHTML('beforeend','<header><div><h1></h1><p class=sub id=sb></p></div><nav><button id=ins>What is inside</button><button id=cs>Save as CSV</button><button id=sv class=go>Save with notes</button></nav></header><p id=msg></p><section><div id=g tabindex=0><div id=hd></div><div id=sp></div><div id=rw></div></div><aside id=as></aside></section>');
  $('h1').textContent=H.title;$('#msg').textContent=H.note||'';if(!H.note)$('#msg').remove();
  window.W=C.map(colWidth);const hd=$('#hd');widen();
  hd.append(el('div','nt'));C.forEach(headCell);
  $('#g').onscroll=()=>requestAnimationFrame(draw);addEventListener('resize',draw);
  $('#ins').onclick=inside;$('#cs').onclick=()=>{const n=len(),o=[C.map(h=>q(h.n)).join(',')];for(let k=0;k<n;k++){const i=at(k);o.push(C.map(h=>q(cell(h,i))).join(','))}save(new Blob([o.join('\r\n')+'\r\n'],{type:'text/csv'}),slug(H.title)+'.csv')};
  $('#sv').onclick=async()=>save(build(toRaw(BYTES),SUM,KEY?'Locked table':H.title,await sealNotes(notes,KEY)),(KEY?'locked-table':slug(H.title))+'-with-notes.html');
  apply();let p=-1;C.forEach((h,i)=>{if(h.k==='t'&&h.u>1&&(p<0||h.u<C[p].u))p=i});panel(p<0?0:p)}
const q=s=>/[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
const avg=h=>{let s=0,n=Math.min(200,N);for(let i=0;i<n;i++)s+=h.words[h.c[i]].length;return s/n+1};
const len=()=>ord?ord.length:N,at=k=>ord?ord[k]:k;
function apply(){const t=performance.now();const ks=Object.keys(F);ord=null;
  if(ks.length){const tests=ks.map(i=>mk(C[i],F[i]));const o=new Uint32Array(N);let n=0;for(let r=0;r<N;r++){let ok=1;for(const[c,m,lo,hi]of tests){const x=c[r];if(m?!m[x]:(x<lo||x>hi)){ok=0;break}}if(ok)o[n++]=r}ord=o.slice(0,n)}
  if(S){const c=C[S.i].c,o=ord||Uint32Array.from({length:N},(_,i)=>i);ord=bycode(o,c,S.d)}
  $('#sb').textContent=(len()===N?nf(N)+' rows':nf(len())+' of '+nf(N)+' rows')+(H.made?' \u00b7 made '+H.made:'');document.querySelectorAll('#hd .h').forEach((d,i)=>d.dataset.s=S&&S.i===i?(S.d>0?'up':'down'):'');
  $('#sp').style.height=Math.min(len()*RH,8e6)+'px';$('#g').scrollTop=0;draw();if(window.P!=null)panel(P);window.applied=performance.now()-t}
function mk(h,f){if(h.k==='n'){const m=/^\s*(>=|<=|>|<|=)?\s*(-?[\d.]+)\s*$/.exec(f);if(!m)return[h.c,new Uint8Array(0)];const v=Math.round(+m[2]*10**h.d*1e6)/1e6-h.mn+1,o=m[1]||'=';return[h.c,null,Math.max(1,o==='>'?Math.floor(v)+1:o==='>='||o==='='?Math.ceil(v):1),o==='<'?Math.ceil(v)-1:o==='<='||o==='='?Math.floor(v):Infinity]}
  const m=new Uint8Array(h.words.length),q=/^\s*(>=|<=|>|<)\s*(-?[\d.]+)\s*$/.exec(f),nr=/^-?\d+(\.\d+)?$/;
  if(q&&h.words.every(w=>w===''||nr.test(w))){const v=+q[2],o=q[1];h.words.forEach((w,i)=>{const x=+w;m[i]=w!==''&&(o==='>'?x>v:o==='<'?x<v:o==='>='?x>=v:x<=v)?1:0});return[h.c,m]} // numbers kept as text (mixed decimals)
  const ex=f[0]==='=',s=(ex?f.slice(1):f).toLowerCase();h.words.forEach((w,i)=>{const l=w.toLowerCase();m[i]=ex?l===s:l.includes(s)});return[h.c,m]}
function bycode(o,c,d){if(c instanceof Float64Array)return o.slice().sort((x,y)=>d*(c[x]-c[y]));let a=o,b=new Uint32Array(o.length),mx=0;for(let i=0;i<o.length;i++)if(c[o[i]]>mx)mx=c[o[i]];for(let s=0;s<32&&(s===0||mx>>>s);s+=16){const k=new Uint32Array(65537);for(let i=0;i<a.length;i++){const x=(c[a[i]]>>>s)&65535;k[(d>0?x:65535-x)+1]++}for(let i=0;i<65536;i++)k[i+1]+=k[i];for(let i=0;i<a.length;i++){const x=(c[a[i]]>>>s)&65535;b[k[d>0?x:65535-x]++]=a[i]}[a,b]=[b,a]}return a}
function draw(){const g=$('#g'),n=len(),hh=$('#hd').offsetHeight,vis=Math.ceil(g.clientHeight/RH)+1,full=n*RH,sh=Math.min(full,8e6),max=Math.max(1,sh+hh-g.clientHeight),top=g.scrollTop,first=full<=8e6?Math.floor(top/RH):Math.floor(top/max*Math.max(0,n-vis+2)),y=full<=8e6?first*RH:top;
  const f=document.createDocumentFragment();for(let k=first;k<Math.min(n,first+vis);k++){const i=at(k),r=el('div','r'+(k&1?' o':''));r.style.top=y+(k-first)*RH+'px';const nb=el('button','nt',notes[i]?'\u25cf':'+');nb.title=notes[i]||'Add a note to this row';nb.setAttribute('aria-label','Note');nb.onclick=()=>note(i);if(notes[i])r.classList.add('has');r.append(nb);C.forEach((h,j)=>{const d=el('div',h.k==='n'?'num':'',cell(h,i));d.style.width=W[j]+'px';r.append(d)});f.append(r)}$('#rw').replaceChildren(f)}
function note(i){const a=$('#as');window.P=null;a.innerHTML='';a.append(el('h2','','Note on this row'));const p=el('p','sub',C.slice(0,4).map(h=>cell(h,i)).filter(Boolean).join(' \u00b7 '));const t=el('textarea');t.id='nx';t.value=notes[i]||'';const b=el('button','go','Keep note');b.id='nk';b.onclick=()=>{t.value.trim()?notes[i]=t.value.trim():delete notes[i];draw();listNotes()};a.append(p,t,b);t.focus()}
function listNotes(){const a=$('#as');a.innerHTML='';const k=Object.keys(notes);a.append(el('h2','',k.length+(k.length===1?' note':' notes')));k.forEach(i=>{const d=el('div','n1');d.append(el('b','',C.slice(0,3).map(h=>cell(h,+i)).filter(Boolean).join(' \u00b7 ')),el('span','',notes[i]));a.append(d)});a.append(el('p','sub','Press "Save with notes" and send that file back. The table inside stays exactly the same.'))}
function panel(i){window.P=i;const h=C[i],n=len(),a=$('#as');a.innerHTML='';a.append(el('h2','',h.k==='t'?'Most common '+h.n:h.n+' totals'));const bars=[];
  if(h.k==='t'){const k=new Uint32Array(h.words.length);for(let r=0;r<n;r++)k[h.c[at(r)]]++;const o=[];for(let j=0;j<k.length;j++)if(k[j])o.push(j);o.sort((x,y)=>k[y]-k[x]);a.append(el('p','sub',nf(o.length)+' different values'));o.slice(0,14).forEach(j=>bars.push([h.words[j]||'(empty)',k[j],'='+h.words[j]]))}
  else{let s=0,m=0,lo=Infinity,hi=-Infinity;for(let r=0;r<n;r++){const x=h.c[at(r)];if(x){s+=x;m++;if(x<lo)lo=x;if(x>hi)hi=x}}const v=x=>((x-1+h.mn)/10**h.d);const d=el('dl');[['Total',m?(s-m+h.mn*m)/10**h.d:0],['Average',m?(s/m-1+h.mn)/10**h.d:0],['Smallest',m?v(lo):0],['Largest',m?v(hi):0],['Empty',n-m]].forEach(([k,x])=>d.append(el('dt','',k),el('dd','',x.toLocaleString('en-US',{maximumFractionDigits:2}))));a.append(d)}
  const mx=Math.max(1,...bars.map(b=>b[1]));bars.forEach(([l,c,f])=>{const b=el('button','bar');const s=el('i');s.style.width=c/mx*100+'%';b.append(el('span','',l),el('em','',nf(c)),s);b.title='Show only these rows';b.onclick=()=>{const inp=$('#hd').children[i+1].querySelector('input');if(F[i]===f){delete F[i];inp.value=''}else{F[i]=f;inp.value=f}apply()};a.append(b)})}
function inside(){window.P=null;const a=$('#as');a.innerHTML='';a.append(el('h2','','What is inside this file'));const l=H.left||{};a.append(el('p','','Exactly '+nf(N)+' rows and '+C.filter(h=>!h.from).length+' columns are in this file, listed below. Nothing is hidden.'),el('p','',l.c||l.r?'The sender left out '+[l.c&&nf(l.c)+' column'+(l.c>1?'s':''),l.r&&nf(l.r)+' rows'].filter(Boolean).join(' and ')+'. They are not in this file.':'The sender left nothing out.'),el('p','sub','This page cannot connect to anything: its own rules block every network request. Data check '+SUM.slice(0,8)+' passed.'));C.filter(h=>!h.from).forEach(h=>{const d=el('div','n1');d.append(el('b','',h.n),el('span','',h.k==='n'?'numbers':nf(h.u)+' different texts'));a.append(d)})}
if(window.parent!==window&&slot.hasAttribute('data-links')){ // a linked page shown inside another one: hand over the packed data and nothing else
  addEventListener('message',e=>{if(e.data==='lfc-data'&&e.source===window.parent)e.source.postMessage({lfc:fromRaw(slot.textContent)},'*')});
}else(document.characterSet!=='windows-1252'?Promise.reject(Error('a web program changed how this file is read. Save it and open it from your computer.')):reader()).catch(e=>{document.body.append(el('p','out','Could not open: '+e.message));console.error(e)});
};
const PAGE_CSS = `:root{color-scheme:light dark;--bg:#fbfaf7;--ink:#1d2327;--mut:#5b6670;--line:#dcdad3;--pan:#fff;--ac:#0b5f73;--acs:#d5e8ec;--alt:#f4f2ec;--w:#8a3b00}
@media(prefers-color-scheme:dark){:root{--bg:#14181b;--ink:#e9ecee;--mut:#a3adb5;--line:#343b41;--pan:#1c2226;--ac:#7cc8da;--acs:#1f434c;--alt:#191e22;--w:#ffb37a}}
*{box-sizing:border-box;margin:0}body{font:15px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--ink)}button,input,textarea{font:inherit;color:inherit}h1{font-size:22px;line-height:1.2;text-wrap:balance}h2{font-size:16px;margin-bottom:4px;overflow-wrap:anywhere}.sub{color:var(--mut);font-size:14px}
button{background:var(--pan);border:1px solid var(--line);border-radius:7px;padding:8px 13px;cursor:pointer}button:hover{border-color:var(--ac)}:focus-visible{outline:2px solid var(--ac);outline-offset:1px}.go{background:var(--ac);color:var(--bg);border-color:var(--ac);font-weight:600}
.mk{max-width:860px;margin:0 auto;padding:44px 20px}.mk h1{font-size:30px;margin-bottom:8px}.mk>.sub{max-width:62ch;font-size:16px;margin-bottom:22px}.mk h2{font-size:19px;margin-top:26px}
.drop{display:grid;gap:2px;border:2px dashed var(--line);border-radius:12px;padding:34px;text-align:center;cursor:pointer;background:var(--pan)}.drop.small{padding:14px 18px;text-align:left;border-style:solid;border-width:1px}.drop input{position:absolute;opacity:0;width:1px}.drop span{color:var(--mut)}
.cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px;margin:12px 0 22px}.col{display:flex;gap:10px;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--pan);align-items:start;cursor:pointer;min-width:0}.col div{min-width:0}.col input{margin-top:4px;accent-color:var(--ac)}.col b,.col span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.col span{font-size:13px;color:var(--mut)}.col.warn{border-color:var(--w)}.col.warn span{color:var(--w);white-space:normal}
.opt{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:18px}.opt label{display:grid;gap:4px;font-size:14px;color:var(--mut)}input:not([type=checkbox]){border:1px solid var(--line);background:var(--pan);border-radius:7px;padding:8px 10px;color:var(--ink);min-width:0}.out{margin-top:12px}.lock form{display:flex;gap:8px;margin-top:16px}
.rd{height:100dvh;display:flex;flex-direction:column}.rd header{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:center;padding:14px 18px}nav{display:flex;gap:8px;flex-wrap:wrap}#msg{margin:0 18px 12px;padding:9px 13px;background:var(--acs);border-radius:8px}
section{flex:1;min-height:0;display:grid;grid-template-columns:1fr 300px;border-top:1px solid var(--line)}#g{overflow:auto;position:relative;background:var(--pan)}#hd{position:sticky;top:0;z-index:2;display:flex;background:var(--bg);border-bottom:1px solid var(--line)}.h{padding:6px;flex:none}.h button{display:block;width:100%;text-align:left;background:none;border:0;padding:3px 4px;font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.h.num button{text-align:right}.h[data-s=up] button::after{content:" \\2191"}.h[data-s=down] button::after{content:" \\2193"}.h input{width:100%;padding:3px 7px;font-size:13px}
#rw{position:absolute;top:auto;left:0}#rw .r{position:absolute;left:0;height:30px;display:flex;width:100%;font-size:14px;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--line)}.r.o{background:var(--alt)}.r.has{background:var(--acs)}.r>div{padding:4px 10px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:none}.num{text-align:right}.nt{width:40px;flex:none;border:0;background:none;padding:0;color:var(--ac)}#sp{position:absolute;pointer-events:none;top:0}
aside{border-left:1px solid var(--line);padding:16px;overflow:auto;display:flex;flex-direction:column;gap:7px}.bar{position:relative;display:flex;justify-content:space-between;gap:10px;padding:5px 9px;text-align:left;overflow:hidden;border-color:transparent;border-radius:5px;flex:none}.bar span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar span,.bar em{position:relative;z-index:1;font-style:normal;font-size:14px}.bar em{font-variant-numeric:tabular-nums}.bar i{position:absolute;inset:0 auto 0 0;background:var(--acs)}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px}a{color:var(--ac)}.ln{margin:0 18px 10px}.pwf{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.nb{display:none}.from{background:var(--acs)}dd{text-align:right;font-variant-numeric:tabular-nums}dt{color:var(--mut)}textarea{min-height:110px;border:1px solid var(--line);background:var(--pan);border-radius:7px;padding:9px}.n1{border-top:1px solid var(--line);padding:7px 0;font-size:14px}.n1 b,.n1 span{display:block;overflow-wrap:anywhere}.n1 span{color:var(--mut)}
@media(max-width:760px){section{grid-template-columns:1fr;grid-template-rows:1fr 38%}aside{border-left:0;border-top:1px solid var(--line)}.rd header{padding:10px 12px}nav button{padding:7px 10px;font-size:14px}}
`;
const slug=t=>(t||'table').replace(/[^\w-]+/g,'-').slice(0,60);
// one file: the data as raw bytes, then the two scripts. nt is the notes text (locked pages: already locked)
function pageBlob(k,raw,sum,title,nt,links){const x=String.fromCharCode(60),esc=s=>s.replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';').replace(/[^\x20-\x7e]/gu,c=>'&#'+c.codePointAt(0)+';');
  const top=x+'!doctype html>'+x+'html lang=en>'+x+'meta charset=windows-1252>'+x+'meta http-equiv=Content-Security-Policy content="'+k.csp+'">'+x+'meta name=viewport content="width=device-width,initial-scale=1">'+x+'title>'+esc(title)+x+'/title>'+x+'style>'+k.css+x+'/style>'+x+'body>'+x+'script type=text/plain id=D data-sum="'+sum+'" data-notes="'+esc(nt)+(links?'" data-links="'+esc(links):'')+'">';
  return new Blob([top,raw,x+'/script>'+x+'script id=core>'+k.core+x+'/script>'+x+'script id=ui>'+k.ui+x+'/script>'],{type:'text/html'})}
// ---- maker: runs in the Workbench page
const WORK = function () {
  let T = null;
  // what linking needs to know about each column that goes in
  const factsOf = (keep) => { return keep.map((i) => { const a = T.cols[i], v = new Set(a); const empty = v.delete(''); return { n: T.names[i], values: v.size <= 300000 ? [...v] : [], unique: !empty && v.size === a.length, number: a.some((x) => x !== '') && a.every((x) => x === '' || /^-?\d+(\.\d+)?$/.test(x)) }; }); };
  onmessage = async (e) => {
    const m = e.data;
    try {
      if (m.do === 'read') {
        T = parseCSV(TD.decode(m.buf));
        const cols = T.cols.map((a, i) => {
          const s = new Set(), L = Math.min(a.length, 20000); let em = 0, ph = 0, f = 0;
          for (let k = 0; k < L; k++) { const x = a[k]; if (!x) continue; f++; s.add(x); if (/^[^@\s]+@[^@\s]+\.\w+$/.test(x)) em++; else if (/^\+?[\d ()-]{9,17}$/.test(x) && /[ ()-]/.test(x) && !/^\d{4}-\d\d-\d\d/.test(x)) ph++; }
          const n = T.names[i]; let warn = '';
          if (f && em > f * .5) warn = 'looks like e-mail addresses'; else if (f && ph > f * .5) warn = 'looks like phone numbers';
          else if (/(^|_|\b)(ssn|passport|birth|dob|salary|password|first.?name|last.?name|surname|address)/i.test(n)) warn = 'the name suggests personal data';
          return { n, ex: [...s].slice(0, 3), warn };
        });
        postMessage({ rows: T.cols[0] ? T.cols[0].length : 0, cols });
      } else if (m.do === 'pack') {
        let u = await packTable(m.keep.map((i) => T.names[i]), m.keep.map((i) => T.cols[i]), { title: m.title, note: m.note, made: m.made, left: { c: T.names.length - m.keep.length, r: m.leftRows } });
        if (m.pw) { const o = await openSealed(u); u = await seal({}, o.head, o.body, m.pw); }
        const raw = toRaw(u);
        // what linking needs to know about each column that went in
        postMessage({ raw, sum: await check(u), facts: factsOf(m.keep) }, [raw.buffer]);
      } else if (m.do === 'facts') { postMessage({ facts: factsOf(m.keep) });
      } else if (m.do === 'links') { // a locked page keeps its links locked too
        const u = fromRaw(m.raw); let key = null; if (m.pw) key = await keyOf(m.pw, u.subarray(1, 17));
        postMessage({ text: await sealNotes(m.links, key) });
      }
    } catch (x) { postMessage({ err: String((x && x.message) || x) }); }
  };
};
const body = (f) => { const s = String(f).replace(/\r/g, ''); return s.slice(s.indexOf('{') + 1, s.lastIndexOf('}')); };
const nf = (n) => n.toLocaleString('en-US'), mb = (n) => (n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toFixed(1) + ' MB');
const sha = async (s) => "'sha256-" + btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))) + "'";
// pages made since the Workbench was opened: the next one can be linked to them
const SET = [];
const plain = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');
const idName = (n) => /(id|code|key|no|number)$/.test(plain(n));
const stem = (file) => plain(file.replace(/\.html$/, '')).replace(/s$/, '');
const matches = (a, b) => { const x = plain(a.n), y = plain(b.n); return x === y; };
// which columns of the new table point at (or are pointed at by) a column of an earlier page
function suggest(cols, rowsOf, page) {
  const found = [];
  for (const a of cols) for (const b of page.facts) {
    const named = matches(a, b) || (plain(b.n) === 'id' && plain(a.n) === stem(page.file) + 'id') || (plain(a.n) === 'id' && plain(b.n) === stem(rowsOf) + 'id');
    if (!named || (!a.unique && !b.unique)) continue;
    const target = b.unique ? b : a, source = b.unique ? a : b, have = new Set(target.values);
    const hit = source.values.reduce((n, v) => n + have.has(v), 0);
    if (source.values.length && hit >= source.values.length * 0.5) found.push({ mine: a.n, theirs: b.n, toTheirs: b.unique, hit, of: source.values.length, file: page.file });
  }
  return found.slice(0, 1);
}
const sumColumns = (facts, skip) => facts.filter((f) => f.number && f.n !== skip && !idName(f.n) && /total|amount|sum|value|revenue|sales|cost|paid|qty|quantity|count/i.test(f.n)).slice(0, 2).map((f) => f.n);
// one zip, stored as it is (the pages are already packed)
function zip(files) {
  const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const parts = [], dir = []; let at = 0, dirLen = 0;
  for (const [name, data] of files) {
    let c = ~0; for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8); c = ~c >>> 0;
    const nm = new TextEncoder().encode(name), h = (sig, len, extra) => { const v = new DataView(new ArrayBuffer(len)); v.setUint32(0, sig, true); let o = extra; v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint32(o + 6, 0x5b970000, true); v.setUint32(o + 10, c, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, nm.length, true); return v; };
    const local = h(0x04034b50, 30, 4), central = h(0x02014b50, 46, 6); central.setUint16(4, 20, true); central.setUint32(42, at, true);
    parts.push(local.buffer, nm, data); dir.push(central.buffer, nm); at += 30 + nm.length + data.length; dirLen += 46 + nm.length;
  }
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, dirLen, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...dir, end.buffer], { type: 'application/zip' });
}
async function kit(linked) {
  // the saved page needs slug and pageBlob too: it writes copies of itself
  const k = { core: body(CORE), ui: 'const slug=' + String(slug).replace(/\r/g, '') + ';\n' + String(pageBlob).replace(/\r/g, '') + '\n' + body(READER), css: PAGE_CSS };
  k.csp = "default-src 'none'; script-src " + await sha(k.core) + ' ' + await sha(k.ui) + '; style-src ' + await sha(k.css) + (linked ? "; frame-src 'self' file:" : '') + "; base-uri 'none'; form-action 'none'";
  return k;
}
const MAX_CSV = 500e6;   // above this the text of one table does not fit comfortably in a tab
function open(ctx) {
  const d = document.createElement('dialog'); d.className = 'pg';
  d.innerHTML = '<h2>Save as web page</h2><p class="hint">One file that opens by itself in any browser. No program, account or internet needed.</p>' +
    '<p class="pgst" role="status"></p><div class="pgcols"></div>' +
    '<div class="pgopt"><label>Title<input class="pgti"></label><label>Message to the reader<input class="pgno" placeholder="optional"></label><label>Password<input class="pgpw" placeholder="optional: locks the file" autocomplete="off"></label></div>' +
    '<div class="pglinks"></div><div class="pgbtn"><button class="pggo" disabled>Make the page</button> <button class="pgx">Close</button></div>';
  document.body.appendChild(d); const q = (s) => d.querySelector(s), st = q('.pgst');
  let w = null, info = null, url = null;
  const close = () => { if (w) w.terminate(); if (url) URL.revokeObjectURL(url); d.remove(); };
  q('.pgx').onclick = close; d.addEventListener('cancel', close);
  q('.pgti').value = ctx.name; d.showModal();
  /* one step at a time: the worker's next answer always belongs to the step that asked (a press during the link suggestions took their answer for the page and wrote an empty one) */
  let turn = Promise.resolve();
  const ask = (x, tr) => { const p = turn.then(() => ask1(x, tr)); turn = p.catch(() => {}); return p; };
  const ask1 = (x, tr) => new Promise((ok, no) => { w.onerror = (e) => no(Error(e.message)); w.onmessage = (e) => (e.data.err ? no(Error(e.data.err)) : ok(e.data)); w.postMessage(x, tr || []); });
  const say = (t, bad) => { st.textContent = t; st.classList.toggle('bad', !!bad); };
  const ready = (async () => {
    say('Reading the ' + nf(ctx.count) + ' rows now shown...');
    const r = await ctx.call({ type: 'export', delim: ',', bom: false });
    if (r.type === 'error') throw Error(r.message);
    if (r.blob.size > MAX_CSV) throw Error('This table is too big for one page. Filter it down first.');
    url = URL.createObjectURL(new Blob([body(CORE), body(WORK)], { type: 'text/javascript' })); w = new Worker(url);
    const buf = await r.blob.arrayBuffer();
    info = await ask({ do: 'read', buf }, [buf]); info.csv = r.blob.size;
    const g = q('.pgcols');
    info.cols.forEach((c, i) => {
      const l = document.createElement('label'), b = document.createElement('input'), t = document.createElement('span'), n = document.createElement('b'), x = document.createElement('small');
      b.type = 'checkbox'; b.checked = !c.warn; b.value = i; n.textContent = c.n; x.textContent = c.warn ? c.warn + ', so it starts left out' : c.ex.join(', ').slice(0, 60) || 'empty';
      if (c.warn) l.className = 'warn'; t.append(n, x); l.append(b, t); g.append(l);
    });
    const out = ctx.total - info.rows;
    say(nf(info.rows) + ' rows go in' + (out > 0 ? ', ' + nf(out) + ' filtered out stay behind' : '') + '. A column you untick is not in the file at all.');
    showLinks();
    q('.pgcols').addEventListener('change', () => showLinks());
    q('.pggo').disabled = false;
  })().catch((e) => say(e.message, true));
  // links to pages made earlier: suggested from matching column names and values, each one ticked until you untick it
  let offers = [];
  async function showLinks() {
    const box = q('.pglinks'); if (!SET.some((x) => x.source !== ctx.name)) return;
    const keep = [...d.querySelectorAll('.pgcols input:checked')].map((b) => +b.value);
    const p = await ask({ do: 'facts', keep });
    const file = slug(q('.pgti').value || 'table') + '.html';
    offers = SET.filter((page) => page.source !== ctx.name).flatMap((page) => suggest(p.facts, file, page).map((o) => ({ ...o, page })));
    box.innerHTML = '';
    const h = document.createElement('p'); h.textContent = offers.length ? 'Link with pages you made earlier:' : 'No matching column in the pages you made earlier, so this page stands alone.'; box.append(h);
    offers.forEach((o, i) => { const l = document.createElement('label'), c = document.createElement('input'), t = document.createElement('span'); c.type = 'checkbox'; c.checked = true; c.value = i;
      t.textContent = o.mine + ' matches ' + o.theirs + ' in ' + o.page.file + ' (' + nf(o.hit) + ' of ' + nf(o.of) + ' values found)'; l.append(c, t); box.append(l); });
  }
  q('.pggo').onclick = async () => {
    const keep = [...d.querySelectorAll('.pgcols input:checked')].map((b) => +b.value), title = q('.pgti').value.trim() || 'Table', pw = q('.pgpw').value;
    if (!keep.length) return say('Tick at least one column.', true);
    q('.pggo').disabled = true; say('Making the page...');
    try {
      const t0 = performance.now();
      const p = await ask({ do: 'pack', keep, title, note: q('.pgno').value, pw, leftRows: Math.max(0, ctx.total - info.rows), made: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) });
      let file = slug(title) + '.html'; if (pw) file = 'locked-table.html';
      // the same table saved again takes the place of its earlier page
      const again = SET.findIndex((x) => x.source === ctx.name);
      if (again >= 0) { const [old] = SET.splice(again, 1); for (const x of SET) x.links = x.links.filter((l) => l.file !== old.file); }
      for (let k = 2; SET.some((x) => x.file === file); k++) file = file.replace(/(-\d+)?\.html$/, '-' + k + '.html');
      const me = { source: ctx.name, file, title: pw ? 'Locked table' : title, raw: p.raw, sum: p.sum, pw, facts: p.facts, links: [] };
      const picked = [...d.querySelectorAll('.pglinks input:checked')].map((c) => offers[+c.value]);
      for (const o of picked) {
        const them = o.page, pointer = o.toTheirs ? me : them, target = o.toTheirs ? them : me, col = o.toTheirs ? o.mine : o.theirs, key = o.toTheirs ? o.theirs : o.mine;
        const name = (x) => x.file.replace(/\.html$/, '');
        const show = target.facts.filter((f) => f.n !== key).slice(0, 3).map((f) => f.n);
        pointer.links.push({ file: target.file, sum: target.sum, name: name(target), col, key, show });
        target.links.push({ file: pointer.file, sum: pointer.sum, name: name(pointer), col: key, key: col, total: sumColumns(pointer.facts, col) });
      }
      SET.push(me);
      const linked = SET.filter((x) => x.links.length), inSet = me.links.length > 0, pages = inSet ? linked : [me];
      let b, name = me.file;
      const files = [];
      for (const x of pages) {
        const text = x.links.length ? (await ask({ do: 'links', links: x.links, raw: new TextDecoder('windows-1252').decode(x.raw), pw: x.pw })).text : '';
        b = pageBlob(await kit(!!text), x.raw, x.sum, x.title, '{}', text); files.push([x.file, b]);
      }
      if (inSet) { b = zip(await Promise.all(files.map(async ([n, f]) => [n, new Uint8Array(await f.arrayBuffer())]))); name = 'linked-pages.zip'; }
      window.__lastPage = { blob: b, ms: Math.round(performance.now() - t0), size: b.size, name, pages: files.map((f) => f[0]) };
      save(b, name);
      say(inSet ? 'Saved ' + name + ' with ' + files.map((f) => f[0]).join(', ') + ' (' + mb(b.size) + '). Unzip them into one folder, then open any of them.' + (pages.some((x) => x.pw) ? ' Send passwords separately.' : '')
        : 'Saved ' + name + ': ' + mb(b.size) + ' (the same rows as CSV: ' + mb(info.csv) + ').' + (pw ? ' Send the password separately.' : '') + ' Save another table as a web page to link the two.');
    } catch (e) { say(e.message, true); }
    q('.pggo').disabled = false;
  };
  return ready;
}
const save = (b, n) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = n; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
window.__PAGE = { open, kit, pageBlob };

})();
