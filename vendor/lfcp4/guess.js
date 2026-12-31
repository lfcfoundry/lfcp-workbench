// Reference CSV reader (RFC 4180: quotes, "" inside quotes, line breaks inside quotes, \r\n) and type guess from a sample.
function csvRows(s,maxRows){const rows=[];let row=[],f='',q=false,i=0,quoted=false;const n=s.length;
 while(i<n){const ch=s[i];
  if(q){if(ch==='"'){if(s[i+1]==='"'){f+='"';i+=2;continue}q=false;i++;continue}f+=ch;i++;continue}
  if(ch==='"'&&f===''){q=true;quoted=true;i++;continue}
  if(ch===','){row.push(quoted?{s:f,q:1}:f);f='';quoted=false;i++;continue}
  if(ch==='\r'&&s[i+1]==='\n'){i++;continue}
  if(ch==='\n'){row.push(quoted?{s:f,q:1}:f);rows.push(row);row=[];f='';quoted=false;i++;if(maxRows&&rows.length>=maxRows)return{rows,end:i};continue}
  f+=ch;i++}
 if(f!==''||row.length){row.push(quoted?{s:f,q:1}:f);rows.push(row)}return{rows,end:n,partial:q}}
const RE_INT=/^-?\d{1,9}$/,RE_DT=/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.0+)?$/,RE_DEC=/^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
function sig(v){const d=v.replace(/[-.]/g,'').replace(/^0+/,'');return d.length}
/* a number or date in quotes counts as one (many programs put every cell in quotes) */
function kindOf(v){if(typeof v==='object')v=v.s;if(/^-?\d{16,}$/.test(v)&&(v.length>17||!Number.isSafeInteger(+v)))return 3;if(RE_INT.test(v)&&v!=='-0'&&!/^-0+$/.test(v))return 0;if(RE_DT.test(v)){const y=+v.slice(0,4);return y>=1902&&y<=2037?1:3}
 if(RE_DEC.test(v))return 2;return 3}
// types: 0 int, 1 datetime, 2 decimal, 3 text with word list, 4 text kept as is
function guessTypes(sampleText,isWholeFile){let s=sampleText;const hdrEnd=csvRows(s,1);const names=hdrEnd.rows[0].map(x=>typeof x==='object'?x.s:x);const nc=names.length;
 let {rows,partial}=csvRows(s.slice(hdrEnd.end));if(!isWholeFile||partial)rows.pop();
 const seen=names.map(()=>({k:new Set(),vals:new Set(),n:0}));
 for(const r of rows)for(let c=0;c<nc;c++){const v=r[c];if(v===undefined||v==='')continue;const o=seen[c];o.n++;if(v.s!=='')o.k.add(kindOf(v));if(o.vals.size<=4096)o.vals.add(typeof v==='object'?v.s:v)}
 const ty=seen.map(o=>{const k=o.k;if(k.has(3)||(k.has(1)&&k.size>1))return o.vals.size>Math.max(50,o.n*0.5)?4:3;if(k.has(1))return 1;if(k.has(2))return 2;if(k.has(0))return 2;return 3});
 const multiline=rows.some(r=>r.some(v=>typeof v==='object'&&v.s.indexOf('\n')>=0));return {names,ty,empty:seen.map(o=>o.n===0),multiline,hdrBytes:new TextEncoder().encode(s.slice(0,hdrEnd.end)).length,sampleRows:rows.length}}
/* Samples from later in the file (each a text slice that starts mid-row): catch kinds that the head misses, and project word-list size against the helper word-list limit (DMAX). */
function guessTypesMulti(head,isWhole,extras,fileSize,helpers,dmax){const g=guessTypes(head,isWhole);if(isWhole||!extras||!extras.length||g.multiline)return g;const nc=g.names.length;
 const hv=g.names.map(()=>new Set());{const h=csvRows(head);const rr=h.rows.slice(1);rr.pop();for(const r of rr)for(let c=0;c<nc;c++){const v=r[c];if(v!==undefined&&v!=='')hv[c].add(typeof v==='object'?v.s:v)}}
 const kinds=g.names.map(()=>new Set()),newN=new Array(nc).fill(0),allN=new Array(nc).fill(0);let used=0,bytes=0,rowsN=0;
 for(const t of extras){const nl=t.indexOf('\n');if(nl<0)continue;const body=t.slice(nl+1);const {rows}=csvRows(body);rows.pop();const good=rows.filter(r=>r.length===nc);if(good.length<rows.length*0.9||!good.length)continue;used++;bytes+=body.length;rowsN+=good.length;
  for(const r of good)for(let c=0;c<nc;c++){const v=r[c];if(v===undefined||v==='')continue;if(v.s!=='')kinds[c].add(kindOf(v));const s=typeof v==='object'?v.s:v;allN[c]++;if(!hv[c].has(s)){newN[c]++;hv[c].add(s)}}}
 if(!used)return g;const estRows=fileSize/(bytes/rowsN);const ty=g.ty.slice();
 for(let c=0;c<nc;c++){let t=ty[c];const k=kinds[c];if(g.empty[c]&&k.size){t=(k.has(3)||(k.has(1)&&k.size>1))?3:k.has(1)?1:2}
  if(t===0&&(k.has(2)))t=2; if((t===0||t===2)&&(k.has(1)||k.has(3)))t=3; if(t===1&&(k.has(0)||k.has(2)||k.has(3)))t=3;
  if(t===3&&allN[c]){const proj=hv[c].size+(newN[c]/allN[c])*(estRows/helpers);if(proj>dmax)t=4}
  ty[c]=t}
 return {...g,ty,extraUsed:used}}
const WIDEN=[2,3,3,4,4];
if(typeof module!=='undefined')module.exports={csvRows,guessTypes,guessTypesMulti,kindOf,WIDEN};
