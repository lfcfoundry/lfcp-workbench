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
const build=(raw,sum,title,nt)=>pageBlob({css:$('style').textContent,core:$('#core').textContent,ui:$('#ui').textContent,csp:$('meta[http-equiv]').content},raw,sum,title,nt);
// ---------------- reader side
async function reader(){const u=fromRaw(slot.textContent);
  if(await check(u)!==SUM){const m=el('main','mk');m.append(el('h1','','This file was changed on the way'),el('p','sub','A mail or web program rewrote it, so the table inside cannot be trusted. Ask for it again inside a zip file.'));document.body.append(m);return}
  BYTES=u;let r;
  if(u[0]===1){const m=el('main','mk lock');m.innerHTML='<h1>This table is locked</h1><p class=sub>Type the password the sender gave you.</p><form><input id=pw type=password autofocus><button class=go>Open</button></form><p class=out id=out></p>';document.body.append(m);
    r=await new Promise(ok=>$('form').onsubmit=async e=>{e.preventDefault();$('#out').textContent='Opening...';try{ok(await openSealed(u,$('#pw').value))}catch{$('#out').textContent='That password does not open it.'}});m.remove()}
  else r=await openSealed(u);
  KEY=r.key;notes=await openNotes(slot.getAttribute('data-notes'),KEY);H=r.head;N=H.rows;C=await openCols(H,r.body);document.title=H.title;ui();window.openedAt=performance.now()}
const RH=30;
function ui(){const b=document.body;b.className='rd';b.innerHTML+='<header><div><h1></h1><p class=sub id=sb></p></div><nav><button id=ins>What is inside</button><button id=cs>Save as CSV</button><button id=sv class=go>Save with notes</button></nav></header><p id=msg></p><section><div id=g tabindex=0><div id=hd></div><div id=sp></div><div id=rw></div></div><aside id=as></aside></section>';
  $('h1').textContent=H.title;$('#msg').textContent=H.note||'';if(!H.note)$('#msg').remove();
  const W=C.map(h=>Math.max(110,Math.min(260,30+8.2*Math.max(h.n.length,h.k==='t'?avg(h):6))));window.W=W;const hd=$('#hd');hd.style.width=$('#sp').style.width=$('#rw').style.width=W.reduce((a,b)=>a+b,40)+'px';
  hd.append(el('div','nt'));C.forEach((h,i)=>{const d=el('div','h'+(h.k==='n'?' num':''));d.style.width=W[i]+'px';const t=el('button','',h.n);t.title='Sort by '+h.n;t.onclick=()=>{S=S&&S.i===i?(S.d>0?{i,d:-1}:null):{i,d:1};panel(i);apply()};const f=el('input');f.placeholder=h.k==='n'?'>5':'find';f.setAttribute('aria-label','Filter '+h.n);let q;f.oninput=()=>{clearTimeout(q);q=setTimeout(()=>{f.value?F[i]=f.value:delete F[i];apply()},120)};d.append(t,f);hd.append(d)});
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
  const m=new Uint8Array(h.words.length),ex=f[0]==='=',s=(ex?f.slice(1):f).toLowerCase();h.words.forEach((w,i)=>{const l=w.toLowerCase();m[i]=ex?l===s:l.includes(s)});return[h.c,m]}
