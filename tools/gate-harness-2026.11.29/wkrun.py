import json,os,shutil,subprocess,sys,tempfile,time,urllib.error,urllib.request,urllib.parse
which,csv,sub,vjson,tag=sys.argv[1:6]
if os.environ.get('_WK_INNER')!='1':
    env=dict(os.environ,_WK_INNER='1',GTK_A11Y='none',WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS='1')
    r=subprocess.run(['xvfb-run','-a','-s','-screen 0 1280x1024x24','dbus-run-session','--',sys.executable,'-I',os.path.abspath(__file__)]+sys.argv[1:],env=env); sys.exit(r.returncode)
D=os.path.abspath(os.environ.get('FD_ROOT','/tmp/fd'))
tmo=int(os.environ.get('TMO','240'))
port=9600+os.getpid()%90; logf=f'{D}/wkout_{tag}.jsonl'; open(logf,'x').close()
srv=subprocess.Popen(['node',D+'/ffserve.cjs',str(port),D+'/site',logf,csv]); time.sleep(0.6)
dport=4700+os.getpid()%90
webdriver=os.environ.get('WEBKIT_WEBDRIVER_PATH','WebKitWebDriver')
drv=subprocess.Popen([webdriver,'--port=%d'%dport],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def call(method,path,body=None,wait=60):
    req=urllib.request.Request('http://127.0.0.1:%d%s'%(dport,path),method=method,headers={'Content-Type':'application/json'},data=json.dumps(body).encode() if body is not None else None)
    try: return json.load(urllib.request.urlopen(req,timeout=wait))['value']
    except urllib.error.HTTPError as e: return {'error':e.read().decode()[:300]}
status='TIMEOUT';t0=time.time()
try:
    time.sleep(1)
    s=call('POST','/session',{'capabilities':{'alwaysMatch':{}}})
    if 'sessionId' not in s: print('NOSESSION',json.dumps(s)[:300]); sys.exit(1)
    sid=s['sessionId']; print('browser',s['capabilities']['browserName'],s['capabilities']['browserVersion'])
    url=f'http://127.0.0.1:{port}/'+(os.environ['PAGEQ'] if os.environ.get('PAGEQ') else os.environ.get('PAGE','pq_ff.html')+'?sub='+sub+'&v='+urllib.parse.quote(vjson))
    try: call('POST','/session/%s/url'%sid,{'url':url},wait=30)
    except Exception as e: print('nav',str(e)[:100])
    while time.time()-t0<tmo:
        time.sleep(1); x=open(logf).read()
        if '"step":"END"' in x or '"step":"ERR"' in x or ('"step":"save_lfcp_3"' in x) or '"step":"ERR"' in x: status='FINISHED'; break
    try: call('DELETE','/session/%s'%sid,wait=5)
    except Exception: pass
finally:
    drv.terminate(); srv.terminate()
print(tag,status,round(time.time()-t0),'s')
for l in open(logf): print(l.strip()[:1500])
