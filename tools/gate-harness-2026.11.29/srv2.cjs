const http=require('http'),fs=require('fs'),path=require('path');const [,,port,root,logf]=process.argv;fs.writeFileSync(logf,'');
const T={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'};
http.createServer((q,r)=>{const u=new URL(q.url,'http://x');
 if(q.method==='POST'){let b=[];q.on('data',c=>b.push(c));q.on('end',()=>{fs.appendFileSync(logf,Buffer.concat(b)+'\n');r.end('ok')});return}
 let f=path.join(root,decodeURIComponent(u.pathname));fs.stat(f,(e,st)=>{if(e||!st.isFile()){r.statusCode=404;return r.end()}
 r.writeHead(200,{'Content-Type':T[path.extname(f)]||'application/octet-stream','Content-Length':st.size,'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});fs.createReadStream(f).pipe(r)})}).listen(+port);