function bycode(o,c,d){let a=o,b=new Uint32Array(o.length),mx=0;for(let i=0;i<o.length;i++)if(c[o[i]]>mx)mx=c[o[i]];for(let s=0;s<32&&(s===0||mx>>>s);s+=16){const k=new Uint32Array(65537);for(let i=0;i<a.length;i++){const x=(c[a[i]]>>>s)&65535;k[(d>0?x:65535-x)+1]++}for(let i=0;i<65536;i++)k[i+1]+=k[i];for(let i=0;i<a.length;i++){const x=(c[a[i]]>>>s)&65535;b[k[d>0?x:65535-x]++]=a[i]}[a,b]=[b,a]}return a}
function draw(){const g=$('#g'),n=len(),hh=$('#hd').offsetHeight,vis=Math.ceil(g.clientHeight/RH)+1,full=n*RH,sh=Math.min(full,8e6),max=Math.max(1,sh+hh-g.clientHeight),top=g.scrollTop,first=full<=8e6?Math.floor(top/RH):Math.floor(top/max*Math.max(0,n-vis+2)),y=full<=8e6?first*RH:top;
  const f=document.createDocumentFragment();for(let k=first;k<Math.min(n,first+vis);k++){const i=at(k),r=el('div','r'+(k&1?' o':''));r.style.top=y+(k-first)*RH+'px';const nb=el('button','nt',notes[i]?'\u25cf':'+');nb.title=notes[i]||'Add a note to this row';nb.setAttribute('aria-label','Note');nb.onclick=()=>note(i);if(notes[i])r.classList.add('has');r.append(nb);C.forEach((h,j)=>{const d=el('div',h.k==='n'?'num':'',cell(h,i));d.style.width=W[j]+'px';r.append(d)});f.append(r)}$('#rw').replaceChildren(f)}
function note(i){const a=$('#as');window.P=null;a.innerHTML='';a.append(el('h2','','Note on this row'));const p=el('p','sub',C.slice(0,4).map(h=>cell(h,i)).filter(Boolean).join(' \u00b7 '));const t=el('textarea');t.id='nx';t.value=notes[i]||'';const b=el('button','go','Keep note');b.id='nk';b.onclick=()=>{t.value.trim()?notes[i]=t.value.trim():delete notes[i];draw();listNotes()};a.append(p,t,b);t.focus()}
function listNotes(){const a=$('#as');a.innerHTML='';const k=Object.keys(notes);a.append(el('h2','',k.length+(k.length===1?' note':' notes')));k.forEach(i=>{const d=el('div','n1');d.append(el('b','',C.slice(0,3).map(h=>cell(h,+i)).filter(Boolean).join(' \u00b7 ')),el('span','',notes[i]));a.append(d)});a.append(el('p','sub','Press "Save with notes" and send that file back. The table inside stays exactly the same.'))}
function panel(i){window.P=i;const h=C[i],n=len(),a=$('#as');a.innerHTML='';a.append(el('h2','',h.k==='t'?'Most common '+h.n:h.n+' totals'));const bars=[];
  if(h.k==='t'){const k=new Uint32Array(h.words.length);for(let r=0;r<n;r++)k[h.c[at(r)]]++;const o=[];for(let j=0;j<k.length;j++)if(k[j])o.push(j);o.sort((x,y)=>k[y]-k[x]);a.append(el('p','sub',nf(o.length)+' different values'));o.slice(0,14).forEach(j=>bars.push([h.words[j]||'(empty)',k[j],'='+h.words[j]]))}
  else{let s=0,m=0,lo=Infinity,hi=-Infinity;for(let r=0;r<n;r++){const x=h.c[at(r)];if(x){s+=x;m++;if(x<lo)lo=x;if(x>hi)hi=x}}const v=x=>((x-1+h.mn)/10**h.d);const d=el('dl');[['Total',m?(s-m+h.mn*m)/10**h.d:0],['Average',m?(s/m-1+h.mn)/10**h.d:0],['Smallest',m?v(lo):0],['Largest',m?v(hi):0],['Empty',n-m]].forEach(([k,x])=>d.append(el('dt','',k),el('dd','',x.toLocaleString('en-US',{maximumFractionDigits:2}))));a.append(d)}
  const mx=Math.max(1,...bars.map(b=>b[1]));bars.forEach(([l,c,f])=>{const b=el('button','bar');const s=el('i');s.style.width=c/mx*100+'%';b.append(el('span','',l),el('em','',nf(c)),s);b.title='Show only these rows';b.onclick=()=>{const inp=$('#hd').children[i+1].querySelector('input');if(F[i]===f){delete F[i];inp.value=''}else{F[i]=f;inp.value=f}apply()};a.append(b)})}
