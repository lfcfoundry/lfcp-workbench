const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');const {spawn}=require('child_process');
(async()=>{const srv=spawn('node',['/tmp/tcr/srv2.cjs','9791','/tmp/tcr/site2','/tmp/tcr/o2_pw.txt']);await new Promise(r=>setTimeout(r,800));
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});console.log('Chromium',b.version());const p=await b.newPage();
p.on('console',m=>console.log('C',m.text().slice(0,200)));p.on('pageerror',e=>console.log('E',e.message.slice(0,300)));
await p.goto('http://127.0.0.1:9791/'+(process.env.PAGE||'t.html')+''+(process.argv[2]||''));
const t0=Date.now();while(Date.now()-t0<70000){if(require('fs').readFileSync('/tmp/tcr/o2_pw.txt','utf8').includes('END'))break;await new Promise(r=>setTimeout(r,500))}
console.log(require('fs').readFileSync('/tmp/tcr/o2_pw.txt','utf8'));await b.close();srv.kill()})();
