import json, time, sys, os
from selenium import webdriver
URL = os.environ.get("URL","https://lfcfoundry.github.io/lfcp-workbench/")
d = webdriver.Safari()
d.set_script_timeout(60)
log = lambda *a: print(*a, flush=True)
try:
    log("caps", {k: d.capabilities.get(k) for k in ("browserName","browserVersion","platformName")})
    d.get(URL); time.sleep(4)
    log("title", d.title)
    probe = """
    const done = arguments[arguments.length-1];
    (async()=>{ const r={};
      try{ const e=await navigator.storage.estimate(); r.quota=e.quota; r.usage=e.usage; }catch(x){r.estimateErr=String(x)}
      try{ const h=await navigator.storage.getDirectory(); r.pageOpfs='ok';
        const f=await h.getFileHandle('p.bin',{create:true}); const w=await f.createWritable(); await w.write(new Uint8Array(1e6)); await w.close(); r.pageWritable='ok';
      }catch(x){r.pageOpfs=String(x)}
      try{ const code="onmessage=async()=>{const r={};try{const h=await navigator.storage.getDirectory();const f=await h.getFileHandle('w.bin',{create:true});const a=await f.createSyncAccessHandle();const b=new Uint8Array(4e6);a.write(b,{at:0});a.flush();const o=new Uint8Array(4e6);a.read(o,{at:0});r.sync='ok';r.size=a.getSize();a.close();}catch(x){r.sync=String(x)}postMessage(r)}";
        const w=new Worker(URL.createObjectURL(new Blob([code]))); r.worker=await new Promise((res,rej)=>{w.onmessage=e=>res(e.data);w.onerror=e=>res({err:String(e.message)});w.postMessage(1)});
      }catch(x){r.workerErr=String(x)}
      r.crossOriginIsolated=self.crossOriginIsolated; r.sab=typeof SharedArrayBuffer; r.wasm=typeof WebAssembly; r.threads=navigator.hardwareConcurrency;
      done(JSON.stringify(r)); })();
    """
    log("probe", d.execute_async_script(probe))
    d.save_screenshot("out/home.png")
    # small CSV through the app's file input
    csv = os.path.abspath("out/t.csv")
    open(csv,"w").write("id,name,score\n"+"\n".join(f"{i},n{i%50},{(i*37)%1000}" for i in range(20000))+"\n")
    try:
        d.execute_script("""
          var rows=['id,name,score']; for(var i=0;i<20000;i++) rows.push(i+',n'+(i%50)+','+((i*37)%1000));
          var f=new File([rows.join('\\n')+'\\n'],'t.csv',{type:'text/csv'});
          var dt=new DataTransfer(); dt.items.add(f);
          var inp=document.getElementById('file'); inp.files=dt.files;
          inp.dispatchEvent(new Event('change',{bubbles:true}));""")
        time.sleep(3)
        d.find_element("id","go").click(); time.sleep(10)
        log("after Import click:", d.execute_script("return document.body.innerText.slice(0,500)"))
        d.save_screenshot("out/imported.png")
        d.execute_script("var b=document.getElementById('exportlfcp'); if(b) b.scrollIntoView();")
        try:
            d.find_element("id","exportlfcp").click(); log("clicked Save as LFCP"); time.sleep(8)
        except Exception as e: log("no Save as LFCP", str(e)[:100])
        log("after save:", d.execute_script("return (document.getElementById('saved')||{innerText:'no #saved'}).innerText.slice(0,300)"))
        log("storage after save", d.execute_async_script("var cb=arguments[arguments.length-1];navigator.storage.estimate().then(e=>cb(JSON.stringify(e)))"))
        d.get(URL); time.sleep(4)
        log("saved list after reload", d.execute_script("var e=document.getElementById('saved');return e?e.innerText.slice(0,300):'no #saved'"))
        try:
            btn=[b for b in d.find_elements("css selector","#saved button") if b.text.startswith("Open")][0]
            btn.click(); time.sleep(5)
            log("after Open:", d.execute_script("return document.body.innerText.replace(/\\s+/g,' ').slice(0,700)"))
        except Exception as e: log("no Open click", repr(e)[:120])
        d.save_screenshot("out/reopen.png")
    except Exception as e:
        log("UI flow error", repr(e)[:300])
except Exception as e:
    log("FATAL", repr(e)); sys.exit(1)
finally:
    d.quit()
