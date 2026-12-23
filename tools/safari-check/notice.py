import sys
t=open(sys.argv[1],errors='replace').read()[:30000]
lines=t.split('\n'); n=int(sys.argv[2]) if len(sys.argv)>2 else 9
per=max(1,-(-len(lines)//n))
for i in range(0,len(lines),per):
    m='\n'.join(lines[i:i+per]).replace('%','%25').replace('\r','%0D').replace('\n','%0A')
    print(f"::notice title={sys.argv[1]} {i//per}::{m}")