function inside(){window.P=null;const a=$('#as');a.innerHTML='';a.append(el('h2','','What is inside this file'));const l=H.left||{};a.append(el('p','','Exactly '+nf(N)+' rows and '+C.length+' columns, listed below. Nothing is hidden.'),el('p','',l.c||l.r?'The sender left out '+[l.c&&nf(l.c)+' column'+(l.c>1?'s':''),l.r&&nf(l.r)+' rows'].filter(Boolean).join(' and ')+'. They are not in this file.':'The sender left nothing out.'),el('p','sub','This page cannot connect to anything: its own rules block every network request. Data check '+SUM.slice(0,8)+' passed.'));C.forEach(h=>{const d=el('div','n1');d.append(el('b','',h.n),el('span','',h.k==='n'?'numbers':nf(h.u)+' different texts'));a.append(d)})}
(document.characterSet!=='windows-1252'?Promise.reject(Error('a web program changed how this file is read. Save it and open it from your computer.')):reader()).catch(e=>{document.body.append(el('p','out','Could not open: '+e.message));console.error(e)});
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
aside{border-left:1px solid var(--line);padding:16px;overflow:auto;display:flex;flex-direction:column;gap:7px}.bar{position:relative;display:flex;justify-content:space-between;gap:10px;padding:5px 9px;text-align:left;overflow:hidden;border-color:transparent;border-radius:5px;flex:none}.bar span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar span,.bar em{position:relative;z-index:1;font-style:normal;font-size:14px}.bar em{font-variant-numeric:tabular-nums}.bar i{position:absolute;inset:0 auto 0 0;background:var(--acs)}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px}dd{text-align:right;font-variant-numeric:tabular-nums}dt{color:var(--mut)}textarea{min-height:110px;border:1px solid var(--line);background:var(--pan);border-radius:7px;padding:9px}.n1{border-top:1px solid var(--line);padding:7px 0;font-size:14px}.n1 b,.n1 span{display:block;overflow-wrap:anywhere}.n1 span{color:var(--mut)}
@media(max-width:760px){section{grid-template-columns:1fr;grid-template-rows:1fr 38%}aside{border-left:0;border-top:1px solid var(--line)}.rd header{padding:10px 12px}nav button{padding:7px 10px;font-size:14px}}
`;
const slug=t=>(t||'table').replace(/[^\w-]+/g,'-').slice(0,60);
// one file: the data as raw bytes, then the two scripts. nt is the notes text (locked pages: already locked)
function pageBlob(k,raw,sum,title,nt){const x=String.fromCharCode(60),esc=s=>s.replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';').replace(/[^\x20-\x7e]/gu,c=>'&#'+c.codePointAt(0)+';');
  const top=x+'!doctype html>'+x+'html lang=en>'+x+'meta charset=windows-1252>'+x+'meta http-equiv=Content-Security-Policy content="'+k.csp+'">'+x+'meta name=viewport content="width=device-width,initial-scale=1">'+x+'title>'+esc(title)+x+'/title>'+x+'style>'+k.css+x+'/style>'+x+'body>'+x+'script type=text/plain id=D data-sum="'+sum+'" data-notes="'+esc(nt)+'">';
  return new Blob([top,raw,x+'/script>'+x+'script id=core>'+k.core+x+'/script>'+x+'script id=ui>'+k.ui+x+'/script>'],{type:'text/html'})}
// ---- maker: runs in the Workbench page
const WORK = function () {
  let T = null;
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
          else if (/(^|_|\b)(ssn|passport|birth|dob|salary|password|first.?name|last.?name|surname|customer.?id|address)/i.test(n)) warn = 'the name suggests personal data';
          return { n, ex: [...s].slice(0, 3), warn };
        });
        postMessage({ rows: T.cols[0] ? T.cols[0].length : 0, cols });
      } else if (m.do === 'pack') {
        let u = await packTable(m.keep.map((i) => T.names[i]), m.keep.map((i) => T.cols[i]), { title: m.title, note: m.note, made: m.made, left: { c: T.names.length - m.keep.length, r: m.leftRows } });
        if (m.pw) { const o = await openSealed(u); u = await seal({}, o.head, o.body, m.pw); }
        const raw = toRaw(u);
        postMessage({ raw, sum: await check(u) }, [raw.buffer]);
      }
    } catch (x) { postMessage({ err: String((x && x.message) || x) }); }
  };
};
const body = (f) => { const s = String(f).replace(/\r/g, ''); return s.slice(s.indexOf('{') + 1, s.lastIndexOf('}')); };
const nf = (n) => n.toLocaleString('en-US'), mb = (n) => (n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toFixed(1) + ' MB');
const sha = async (s) => "'sha256-" + btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))) + "'";
async function kit() {
  // the saved page needs slug and pageBlob too: it writes copies of itself
  const k = { core: body(CORE), ui: 'const slug=' + String(slug).replace(/\r/g, '') + ';\n' + String(pageBlob).replace(/\r/g, '') + '\n' + body(READER), css: PAGE_CSS };
  k.csp = "default-src 'none'; script-src " + await sha(k.core) + ' ' + await sha(k.ui) + '; style-src ' + await sha(k.css) + "; base-uri 'none'; form-action 'none'";
  return k;
}
const MAX_CSV = 500e6;   // above this the text of one table does not fit comfortably in a tab
function open(ctx) {
  const d = document.createElement('dialog'); d.className = 'pg';
  d.innerHTML = '<h2>Save as web page</h2><p class="hint">One file that opens by itself in any browser. No program, account or internet needed.</p>' +
    '<p class="pgst" role="status"></p><div class="pgcols"></div>' +
    '<div class="pgopt"><label>Title<input class="pgti"></label><label>Message to the reader<input class="pgno" placeholder="optional"></label><label>Password<input class="pgpw" placeholder="optional: locks the file" autocomplete="off"></label></div>' +
    '<div class="pgbtn"><button class="pggo" disabled>Make the page</button> <button class="pgx">Close</button></div>';
  document.body.appendChild(d); const q = (s) => d.querySelector(s), st = q('.pgst');
  let w = null, info = null, url = null;
  const close = () => { if (w) w.terminate(); if (url) URL.revokeObjectURL(url); d.remove(); };
  q('.pgx').onclick = close; d.addEventListener('cancel', close);
  q('.pgti').value = ctx.name; d.showModal();
  const ask = (x, tr) => new Promise((ok, no) => { w.onerror = (e) => no(Error(e.message)); w.onmessage = (e) => (e.data.err ? no(Error(e.data.err)) : ok(e.data)); w.postMessage(x, tr || []); });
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
    q('.pggo').disabled = false;
  })().catch((e) => say(e.message, true));
  q('.pggo').onclick = async () => {
    const keep = [...d.querySelectorAll('.pgcols input:checked')].map((b) => +b.value), title = q('.pgti').value.trim() || 'Table', pw = q('.pgpw').value;
    if (!keep.length) return say('Tick at least one column.', true);
    q('.pggo').disabled = true; say('Making the page...');
    try {
      const t0 = performance.now();
      const p = await ask({ do: 'pack', keep, title, note: q('.pgno').value, pw, leftRows: Math.max(0, ctx.total - info.rows), made: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) });
      const b = pageBlob(await kit(), p.raw, p.sum, pw ? 'Locked table' : title, '{}'), name = (pw ? 'locked-table' : slug(title)) + '.html';
      window.__lastPage = { blob: b, ms: Math.round(performance.now() - t0), size: b.size, name };
      save(b, name);
      say('Saved ' + name + ': ' + mb(b.size) + ' (the same rows as CSV: ' + mb(info.csv) + ').' + (pw ? ' Send the password separately.' : ''));
    } catch (e) { say(e.message, true); }
    q('.pggo').disabled = false;
  };
  return ready;
}
const save = (b, n) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = n; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
window.__PAGE = { open, kit, pageBlob };

})();
