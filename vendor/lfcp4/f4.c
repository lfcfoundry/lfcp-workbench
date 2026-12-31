#include <stdint.h>
#include <wasm_simd128.h>
/* LFCP format 4 build: CSV reader, packer and value lists for one helper. Copyright (c) 2026 LFC Foundry. MIT License.
   Guessed types are checked on every value. A value that does not fit widens its column in place for the rows already read
   (whole number -> decimal, date or decimal -> text words, text words that overflow -> plain text), so a piece is read once.
   Only a value that still does not fit counts as bad[c]; then the page widens the column and reads that piece again.
   Quotes with "" and line breaks inside quotes; \r\n endings. */
extern unsigned char __heap_base; static uint32_t brk=0;
__attribute__((export_name("alloc"))) void* alloc(uint32_t n){ if(!brk) brk=((uint32_t)&__heap_base+15)&~15u; uint32_t need=brk+n; if(need<brk) __builtin_trap(); uint32_t have=__builtin_wasm_memory_size(0)*65536u; if(need>have){ if(__builtin_wasm_memory_grow(0,(need-have+65535)/65536)==(unsigned)-1) __builtin_trap();} void*p=(void*)brk; brk=(need+15)&~15u; return p;}
void* memset(void*d,int v,unsigned long n){ unsigned char*p=d; while(n--)*p++=(unsigned char)v; return d; }
void* memcpy(void*d,const void*s,unsigned long n){ __builtin_memcpy(d,s,n); return d; }
static const uint64_t P10I[17]={1ull,10ull,100ull,1000ull,10000ull,100000ull,1000000ull,10000000ull,100000000ull,1000000000ull,10000000000ull,100000000000ull,1000000000000ull,10000000000000ull,100000000000000ull,1000000000000000ull,10000000000000000ull};
static const double P10[23]={1e0,1e1,1e2,1e3,1e4,1e5,1e6,1e7,1e8,1e9,1e10,1e11,1e12,1e13,1e14,1e15,1e16,1e17,1e18,1e19,1e20,1e21,1e22};
static const int32_t cum[13]={0,0,31,59,90,120,151,181,212,243,273,304,334};
typedef struct { int64_t isum; double dsum; double mn,mx; int32_t imn,imx; uint32_t nulls; } St;
#define MAXC 16384
#define DSZ 131072 /* largest word table */
#define DSZ0 4096 /* first word table; grows x4 when half full */
#define ACAP_MAX (32u<<20)
void ensureDict(uint32_t c); static inline uint32_t whash(const uint8_t*p,uint32_t L);
#define DMAX 65536
static uint32_t dsz0_=DSZ0,last_=0,xcells_=0;
__attribute__((export_name("setLast"))) void setLast(uint32_t v){last_=v;}
__attribute__((export_name("extraCells"))) uint32_t extraCells(void){return xcells_;}
static St st[MAXC]; static uint32_t KCAP; static uint8_t kmax[MAXC],negz[MAXC],slowc[MAXC];
#define KOF(c) ((uint8_t*)out[c]+8*KCAP)
#define DNULL(c,row) do{ ((int64_t*)out[c])[row]=0; KOF(c)[row]=255; }while(0)
static uint32_t fr[MAXC];
/* what a column of numbers looked like in the text, per piece: fixed width with zeros in front (pad), fewest whole digits, count of decimals every number shows at least (dpv = count + 1; the count that fits most cells), rows holding minus zero */
static uint8_t padw[MAXC],mnd[MAXC],dpv[MAXC],odd[MAXC];
/* cells whose text a number may not give back (.5, 5., over 15 digits, under 0.000001): the page side compares and keeps the text where it differs */
#define FLMAX 1048576
static uint32_t fll[2*FLMAX],flp[2*FLMAX]; static uint32_t nfl;   /* row, column; where its text starts, how long it is */
__attribute__((export_name("flList"))) void* flList(void){return fll;}
__attribute__((export_name("flN"))) uint32_t flN(void){return nfl;}
__attribute__((export_name("odds"))) void* odds(void){return odd;}
#define NZMAX 131072
static uint32_t nzl[2*NZMAX]; static uint32_t nnz;
__attribute__((export_name("pads"))) void* pads(void){return padw;}
__attribute__((export_name("dps"))) void* dps(void){return dpv;}
__attribute__((export_name("nzList"))) void* nzList(void){return nzl;}
__attribute__((export_name("nzN"))) uint32_t nzN(void){return nnz;}
/* CRC-32 (the zlib one), eight bytes a step; bytes go through crcBuf */
static uint32_t ct[8][256]; static uint8_t crcb[65536] __attribute__((aligned(16)));
__attribute__((export_name("crcBuf"))) void* crcBuf(void){ if(!ct[0][1]){ for(uint32_t i=0;i<256;i++){ uint32_t c=i; for(int k=0;k<8;k++) c=(c&1)?0xEDB88320u^(c>>1):c>>1; ct[0][i]=c; } for(uint32_t i=0;i<256;i++) for(int t=1;t<8;t++) ct[t][i]=(ct[t-1][i]>>8)^ct[0][ct[t-1][i]&255]; } return crcb; }
__attribute__((export_name("crc"))) uint32_t crc(uint32_t c,uint32_t n){ const uint8_t*p=crcb; c=~c; while(n>=8){ uint32_t a,b; __builtin_memcpy(&a,p,4); __builtin_memcpy(&b,p+4,4); a^=c; c=ct[7][a&255]^ct[6][(a>>8)&255]^ct[5][(a>>16)&255]^ct[4][a>>24]^ct[3][b&255]^ct[2][(b>>8)&255]^ct[1][(b>>16)&255]^ct[0][b>>24]; p+=8; n-=8; } while(n--) c=(c>>8)^ct[0][(c^*p++)&255]; return ~c; }
__attribute__((export_name("fracs"))) void* fracs(void){return fr;} static uint32_t bad[MAXC]; static uint32_t nwords[MAXC]; static uint32_t*dict[MAXC]; static uint32_t dcap[MAXC]; static uint8_t*arena; static uint32_t ap,acap; static uint32_t ragged,overrun;
#define SLOWMAX 65536
static uint32_t slowl[4*SLOWMAX]; static uint32_t nslow;
__attribute__((export_name("slowList"))) void* slowList(void){return slowl;}
__attribute__((export_name("slowN"))) uint32_t slowN(void){return nslow;}
__attribute__((export_name("slowClear"))) void slowClear(void){nslow=0;}
__attribute__((export_name("stats"))) void* stats(void){return st;}
__attribute__((export_name("nw"))) void* nw(void){return nwords;}
__attribute__((export_name("bads"))) void* bads(void){return bad;}
__attribute__((export_name("raggedCount"))) uint32_t raggedCount(void){return ragged;}
__attribute__((export_name("init"))) void init(const uint8_t*ty,uint32_t ncol){ dsz0_=ncol>256?512:DSZ0;
  acap=4u<<20; arena=(uint8_t*)alloc(acap); ap=0; ragged=0; nslow=0;
  for(uint32_t c=0;c<ncol;c++){ st[c].isum=0; st[c].dsum=0; st[c].mn=1e300; st[c].mx=-1e300; st[c].imn=0x7fffffff; st[c].imx=-0x7fffffff; st[c].nulls=0; kmax[c]=0; negz[c]=0; slowc[c]=0; nwords[c]=0; bad[c]=0; fr[c]=0; dict[c]=0;
    dcap[c]=0; if(ty[c]==3) ensureDict(c); } }
/* dict layout: [key off][len][count][code], each dcap[c] u32 */
static void dgrow(uint32_t c){ uint32_t oc=dcap[c],nc=oc*4; uint32_t*O=dict[c],*N=(uint32_t*)alloc(16*nc); for(uint32_t i=0;i<nc;i++) N[nc+i]=0xffffffff;
  for(uint32_t j=0;j<oc;j++){ uint32_t L=O[oc+j]; if(L==0xffffffff) continue; uint32_t h=whash(arena+O[j],L)&(nc-1); while(N[nc+h]!=0xffffffff) h=(h+1)&(nc-1); N[h]=O[j]; N[nc+h]=L; N[2*nc+h]=O[2*oc+j]; N[3*nc+h]=O[3*oc+j]; }
  dict[c]=N; dcap[c]=nc; }
/* arena grows x2 (offsets stay valid) up to ACAP_MAX */
static int agrow(uint32_t need){ if(need>ACAP_MAX) return 0; uint32_t a2=acap; while(a2<need) a2*=2; if(a2>ACAP_MAX) a2=ACAP_MAX; uint8_t*a=(uint8_t*)alloc(a2); if(!a) return 0; memcpy(a,arena,ap); arena=a; acap=a2; return 1; }
static inline uint32_t ld32w(const uint8_t*p){ uint32_t x; __builtin_memcpy(&x,p,4); return x; }
static inline uint32_t whash(const uint8_t*p,uint32_t L){ uint32_t h=0x811c9dc5u^L, i=0; for(;i+4<=L;i+=4){ h=(h^ld32w(p+i))*0x9e3779b1u; h^=h>>15; } for(;i<L;i++){ h=(h^p[i])*16777619u; } h^=h>>13; h*=0x85ebca6bu; h^=h>>16; return h; }
static inline uint32_t word(uint32_t c,const uint8_t*s,uint32_t n){ uint32_t h=whash(s,n); uint32_t D=dcap[c]; uint32_t j=h&(D-1); uint32_t*K=dict[c],*L=K+D,*N=K+2*D,*C=K+3*D;
  for(;;){ if(L[j]==0xffffffff){ if(nwords[c]>=DMAX) return 0xffffffff; if(ap+n>acap&&!agrow(ap+n)) return 0xffffffff; if(2*(nwords[c]+1)>D&&D<DSZ){ dgrow(c); return word(c,s,n); } L[j]=n; K[j]=ap; memcpy(arena+ap,s,n); ap+=n; C[j]=nwords[c]++; N[j]=1; return C[j]; }
    if(L[j]==n){ const uint8_t*k=arena+K[j]; uint32_t i=0; for(;i+4<=n;i+=4) if(ld32w(k+i)!=ld32w(s+i)) break; if(i+4>n) while(i<n&&k[i]==s[i])i++; if(i==n){ N[j]++; return C[j]; } }
    j=(j+1)&(D-1); } }
/* a field ends at ',' or a line break; a \r counts only right before \n (alone it is a letter of the cell). The buffer has a '\n' at E */
static const uint8_t TT[256]={[',']=1,['\n']=1,['\r']=2};
static inline int isT(const uint8_t*p){ uint8_t t=TT[*p]; return t && (t==1 || p[1]=='\n'); }
#define TERM(x) isT(&(x))
/* a number or date may stand in quotes: qt = 1 when it did, and then the closing quote must come right before the end of the field */
#define TERMQ(q) (qt ? (*(q)=='"' && TERM((q)[1])) : TERM(*(q)))
/* skip one field from p (quoted or not); returns pointer at its end (',' '\n' '\r' or E) */
static inline const uint8_t* skipf(const uint8_t*p,const uint8_t*E){ if(*p=='"'){ p++; for(;;){ while(p<E&&*p!='"')p++; if(p>=E) return E; if(p+1<E&&p[1]=='"'){p+=2;continue;} p++; break; } }
  while(p<E&&!isT(p))p++; return p; }
/* end of an unquoted field: first ',' '\n' '\r' at or after p (buffer has a '\n' sentinel at E) */
static inline const uint8_t* termscan(const uint8_t*p,const uint8_t*E){ const v128_t C=wasm_i8x16_splat(','),N=wasm_i8x16_splat('\n'),R=wasm_i8x16_splat('\r');
  while(p+16<=E){ v128_t v=wasm_v128_load(p); v128_t m=wasm_v128_or(wasm_v128_or(wasm_i8x16_eq(v,C),wasm_i8x16_eq(v,N)),wasm_i8x16_eq(v,R)); uint32_t b=wasm_i8x16_bitmask(m); if(b){ const uint8_t*r=p+__builtin_ctz(b); if(__builtin_expect(isT(r),1)) return r; p=r+1; continue; } p+=16; }
  while(!TERM(*p))p++; return p; }


/* ===== part 5 fix 2: widen a column in place (date or decimal -> text words) instead of reading the piece again ===== */
static uint32_t*rs_=0; static uint32_t widened_=0;
__attribute__((export_name("setRS"))) void setRS(uint32_t*p){ rs_=p; }
__attribute__((export_name("widenedN"))) uint32_t widenedN(void){ return widened_; }
void ensureDict(uint32_t c);
static uint32_t textCode(uint32_t c,const uint8_t*p,const uint8_t*E,const uint8_t**endp){ const uint8_t*q=p; uint32_t Ln,code;
  if(*q=='"'){ q++; const uint8_t*r=q; for(;;){ while(r<E&&*r!='"')r++; if(r>=E)break; if(r+1<E&&r[1]=='"'){r+=2;continue;} break; } Ln=r-q; p=r<E?r+1:E; if(!TERM(*p)){ p=skipf(p,E); code=0xffffffff; } else code=word(c,q-1,Ln+2); }
  else { const uint8_t*r=q; while(!TERM(*r))r++; Ln=r-q; p=r; code=word(c,q,Ln); }
  *endp=p; return code; }
/* rows [0,row) of this piece: find field c again from the row start and give it a word code */
static void widen3(uint32_t c,uint32_t row,uint8_t*ty,void**out,const uint8_t*E){ ensureDict(c); ty[c]=3; widened_++;
  uint32_t k=0; for(uint32_t j=0;j<nslow;j++){ if(slowl[4*j+1]==c) continue; if(k!=j){ slowl[4*k]=slowl[4*j]; slowl[4*k+1]=slowl[4*j+1]; slowl[4*k+2]=slowl[4*j+2]; slowl[4*k+3]=slowl[4*j+3]; } k++; } nslow=k;
  for(uint32_t r=0;r<row;r++){ const uint8_t*q=(const uint8_t*)rs_[r]; uint32_t i=0; for(;i<c;i++){ q=skipf(q,E); if(*q==',') q++; else break; }
    uint32_t code=0x80000000u; if(i==c&&!TERM(*q)){ if(*q=='"'&&q[1]=='"'&&TERM(q[2])) st[c].nulls--; const uint8_t*e; code=textCode(c,q,E,&e); if(code==0xffffffff){ bad[c]++; code=0x80000000u; } }
    ((uint32_t*)out[c])[r]=code; } }
/* whole number -> decimal for rows [0,row) of this piece: a new 9-byte-per-row buffer (8-byte whole part, 1-byte fraction digits) */
static void widen0to2(uint32_t c,uint32_t row,uint8_t*ty,void**out){ St*s=&st[c]; int64_t*nm=(int64_t*)alloc(9*KCAP+16); uint8_t*nk=(uint8_t*)nm+8*KCAP; const int32_t*a=(const int32_t*)out[c];
  for(uint32_t r=0;r<row;r++){ int32_t v=a[r]; if(v==(int32_t)0x80000000){ nm[r]=0; nk[r]=255; } else { nm[r]=v; nk[r]=0; double d=(double)v; s->dsum+=d; if(d<s->mn)s->mn=d; if(d>s->mx)s->mx=d; } }
  out[c]=nm; ty[c]=2; widened_++; }
/* text words -> plain text for rows [0,row) of this piece (the word list is full): each row gets the address of its field start again */
static void widen3to4(uint32_t c,uint32_t row,uint8_t*ty,void**out,const uint8_t*E){ ty[c]=4; widened_++;
  for(uint32_t r=0;r<row;r++){ const uint8_t*q=(const uint8_t*)rs_[r]; uint32_t i=0; for(;i<c;i++){ q=skipf(q,E); if(*q==',') q++; else break; }
    ((uint32_t*)out[c])[r]=(i==c&&!TERM(*q))?(uint32_t)q:0; } }
/* types 0 int32, 1 datetime seconds, 2 decimal f64, 3 text word code, 4 raw text (u32 address of the field start; 0 = empty).
   Parses whole rows that START before lim; the buffer [b,E) must hold the rest of the last row, and *E must be a sentinel '\n'.
   Returns rows; *endp gets the offset (from b) just after the last row. */
__attribute__((export_name("parse"))) uint32_t parse(const uint8_t*b,uint32_t lim,uint32_t n,const uint8_t*ty,uint32_t ncol,void**out,uint32_t cap,uint32_t*endp){
  const uint8_t*p=b,*L=b+lim,*E=b+n; uint32_t row=0; overrun=0; xcells_=0; KCAP=cap; nnz=0; nfl=0; for(uint32_t c=0;c<ncol;c++){ padw[c]=0; mnd[c]=255; dpv[c]=0; odd[c]=0; }
  while(p<L && row<cap){ if(rs_) rs_[row]=(uint32_t)p;
    for(uint32_t c=0;c<ncol;c++){ uint8_t t=ty[c]; St*s=&st[c]; const uint8_t*fs=p;
      if(TERM(*p)){ /* empty field, or the row ended early */
        if(*p!=',' && c+1<ncol){ /* short row: rest empty */ ragged++; for(;c<ncol;c++){ st[c].nulls++; if(ty[c]==2) DNULL(c,row); else if(ty[c]==4)((uint32_t*)out[c])[row]=0; else ((int32_t*)out[c])[row]=(int32_t)0x80000000; } break; }
        s->nulls++; if(t==2) DNULL(c,row); else if(t==4)((uint32_t*)out[c])[row]=0; else ((int32_t*)out[c])[row]=(int32_t)0x80000000; goto next; }
      rawf: if(t==4){ ((uint32_t*)out[c])[row]=(uint32_t)p; p=(*p=='"')?skipf(p,E):termscan(p,E); goto next; }
      textf: if(t==3){ const uint8_t*q=p; uint32_t Ln; uint32_t code,tail=0;
        if(*q=='"'){ q++; const uint8_t*r=q; for(;;){ while(r<E&&*r!='"')r++; if(r>=E)break; if(r+1<E&&r[1]=='"'){r+=2;continue;} break; } Ln=r-q; p=r<E?r+1:E; if(!TERM(*p)){ tail=1; code=0xffffffff; } else code=word(c,q-1,Ln+2); }
        else { const uint8_t*r=termscan(q,E); Ln=r-q; p=r; code=word(c,q,Ln); }
        if(code==0xffffffff){ if(rs_&&(tail||nwords[c]>=DMAX||ap+Ln+2>ACAP_MAX||ap+Ln+2>acap)){ widen3to4(c,row,(uint8_t*)ty,out,E); p=fs; t=4; goto rawf; } bad[c]++; code=0x80000000; if(tail) p=skipf(p,E); } ((uint32_t*)out[c])[row]=code; goto next; }
      int qt=0; if(*p=='"'){ if(p[1]=='"'&&TERM(p[2])){ s->nulls++; p+=2; if(t==2) DNULL(c,row); else ((int32_t*)out[c])[row]=(int32_t)0x80000000; goto next; } qt=1; p++; }
      if(t==1){ const uint8_t*q=p; int ok=E-q>=19 && q[4]=='-'&&q[7]=='-'&&q[10]==' '&&q[13]==':'&&q[16]==':'&&(TERMQ(q+19)||q[19]=='.');
        if(ok){ static const int dpos[14]={0,1,2,3,5,6,8,9,11,12,14,15,17,18}; for(int i=0;i<14;i++) if((unsigned)(q[dpos[i]]-48)>9){ok=0;break;} }
        if(ok){ int y=(q[0]-48)*1000+(q[1]-48)*100+(q[2]-48)*10+(q[3]-48), mo=(q[5]-48)*10+(q[6]-48), d=(q[8]-48)*10+(q[9]-48);
          int hh=(q[11]-48)*10+(q[12]-48), mi=(q[14]-48)*10+(q[15]-48), ss=(q[17]-48)*10+(q[18]-48);
          static const uint8_t md[13]={0,31,29,31,30,31,30,31,31,30,31,30,31}; if(y<1902||y>2037||mo<1||mo>12||d<1||d>md[mo]||(mo==2&&d==29&&(y&3))||hh>23||mi>59||ss>59) ok=0;
          else { int days=(y-1970)*365+((y-1969)>>2)+cum[mo]+d-1+((mo>2&&(y&3)==0)?1:0); int32_t v=days*86400+hh*3600+mi*60+ss; p=q+19; if(*p=='.'){ const uint8_t*f0=++p; while(*p=='0')p++; uint32_t fd=(uint32_t)(p-f0); if(!TERMQ(p)||fd==0||(fr[c]&&fr[c]!=fd+1)){ bad[c]++; ((int32_t*)out[c])[row]=(int32_t)0x80000000; p=skipf(fs,E); goto next; } fr[c]=fd+1; } else if(fr[c]>1){ bad[c]++; ((int32_t*)out[c])[row]=(int32_t)0x80000000; p=skipf(fs,E); goto next; } else fr[c]=1; p+=qt;
            ((int32_t*)out[c])[row]=v; if(v<s->imn)s->imn=v; if(v>s->imx)s->imx=v; goto next; } }
        if(rs_){ widen3(c,row,(uint8_t*)ty,out,E); p=fs; t=3; goto textf; }
        bad[c]++; ((int32_t*)out[c])[row]=(int32_t)0x80000000; p=skipf(fs,E); goto next; }
      if(t==0){ int neg=0; int32_t v=0; const uint8_t*q=p; if(*q=='-'){neg=1;q++;} const uint8_t*d0=q; while((unsigned)(*q-48)<10){v=v*10+(*q-48);q++;}
        int nd=q-d0; if(nd==0||nd>9||!TERMQ(q)||(neg&&v==0)||(nd>1&&*d0=='0')){ if(rs_){ widen0to2(c,row,(uint8_t*)ty,out); p=fs+qt; t=2; goto decf; } bad[c]++; ((int32_t*)out[c])[row]=(int32_t)0x80000000; p=skipf(fs,E); goto next; }
        p=q+qt; if(neg)v=-v; ((int32_t*)out[c])[row]=v; s->isum+=v; if(v<s->imn)s->imn=v; if(v>s->imx)s->imx=v; goto next; }
      decf: { /* decimal: whole and fraction digits form one integer m; if m < 2^53 and k <= 22, one division by an exact power of ten is correctly rounded (same as Number()). Others go to the slow list, finished by Number() on the page. */
        int neg=0; const uint8_t*q=p; if(*q=='-'){neg=1;q++;} uint64_t m=0; int dig,k=0,any; const uint8_t*d0=q; while((unsigned)(*q-48)<10){m=m*10+(*q-48);q++;}
        dig=(int)(q-d0); if(*q=='.'){ q++; const uint8_t*f0=q; while((unsigned)(*q-48)<10){ m=m*10+(*q-48); q++; } k=(int)(q-f0); dig+=k; } any=dig>0;
        int whole=dig-k, slowv=0; if(any&&(*q=='e'||*q=='E')){ q++; if(*q=='+'||*q=='-')q++; const uint8_t*e0=q; while((unsigned)(*q-48)<10)q++; if(q==e0) any=0; else slowv=1; }
        /* the usual cells need none of the checks below: plain digits, no zero in front, up to 15 digits, not tiny, not minus zero */
        if(any&&!slowv&&dig<19&&(k?m-1<999999999999999ull:m<=999999999999999ull)&&(whole==1||(whole&&*d0!='0'))&&TERMQ(q)&&(k?(!mnd[c]&&(k<=6||(k<=22&&m>=P10I[k-6]))):(!neg&&!padw[c]&&(uint32_t)whole>=mnd[c]&&q[-1]!='.'))) goto store;
        /* text that a number would not give back: whole numbers past 2^53, and zeros in front unless the whole piece has one fixed width */
        if(any&&!slowv&&!k&&(dig>=19||m>9007199254740992ull)) any=0;
        else { uint32_t nd=(k|neg|slowv)?0:(uint32_t)whole; if(whole>1&&*d0=='0'){ if(!nd||(padw[c]&&padw[c]!=nd)||mnd[c]<nd||nd>15) any=0; else padw[c]=(uint8_t)nd; } else if(nd<padw[c]) any=0; if(nd<mnd[c]) mnd[c]=(uint8_t)nd; }
        if(neg&&!m&&!slowv&&any&&dig<19){ if(nnz<NZMAX){ nzl[2*nnz]=row; nzl[2*nnz+1]=c; nnz++; } else any=0; }
        if(any&&!slowv&&(!whole||(k?(dig>=19||m>999999999999999ull||(k>6&&m&&(double)m<P10[k-6])):q[-1]=='.'))){ if(nfl<FLMAX){ fll[2*nfl]=row; fll[2*nfl+1]=c; flp[2*nfl]=(uint32_t)p; flp[2*nfl+1]=q-p; nfl++; } else any=0; }
        if(!any||!TERMQ(q)){ if(rs_){ widen3(c,row,(uint8_t*)ty,out,E); p=fs; t=3; goto textf; } bad[c]++; DNULL(c,row); p=skipf(fs,E); goto next; }
        if(slowv||dig>=19||m>9007199254740992ull||k>22){ if(nslow<SLOWMAX){ slowl[4*nslow]=row; slowl[4*nslow+1]=c; slowl[4*nslow+2]=(uint32_t)p; slowl[4*nslow+3]=(uint32_t)(q-p); nslow++; } else bad[c]++; ((int64_t*)out[c])[row]=0; KOF(c)[row]=254; slowc[c]=1; p=q+qt; goto next; }
        store:; double v=(double)m; if(k)v/=P10[k]; if(neg)v=-v; p=q+qt; ((int64_t*)out[c])[row]=neg?-(int64_t)m:(int64_t)m; KOF(c)[row]=(uint8_t)k; if(k>kmax[c])kmax[c]=(uint8_t)k; s->dsum+=v; if(v<s->mn)s->mn=v; if(v>s->mx)s->mx=v; }
      next:
      if(c+1<ncol){ if(*p==',') p++; else { /* row ended early (also a cut-off last row) */ ragged++; for(c++;c<ncol;c++){ st[c].nulls++; if(ty[c]==2) DNULL(c,row); else if(ty[c]==4)((uint32_t*)out[c])[row]=0; else ((int32_t*)out[c])[row]=(int32_t)0x80000000; } break; } }
      else { if(*p==','){ ragged++; for(uint32_t k=1;*p==','&&p<E;k++){ const uint8_t*f=++p; p=skipf(p,E); if(p>f&&k>xcells_) xcells_=k; } } }
    }
    if(p>=E&&!last_){ overrun=1; break; }
    if(p<E){ if(*p=='\r'){ p++; if(p>=E&&!last_){ overrun=1; break; } } if(p<E&&*p=='\n')p++; } else p=E;
    row++; }
  *endp=(uint32_t)(p-b); return row; }
/* count line breaks in [b,b+n), 64 bytes per step */
__attribute__((export_name("countnl"))) uint32_t countnl(const uint8_t*b,uint32_t n){ const v128_t NL=wasm_i8x16_splat('\n'); uint32_t r=0,i=0;
  for(;i+64<=n;i+=64){ v128_t a=wasm_i8x16_eq(wasm_v128_load(b+i),NL),c=wasm_i8x16_eq(wasm_v128_load(b+i+16),NL),d=wasm_i8x16_eq(wasm_v128_load(b+i+32),NL),e=wasm_i8x16_eq(wasm_v128_load(b+i+48),NL);
    v128_t s=wasm_i8x16_add(wasm_i8x16_add(a,c),wasm_i8x16_add(d,e)); /* each lane -1..-4 */ s=wasm_i8x16_neg(s); v128_t w=wasm_u16x8_extadd_pairwise_u8x16(s); w=wasm_u32x4_extadd_pairwise_u16x8(w);
    r+=wasm_i32x4_extract_lane(w,0)+wasm_i32x4_extract_lane(w,1)+wasm_i32x4_extract_lane(w,2)+wasm_i32x4_extract_lane(w,3); }
  for(;i<n;i++) r+=b[i]=='\n'; return r; }
__attribute__((export_name("overran"))) uint32_t overran(void){return overrun;}
/* row start from an arbitrary offset, guessing we are outside quotes: first '\n' outside quotes */
/* row start from an arbitrary offset. q0=2: guess (first line break, quotes ignored; right whenever no line break sits inside quotes, checked later by the chain).
   q0=0/1: exact, from the known quote state at b[0] (quote count parity before it). */
__attribute__((export_name("firstRow"))) uint32_t firstRow(const uint8_t*b,uint32_t n,uint32_t q0){ uint32_t i=0;
  if(q0==2){ for(;i<n;i++) if(b[i]=='\n') return i+1; return n; }
  int q=q0; for(;i<n;i++){ uint8_t x=b[i]; if(x=='"')q^=1; else if(x=='\n'&&!q) return i+1; } return n; }
__attribute__((export_name("countq"))) uint32_t countq(const uint8_t*b,uint32_t n){ uint32_t k=0; for(uint32_t i=0;i<n;i++) k+=(b[i]=='"'); return k; }
/* words(c,out): n uint32 lengths (code order) then the bytes; quoted words keep their quotes (page removes them and turns "" into ") */
__attribute__((export_name("words"))) uint32_t words(uint32_t c,uint8_t*out){ uint32_t n=nwords[c]; uint32_t*len=(uint32_t*)out; uint32_t*off=(uint32_t*)alloc(4*n+4); uint32_t D=dcap[c]; uint32_t*K=dict[c],*Lw=K+D,*C=K+3*D;
  for(uint32_t j=0;j<D;j++) if(Lw[j]!=0xffffffff){ len[C[j]]=Lw[j]; off[C[j]]=K[j]; }
  uint8_t*bb=out+4*n; uint32_t p=0; for(uint32_t i=0;i<n;i++){ memcpy(bb+p,arena+off[i],len[i]); p+=len[i]; } return 4*n+p; }
__attribute__((export_name("wordBytes"))) uint32_t wordBytes(uint32_t c){ uint32_t n=nwords[c],s=4*n; uint32_t D=dcap[c]; uint32_t*Lw=dict[c]+D; for(uint32_t j=0;j<D;j++) if(Lw[j]!=0xffffffff) s+=Lw[j]; return s; }
static inline uint32_t bw(uint64_t r){ uint32_t w=0; while(r){w++;r>>=1;} return w; }
static uint8_t* packbits(const int64_t*v,uint32_t n,uint32_t w,uint8_t*o){ if(!w) return o; uint64_t acc=0; uint32_t have=0; uint32_t*q=(uint32_t*)o;
  for(uint32_t i=0;i<n;i++){ uint64_t x=(uint64_t)v[i]; if(w>32){ acc|=(x&0xffffffffull)<<have; have+=32; while(have>=32){ *q++=(uint32_t)acc; acc>>=32; have-=32; } x>>=32; acc|=x<<have; have+=w-32; } else { acc|=x<<have; have+=w; } while(have>=32){ *q++=(uint32_t)acc; acc>>=32; have-=32; } }
  if(have) *q++=(uint32_t)acc; return (uint8_t*)q; }
static int64_t tmp[1024];
/* the same bits for numbers of at most 32 bits: joined four at a time (two at a time above 16 bits), then added to a 64-bit word. v has room for n */
static uint32_t t32[1024+4];
static uint8_t* packbits32(const uint32_t*v,uint32_t n,uint32_t w,uint8_t*o){ if(!w) return o; uint64_t acc=0; uint32_t have=0,i=0; uint64_t*q=(uint64_t*)o; const v128_t LO=wasm_i64x2_const(0xffffffffLL,0xffffffffLL);
#define PUSH(X,K) { uint64_t x_=(X); acc|=x_<<have; have+=(K); if(have>=64){ *q++=acc; have-=64; acc=have?x_>>((K)-have):0; } }
  if(w<=16){ uint32_t w2=2*w,w4=4*w; for(;i+4<=n;i+=4){ v128_t x=wasm_v128_load(v+i); x=wasm_v128_or(wasm_v128_and(x,LO),wasm_i64x2_shl(wasm_u64x2_shr(x,32),w)); PUSH((uint64_t)wasm_i64x2_extract_lane(x,0)|(uint64_t)wasm_i64x2_extract_lane(x,1)<<w2,w4) } }
  else { uint32_t w2=2*w; for(;i+2<=n;i+=2) PUSH((uint64_t)v[i]|(uint64_t)v[i+1]<<w,w2) }
  for(;i<n;i++) PUSH(v[i],w)
  uint32_t*z=(uint32_t*)q; if(have){ *z++=(uint32_t)acc; if(have>32) *z++=(uint32_t)(acc>>32); } return (uint8_t*)z; }
static uint8_t* blocks(const int64_t*src,const uint8_t*isnull,uint32_t n,uint8_t*o){
  for(uint32_t b0=0;b0<n;b0+=1024){ uint32_t m=n-b0<1024?n-b0:1024; int64_t mn=0x7fffffffffffffffLL,mx=(-0x7fffffffffffffffLL-1); uint32_t nn=0;
    for(uint32_t i=0;i<m;i++){ if(isnull[b0+i]){nn++;continue;} int64_t x=src[b0+i]; if(x<mn)mn=x; if(x>mx)mx=x; }
    if(nn==m){mn=0;mx=0;}
    uint64_t range=(uint64_t)(mx-mn)+(nn?1:0); uint32_t w=bw(range);
    for(uint32_t i=0;i<m;i++) tmp[i]=isnull[b0+i]?(int64_t)((uint64_t)(mx-mn)+1):src[b0+i]-mn;
    *(int64_t*)o=mn; o[8]=(uint8_t)w; o[9]=nn?1:0; o[10]=0;o[11]=0; *(uint32_t*)(o+12)=0; o+=16; o=packbits(tmp,m,w,o); }
  return o; }
static int64_t *wide; static uint8_t *nul; static uint32_t wcap=0;
static void need(uint32_t n){ if(n>wcap){ wide=(int64_t*)alloc(8*n); nul=(uint8_t*)alloc(n+8); wcap=n; } }
/* raw text: unescaped bytes; returns length, writes at o */
static uint32_t rawcopy(const uint8_t*p,const uint8_t*E,uint8_t*o){ uint32_t k=0; if(*p=='"'){ p++; for(;;){ while(p<E&&*p!='"') o[k++]=*p++; if(p>=E) break; if(p+1<E&&p[1]=='"'){ o[k++]='"'; p+=2; continue;} p++; while(p<E&&!isT(p)) o[k++]=*p++; break; } return k; }
  const uint8_t*e=termscan(p,E); k=(uint32_t)(e-p); if(p+k+16<=E){ for(uint32_t i=0;i<k;i+=16) wasm_v128_store(o+i,wasm_v128_load(p+i)); } else for(uint32_t i=0;i<k;i++) o[i]=p[i]; return k; }
static const uint8_t*curE;
__attribute__((export_name("setEnd"))) void setEnd(const uint8_t*e){curE=e;}
/* kinds: 0 int-like blocks, 1 decimal scaled blocks, 2 raw f64, 3 raw text [u32 len (0xffffffff empty)] x rows then bytes */
__attribute__((export_name("packSize"))) uint32_t packSize(const uint8_t*ty,uint32_t ncol,void**out,uint32_t rows){ uint32_t s=4+8*ncol+64; uint32_t lomin=0xffffffffu; for(uint32_t c=0;c<ncol;c++){ if(ty[c]==5) continue; if(ty[c]==4){ const uint32_t*a=out[c]; s+=4*rows+8; for(uint32_t i=0;i<rows;i++) if(a[i]){ if(a[i]<lomin) lomin=a[i]; break; } } else s+=8*rows+(rows/1024+1)*24; } if(lomin!=0xffffffffu) s+=(uint32_t)curE-lomin+64; return s; }

static const int64_t I10[19]={1,10,100,1000,10000,100000,1000000,10000000,100000000,1000000000,10000000000LL,100000000000LL,1000000000000LL,10000000000000LL,100000000000000LL,1000000000000000LL,10000000000000000LL,100000000000000000LL,1000000000000000000LL};
static uint8_t* blk_out(int64_t mn,int64_t mx,uint32_t nn,uint32_t m,uint8_t*o){ if(nn==m){mn=0;mx=0;} uint64_t range=(uint64_t)(mx-mn)+(nn?1:0); uint32_t w=bw(range);
  uint64_t nv=(uint64_t)(mx-mn)+1; for(uint32_t i=0;i<m;i++) tmp[i]=(tmp[i]==INT64_MIN)?(int64_t)nv:tmp[i]-mn;
  *(int64_t*)o=mn; o[8]=(uint8_t)w; o[9]=nn?1:0; o[10]=0;o[11]=0; *(uint32_t*)(o+12)=0; o+=16; if(w>32) return packbits(tmp,m,w,o); for(uint32_t i=0;i<m;i++) t32[i]=(uint32_t)tmp[i]; return packbits32(t32,m,w,o); }
#ifndef INT64_MIN
#define INT64_MIN (-0x7fffffffffffffffLL-1)
#endif
static uint8_t* blocks32(const int32_t*a,uint32_t n,uint8_t*o){ for(uint32_t b0=0;b0<n;b0+=1024){ uint32_t m=n-b0<1024?n-b0:1024; int64_t mn=0x7fffffffffffffffLL,mx=INT64_MIN; uint32_t nn=0;
    for(uint32_t i=0;i<m;i++){ int32_t x=a[b0+i]; if(x==(int32_t)0x80000000){nn++; tmp[i]=INT64_MIN; continue;} tmp[i]=x; if(x<mn)mn=x; if(x>mx)mx=x; }
    o=blk_out(mn,mx,nn,m,o); } return o; }
/* decimal: e = largest fraction digit count; value int = m*10^(e-k), exact because both divide the same exact rational once */
static int dec_ok(uint32_t c,const int64_t*mv,const uint8_t*kv,uint32_t n){ if(slowc[c]||kmax[c]>6) return 0; uint32_t e=kmax[c];
  for(uint32_t i=0;i<n;i++){ uint8_t k=kv[i]; if(k>=254) continue; int64_t x=mv[i]; uint64_t ax=x<0?-(uint64_t)x:(uint64_t)x; if(ax>(9007199254740992ull/(uint64_t)I10[e-k])) return 0; } return 1; }
static uint8_t* blocksdec(const int64_t*mv,const uint8_t*kv,uint32_t n,uint32_t e,uint8_t*o){ for(uint32_t b0=0;b0<n;b0+=1024){ uint32_t m=n-b0<1024?n-b0:1024; int64_t mn=0x7fffffffffffffffLL,mx=INT64_MIN; uint32_t nn=0;
    for(uint32_t i=0;i<m;i++){ uint8_t k=kv[b0+i]; if(k>=254){nn++; tmp[i]=INT64_MIN; continue;} int64_t x=mv[b0+i]*I10[e-k]; tmp[i]=x; if(x<mn)mn=x; if(x>mx)mx=x; }
    o=blk_out(mn,mx,nn,m,o); } return o; }
static uint32_t PCAP;
/* rows of a number column (parsed form) whose decimals differ from "at least D" */
/* x divisible by 10, without a 64-bit division: multiply by the inverse of 5, turn one bit */
static inline int by10(int64_t x){ uint64_t u=x<0?-(uint64_t)x:(uint64_t)x; u*=0xCCCCCCCCCCCCCCCDull; return ((u>>1)|(u<<63))<=0x1999999999999999ull; }
__attribute__((export_name("oddRows"))) uint32_t oddRows(const int64_t*mv,const uint8_t*kv,uint32_t rows,uint32_t D,uint32_t*o){ uint32_t n=0; for(uint32_t i=0;i<rows;i++){ uint8_t k=kv[i]; if(k>22) continue; if((k&&by10(mv[i]))?k!=D:k<D) o[n++]=i; } return n; }
/* numbers written with zeros at the end: the text comes straight from the digits and the count of decimals, one per line, no need to go back to the file. o has room for 26 bytes a cell */
__attribute__((export_name("oddFmt"))) uint32_t oddFmt(const int64_t*mv,const uint8_t*kv,const uint32_t*r,uint32_t n,uint8_t*o){ uint8_t*q=o; for(uint32_t i=0;i<n;i++){ int64_t x=mv[r[i]]; uint32_t k=kv[r[i]]; uint64_t u=x<0?-(uint64_t)x:(uint64_t)x; if(x<0)*q++='-'; uint8_t b[48]; uint32_t m=0; while(u>0xffffffffull){ b[m++]='0'+(uint8_t)(u%10); u/=10; } uint32_t w=(uint32_t)u; while(w){ b[m++]='0'+w%10; w/=10; } while(m<=k) b[m++]='0'; while(m>k) *q++=b[--m]; if(k){ *q++='.'; while(m) *q++=b[--m]; } *q++='\n'; } return q-o; }
/* the texts of the slow numbers, one per line; o=0 returns only the size */
__attribute__((export_name("slowText"))) uint32_t slowText(uint8_t*o){ uint32_t z=0; for(uint32_t i=0;i<nslow;i++){ uint32_t L=slowl[4*i+3]; if(o){ memcpy(o+z,(const uint8_t*)slowl[4*i+2],L); o[z+L]='\n'; } z+=L+1; } return z; }
/* flagged cells after the pack: drops the ones a number certainly gives back (digits below 4.5e15 are the only shortest form of their double, text = plain digits, enough decimals), gives the texts of the rest, one per line; their length stays in flp. sure[c]!=0 = a column still of numbers */
__attribute__((export_name("flKeep"))) uint32_t flKeep(void**out,const uint8_t*ty,uint32_t cap,uint8_t*o,double*dv){ uint32_t m=0,z=0; uint8_t b[64]; for(uint32_t i=0;i<nfl;i++){ uint32_t r=fll[2*i],c=fll[2*i+1],L=flp[2*i+1]; if(ty[c]!=2) continue; const uint8_t*t=(const uint8_t*)flp[2*i];
    const int64_t*mv=(const int64_t*)out[c]; const uint8_t*kv=(const uint8_t*)out[c]+8*PCAP; int64_t x=mv[r]; uint64_t u=x<0?-(uint64_t)x:(uint64_t)x; uint32_t k=kv[r];
    if(u<4500000000000000ull&&k&&k<=22&&k+1>=dpv[c]&&!by10(x)&&!(k>6&&(double)u<P10[k-6])&&L<26){ uint32_t zero=0; if(oddFmt(mv,kv,&r,1,b)==L+1){ uint32_t j=0; while(j<L&&b[j]==t[j])j++; zero=j==L; } if(zero) continue; }
    if(z+L+1>cap) return 0xffffffffu; memcpy(o+z,t,L); z+=L; o[z++]='\n'; fll[2*m]=r; fll[2*m+1]=c; flp[2*m+1]=L; { double v=(double)u; if(k&&k<=22) v/=P10[k]; dv[m]=x<0?-v:v; } m++; } nfl=m; return z; }
__attribute__((export_name("flLen"))) void* flLen(void){return flp;}
__attribute__((export_name("setCap"))) void setCap(uint32_t c){PCAP=c;}
__attribute__((export_name("pack"))) uint32_t pack(const uint8_t*ty,uint32_t ncol,void**out,uint32_t rows,uint8_t*dst){
  uint32_t*hd=(uint32_t*)dst; hd[0]=ncol; uint8_t*o=dst+4+8*ncol;
  for(uint32_t c=0;c<ncol;c++){ uint8_t*start=o; uint8_t kind=0,scale=0;
    if(ty[c]==5){ kind=4; }
    else if(ty[c]==4){ kind=3; const uint32_t*a=out[c]; uint32_t*ln=(uint32_t*)o; uint8_t*bb=o+4*rows; uint32_t k=0; for(uint32_t i=0;i<rows;i++){ if(!a[i]){ln[i]=0xffffffff;continue;} uint32_t L=rawcopy((const uint8_t*)a[i],curE,bb+k); ln[i]=L; k+=L; } o=bb+k; o=(uint8_t*)(((uint32_t)o+3)&~3u); }
    else if(ty[c]!=2){ o=blocks32((const int32_t*)out[c],rows,o); }
    else { const int64_t*mv=(const int64_t*)out[c]; const uint8_t*kv=(const uint8_t*)out[c]+8*PCAP; { uint8_t a=255,z=0; for(uint32_t i=0;i<rows;i++){ uint8_t k=kv[i],y=k==255?0:k; if(k<a)a=k; if(y>z)z=y; } if(a==z&&z<254) dpv[c]=z+1; else if(a!=255){ /* the count of decimals that leaves the fewest cells different: A = cells with zeros at the end, B = without */
          uint32_t A[24]={0},B[24]={0}; for(uint32_t i=0;i<rows;i++){ uint8_t k=kv[i]; if(k>22) continue; if(k&&by10(mv[i])) A[k]++; else B[k]++; }
          uint32_t best=0xffffffffu,tot=0,lowB=0; uint8_t D=0; for(int d=0;d<23;d++) tot+=A[d]; for(int d=0;d<23;d++){ uint32_t x=tot-A[d]+lowB; if(x<best){best=x;D=d;} lowB+=B[d]; } dpv[c]=D+1; odd[c]=best?1:0; } }
      if(dec_ok(c,mv,kv,rows)){ kind=1; scale=kmax[c]; o=blocksdec(mv,kv,rows,scale,o); }
      else { kind=2; double*d=(double*)o; for(uint32_t i=0;i<rows;i++){ uint8_t k=kv[i]; if(k==255) d[i]=0.0/0.0; else if(k==254){ d[i]=*(const double*)&mv[i]; } else { int64_t x=mv[i]; double v=(double)(x<0?-(uint64_t)x:(uint64_t)x)/P10[k]; if(x<0) v=-v; d[i]=v; } } o+=8*rows; } }
    uint8_t*h=dst+4+8*c; h[0]=kind; h[1]=scale; h[2]=0; h[3]=0; *(uint32_t*)(h+4)=(uint32_t)(o-start); }
  return (uint32_t)(o-dst); }
/* decode column c of a packed piece into dst: f64 for number kinds (NaN empty), u32 codes as f64 for text codes; raw text returns pointer to its block. returns kind */
__attribute__((export_name("unpack"))) uint32_t unpack(const uint8_t*src,uint32_t c,uint32_t rows,double*d,uint32_t*rawp){
  uint32_t ncol=*(const uint32_t*)src; const uint8_t*o=src+4+8*ncol; for(uint32_t k=0;k<c;k++) o+=*(const uint32_t*)(src+4+8*k+4);
  const uint8_t*h=src+4+8*c; uint8_t kind=h[0],scale=h[1];
  if(kind==3){ *rawp=(uint32_t)o; return 3; }
  if(kind==2){ memcpy(d,o,8*rows); return 2; }
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; int64_t mn=*(const int64_t*)o; uint32_t w=o[8]; uint8_t hn=o[9]; o+=16; const uint32_t*q=(const uint32_t*)o; uint64_t mask=w>=64?~0ull:((1ull<<w)-1);
    int64_t mx=mn; uint64_t big=0; for(uint32_t i=0;i<m;i++){ uint64_t bit=(uint64_t)i*w; uint32_t wi=bit>>5, sh=bit&31; uint64_t x=q[wi]; if(sh+w>32) x|=(uint64_t)q[wi+1]<<32; uint64_t v=x>>sh; if(sh+w>64) v|=(uint64_t)q[wi+2]<<(64-sh); v=w?v&mask:0; if(v>big)big=v; (void)mx; }
    for(uint32_t i=0;i<m;i++){ uint64_t bit=(uint64_t)i*w; uint32_t wi=bit>>5, sh=bit&31; uint64_t x=q[wi]; if(sh+w>32) x|=(uint64_t)q[wi+1]<<32; uint64_t v=x>>sh; if(sh+w>64) v|=(uint64_t)q[wi+2]<<(64-sh); v=w?v&mask:0;
      if(hn&&v==big){ d[b0+i]=0.0/0.0; continue; } int64_t val=(int64_t)v+mn; d[b0+i]=kind==1?(double)val/P10[scale]:(double)val; }
    o+=((uint64_t)m*w+31)/32*4; }
  return kind; }

/* ---- steps on the packed working copy, without unpacking to doubles ---- */
static const uint8_t* colAt(const uint8_t*src,uint32_t c,uint8_t*kind,uint8_t*scale){ uint32_t ncol=*(const uint32_t*)src; const uint8_t*o=src+4+8*ncol; for(uint32_t k=0;k<c;k++) o+=*(const uint32_t*)(src+4+8*k+4); const uint8_t*h=src+4+8*c; *kind=h[0]; *scale=h[1]; return o; }
__attribute__((export_name("colOff"))) uint32_t colOff(const uint8_t*src,uint32_t c){ uint8_t k,s; return (uint32_t)(colAt(src,c,&k,&s)-src); }
static inline uint64_t getv(const uint32_t*q,uint32_t i,uint32_t w,uint64_t mask){ uint64_t bit=(uint64_t)i*w; uint32_t wi=bit>>5, sh=bit&31; uint64_t x=q[wi]; if(sh+w>32) x|=(uint64_t)q[wi+1]<<32; uint64_t r=x>>sh; if(sh+w>64) r|=(uint64_t)q[wi+2]<<(64-sh); return r&mask; }
/* count rows with value > thr; o = column data (kind 0/1 blocks or 2 raw f64), scale from header */
__attribute__((export_name("cntGt"))) uint32_t cntGt(const uint8_t*o,uint32_t kind,uint32_t scale,uint32_t rows,double thr){ uint32_t n=0;
  if(kind==2){ const double*d=(const double*)o; for(uint32_t i=0;i<rows;i++) n+=d[i]>thr; return n; }
  double ts=thr*P10[kind==1?scale:0]; int64_t t=(int64_t)__builtin_floor(ts); /* x > thr  <=>  x_int > floor(thr*10^e) for integer x_int */
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; int64_t mn=*(const int64_t*)o; uint32_t w=o[8]; uint8_t hn=o[9]; o+=16; const uint32_t*q=(const uint32_t*)o; uint64_t mask=w>=64?~0ull:((1ull<<w)-1);
    uint64_t top=w?mask:0; int64_t tt=t-mn;
    if(!hn && tt<0) n+=m; else if(tt>=(int64_t)top) {} else { uint64_t nv=0; if(hn){ for(uint32_t i=0;i<m;i++){ uint64_t v=w?getv(q,i,w,mask):0; if(v>nv)nv=v; } }
      for(uint32_t i=0;i<m;i++){ uint64_t v=w?getv(q,i,w,mask):0; if(hn&&v==nv) continue; n+=(int64_t)v>tt; } }
    o+=((uint64_t)m*w+31)/32*4; }
  return n; }
/* largest K values (ints, scale from header) into heap hv/hr (row ids from base); returns heap size */
static int64_t hv[256]; static uint32_t hr[256]; static uint32_t hk,hn_;
static void hpush(int64_t v,uint32_t r){ if(hn_<hk){ uint32_t i=hn_++; while(i&&hv[(i-1)/2]>v){ hv[i]=hv[(i-1)/2]; hr[i]=hr[(i-1)/2]; i=(i-1)/2; } hv[i]=v; hr[i]=r; return; }
  if(v<=hv[0]) return; uint32_t i=0; for(;;){ uint32_t l=2*i+1,r2=l+1,s=i; int64_t sv=v; if(l<hn_&&hv[l]<sv){s=l;sv=hv[l];} if(r2<hn_&&hv[r2]<sv){s=r2;} if(s==i)break; hv[i]=hv[s]; hr[i]=hr[s]; i=s; } hv[i]=v; hr[i]=r; }
__attribute__((export_name("topInit"))) void topInit(uint32_t k){hk=k;hn_=0;}
__attribute__((export_name("topHeap"))) void* topHeap(void){return hv;}
__attribute__((export_name("topRows"))) void* topRows(void){return hr;}
__attribute__((export_name("topN"))) uint32_t topN(void){return hn_;}
__attribute__((export_name("topAdd"))) uint32_t topAdd(const uint8_t*o,uint32_t rows,uint32_t base){ uint32_t looked=0;
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; int64_t mn=*(const int64_t*)o; uint32_t w=o[8]; uint8_t hn=o[9]; o+=16; const uint32_t*q=(const uint32_t*)o; uint64_t mask=w>=64?~0ull:((1ull<<w)-1);
    int64_t ub=mn+(int64_t)(w?mask:0); if(!(hn_==hk&&ub<=hv[0])){ looked++; uint64_t nv=0; if(hn){ for(uint32_t i=0;i<m;i++){ uint64_t v=w?getv(q,i,w,mask):0; if(v>nv)nv=v; } }
      for(uint32_t i=0;i<m;i++){ uint64_t v=w?getv(q,i,w,mask):0; if(hn&&v==nv) continue; hpush((int64_t)v+mn,base+b0+i); } }
    o+=((uint64_t)m*w+31)/32*4; }
  return looked; }
__attribute__((export_name("copy"))) void copy_(uint8_t*d,const uint8_t*s,uint32_t n){ __builtin_memmove(d,s,n); }
__attribute__((export_name("getBrk"))) uint32_t getBrk(void){return brk;}
__attribute__((export_name("setBrk"))) void setBrk(uint32_t b){brk=b;}
__attribute__((export_name("reset"))) void reset(void){brk=0;wcap=0;}
__attribute__((export_name("ensureDict"))) void ensureDict(uint32_t c){ if(!dict[c]||!dcap[c]){ uint32_t z=dsz0_; dcap[c]=z; dict[c]=(uint32_t*)alloc(16*z); for(uint32_t i=0;i<z;i++) dict[c][z+i]=0xffffffff; nwords[c]=0; } }

/* ===== part 5: value lists built in the helper right after packing (fix 1) ===== */
typedef struct { uint32_t cap,n,lim,isnum,fail,kcap,ap,acap; uint32_t*tab; double*kd; uint32_t*ko,*kl; uint8_t*ar; uint32_t*rank; uint32_t need; } LS;
static LS ls_[MAXC];
static uint32_t lsz_; static uint32_t lrow_;
static inline uint32_t ld32(const uint8_t*p){ uint32_t x; __builtin_memcpy(&x,p,4); return x; }
static inline uint32_t hstr(const uint8_t*p,uint32_t L){ uint32_t h=0x811c9dc5u^L, i=0; for(;i+4<=L;i+=4){ h=(h^ld32(p+i))*0x9e3779b1u; h^=h>>15; } for(;i<L;i++){ h=(h^p[i])*16777619u; } h^=h>>13; h*=0x85ebca6bu; h^=h>>16; return h; }
static inline int beq(const uint8_t*a,const uint8_t*b,uint32_t L){ uint32_t i=0; for(;i+4<=L;i+=4) if(ld32(a+i)!=ld32(b+i)) return 0; for(;i<L;i++) if(a[i]!=b[i]) return 0; return 1; }
__attribute__((export_name("lrow"))) uint32_t lrow(void){ return lrow_; }
__attribute__((export_name("lbegin"))) void lbegin(uint32_t c,uint32_t lim){ LS*s=&ls_[c]; s->cap=8192; s->n=0; s->lim=lim; s->isnum=2; s->fail=0; s->kcap=2048; s->ap=0; s->acap=1u<<16; s->need=0;
  s->tab=(uint32_t*)alloc(4*s->cap); for(uint32_t i=0;i<s->cap;i++) s->tab[i]=0; s->kd=(double*)alloc(8*s->kcap); s->ko=(uint32_t*)alloc(4*s->kcap); s->kl=(uint32_t*)alloc(4*s->kcap); s->ar=(uint8_t*)alloc(s->acap); s->rank=0; }
/* grow what the last ladd asked for (x4) */
__attribute__((export_name("lgrow"))) void lgrow(uint32_t c){ LS*s=&ls_[c];
  if(s->need&1){ uint32_t k2=s->kcap*4; double*d=(double*)alloc(8*k2); uint32_t*o=(uint32_t*)alloc(4*k2),*l=(uint32_t*)alloc(4*k2); memcpy(d,s->kd,8*s->n); memcpy(o,s->ko,4*s->n); memcpy(l,s->kl,4*s->n); s->kd=d; s->ko=o; s->kl=l; s->kcap=k2; }
  if(s->need&2){ uint32_t c2=s->cap*4; uint32_t*t=(uint32_t*)alloc(4*c2); for(uint32_t i=0;i<c2;i++)t[i]=0; uint32_t m=c2-1;
    for(uint32_t id=0;id<s->n;id++){ uint32_t h; if(s->isnum==1){ uint64_t b; memcpy(&b,&s->kd[id],8); uint32_t lo=(uint32_t)b,hi=(uint32_t)(b>>32); h=(lo^(hi*0x9e3779b1u))*0x85ebca6bu; h^=h>>13; }
      else h=hstr(s->ar+s->ko[id],s->kl[id]);
      uint32_t j=h&m; while(t[j]) j=(j+1)&m; t[j]=id+1; }
    s->tab=t; s->cap=c2; }
  if(s->need&4){ uint32_t a2=s->acap*4; uint8_t*a=(uint8_t*)alloc(a2); memcpy(a,s->ar,s->ap); s->ar=a; s->acap=a2; }
  s->need=0; }
/* add one piece's values. kind 3 = text (rp -> lens[rows] then bytes), else doubles d[rows] (NaN = empty).
   codes[r] = local id + 1, 0 = empty. Returns 0 ok, 1 give up (too many values / mixed), 2 call lgrow then call again. */
__attribute__((export_name("ladd"))) uint32_t ladd(uint32_t c,uint32_t kind,const double*d,const uint32_t*rp,uint32_t rows,uint32_t*codes,uint32_t r0){ LS*s=&ls_[c]; if(s->fail) return 1;
  uint32_t num=kind!=3; if(s->isnum==2) s->isnum=num; else if(s->isnum!=num){ s->fail=1; return 1; }
  uint32_t m=s->cap-1;
  if(num){ const uint64_t*B=(const uint64_t*)d;
    for(uint32_t r=r0;r<rows;r++){ double v=d[r]; if(v!=v){ codes[r]=0; continue; } uint64_t b=B[r]; uint32_t lo=(uint32_t)b,hi=(uint32_t)(b>>32); uint32_t h=(lo^(hi*0x9e3779b1u))*0x85ebca6bu; h^=h>>13; uint32_t j=h&m;
      for(;;){ uint32_t k=s->tab[j]; if(!k){ if(s->n>=s->lim){ s->fail=1; return 1; } if(s->n+1>s->kcap) s->need|=1; if(2*(s->n+1)>s->cap) s->need|=2; if(s->need){ lrow_=r; return 2; }
          s->kd[s->n]=v; s->tab[j]=++s->n; codes[r]=s->n; break; }
        uint64_t kb; memcpy(&kb,&s->kd[k-1],8); if(kb==b){ codes[r]=k; break; } j=(j+1)&m; } } }
  else { const uint32_t*lens=(const uint32_t*)rp[0]; const uint8_t*by=(const uint8_t*)(lens+rows); uint32_t at=0; for(uint32_t r=0;r<r0;r++) if(lens[r]!=0xffffffffu) at+=lens[r];
    for(uint32_t r=r0;r<rows;r++){ uint32_t L=lens[r]; if(L==0xffffffffu){ codes[r]=0; continue; } const uint8_t*p=by+at; uint32_t h=hstr(p,L); uint32_t j=h&m;
      for(;;){ uint32_t k=s->tab[j]; if(!k){ if(s->n>=s->lim){ s->fail=1; return 1; } if(s->n+1>s->kcap) s->need|=1; if(2*(s->n+1)>s->cap) s->need|=2; if(s->ap+L>s->acap){ s->need|=4; while(s->acap*4<s->ap+L) s->acap*=2; } if(s->need){ lrow_=r; return 2; }
          memcpy(s->ar+s->ap,p,L); s->ko[s->n]=s->ap; s->kl[s->n]=L; s->ap+=L; s->tab[j]=++s->n; codes[r]=s->n; break; }
        if(s->kl[k-1]==L&&beq(s->ar+s->ko[k-1],p,L)){ codes[r]=k; break; } j=(j+1)&m; }
      at+=L; } }
  return 0; }
static inline uint64_t okey(double v){ uint64_t b; memcpy(&b,&v,8); return (b>>63)?~b:(b|0x8000000000000000ull); }
static inline int bcmp4(const uint8_t*p,uint32_t la,const uint8_t*q,uint32_t lb){ uint32_t n=la<lb?la:lb,i=0; for(;i+4<=n;i+=4) if(ld32(p+i)!=ld32(q+i)) break; for(;i<n;i++){ if(p[i]!=q[i]) return p[i]<q[i]?-1:1; } return la<lb?-1:la>lb?1:0; }
static inline int scmp(LS*s,uint32_t a,uint32_t b){ return bcmp4(s->ar+s->ko[a],s->kl[a],s->ar+s->ko[b],s->kl[b]); }
/* sort the list (numbers by value, -0 before 0; text by bytes), set rank[id]=sorted position, write the sorted list:
   numbers = doubles, text = u32 n, u32 lens[n], bytes. Returns pointer; size from lsize(). */
__attribute__((export_name("lsort"))) uint8_t* lsort(uint32_t c){ LS*s=&ls_[c]; uint32_t n=s->n; uint32_t*ord=(uint32_t*)alloc(4*n+4),*tmp=(uint32_t*)alloc(4*n+4);
  for(uint32_t i=0;i<n;i++) ord[i]=i;
  if(s->isnum==1){ uint64_t*K=(uint64_t*)alloc(8*n+8),*K2=(uint64_t*)alloc(8*n+8); for(uint32_t i=0;i<n;i++) K[i]=okey(s->kd[i]); static uint32_t cnt[256];
    for(uint32_t sh=0;sh<64;sh+=8){ uint32_t same=1; for(uint32_t i=0;i<256;i++)cnt[i]=0; for(uint32_t i=0;i<n;i++)cnt[(K[i]>>sh)&255]++; for(uint32_t i=0;i<256;i++) if(cnt[i]==n){same=1;break;} else if(cnt[i]){same=0;break;}
      if(n&&cnt[(K[0]>>sh)&255]==n) continue; uint32_t sum=0; for(uint32_t i=0;i<256;i++){ uint32_t t=cnt[i]; cnt[i]=sum; sum+=t; }
      for(uint32_t i=0;i<n;i++){ uint32_t b=(K[i]>>sh)&255; uint32_t o=cnt[b]++; K2[o]=K[i]; tmp[o]=ord[i]; } uint64_t*t=K;K=K2;K2=t; uint32_t*u=ord;ord=tmp;tmp=u; (void)same; }
    double*out=(double*)alloc(8*n+8); for(uint32_t i=0;i<n;i++) out[i]=s->kd[ord[i]]; s->rank=(uint32_t*)alloc(4*n+4); for(uint32_t i=0;i<n;i++) s->rank[ord[i]]=i; lsz_=8*n; return (uint8_t*)out; }
  /* text: bottom-up merge sort */
  for(uint32_t w=1;w<n;w*=2){ for(uint32_t lo=0;lo<n;lo+=2*w){ uint32_t mid=lo+w<n?lo+w:n, hi=lo+2*w<n?lo+2*w:n, i=lo,j=mid,k=lo;
      while(i<mid&&j<hi) tmp[k++]=scmp(s,ord[i],ord[j])<=0?ord[i++]:ord[j++]; while(i<mid) tmp[k++]=ord[i++]; while(j<hi) tmp[k++]=ord[j++]; }
    uint32_t*u=ord;ord=tmp;tmp=u; }
  uint8_t*out=(uint8_t*)alloc(4+4*n+s->ap+8); uint32_t*o32=(uint32_t*)out; o32[0]=n; uint32_t at=4+4*n; for(uint32_t i=0;i<n;i++){ uint32_t id=ord[i]; o32[1+i]=s->kl[id]; memcpy(out+at,s->ar+s->ko[id],s->kl[id]); at+=s->kl[id]; }
  s->rank=(uint32_t*)alloc(4*n+4); for(uint32_t i=0;i<n;i++) s->rank[ord[i]]=i; lsz_=at; return out; }
__attribute__((export_name("lsize"))) uint32_t lsize(void){ return lsz_; }
__attribute__((export_name("lcount"))) uint32_t lcount(uint32_t c){ return ls_[c].n; }
__attribute__((export_name("lfailed"))) uint32_t lfailed(uint32_t c){ return ls_[c].fail; }
/* local id -> global position + 1, using map[local sorted position] = global position */
__attribute__((export_name("lremap"))) void lremap(uint32_t c,uint32_t*codes,uint32_t rows,const uint32_t*map){ const uint32_t*rk=ls_[c].rank; for(uint32_t r=0;r<rows;r++){ uint32_t k=codes[r]; if(k) codes[r]=map[rk[k-1]]+1; } }
/* codes -> W little-endian bytes */
__attribute__((export_name("wcodes"))) void wcodes(const uint32_t*codes,uint32_t rows,uint32_t W,uint8_t*dst){ if(W==1){ for(uint32_t r=0;r<rows;r++) dst[r]=(uint8_t)codes[r]; return; }
  if(W==2){ for(uint32_t r=0;r<rows;r++){ uint32_t k=codes[r]; dst[2*r]=k; dst[2*r+1]=k>>8; } return; }
  for(uint32_t r=0;r<rows;r++){ uint32_t k=codes[r]; for(uint32_t b=0;b<W;b++) dst[W*r+b]=(uint8_t)(k>>(8*b)); } }
/* merge k sorted lists (from lsort) into one; maps (concatenated, list after list) get the global position of each entry.
   lists[h] = pointer to list h; numbers: counts[h] doubles; text: strList blocks (count read from the block). Returns n; out gets the merged list, size from lsize(). */
__attribute__((export_name("lmerge"))) uint32_t lmerge(uint32_t k,uint32_t isnum,uint8_t**lists,uint32_t*counts,uint32_t*maps,uint8_t*out){ uint32_t pos[16],base[16],n=0; uint32_t mb=0;
  for(uint32_t h=0;h<k;h++){ pos[h]=0; base[h]=mb; if(!isnum) counts[h]=((uint32_t*)lists[h])[0]; mb+=counts[h]; }
  if(isnum){ double*o=(double*)out; uint64_t key[16];
    for(uint32_t h=0;h<k;h++) if(counts[h]) key[h]=okey(((double*)lists[h])[0]);
    for(;;){ int best=-1; uint64_t bk=0; for(uint32_t h=0;h<k;h++) if(pos[h]<counts[h]&&(best<0||key[h]<bk)){best=h;bk=key[h];} if(best<0)break;
      o[n]=((double*)lists[best])[pos[best]];
      for(uint32_t h=0;h<k;h++) if(pos[h]<counts[h]&&key[h]==bk){ maps[base[h]+pos[h]]=n; pos[h]++; if(pos[h]<counts[h]) key[h]=okey(((double*)lists[h])[pos[h]]); }
      n++; }
    lsz_=8*n; return n; }
  uint32_t at[16]; for(uint32_t h=0;h<k;h++) at[h]=4+4*counts[h];
  /* first pass writes entries to the end region, then lens; out = u32 n, lens, bytes: write bytes after a gap of 4+4*total */
  uint32_t*ol=(uint32_t*)out; uint32_t ob=4+4*mb;
  for(;;){ int best=-1; const uint8_t*bp=0; uint32_t bl=0;
    for(uint32_t h=0;h<k;h++) if(pos[h]<counts[h]){ uint32_t L=((uint32_t*)lists[h])[1+pos[h]]; const uint8_t*p=lists[h]+at[h];
      if(best<0){best=h;bp=p;bl=L;continue;} if(bcmp4(p,L,bp,bl)<0){best=h;bp=p;bl=L;} }
    if(best<0)break; ol[1+n]=bl; memcpy(out+ob,bp,bl); ob+=bl;
    for(uint32_t h=0;h<k;h++) if(pos[h]<counts[h]){ uint32_t L=((uint32_t*)lists[h])[1+pos[h]]; const uint8_t*p=lists[h]+at[h]; if(L==bl&&beq(p,bp,L)){ maps[base[h]+pos[h]]=n; pos[h]++; at[h]+=L; } }
    n++; }
  ol[0]=n; /* close the gap: lens are n, not mb */ if(n<mb){ uint32_t from=4+4*mb,to=4+4*n; for(uint32_t i=0;i<ob-from;i++) out[to+i]=out[from+i]; ob-=4*(mb-n); }
  lsz_=ob; return n; }

/* ---- table steps on the packed working copy: filter, group, sort order, computed column. Values stay whole numbers (value x 10^scale), so sums are exact.
   Each block of 1,024 rows carries its lowest value and width, so a block that cannot pass a filter is skipped without unpacking it. ---- */
/* tx: 0 = whole numbers x f; 1+k = number mode, blocks here are whole numbers with k decimals; 99 = number mode, raw doubles */
typedef struct { const uint8_t*o; uint32_t tx; int64_t f; } QC; /* column cursor; f = factor to the table-wide scale */
typedef struct { int64_t mn; uint32_t w,hn,tx; const uint8_t*p; int done,wd; uint32_t nv; uint64_t wnv; uint32_t v[1024+8]; } QB; /* one unpacked block: value = mn+v, empty = v==nv when hn */
typedef struct { uint32_t col,pad; int64_t lo,hi; } QF; /* keep lo <= value <= hi */
typedef struct { int64_t sum,mn,mx; uint32_t cnt,vc; } QG;
static QB qb[8]; static uint32_t qsel[1024+8]; static uint32_t qerr,qskip,qopen;
static double qabs; /* no sum can be larger than this so far */
static uint32_t*qids; static uint32_t qidn,qidcap;
__attribute__((export_name("qErr"))) uint32_t qErr(void){ return qerr; }
__attribute__((export_name("qSkipped"))) uint32_t qSkipped(void){ return qskip; }
__attribute__((export_name("qOpened"))) uint32_t qOpened(void){ return qopen; }
__attribute__((export_name("qReset"))) void qReset(void){ qabs=0; qerr=0; qskip=0; qopen=0; }
static inline uint64_t bitsat(const uint8_t*p,uint32_t i,uint32_t w){ if(!w) return 0; uint64_t at=(uint64_t)i*w; const uint8_t*q=p+(at>>3); uint32_t sh=at&7; uint64_t x; __builtin_memcpy(&x,q,8); x>>=sh; if(sh+w>64) x|=(uint64_t)q[8]<<(64-sh); return w==64?x:x&((1ull<<w)-1); }
/* highest value a block can hold */
static inline int64_t qtop(const QB*b){ if(b->w>=63) return 0x7fffffffffffffffLL; uint64_t t=(1ull<<b->w)-1; return b->mn>0&&t>(uint64_t)(0x7fffffffffffffffLL-b->mn)?0x7fffffffffffffffLL:b->mn+(int64_t)t; }
static inline void qhead(QC*c,QB*b,uint32_t m){ const uint8_t*o=c->o; b->tx=c->tx; if(c->tx==99){ b->p=o; b->done=0; b->wd=0; b->w=64; b->hn=1; b->mn=0; c->o=o+8*m; return; } b->mn=*(const int64_t*)o; b->w=o[8]; b->hn=o[9]; b->p=o+16; b->done=0; b->wd=0; c->o=o+16+((uint64_t)m*b->w+31)/32*4; }
/* blocks over 32 bits wide are read value by value (bitsat); wnv = their empty mark */
static void qwide(QB*b,uint32_t m){ if(b->wd) return; b->wd=1;   /* a flag of its own: a filter may have unpacked this block already, without looking for wnv */
  uint64_t g=0; if(b->hn) for(uint32_t i=0;i<m;i++){ uint64_t x=bitsat(b->p,i,b->w); if(x>g)g=x; } b->wnv=g; }
/* one value of a block as a number, NaN = empty (number mode) */
static inline double qnum(QB*b,uint32_t i){ if(b->tx==99) return ((const double*)b->p)[i]; uint64_t x=bitsat(b->p,i,b->w); if(b->hn&&x==b->wnv) return 0.0/0.0; int64_t y=b->mn+(int64_t)x; double v=(double)(y<0?-y:y)/P10[b->tx-1]; return y<0?-v:v; }
/* 8 numbers of w bits (1..25) from p: two groups of 4; each number is moved to its own lane, pushed left so that it starts at bit 7, then back */
static uint8_t uSh[26][32] __attribute__((aligned(16))); static uint32_t uMu[26][8] __attribute__((aligned(16))); static uint8_t uOk[26];
static void uPrep(uint32_t w){ for(uint32_t i=0;i<8;i++){ uint32_t g=i&4, bit=i*w, b0=(g*w)>>3, a=(bit>>3)-b0; for(uint32_t k=0;k<4;k++) uSh[w][4*i+k]=(uint8_t)(a+k); uMu[w][i]=1u<<(7-(bit&7)); } uOk[w]=1; }
/* writes whole groups of 8; may read up to 16 bytes past the block (every block has more bytes behind it: next block, or the padding at the end of a piece) */
static void unp25(const uint8_t*p,uint32_t w,uint32_t m,uint32_t*v){ if(!uOk[w]) uPrep(w); v128_t s0=wasm_v128_load(uSh[w]),s1=wasm_v128_load(uSh[w]+16),m0=wasm_v128_load(uMu[w]),m1=wasm_v128_load(uMu[w]+4),K=wasm_i32x4_splat((int)((1u<<w)-1)); uint32_t h=w>>1;
  for(uint32_t i=0;i<m;i+=8,p+=w,v+=8){ v128_t a=wasm_v128_load(p),b=wasm_v128_load(p+h); wasm_v128_store(v,wasm_v128_and(wasm_u32x4_shr(wasm_i32x4_mul(wasm_i8x16_swizzle(a,s0),m0),7),K)); wasm_v128_store(v+4,wasm_v128_and(wasm_u32x4_shr(wasm_i32x4_mul(wasm_i8x16_swizzle(b,s1),m1),7),K)); } }
static void qunp(QB*b,uint32_t m){ if(b->done) return; if(b->w>32||b->tx){ qerr|=1; b->done=1; b->nv=0; return; } b->done=1; uint32_t w=b->w; uint32_t*v=b->v; const uint8_t*p=b->p;
  if(!w){ for(uint32_t i=0;i<m;i++) v[i]=0; b->nv=b->hn?0:0xffffffffu; return; }
  if(w==8){ for(uint32_t i=0;i<m;i++) v[i]=p[i]; }
  else if(w==16){ const uint16_t*q=(const uint16_t*)p; for(uint32_t i=0;i<m;i++) v[i]=q[i]; }
  else if(w<=25) unp25(p,w,m,v);
  else { uint64_t mask=(1ull<<w)-1; uint32_t bit=0; for(uint32_t i=0;i<m;i++,bit+=w){ uint64_t x; __builtin_memcpy(&x,p+(bit>>3),8); v[i]=(uint32_t)((x>>(bit&7))&mask); } }
  if(b->hn){ uint32_t g=0; for(uint32_t i=0;i<m;i++) g=v[i]>g?v[i]:g; b->nv=g; } else b->nv=0xffffffffu; }
/* rows of this block that pass every filter, into qsel; returns the count (m and qall=1 when the whole block passes) */
static uint32_t qall;
static uint32_t qpass(QB*B,const QF*F,uint32_t nf,uint32_t m){ qall=1; uint32_t n=m;
  for(uint32_t f=0;f<nf;f++){ QB*b=&B[F[f].col]; if(b->tx) continue; int64_t top=qtop(b); if(F[f].lo>F[f].hi||b->mn>F[f].hi||top<F[f].lo){ qskip++; return 0; } }
  for(uint32_t f=0;f<nf;f++){ QB*b=&B[F[f].col]; if(b->tx){ if(b->tx!=99) qwide(b,m); double l,h; __builtin_memcpy(&l,&F[f].lo,8); __builtin_memcpy(&h,&F[f].hi,8); uint32_t k=0; for(uint32_t j=0;j<n;j++){ uint32_t i=qall?j:qsel[j]; double y=qnum(b,i); qsel[k]=i; k+=y>=l&&y<=h; } qall=0; n=k; if(!n) return 0; continue; }
    if(b->w>32){ if(F[f].lo<=b->mn&&F[f].hi>=qtop(b)&&!b->hn) continue; qwide(b,m); uint32_t k=0; for(uint32_t j=0;j<n;j++){ uint32_t i=qall?j:qsel[j]; uint64_t x=bitsat(b->p,i,b->w); int64_t y=b->mn+(int64_t)x; qsel[k]=i; k+=(!b->hn||x!=b->wnv)&&y>=F[f].lo&&y<=F[f].hi; } qall=0; n=k; if(!n) return 0; continue; }
    int64_t lo=F[f].lo-b->mn,hi=F[f].hi-b->mn; int64_t top=b->w>=32?0xffffffffll:((1ll<<b->w)-1);
    if(lo<=0&&hi>=top&&!b->hn) continue; qunp(b,m); uint32_t nv=b->nv,hn=b->hn; uint32_t l=lo<0?0:(uint32_t)lo,h=hi>0xffffffffll?0xffffffffu:(uint32_t)hi; const uint32_t*v=b->v;
    uint32_t d=h-l,k=0; if(qall){ if(hn){ for(uint32_t i=0;i<m;i++){ qsel[k]=i; k+=((v[i]-l)<=d)&(v[i]!=nv); } } else for(uint32_t i=0;i<m;i++){ qsel[k]=i; k+=(v[i]-l)<=d; } qall=0; }
    else for(uint32_t j=0;j<n;j++){ uint32_t i=qsel[j]; qsel[k]=i; k+=((v[i]-l)<=d)&(!hn||v[i]!=nv); }
    n=k; if(!n) return 0; }
  return n; }
/* rows an edit has touched (one bit each) are left out here; the page side adds them back with their new values */
static const uint8_t*qmask;
__attribute__((export_name("qMask"))) void qMask(const uint8_t*p){ qmask=p; }
static uint32_t qpassm(const QF*F,uint32_t nf,uint32_t m,uint32_t b0){ uint32_t n=qpass(qb,F,nf,m); if(!n||!qmask) return n; const uint8_t*M=qmask+(b0>>3); uint32_t any=0; for(uint32_t i=0;i<128;i+=4) any|=ld32w(M+i); if(!any) return n;
  uint32_t k=0; for(uint32_t j=0;j<n;j++){ uint32_t i=qall?j:qsel[j]; qsel[k]=i; k+=!((M[i>>3]>>(i&7))&1); } qall=0; return k; }
/* lowest and highest value a column's blocks can hold (from the block heads; the high end can be a little above the real one) */
static int64_t qmm[2];
__attribute__((export_name("qRange"))) int64_t* qRange(const uint8_t*o,uint32_t rows){ int64_t a=0x7fffffffffffffffLL,z=INT64_MIN; for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; int64_t mn=*(const int64_t*)o; uint32_t w=o[8],hn=o[9]; QB T; T.mn=mn; T.w=w; int64_t t=qtop(&T)-((hn&&w<63)?1:0); if(!(hn&&!w)){ if(mn<a)a=mn; if(t>z)z=t; } o+=16+((uint64_t)m*w+31)/32*4; } qmm[0]=a; qmm[1]=z; return qmm; }
/* count rows that pass; the first `want` row numbers go to ids */
__attribute__((export_name("qCount"))) uint32_t qCount(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,uint32_t want,uint32_t*ids){ uint32_t n=0; for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); if(qerr) return 0; uint32_t k=qpassm(F,nf,m,b0); if(k) qopen++; for(uint32_t j=0;j<k&&n+j<want;j++) ids[n+j]=b0+(qall?j:qsel[j]); n+=k; } return n; }
/* group: key column kc (div>1: whole-number division), dense table G of kn+1 entries (last = empty key), value column vc (or 255) */
__attribute__((export_name("qGroupInit"))) void qGroupInit(QG*G,uint32_t kn){ for(uint32_t i=0;i<=kn;i++){ G[i].sum=0; G[i].mn=0x7fffffffffffffffLL; G[i].mx=INT64_MIN; G[i].cnt=0; G[i].vc=0; } }
static inline int64_t fdiv(int64_t a,int64_t d){ int64_t q=a/d; return q-((a%d)<0); }
static inline void gadd1(QG*g,int64_t x){ g->cnt++; g->vc++; g->sum+=x; if(x<g->mn)g->mn=x; if(x>g->mx)g->mx=x; }
__attribute__((export_name("qGroup"))) uint32_t qGroup(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,uint32_t kc,int64_t div,int64_t kb,uint32_t kn,uint32_t vc,QG*G){ uint32_t n=0;
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); if(qerr) return 0; uint32_t k=qpassm(F,nf,m,b0); if(!k) continue; qopen++; n+=k;
    QB*K=&qb[kc],*V=vc<8?&qb[vc]:0; int64_t kmn=K->mn; if(K->w>32||K->tx){qerr|=1;return 0;}
    if(V&&V->tx){ if(V->tx!=99) qwide(V,m); qunp(K,m); for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; uint32_t x=K->v[i]; uint64_t gi=kn; if(!K->hn||x!=K->nv){ int64_t y=kmn+x; if(div>1)y=fdiv(y,div); gi=(uint64_t)(y-kb); if(gi>=kn){qerr|=2;return 0;} } double y=qnum(V,i); QG*g=&G[gi]; g->cnt++; if(y!=y) continue; union{int64_t i;double d;}S,A,Z; S.i=g->sum;A.i=g->mn;Z.i=g->mx; if(!g->vc++){ S.d=0; A.d=Z.d=y; } S.d+=y; if(y<A.d)A.d=y; if(y>Z.d)Z.d=y; g->sum=S.i;g->mn=A.i;g->mx=Z.i; } continue; }
    if(V){ double a=(double)V->mn,z=(double)qtop(V); a=a<0?-a:a; z=z<0?-z:z; qabs+=(a>z?a:z)*(double)C[vc].f*k; if(qabs>9.2e18){qerr|=4;return 0;} }
    if(V&&(V->w>32||(V->w==32&&!V->hn))){ /* 32 bits and no empties: every pattern is a real value */ qwide(V,m); qunp(K,m); for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; uint32_t x=K->v[i]; uint64_t gi=kn; if(!K->hn||x!=K->nv){ int64_t y=kmn+x; if(div>1)y=fdiv(y,div); gi=(uint64_t)(y-kb); if(gi>=kn){qerr|=2;return 0;} } uint64_t y=bitsat(V->p,i,V->w); if(V->hn&&y==V->wnv){ G[gi].cnt++; continue; } gadd1(&G[gi],(V->mn+(int64_t)y)*C[vc].f); } continue; }
    int64_t top=qtop(K); int64_t g0=(div>1?fdiv(kmn,div):kmn)-kb,g1=(div>1?fdiv(top,div):top)-kb;
    if(V) qunp(V,m); int64_t vmn=V?V->mn:0,vf=V?C[vc].f:1; uint32_t vn=V?V->nv:0; const uint32_t*vv=V?V->v:0;
    if(!K->hn&&g0==g1){ if((uint64_t)g0>=kn){qerr|=2;return 0;} QG*g=&G[g0]; g->cnt+=k; if(V){ uint64_t s=0; uint32_t lo=0xffffffffu,hi=0,c2=0;
        if(qall&&!V->hn){ for(uint32_t i=0;i<m;i++){ uint32_t x=vv[i]; s+=x; lo=x<lo?x:lo; hi=x>hi?x:hi; } c2=m; }
        else for(uint32_t j=0;j<k;j++){ uint32_t x=vv[qall?j:qsel[j]]; if(x==vn) continue; s+=x; lo=x<lo?x:lo; hi=x>hi?x:hi; c2++; }
        if(c2){ g->vc+=c2; g->sum+=((int64_t)s+vmn*(int64_t)c2)*vf; int64_t a=(vmn+lo)*vf,z=(vmn+hi)*vf; if(a<g->mn)g->mn=a; if(z>g->mx)g->mx=z; } } continue; }
    qunp(K,m); const uint32_t*kv=K->v; uint32_t knv=K->nv; if(g0<0||(uint64_t)g1>=(uint64_t)kn+(K->hn?2:0)){ /* loose top bound: check every row */ for(uint32_t j=0;j<k;j++){ uint32_t x=kv[qall?j:qsel[j]]; if(x==knv) continue; int64_t y=kmn+x; if(div>1)y=fdiv(y,div); if((uint64_t)(y-kb)>=kn){qerr|=2;return 0;} } }
    int64_t kd=kmn-kb; int dv=div>1; int pos=kmn>=0&&top<0x7fffffffll&&div<0x7fffffffll; uint32_t kmu=(uint32_t)kmn,du=(uint32_t)div;
    for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; uint32_t x=kv[i]; uint32_t gi=x==knv?kn:dv?(pos?(kmu+x)/du-(uint32_t)kb:(uint32_t)(fdiv(kmn+x,div)-kb)):(uint32_t)(kd+x); QG*g=&G[gi]; if(!V){ g->cnt++; continue; } uint32_t y=vv[i]; if(y==vn){ g->cnt++; continue; } gadd1(g,(vmn+y)*vf); } }
  return n; }
/* sort order, one column, whole numbers in [base, base+nb): pass 1 counts per value, pass 2 writes row numbers. rank (or 0) turns word codes into their place in A-Z order.
   Bins: desc=1 puts the highest first; empty cells go to bin nb (last). */
__attribute__((export_name("qHist"))) uint32_t qHist(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,uint32_t vc,int64_t base,uint32_t nb,uint32_t desc,const uint32_t*rank,uint32_t*H){ uint32_t n=0;
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); if(qerr) return 0; uint32_t k=qpassm(F,nf,m,b0); if(!k) continue; n+=k; QB*V=&qb[vc]; qunp(V,m); if(qerr) return 0; int64_t d=(V->mn)*C[vc].f-base; uint32_t f=(uint32_t)C[vc].f; const uint32_t*v=V->v; uint32_t nv=V->nv;
    for(uint32_t j=0;j<k;j++){ uint32_t x=v[qall?j:qsel[j]]; uint32_t b; if(x==nv) b=nb; else { b=(uint32_t)d+x*f; if(rank) b=rank[b]; if(b>=nb){qerr|=2;return 0;} if(desc) b=nb-1-b; } H[b]++; } }
  return n; }
__attribute__((export_name("qPlace"))) uint32_t qPlace(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,uint32_t vc,int64_t base,uint32_t nb,uint32_t desc,const uint32_t*rank,uint32_t*P,uint32_t*out,uint32_t rowBase){ uint32_t n=0;
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); if(qerr) return 0; uint32_t k=qpassm(F,nf,m,b0); if(!k) continue; n+=k; QB*V=&qb[vc]; qunp(V,m); if(qerr) return 0; int64_t d=(V->mn)*C[vc].f-base; uint32_t f=(uint32_t)C[vc].f; const uint32_t*v=V->v; uint32_t nv=V->nv; uint32_t rb=rowBase+b0;
    for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; uint32_t x=v[i]; uint32_t b; if(x==nv) b=nb; else { b=(uint32_t)d+x*f; if(rank) b=rank[b]; if(desc) b=nb-1-b; } out[P[b]++]=rb+i; } }
  return n; }
/* computed column: floor(value / div), packed like any whole-number column; returns its size */
__attribute__((export_name("qDiv"))) uint32_t qDiv(const uint8_t*o,uint32_t rows,int64_t div,uint8_t*dst){ uint8_t*d0=dst; QC C={o,0,1}; for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; QB*b=&qb[0]; qhead(&C,b,m); if(qerr) return 0;
    int64_t top=b->mn+(int64_t)(b->w>=32?0xffffffffll:((1ll<<b->w)-1)); int64_t a=fdiv(b->mn,div); if(!b->hn&&fdiv(top,div)==a){ *(int64_t*)dst=a; *(uint64_t*)(dst+8)=0; dst+=16; continue; }
    qunp(b,m); int64_t mn=0x7fffffffffffffffLL,mx=INT64_MIN; uint32_t nn=0; for(uint32_t i=0;i<m;i++){ if(b->hn&&b->v[i]==b->nv){ tmp[i]=INT64_MIN; nn++; continue; } int64_t y=fdiv(b->mn+b->v[i],div); tmp[i]=y; if(y<mn)mn=y; if(y>mx)mx=y; } dst=blk_out(mn,mx,nn,m,dst); }
  return (uint32_t)(dst-d0); }
/* one cell: 1 and the whole number in qmm[0], or 0 when empty */
/* any width (also over 32 bits); r = row inside the one block at o when rows <= 1024 */
__attribute__((export_name("qCell"))) uint32_t qCell(const uint8_t*o,uint32_t rows,uint32_t r){ for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; uint32_t w=o[8]; if(r>=b0+m){ o+=16+((uint64_t)m*w+31)/32*4; continue; } uint64_t x=bitsat(o+16,r-b0,w); if(o[9]){ int top=1; for(uint32_t i=0;i<m;i++) if(bitsat(o+16,i,w)>x){ top=0; break; } if(top) return 0; } qmm[0]=*(const int64_t*)o+(int64_t)x; return 1; } return 0; }
__attribute__((export_name("qRangePtr"))) int64_t* qRangePtr(void){ return qmm; }
/* groups as plain numbers for the page: rows, values, sum, low, high per group; 1 when a sum is too big to be exact there */
__attribute__((export_name("qGroupOut"))) uint32_t qGroupOut(const QG*G,uint32_t kn,double*o,uint32_t num){ uint32_t big=0; if(num){ for(uint32_t i=0;i<=kn;i++,o+=5){ o[0]=G[i].cnt; o[1]=G[i].vc; if(G[i].vc) memcpy(o+2,&G[i].sum,24); else { o[2]=0; o[3]=o[4]=0.0/0.0; } } return 0; } for(uint32_t i=0;i<=kn;i++,o+=5){ int64_t s=G[i].sum; if(s>9007199254740992LL||s<-9007199254740992LL) big=1; o[0]=G[i].cnt; o[1]=G[i].vc; o[2]=(double)s; o[3]=G[i].vc?(double)G[i].mn:0.0/0.0; o[4]=G[i].vc?(double)G[i].mx:0.0/0.0; } return big; }
/* list codes (1-based, 0 = empty) packed like any whole-number column (0-based) */
__attribute__((export_name("qPackCodes"))) uint32_t qPackCodes(const uint32_t*a,uint32_t rows,uint8_t*dst){ uint8_t*d0=dst; for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; int64_t mn=0x7fffffffffffffffLL,mx=INT64_MIN; uint32_t nn=0; for(uint32_t i=0;i<m;i++){ uint32_t x=a[b0+i]; if(!x){ tmp[i]=INT64_MIN; nn++; continue; } int64_t y=(int64_t)x-1; tmp[i]=y; if(y<mn)mn=y; if(y>mx)mx=y; } dst=blk_out(mn,mx,nn,m,dst); } return (uint32_t)(dst-d0); }
/* where each block of 1,024 rows starts (number columns: byte offset; plain text: offset of its text bytes), so one cell can be read without the rest of the column */
__attribute__((export_name("qIndex"))) void qIndex(const uint8_t*o,uint32_t kind,uint32_t rows,uint32_t*ix){ uint32_t at=0; const uint32_t*L=(const uint32_t*)o; for(uint32_t b0=0,b=0;b0<rows;b0+=1024,b++){ uint32_t m=rows-b0<1024?rows-b0:1024; ix[b]=at; if(kind<2) at+=16+((uint64_t)m*o[at+8]+31)/32*4; else if(kind==2) at+=8*m; else if(kind==3){ uint32_t s=0; for(uint32_t i=0;i<m;i++){ uint32_t x=L[b0+i]; s+=x==0xffffffffu?0:x; } at+=s; } } }

/* rows of a plain text column equal to one text (len L at t): others get dropped from qsel. tx = running text address, moved past every block */
static inline uint32_t txsum(const uint32_t*L,uint32_t m){ v128_t s=wasm_i32x4_splat(0),E=wasm_i32x4_splat(-1); uint32_t i=0; for(;i+4<=m;i+=4){ v128_t x=wasm_v128_load(L+i); s=wasm_i32x4_add(s,wasm_v128_andnot(x,wasm_i32x4_eq(x,E))); } uint32_t r=wasm_i32x4_extract_lane(s,0)+wasm_i32x4_extract_lane(s,1)+wasm_i32x4_extract_lane(s,2)+wasm_i32x4_extract_lane(s,3); for(;i<m;i++) r+=L[i]==0xffffffffu?0:L[i]; return r; }
/* count like qCount, with one more filter: text column (lengths Lp, then bytes) equals t */
__attribute__((export_name("qCountText"))) uint32_t qCountText(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,const uint32_t*Lp,const uint8_t*t,uint32_t L,uint32_t want,uint32_t*ids){ const uint8_t*p=(const uint8_t*)(Lp+rows); uint32_t n=0; uint32_t t4=0; if(L>=4) t4=ld32(t+L-4);
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); if(qerr) return 0; uint32_t k=qpassm(F,nf,m,b0); const uint32_t*ln=Lp+b0; if(!k){ p+=txsum(ln,m); continue; } qopen++; uint32_t j=0; int all=qall; const uint8_t*q=p;
    for(uint32_t i=0;i<m;i++){ uint32_t l=ln[i]; if(l==0xffffffffu) l=0; int in=all||(j<k&&qsel[j]==i); if(!all&&in) j++; if(in&&ln[i]==L){ int eq; if(L>=4){ eq=ld32(q+L-4)==t4&&beq(q,t,L-4); } else eq=beq(q,t,L); if(eq){ if(n<want) ids[n]=b0+i; n++; } } q+=l; } p=q; }
  return n; }

/* ---- sort by any number column: a key per passing row (order kept in unsigned numbers, empty last), then a stable radix sort. ---- */
__attribute__((export_name("qKeys"))) uint32_t qKeys(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,uint32_t vc,int64_t base,uint32_t desc,uint32_t rowBase,uint32_t wide,void*K,uint32_t*ids,uint32_t at){ uint32_t n=at; uint32_t*k4=(uint32_t*)K; uint64_t*k8=(uint64_t*)K;
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); uint32_t k=qpassm(F,nf,m,b0); if(qerr) return 0; if(!k) continue; QB*V=&qb[vc]; if(V->tx!=99) qwide(V,m); int64_t f=C[vc].f;
    for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; uint64_t x; ids[n]=rowBase+b0+i;
      if(V->tx){ double y=qnum(V,i); if(y==0) y=0; x=y!=y?~0ull:desc?~okey(y):okey(y); }
      else { uint64_t z=bitsat(V->p,i,V->w); if(V->hn&&z==V->wnv) x=~0ull; else { x=(uint64_t)((V->mn+(int64_t)z)*f-base); if(desc) x=(wide?~0ull-1:0xfffffffeull)-x; } }
      if(wide) k8[n]=x; else k4[n]=(uint32_t)x; n++; } }
  return n; }
/* sorts keys + row numbers; a, b = two rooms each (keys, ids). Returns 1 when the result is in the second room */
#define RSORT(NAME,T,DIG) __attribute__((export_name(#NAME))) uint32_t NAME(T*ka,uint32_t*ia,T*kb,uint32_t*ib,uint32_t n){ static uint32_t H[DIG][2048]; for(int d=0;d<DIG;d++) for(int i=0;i<2048;i++) H[d][i]=0; for(uint32_t i=0;i<n;i++){ T x=ka[i]; for(int d=0;d<DIG;d++) H[d][(x>>(11*d))&2047]++; } \
  uint32_t side=0; for(int d=0;d<DIG;d++){ uint32_t*h=H[d]; int one=0; for(int i=0;i<2048;i++) if(h[i]==n){one=1;break;} if(one) continue; uint32_t a=0; for(int i=0;i<2048;i++){ uint32_t c=h[i]; h[i]=a; a+=c; } for(uint32_t i=0;i<n;i++){ T x=ka[i]; uint32_t p=h[(x>>(11*d))&2047]++; kb[p]=x; ib[p]=ia[i]; } T*tk=ka; ka=kb; kb=tk; uint32_t*ti=ia; ia=ib; ib=ti; side^=1; } return side; }
RSORT(qSort4,uint32_t,3)
RSORT(qSort8,uint64_t,6)

/* ---- a saved value list back into packed pieces. codes: W bytes each, 0 = empty, k = entry k-1 ---- */
static inline uint32_t codeat(const uint8_t*c,uint32_t W,uint32_t i){ c+=(uint64_t)i*W; return W==1?c[0]:W==2?c[0]|c[1]<<8:W==3?c[0]|c[1]<<8|c[2]<<16:ld32w(c); }
/* whole numbers t[k] (value x 10^scale) */
#define LPG(T,G) { const T*q=(const T*)c+b0*G; for(uint32_t i=0;i<m;i++) tmp[i]=t[(int32_t)q[i]-1]; }
/* t[-1] holds INT64_MIN, the mark of an empty cell, so code 0 needs no test */
__attribute__((export_name("lPackInt"))) uint32_t lPackInt(const uint8_t*c,uint32_t W,uint32_t rows,const int64_t*t,uint8_t*dst){ uint8_t*d0=dst; const v128_t no=wasm_i64x2_splat(INT64_MIN), hi=wasm_i64x2_splat(0x7fffffffffffffffLL); for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024;
  if(W==1) LPG(uint8_t,1) else if(W==2) LPG(uint16_t,1) else for(uint32_t i=0;i<m;i++) tmp[i]=t[(int32_t)codeat(c,W,b0+i)-1];
  if(m&1) tmp[m]=INT64_MIN; v128_t a=hi,z=no,k=wasm_i64x2_splat(0); for(uint32_t i=0;i<m;i+=2){ v128_t y=wasm_v128_load(tmp+i),e=wasm_i64x2_eq(y,no),l=wasm_v128_bitselect(hi,y,e); k=wasm_i64x2_sub(k,e); a=wasm_v128_bitselect(l,a,wasm_i64x2_lt(l,a)); z=wasm_v128_bitselect(y,z,wasm_i64x2_gt(y,z)); }
  int64_t a0=wasm_i64x2_extract_lane(a,0),a1=wasm_i64x2_extract_lane(a,1),z0=wasm_i64x2_extract_lane(z,0),z1=wasm_i64x2_extract_lane(z,1); uint32_t nn=(uint32_t)(wasm_i64x2_extract_lane(k,0)+wasm_i64x2_extract_lane(k,1))-(m&1);
  dst=blk_out(a0<a1?a0:a1,z0>z1?z0:z1,nn,m,dst); } return (uint32_t)(dst-d0); }
/* the same for a list whose numbers lie close together: tab[0] = all ones (empty), tab[k] = entry k-1 minus the smallest, the smallest itself sits 8 bytes before tab. Returns 1 + the most bits a cell can need, 0 = too far apart */
__attribute__((export_name("lTab32"))) uint32_t lTab32(const int64_t*t,uint32_t n,uint32_t*tab){ int64_t a=INT64_MAX,z=INT64_MIN; for(uint32_t i=0;i<n;i++){ if(t[i]<a)a=t[i]; if(t[i]>z)z=t[i]; } if(!n) a=z=0; if((uint64_t)z-(uint64_t)a>0xfffffff0ull) return 0; __builtin_memcpy((uint8_t*)tab-8,&a,8); tab[0]=0xffffffffu; for(uint32_t i=0;i<n;i++) tab[i+1]=(uint32_t)((uint64_t)t[i]-(uint64_t)a); return 1+bw((uint64_t)z-(uint64_t)a+1); }
#define LG32(X) for(;i+4<=m;i+=4){ v128_t y=wasm_u32x4_make(tab[X(i)],tab[X(i+1)],tab[X(i+2)],tab[X(i+3)]); wasm_v128_store(t32+i,y); a=wasm_u32x4_min(a,y); z=wasm_u32x4_max(z,wasm_i32x4_add(y,one)); k=wasm_i32x4_sub(k,wasm_i32x4_eq(y,no)); } for(;i<m;i++){ uint32_t y=tab[X(i)]; t32[i]=y; if(y<mn)mn=y; if(y+1>mx)mx=y+1; nn+=y==0xffffffffu; }
#define LX1(j) c[b0+(j)]
#define LX2(j) ((const uint16_t*)c)[b0+(j)]
#define LX3(j) codeat(c,W,b0+(j))
/* the same kind of table for word columns: code 0 = none, code i = word i - 1 */
__attribute__((export_name("lSame"))) void lSame(uint32_t n,uint32_t*tab){ int64_t a=0; __builtin_memcpy((uint8_t*)tab-8,&a,8); tab[0]=0xffffffffu; for(uint32_t i=0;i<n;i++) tab[i+1]=i; }
__attribute__((export_name("lPackInt32"))) uint32_t lPackInt32(const uint8_t*c,uint32_t W,uint32_t rows,const uint32_t*tab,uint8_t*dst){ uint8_t*d0=dst; int64_t lo; __builtin_memcpy(&lo,(const uint8_t*)tab-8,8); const v128_t no=wasm_i32x4_const_splat(-1),one=wasm_i32x4_const_splat(1);
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024,i=0,mn=0xffffffffu,mx=0,nn=0; v128_t a=no,z=wasm_i32x4_const_splat(0),k=z; if(W==1){ LG32(LX1) } else if(W==2){ LG32(LX2) } else { LG32(LX3) }
    uint32_t q[4]; wasm_v128_store(q,a); for(int j=0;j<4;j++) if(q[j]<mn)mn=q[j]; wasm_v128_store(q,z); for(int j=0;j<4;j++) if(q[j]>mx)mx=q[j]; wasm_v128_store(q,k); nn+=q[0]+q[1]+q[2]+q[3];
    int64_t base=lo+mn; uint32_t rg=mx-1-mn; if(nn==m){ base=0; rg=0; mn=0; } uint32_t w=bw((uint64_t)rg+(nn?1:0)),nv=rg+1; const v128_t M=wasm_i32x4_splat((int)mn),V=wasm_i32x4_splat((int)nv);
    __builtin_memcpy(dst,&base,8); dst[8]=(uint8_t)w; dst[9]=nn?1:0; dst[10]=0; dst[11]=0; *(uint32_t*)(dst+12)=0; dst+=16; if(w){ for(uint32_t j=0;j<m;j+=4) wasm_v128_store(t32+j,wasm_u32x4_min(wasm_i32x4_sub(wasm_v128_load(t32+j),M),V)); dst=packbits32(t32,m,w,dst); } } return (uint32_t)(dst-d0); }
/* a list of numbers as whole numbers x 10^e, e = 0 to 6, where every number comes back exactly; 7 = keep them as they are. Same rounding as Math.round. date: whole numbers or empty only (8 = damaged) */
__attribute__((export_name("lNums"))) uint32_t lNums(const double*D,uint32_t n,uint32_t date,int64_t*out){ if(date){ for(uint32_t i=0;i<n;i++){ double x=D[i]; if(x!=x){ out[i]=0; continue; } if(!(__builtin_fabs(x)<=9007199254740992.0)||__builtin_floor(x)!=x) return 8; out[i]=(int64_t)x; } return 0; }
  double p=1; for(uint32_t e=0;e<7;e++,p*=10){ uint32_t i=0; for(;i<n;i++){ double x=D[i],v=x*p,r=__builtin_floor(v); if(v-r>=0.5) r+=1; if((x==0&&__builtin_signbit(x))||!(__builtin_fabs(r)<=9007199254740992.0)||r/p!=x) break; out[i]=(int64_t)r; } if(i==n) return e; } return 7; }
__attribute__((export_name("lPackNum"))) uint32_t lPackNum(const uint8_t*c,uint32_t W,uint32_t rows,const double*t,double*d){ for(uint32_t i=0;i<rows;i++){ uint32_t x=codeat(c,W,i); d[i]=x?t[x-1]:0.0/0.0; } return 8*rows; }
/* plain text: list block = u32 n, n lengths, bytes; off = start of each entry's bytes. d=0 returns only the size */
__attribute__((export_name("lPackText"))) uint32_t lPackText(const uint8_t*c,uint32_t W,uint32_t rows,const uint8_t*list,const uint32_t*off,uint8_t*d){ const uint32_t*len=(const uint32_t*)list+1; uint32_t k=0; uint32_t*ln=(uint32_t*)d; for(uint32_t i=0;i<rows;i++){ uint32_t x=codeat(c,W,i); if(!x||len[x-1]==0xffffffffu){ if(d) ln[i]=0xffffffffu; continue; } uint32_t L=len[x-1]; if(d){ ln[i]=L; const uint8_t*s=list+off[x-1]; uint8_t*w=d+4*rows+k; if(L<=16) wasm_v128_store(w,wasm_v128_load(s)); else memcpy(w,s,L); } k+=L; } uint32_t e=(4*rows+k+3)&~3u; if(d) for(uint32_t i=4*rows+k;i<e;i++) d[i]=0; return e; }
/* the largest code used (a damaged file must not read past the list) */
__attribute__((export_name("lMax"))) uint32_t lMax(const uint8_t*c,uint32_t W,uint32_t rows){ uint32_t m=0,i=0; if(W<3){ v128_t v=wasm_i32x4_splat(0); uint32_t k=16/W; for(;i+k<=rows;i+=k){ v128_t x=wasm_v128_load(c+i*W); v=W==1?wasm_u8x16_max(v,x):wasm_u16x8_max(v,x); } uint8_t z[16]; wasm_v128_store(z,v); for(uint32_t j=0;j<k;j++){ uint32_t x=codeat(z,W,j); if(x>m)m=x; } } for(;i<rows;i++){ uint32_t x=codeat(c,W,i); if(x>m)m=x; } return m; }
/* ===== trial: recipe columns (leftover l: 0 = as the recipe says, NaN = empty) */
#define RX(n) __attribute__((export_name(#n)))
RX(rcAdd) void rcAdd(double*restrict p,const double*restrict v,double f,uint32_t n){ const v128_t F=wasm_f64x2_splat(f); uint32_t i=0; for(;i+2<=n;i+=2){ v128_t x=wasm_v128_load(v+i); x=wasm_v128_and(wasm_f64x2_mul(x,F),wasm_f64x2_eq(x,x)); wasm_v128_store(p+i,wasm_f64x2_add(wasm_v128_load(p+i),x)); } for(;i<n;i++){ double x=v[i]; x=x==x?x*f:0; p[i]+=x; } }
RX(rcConst) void rcConst(double*p,double c,uint32_t n){ for(uint32_t i=0;i<n;i++) p[i]+=c; }
RX(rcMul) void rcMul(double*restrict p,const double*restrict a,const double*restrict b,double c,uint32_t n,uint32_t dv){ const v128_t C=wasm_f64x2_splat(c); uint32_t i=0; for(;i+2<=n;i+=2){ v128_t x=wasm_f64x2_mul(wasm_v128_load(a+i),C),y=wasm_v128_load(b+i); x=dv?wasm_f64x2_div(x,y):wasm_f64x2_mul(x,y); v128_t z=wasm_f64x2_sub(x,x); wasm_v128_store(p+i,wasm_v128_and(x,wasm_f64x2_eq(z,z))); }
  for(;i<n;i++){ double x=a[i]*c; x=dv?x/b[i]:x*b[i]; p[i]=x-x==0?x:0; } }
RX(rcNul) void rcNul(const double*v,uint32_t n,uint8_t*e){ for(uint32_t i=0;i<n;i++) e[i]|=v[i]!=v[i]; }
/* small whole number held as a double -> int64: add 1.5 x 2^52, take the bits, subtract the bits of 1.5 x 2^52 (exact below 2^51) */
#define RCM 6755399441055744.0
#define RCMB 0x4338000000000000LL
RX(rcGath) void rcGath(const uint8_t*c,uint32_t W,uint32_t n,const double*t,double*o);
static inline v128_t rcnull(v128_t l,const uint8_t*e,uint32_t i){ v128_t m=wasm_f64x2_ne(l,l); if(e){ v128_t k=wasm_i64x2_make(-(int64_t)(e[i]!=0),-(int64_t)(e[i+1]!=0)); m=wasm_v128_or(m,wasm_v128_and(k,wasm_f64x2_eq(l,wasm_f64x2_splat(0)))); } return m; }
/* e = 0: no input of this recipe can be empty, or that does not matter */
RX(rcExact) uint32_t rcExact(const double*p,const double*l,const uint8_t*e,uint32_t n,double*d){ const double nan=__builtin_nan(""); const v128_t M=wasm_f64x2_splat(RCM),B=wasm_i64x2_splat(RCMB),N=wasm_f64x2_splat(nan),T=wasm_f64x2_splat(2251799813685248.0); uint32_t i=0;
  for(;i+2<=n;i+=2){ v128_t x=wasm_v128_load(l+i),nu=rcnull(x,e,i); if(wasm_v128_any_true(wasm_f64x2_ge(wasm_f64x2_abs(x),T))) break; v128_t k=wasm_i64x2_sub(wasm_f64x2_add(x,M),B); wasm_v128_store(d+i,wasm_v128_bitselect(N,wasm_i64x2_add(wasm_v128_load(p+i),k),nu)); }
  for(;i<n;i++){ double x=l[i]; if(x!=x||(x==0&&e&&e[i])){ d[i]=nan; continue; } int64_t b; __builtin_memcpy(&b,&p[i],8); b+=(int64_t)x; __builtin_memcpy(&d[i],&b,8); } return 8*n; }
static double yd[1024];
static uint8_t* rcPackB(const double*P,const double*X,const uint8_t*ee,double q,uint32_t m,uint8_t*w){ const v128_t Q=wasm_f64x2_splat(q),H=wasm_f64x2_splat(.5),M=wasm_f64x2_splat(RCM),B=wasm_i64x2_splat(RCMB),E=wasm_i64x2_splat(INT64_MIN),INF=wasm_f64x2_splat(__builtin_inf()),NA=wasm_f64x2_splat(__builtin_nan(""));
    uint32_t nn=0,i=0; int64_t mn=0x7fffffffffffffffLL,mx=INT64_MIN; 
    v128_t lo=INF,hi=wasm_f64x2_neg(INF),cn=wasm_i64x2_splat(0); uint32_t m2=m&~1u; for(;i<m2;i+=2){ v128_t x=wasm_v128_load(X+i),nu=rcnull(x,ee,i),y=wasm_f64x2_add(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(wasm_v128_load(P+i),Q),H)),x); lo=wasm_f64x2_pmin(lo,wasm_v128_bitselect(INF,y,nu)); hi=wasm_f64x2_pmax(hi,wasm_v128_bitselect(wasm_f64x2_neg(INF),y,nu)); cn=wasm_i64x2_sub(cn,nu); wasm_v128_store(yd+i,wasm_v128_bitselect(NA,y,nu)); }
    double a=wasm_f64x2_extract_lane(lo,0),a1=wasm_f64x2_extract_lane(lo,1),z=wasm_f64x2_extract_lane(hi,0),z1=wasm_f64x2_extract_lane(hi,1); if(a1<a)a=a1; if(z1>z)z=z1; nn=(uint32_t)(wasm_i64x2_extract_lane(cn,0)+wasm_i64x2_extract_lane(cn,1));
    if(nn<m2){ if(a>-2251799813685248.0&&z<2251799813685248.0){ mn=(int64_t)a; mx=(int64_t)z;
        if(m2==m&&z-a<4294967280.0){ uint32_t w0=bw((uint64_t)(mx-mn)+(nn?1:0)); const v128_t A=wasm_f64x2_splat(a),N1=wasm_f64x2_splat(z-a+1); for(i=0;i<m;i+=4){ v128_t x=wasm_v128_load(yd+i),y=wasm_v128_load(yd+i+2); x=wasm_v128_bitselect(wasm_f64x2_sub(x,A),N1,wasm_f64x2_eq(x,x)); y=wasm_v128_bitselect(wasm_f64x2_sub(y,A),N1,wasm_f64x2_eq(y,y)); wasm_v128_store(t32+i,wasm_i64x2_shuffle(wasm_u32x4_trunc_sat_f64x2_zero(x),wasm_u32x4_trunc_sat_f64x2_zero(y),0,2)); }
          __builtin_memcpy(w,&mn,8); w[8]=(uint8_t)w0; w[9]=nn?1:0; w[10]=0; w[11]=0; *(uint32_t*)(w+12)=0; return packbits32(t32,m,w0,w+16); }
        for(i=0;i<m2;i+=2){ v128_t y=wasm_v128_load(yd+i); wasm_v128_store(tmp+i,wasm_v128_bitselect(wasm_i64x2_sub(wasm_f64x2_add(y,M),B),E,wasm_f64x2_eq(y,y))); } } else { i=0; nn=0; } } else for(i=0;i<m2;i++) tmp[i]=INT64_MIN;
    for(;i<m;i++){ double x=X[i]; if(x!=x||(x==0&&ee&&ee[i])){ nn++; tmp[i]=INT64_MIN; continue; } int64_t y=(int64_t)(__builtin_floor(P[i]*q+.5)+x); tmp[i]=y; if(y<mn)mn=y; if(y>mx)mx=y; } return blk_out(mn,mx,nn,m,w); }
RX(rcPack) uint32_t rcPack(const double*p,const double*l,const uint8_t*e,double q,uint32_t n,uint8_t*dst){ uint8_t*w=dst; for(uint32_t b=0;b<n;b+=1024) w=rcPackB(p+b,l+b,e?e+b:0,q,n-b<1024?n-b:1024,w); return (uint32_t)(w-dst); }
/* a sum recipe in one go, 1,024 rows at a time so everything stays in the nearest memory. S[0] = the leftover, S[1..np] = the inputs.
   t = 1: list codes at p, W bytes each, looked up in tab (inputs: already times their factor, empty = 0; leftover: empty = NaN). t = 0: doubles at p, times f. nul: a cell with an empty input is empty when its leftover is 0 */
typedef struct{ uint32_t t,p,W,tab; double f; } RS;
RX(rcSumT) uint32_t rcSumT(const RS*S,uint32_t np,uint32_t n,double c,uint32_t nul,double q,uint8_t*dst){ static double p[1024],l[1024]; static uint8_t e[1024]; uint8_t*w=dst;
  for(uint32_t b=0;b<n;b+=1024){ uint32_t m=n-b<1024?n-b:1024; __builtin_memset(p,0,8*m); if(nul) __builtin_memset(e,0,m);
    for(uint32_t j=1;j<=np;j++){ const RS*s=S+j; if(s->t){ const double*T=(const double*)s->tab; const uint8_t*z=(const uint8_t*)s->p+(uint64_t)b*s->W;
        if(s->W==1){ for(uint32_t i=0;i<m;i++) p[i]+=T[z[i]]; if(nul) for(uint32_t i=0;i<m;i++) e[i]|=!z[i]; }
        else if(s->W==2){ const uint16_t*y=(const uint16_t*)z; for(uint32_t i=0;i<m;i++) p[i]+=T[y[i]]; if(nul) for(uint32_t i=0;i<m;i++) e[i]|=!y[i]; }
        else for(uint32_t i=0;i<m;i++){ uint32_t x=codeat(z,s->W,i); p[i]+=T[x]; if(nul) e[i]|=!x; } }
      else { rcAdd(p,(const double*)s->p+b,s->f,m); if(nul) rcNul((const double*)s->p+b,m,e); } }
    if(c) rcConst(p,c,m); const double*x=l; if(S->t) rcGath((const uint8_t*)S->p+(uint64_t)b*S->W,S->W,m,(const double*)S->tab,l); else x=(const double*)S->p+b;
    w=rcPackB(p,x,nul?e:0,q,m,w); } return (uint32_t)(w-dst); }
/* the packed cells of one column (blocks of 1,024) as doubles, NaN = empty */
RX(rcNum) void rcNum(const uint8_t*o,uint32_t scale,uint32_t n,double*d){ QC c={o,0,1}; QB*b=&qb[0]; const double q=P10[scale],nan=__builtin_nan(""); const v128_t Q=wasm_f64x2_splat(q),N=wasm_f64x2_splat(nan);
  for(uint32_t a=0;a<n;a+=1024,d+=1024){ uint32_t m=n-a<1024?n-a:1024; qhead(&c,b,m); int64_t mn=b->mn; if(b->w<=32&&mn>-4503599627370496LL&&mn<4503599627370496LL){ if(!b->w){ double y=b->hn?nan:(double)mn/q; for(uint32_t i=0;i<m;i++) d[i]=y; continue; }
      qunp(b,m); const uint32_t*v=b->v; v128_t A=wasm_f64x2_splat((double)mn),V=wasm_i32x4_splat((int)b->nv); uint32_t hn=b->hn; for(uint32_t i=0;i<m;i+=4){ v128_t x=wasm_v128_load(v+i),e=wasm_i32x4_eq(x,V),x1=wasm_f64x2_add(wasm_f64x2_convert_low_u32x4(x),A),x2=wasm_f64x2_add(wasm_f64x2_convert_low_u32x4(wasm_i32x4_shuffle(x,x,2,3,0,1)),A); if(scale){ x1=wasm_f64x2_div(x1,Q); x2=wasm_f64x2_div(x2,Q); } if(hn){ x1=wasm_v128_bitselect(N,x1,wasm_i64x2_extend_low_i32x4(e)); x2=wasm_v128_bitselect(N,x2,wasm_i64x2_extend_high_i32x4(e)); } wasm_v128_store(d+i,x1); wasm_v128_store(d+i+2,x2); } continue; }
    qwide(b,m); for(uint32_t i=0;i<m;i++){ uint64_t x=bitsat(b->p,i,b->w); if(b->hn&&x==b->wnv){ d[i]=nan; continue; } d[i]=(double)((int64_t)x+mn)/q; } } }
RX(rcOffs) void rcOffs(const uint32_t*w,uint32_t*o){ uint32_t n=w[0],a=4+4*n; for(uint32_t i=0;i<n;i++){ o[i]=a; if(w[1+i]!=0xffffffffu) a+=w[1+i]; } }
RX(rcText) void rcText(const uint32_t*t,uint32_t n,uint32_t*L,uint32_t*O){ uint32_t a=4*n; for(uint32_t i=0;i<n;i++){ L[i]=t[i]; O[i]=a; if(t[i]!=0xffffffffu) a+=t[i]; } }
/* numbers as the text the page shows (rc.js, shown): the digits, at least dp decimals, zeros in front up to pad. sc = decimals the column is stored with. 0xffffffff = a number this does not cover (more than 15 digits, too small for plain digits, not whole at sc): the caller then takes the slow way */
RX(rcFmtCap) uint32_t rcFmtCap(const double*d,uint32_t n,uint32_t sc,uint32_t dp,uint32_t pad){ double m=0; for(uint32_t i=0;i<n;i++){ double a=__builtin_fabs(d[i]); if(a>m) m=a; } uint32_t k=1; while(m>=10&&k<20){ m/=10; k++; } if(sc>dp) dp=sc; k+=2+dp; return k<pad+1?pad+1:k; }
RX(rcFmt) uint32_t rcFmt(const double*d,uint32_t n,uint32_t sc,uint32_t dp,uint32_t pad,uint32_t*L,uint32_t*O,uint8_t*base,uint32_t at){ static const uint64_t T[16]={1,10,100,1000,10000,100000,1000000,10000000,100000000,1000000000ull,10000000000ull,100000000000ull,1000000000000ull,10000000000000ull,100000000000000ull,1000000000000000ull};
  if(sc>15) return 0xffffffffu; const uint64_t t=T[sc]; const double q=(double)t; uint8_t*w=base+at; uint8_t b[24];
  for(uint32_t i=0;i<n;i++){ double x=d[i]; if(x!=x){ L[i]=0xffffffffu; O[i]=0; continue; } uint64_t bits; __builtin_memcpy(&bits,&x,8); uint32_t neg=bits>>63; double a=__builtin_fabs(x),y=a*q; if(!(y<1e15)) return 0xffffffffu; uint64_t v=(uint64_t)(y+.5); if((double)v/q!=a) return 0xffffffffu; if(v&&v*1000000<t) return 0xffffffffu;
    uint64_t ip=sc?v/t:v,fp=sc?v-ip*t:0; uint32_t k=sc; if(!fp) k=0; else while(fp%10==0){ fp/=10; k--; } uint32_t f=k>dp?k:dp,nd=0; do{ b[nd++]='0'+(uint8_t)(ip%10); ip/=10; }while(ip); uint32_t len=nd+(f?f+1:0); uint8_t*s=w; O[i]=(uint32_t)(w-base); if(neg)*w++='-'; for(uint32_t z=len;z<pad;z++)*w++='0'; while(nd)*w++=b[--nd]; if(f){ *w++='.'; for(uint32_t j=k;j--;){ w[j]='0'+(uint8_t)(fp%10); fp/=10; } w+=k; for(uint32_t j=k;j<f;j++)*w++='0'; } L[i]=(uint32_t)(w-s); }
  return (uint32_t)(w-base); }
RX(rcWords) void rcWords(const double*d,uint32_t n,const uint32_t*w,const uint32_t*o,uint32_t*L,uint32_t*O){ for(uint32_t i=0;i<n;i++){ if(d[i]!=d[i]){ L[i]=0xffffffffu; O[i]=0; } else { uint32_t c=(uint32_t)d[i]; L[i]=w[1+c]; O[i]=o[c]; } } }
RX(rcSumL) uint32_t rcSumL(const uint32_t*L,uint32_t n){ uint32_t s=0; for(uint32_t i=0;i<n;i++) if(L[i]!=0xffffffffu) s+=L[i]; return s; }
typedef struct{ uint32_t t,a,b,c; } RP;
RX(rcCat) uint32_t rcCat(const RP*P,uint32_t np,uint32_t n,const uint32_t*xl,const uint32_t*xo,const uint8_t*xb,uint32_t*out){ uint8_t*w=(uint8_t*)(out+n),*w0=(uint8_t*)out; uint32_t one=np==1&&P[0].t==1; for(uint32_t i=0;i<n;i++){ uint32_t l=xl[i]; const uint8_t*x=xb+xo[i]; if(l==0){ out[i]=0xffffffffu; continue; } if(l!=0xffffffffu&&x[0]=='='){ out[i]=l-1; __builtin_memcpy(w,x+1,l-1); w+=l-1; continue; }
  if(one&&((const uint32_t*)P[0].a)[i]==0xffffffffu){ out[i]=0xffffffffu; continue; }
  uint8_t*s=w; for(uint32_t q=0;q<np;q++){ const uint8_t*f; uint32_t m; if(P[q].t==1){ m=((const uint32_t*)P[q].a)[i]; if(m==0xffffffffu) continue; f=(const uint8_t*)P[q].c+((const uint32_t*)P[q].b)[i]; } else if(!P[q].t){ m=P[q].b; f=(const uint8_t*)P[q].a; } else { if(l==0xffffffffu) continue; m=l-1; f=x+1; } if(m<=16){ __builtin_memcpy(w,f,16); w+=m; } else { __builtin_memcpy(w,f,m); w+=m; } } out[i]=(uint32_t)(w-s); }
  while((w-w0)&3)*w++=0; return (uint32_t)(w-w0); }

/* list codes to doubles: t[0] = NaN (empty), t[1..] the list */
RX(rcGath) void rcGath(const uint8_t*c,uint32_t W,uint32_t n,const double*t,double*o){ if(W==1) for(uint32_t i=0;i<n;i++) o[i]=t[c[i]]; else if(W==2){ const uint16_t*q=(const uint16_t*)c; for(uint32_t i=0;i<n;i++) o[i]=t[q[i]]; } else for(uint32_t i=0;i<n;i++) o[i]=t[codeat(c,W,i)]; }
RX(rcGatT) void rcGatT(const uint8_t*c,uint32_t W,uint32_t n,const uint32_t*w,const uint32_t*o,uint32_t*L,uint32_t*O){ for(uint32_t i=0;i<n;i++){ uint32_t x=codeat(c,W,i); if(!x||w[x]==0xffffffffu){ L[i]=0xffffffffu; O[i]=0; } else { L[i]=w[x]; O[i]=o[x-1]; } } }

/* ---- rows kept in another column's order. In units of 65,536 rows (from the piece's first row) the cells of a column are stored sorted by the key column's stored codes (stable, smallest first).
   codes sit at c + r*W + (r>>10)*gap: gap 0 = side by side, gap 16 = packed blocks of 1,024 with whole-byte widths ---- */
static uint16_t roT[65536];
/* one byte per key code. Three ways, chosen by what the unit holds: runs of one value go 16 rows at a time, a value on at least half the rows goes 8 at a time through a table of places, the rest row by row.
   Four sets of counters: one counter raised many times in a row makes the processor wait for itself */
static uint8_t roB8[256][8]; static uint8_t roB8ok;
#define ROSAME(v) wasm_i8x16_all_true(wasm_i8x16_eq(v,wasm_i8x16_shuffle(v,v,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0)))
#define ROBLK for(uint32_t r0=0;r0<n;r0+=1024,q+=gap)
static inline void roRun(uint16_t*at,uint32_t r){ v128_t b=wasm_i16x8_splat((int16_t)r); wasm_v128_store(at,wasm_i16x8_add(b,wasm_i16x8_const(0,1,2,3,4,5,6,7))); wasm_v128_store(at+8,wasm_i16x8_add(b,wasm_i16x8_const(8,9,10,11,12,13,14,15))); }
static void roOrd1(const uint8_t*p,uint32_t gap,uint32_t n,uint16_t*a){ static uint32_t H[4][256]; uint32_t*h=H[0],runs=0; __builtin_memset(H,0,sizeof H); const uint8_t*q=p;
  ROBLK { uint32_t e=n-r0<1024?n-r0:1024,i=0; for(;i+16<=e;i+=16,q+=16){ v128_t v=wasm_v128_load(q); if(ROSAME(v)){ h[*q]+=16; runs++; continue; } for(int k=0;k<16;k+=4){ H[0][q[k]]++; H[1][q[k+1]]++; H[2][q[k+2]]++; H[3][q[k+3]]++; } } for(;i<e;i++) h[*q++]++; }
  uint32_t s=0,top=0,tv=0; for(int j=0;j<256;j++){ uint32_t x=H[0][j]+H[1][j]+H[2][j]+H[3][j]; if(x>top){ top=x; tv=j; } h[j]=s; s+=x; }
  q=p; uint32_t r=0;
  if(runs*32>=n){ ROBLK { uint32_t e=n-r0<1024?n-r0:1024,i=0; for(;i+16<=e;i+=16,q+=16,r+=16){ v128_t v=wasm_v128_load(q); if(ROSAME(v)){ uint32_t w=h[*q]; roRun(a+w,r); h[*q]=w+16; } else for(uint32_t k=0;k<16;k++) a[h[q[k]]++]=(uint16_t)(r+k); } for(;i<e;i++) a[h[*q++]++]=(uint16_t)r++; } return; }
  if(top*2<n){ ROBLK { uint32_t e=n-r0<1024?n-r0:1024; for(uint32_t i=0;i<e;i++) a[h[*q++]++]=(uint16_t)r++; } return; }
  static uint16_t S[65536+16]; uint32_t k=0; if(!roB8ok){ for(int m=0;m<256;m++){ int j=0; for(int i=0;i<8;i++) if(m>>i&1) roB8[m][j++]=(uint8_t)i; } roB8ok=1; } const v128_t D=wasm_i8x16_splat((int8_t)tv); uint32_t at=h[tv];      /* whole vectors are written, so the common value gets a list of its own first */
  ROBLK { uint32_t e=n-r0<1024?n-r0:1024,i=0; for(;i+16<=e;i+=16,q+=16,r+=16){ uint32_t m=wasm_i8x16_bitmask(wasm_i8x16_eq(wasm_v128_load(q),D)),l=m&255,g=m>>8;
      wasm_v128_store(S+k,wasm_i16x8_add(wasm_i16x8_splat((int16_t)r),wasm_u16x8_load8x8(roB8[l]))); k+=__builtin_popcount(l); wasm_v128_store(S+k,wasm_i16x8_add(wasm_i16x8_splat((int16_t)(r+8)),wasm_u16x8_load8x8(roB8[g]))); k+=__builtin_popcount(g);
      for(uint32_t x=~m&0xffff;x;x&=x-1){ uint32_t j=__builtin_ctz(x); a[h[q[j]]++]=(uint16_t)(r+j); } }
    for(;i<e;i++,q++,r++) if(*q==tv) S[k++]=(uint16_t)r; else a[h[*q]++]=(uint16_t)r; }
  memcpy(a+at,S,2*k); }
/* two bytes per key code: one counter per value, runs 16 rows at a time where there are enough of them */
#define ROSAME2(w,f) wasm_i16x8_all_true(wasm_v128_and(wasm_i16x8_eq(wasm_v128_load(w),f),wasm_i16x8_eq(wasm_v128_load((w)+8),f)))
static void roOrd2(const uint8_t*p,uint32_t gap,uint32_t n,uint16_t*a){ static uint16_t K[65537]; const uint8_t*q=p; v128_t mv=wasm_i32x4_splat(0); uint32_t mx=0,runs=0;
  ROBLK { uint32_t e=n-r0<1024?n-r0:1024,i=0; const uint16_t*w=(const uint16_t*)q; for(;i+8<=e;i+=8) mv=wasm_u16x8_max(mv,wasm_v128_load(w+i)); for(;i<e;i++) if(w[i]>mx) mx=w[i]; q+=2*e; } { uint16_t z[8]; wasm_v128_store(z,mv); for(int i=0;i<8;i++) if(z[i]>mx) mx=z[i]; }
  __builtin_memset(K,0,2*mx+2); q=p; ROBLK { uint32_t e=n-r0<1024?n-r0:1024,i=0; const uint16_t*w=(const uint16_t*)q; for(;i+16<=e;i+=16){ v128_t f=wasm_v128_load16_splat(w+i); if(ROSAME2(w+i,f)){ K[w[i]]+=16; runs++; } else for(uint32_t k=i;k<i+16;k++) K[w[k]]++; } for(;i<e;i++) K[w[i]]++; q+=2*e; }
  uint32_t c=0; for(uint32_t i=0;i<=mx;i++){ uint32_t x=K[i]; K[i]=(uint16_t)c; c+=x; }
  q=p; uint32_t r=0; ROBLK { uint32_t e=n-r0<1024?n-r0:1024,i=0; const uint16_t*w=(const uint16_t*)q; if(runs*64>=n) for(;i+16<=e;i+=16,r+=16){ v128_t f=wasm_v128_load16_splat(w+i); if(ROSAME2(w+i,f)){ uint32_t x=K[w[i]]; roRun(a+x,r); K[w[i]]=(uint16_t)(x+16); } else for(uint32_t k=0;k<16;k++) a[K[w[i+k]]++]=(uint16_t)(r+k); } for(;i<e;i++) a[K[w[i]]++]=(uint16_t)r++; q+=2*e; } }
__attribute__((export_name("roOrd"))) void roOrd(const uint8_t*c,uint32_t W,uint32_t gap,uint32_t rows,uint16_t*ord){ static uint32_t H[256];
  for(uint32_t u0=0;u0<rows;u0+=65536){ uint32_t n=rows-u0<65536?rows-u0:65536; uint16_t*a=ord+u0,*b=roT; const uint8_t*p=c+(uint64_t)u0*W+(uint64_t)(u0>>10)*gap; int any=0;
    if(W==1){ roOrd1(p,gap,n,a); continue; } if(W==2){ roOrd2(p,gap,n,a); continue; }
    for(uint32_t d=0;d<W;d++){ for(int i=0;i<256;i++) H[i]=0; const uint8_t*q=p+d; for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024; for(uint32_t i=0;i<e;i++,q+=W) H[*q]++; q+=gap; }
      int one=0; for(int i=0;i<256;i++) if(H[i]){ one=H[i]==n; break; } if(one) continue; uint32_t s=0; for(int i=0;i<256;i++){ uint32_t x=H[i]; H[i]=s; s+=x; }
      q=p+d; if(!any){ uint32_t r=0; for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024; for(uint32_t i=0;i<e;i++,q+=W) b[H[*q]++]=(uint16_t)r++; q+=gap; } }
      else for(uint32_t i=0;i<n;i++){ uint32_t r=a[i]; b[H[q[(uint64_t)r*W+(uint64_t)(r>>10)*gap]]++]=(uint16_t)r; }
      any=1; uint16_t*t=a; a=b; b=t; }
    if(!any) for(uint32_t i=0;i<n;i++) ord[u0+i]=(uint16_t)i; else if(a!=ord+u0) memcpy(ord+u0,a,2*n); } }
/* stored cells back to row order. planes = all first bytes, then all second bytes; ord 0 = already in row order */
/* one unit at a time: the cells side by side (byte planes put together first), then into row order, then cut into blocks */
static uint64_t roA[65536],roB[65536];
static void roZip(const uint8_t*src,uint32_t W,uint32_t rows,uint32_t n,uint8_t*d){ uint32_t i=0;
  if(W==2){ const uint8_t*a=src,*b=a+rows; for(;i+16<=n;i+=16){ v128_t x=wasm_v128_load(a+i),y=wasm_v128_load(b+i); wasm_v128_store(d+2*i,wasm_i8x16_shuffle(x,y,0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23)); wasm_v128_store(d+2*i+16,wasm_i8x16_shuffle(x,y,8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31)); } }
  else if(W==4){ const uint8_t*a=src,*b=a+rows,*c=b+rows,*e=c+rows; for(;i+16<=n;i+=16){ v128_t x=wasm_v128_load(a+i),y=wasm_v128_load(b+i),z=wasm_v128_load(c+i),w=wasm_v128_load(e+i);
      v128_t p=wasm_i8x16_shuffle(x,y,0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23),q=wasm_i8x16_shuffle(x,y,8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31),r=wasm_i8x16_shuffle(z,w,0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23),t=wasm_i8x16_shuffle(z,w,8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31);
      wasm_v128_store(d+4*i,wasm_i16x8_shuffle(p,r,0,8,1,9,2,10,3,11)); wasm_v128_store(d+4*i+16,wasm_i16x8_shuffle(p,r,4,12,5,13,6,14,7,15)); wasm_v128_store(d+4*i+32,wasm_i16x8_shuffle(q,t,0,8,1,9,2,10,3,11)); wasm_v128_store(d+4*i+48,wasm_i16x8_shuffle(q,t,4,12,5,13,6,14,7,15)); } }
  else if(W==3){ const uint8_t*a=src,*b=a+rows,*c=b+rows; for(;i+16<=n;i+=16){ v128_t x=wasm_v128_load(a+i),y=wasm_v128_load(b+i),z=wasm_v128_load(c+i),p=wasm_i8x16_shuffle(x,y,0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23),q=wasm_i8x16_shuffle(x,y,8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31),r=wasm_i8x16_shuffle(p,q,10,11,12,13,14,15,16,17,18,19,20,21,0,0,0,0);
      wasm_v128_store(d+3*i,wasm_i8x16_shuffle(p,z,0,1,16,2,3,17,4,5,18,6,7,19,8,9,20,10)); wasm_v128_store(d+3*i+16,wasm_i8x16_shuffle(r,z,1,21,2,3,22,4,5,23,6,7,24,8,9,25,10,11)); wasm_v128_store(d+3*i+32,wasm_i8x16_shuffle(q,z,26,6,7,27,8,9,28,10,11,29,12,13,30,14,15,31)); } }
  for(;i<n;i++) for(uint32_t k=0;k<W;k++) d[i*W+k]=src[(uint64_t)k*rows+i]; }
__attribute__((export_name("roUn"))) void roUn(const uint8_t*src,uint32_t W,uint32_t planes,uint32_t rows,const uint16_t*ord,uint32_t gap,uint8_t*dst,uint32_t from,uint32_t to){
  for(uint32_t u0=from;u0<to;u0+=65536){ uint32_t n=rows-u0<65536?rows-u0:65536; const uint16_t*o=ord?ord+u0:0; uint8_t*p=dst+(uint64_t)u0*W+(uint64_t)(u0>>10)*gap; const uint8_t*s=src+(uint64_t)u0*W;
    if(planes&&W>1){ roZip(src+u0,W,rows,n,(uint8_t*)roA); s=(const uint8_t*)roA; }
    if(o){ uint8_t*t=gap?(uint8_t*)roB:p;
      if(W==1) for(uint32_t i=0;i<n;i++) t[o[i]]=s[i];
      else if(W==2) for(uint32_t i=0;i<n;i++) __builtin_memcpy(t+2*(uint32_t)o[i],s+2*i,2);
      else if(W==4) for(uint32_t i=0;i<n;i++) __builtin_memcpy(t+4*(uint32_t)o[i],s+4*i,4);
      else if(W==8) for(uint32_t i=0;i<n;i++) __builtin_memcpy(t+8*(uint32_t)o[i],s+8*i,8);
      else for(uint32_t i=0;i<n;i++){ uint8_t*q=t+(uint32_t)o[i]*W; const uint8_t*z=s+i*W; for(uint32_t d=0;d<W;d++) q[d]=z[d]; }
      s=t; }
    if(s!=p){ if(!gap) __builtin_memcpy(p,s,n*W); else for(uint32_t r=0;r<n;r+=1024){ uint32_t m=n-r<1024?n-r:1024; __builtin_memcpy(p,s,m*W); s+=m*W; p+=m*W+gap; } } } }
/* roOrd and roUn in one go, for a key that orders one column only: row by row, the next stored cell of that row's key value. No list of places is written */
#define ROGO(CELL) for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024; for(uint32_t i=0;i<e;i++){ uint32_t j=h[KEY(i)]++; CELL; } q+=e*kw+kgap; t+=e*W+gap; }
#define ROALL { if(W==1) ROGO(t[i]=s[j]) else if(W==2) ROGO(__builtin_memcpy(t+2*i,s+2*j,2)) else if(W==4) ROGO(__builtin_memcpy(t+4*i,s+4*j,4)) else if(W==8) ROGO(__builtin_memcpy(t+8*i,s+8*j,8)) else ROGO(for(uint32_t d=0;d<W;d++) t[i*W+d]=s[j*W+d]) }
__attribute__((export_name("roOne"))) void roOne(const uint8_t*key,uint32_t kw,uint32_t kgap,const uint8_t*src,uint32_t W,uint32_t planes,uint32_t rows,uint32_t gap,uint8_t*dst,uint32_t from,uint32_t to){ static uint32_t H[4][256],h2[65536];
  for(uint32_t u0=from;u0<to;u0+=65536){ uint32_t n=rows-u0<65536?rows-u0:65536,c=0; const uint8_t*q=key+(uint64_t)u0*kw+(uint64_t)(u0>>10)*kgap,*s=src+(uint64_t)u0*W; uint8_t*t=dst+(uint64_t)u0*W+(uint64_t)(u0>>10)*gap;
    if(planes&&W>1){ roZip(src+u0,W,rows,n,(uint8_t*)roA); s=(const uint8_t*)roA; }
    if(kw==1){ uint32_t*h=H[0]; __builtin_memset(H,0,sizeof H); const uint8_t*p=q; for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024,i=0; for(;i+4<=e;i+=4){ H[0][p[i]]++; H[1][p[i+1]]++; H[2][p[i+2]]++; H[3][p[i+3]]++; } for(;i<e;i++) h[p[i]]++; p+=e+kgap; }
      for(int j=0;j<256;j++){ uint32_t x=H[0][j]+H[1][j]+H[2][j]+H[3][j]; h[j]=c; c+=x; }
#define KEY(i) q[i]
      ROALL
#undef KEY
    } else { uint32_t*h=h2,mx=0; const uint8_t*p=q; for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024; for(uint32_t i=0;i<e;i++){ uint32_t x=((const uint16_t*)p)[i]; if(x>mx)mx=x; } p+=2*e+kgap; } __builtin_memset(h,0,4*(mx+1)); p=q; for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024; for(uint32_t i=0;i<e;i++) h[((const uint16_t*)p)[i]]++; p+=2*e+kgap; }
      for(uint32_t j=0;j<=mx;j++){ uint32_t x=h[j]; h[j]=c; c+=x; }
#define KEY(i) ((const uint16_t*)q)[i]
      ROALL
#undef KEY
    } } }
/* the stored places of a few rows, without putting anything back: in its unit a row's cell comes after every smaller key and after the same key on earlier rows */
static uint32_t roLow(const uint8_t*q,uint32_t W,uint32_t n,uint64_t lim){ uint32_t c=0,i=0;      /* keys below lim among n */
  if(W==1){ if(lim>255) return n; const v128_t L=wasm_i8x16_splat((int8_t)lim); for(;i+16<=n;i+=16) c+=__builtin_popcount(wasm_i8x16_bitmask(wasm_u8x16_lt(wasm_v128_load(q+i),L))); for(;i<n;i++) c+=q[i]<lim; return c; }
  if(W==2){ if(lim>65535) return n; const v128_t L=wasm_i16x8_splat((int16_t)lim); for(;i+8<=n;i+=8) c+=__builtin_popcount(wasm_i16x8_bitmask(wasm_u16x8_lt(wasm_v128_load(q+2*i),L))); for(;i<n;i++){ uint16_t x; __builtin_memcpy(&x,q+2*i,2); c+=x<lim; } return c; }
  for(;i<n;i++){ uint32_t x=0; __builtin_memcpy(&x,q+W*i,W); c+=x<lim; } return c; }
__attribute__((export_name("roPick"))) void roPick(const uint8_t*key,uint32_t W,uint32_t gap,uint32_t rows,const uint32_t*R,uint32_t k,uint32_t*J){
  for(uint32_t i=0;i<k;i++){ uint32_t r=R[i],u0=r&~65535u,n=rows-u0<65536?rows-u0:65536,in=r-u0,c=0,v=0; const uint8_t*q=key+(uint64_t)u0*W+(uint64_t)(u0>>10)*gap; __builtin_memcpy(&v,q+(uint64_t)in*W+(uint64_t)(in>>10)*gap,W);
    for(uint32_t r0=0;r0<n;r0+=1024){ uint32_t e=n-r0<1024?n-r0:1024,b=in<=r0?0:in-r0<e?in-r0:e; c+=roLow(q,W,b,(uint64_t)v+1)+roLow(q+b*W,W,e-b,v); q+=e*W+gap; } J[i]=u0+c; } }
/* text cells: do the lengths fit the bytes? */
__attribute__((export_name("roFits"))) uint32_t roFits(const uint32_t*L,uint32_t rows,uint32_t len){ uint64_t s=4ull*rows; if(s>len) return 0; for(uint32_t i=0;i<rows;i++) if(L[i]!=0xffffffffu) s+=L[i]; return s<=len; }
/* the block heads around such cells: smallest value, bits, "has empty cells" (all ones), then the cells; returns the size */
__attribute__((export_name("roHead"))) uint32_t roHead(uint8_t*d,uint32_t W,uint32_t rows,int64_t lo,uint32_t hn){ uint8_t*p=d; for(uint32_t r=0;r<rows;r+=1024){ uint32_t m=rows-r<1024?rows-r:1024,any=0; const uint8_t*q=p+16;
    if(hn){ if(W==1){ for(uint32_t i=0;i<m;i++) any|=q[i]==255; } else for(uint32_t i=0;i<m&&!any;i++){ uint32_t k=0; while(k<W&&q[i*W+k]==255) k++; any=k==W; } }
    __builtin_memcpy(p,&lo,8); p[8]=(uint8_t)(8*W); p[9]=(uint8_t)any; for(int k=10;k<16;k++) p[k]=0; p+=16+m*W; while((p-d)&3) *p++=0; } return (uint32_t)(p-d); }
/* text: lengths, then bytes, both in stored order. L, O = room for 4*rows each. Returns the size, 0xffffffff when the lengths do not fit the bytes */
__attribute__((export_name("roText"))) uint32_t roText(const uint8_t*src,uint32_t len,uint32_t rows,const uint16_t*ord,uint32_t*O,uint8_t*dst){ uint32_t*L=(uint32_t*)dst; uint64_t at=4ull*rows; if(at>len) return 0xffffffffu; const uint32_t*sl=(const uint32_t*)src;
  for(uint32_t u0=0;u0<rows;u0+=65536){ uint32_t n=rows-u0<65536?rows-u0:65536; for(uint32_t i=0;i<n;i++){ uint32_t r=u0+ord[u0+i],l=sl[u0+i]; L[r]=l; O[r]=(uint32_t)at; if(l!=0xffffffffu){ at+=l; if(at>len) return 0xffffffffu; } } }
  uint8_t*p=dst+4*rows; for(uint32_t r=0;r<rows;r++){ uint32_t l=L[r]; if(l!=0xffffffffu){ const uint8_t*s=src+O[r]; for(uint32_t k=0;k<l;k++) p[k]=s[k]; p+=l; } } while((p-dst)&3) *p++=0; return (uint32_t)(p-dst); }

/* ---- first page of a sort in one pass: each helper keeps its best K rows. s = the value turned so that small comes first (number mode: the order of the double). Ties keep row order. ---- */
typedef struct { int64_t s; uint32_t r,z; } QT; static uint32_t tn,tk;
static inline int tworse(int64_t a,uint32_t x,int64_t b,uint32_t y){ return a>b||(a==b&&x>y); }
static void tdown(QT*H,int64_t s,uint32_t r){ uint32_t i=0; for(;;){ uint32_t c=2*i+1; if(c>=tn) break; if(c+1<tn&&tworse(H[c+1].s,H[c+1].r,H[c].s,H[c].r)) c++; if(!tworse(H[c].s,H[c].r,s,r)) break; H[i]=H[c]; i=c; } H[i].s=s; H[i].r=r; }
static inline void tput(QT*H,int64_t s,uint32_t r){ if(tn<tk){ uint32_t i=tn++; while(i&&tworse(s,r,H[(i-1)/2].s,H[(i-1)/2].r)){ H[i]=H[(i-1)/2]; i=(i-1)/2; } H[i].s=s; H[i].r=r; } else if(tworse(H[0].s,H[0].r,s,r)) tdown(H,s,r); }
__attribute__((export_name("qTopInit"))) void qTopInit(uint32_t k){ tk=k; tn=0; }
__attribute__((export_name("qTopN"))) uint32_t qTopN(void){ return tn; }
static inline int64_t dord(double y){ int64_t i; if(y==0) y=0; __builtin_memcpy(&i,&y,8); return i<0?i^0x7fffffffffffffffLL:i; }
/* returns how many rows pass the filters (all rows when there are none) */
__attribute__((export_name("qTop"))) uint32_t qTop(QC*C,uint32_t nc,const QF*F,uint32_t nf,uint32_t rows,uint32_t vc,uint32_t desc,uint32_t rowBase,QT*H){ uint32_t n=0;
  for(uint32_t b0=0;b0<rows;b0+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; for(uint32_t c=0;c<nc;c++) qhead(&C[c],&qb[c],m); QB*V=&qb[vc]; int64_t f=C[vc].f; uint32_t rb=rowBase+b0;
    /* a block that cannot hold anything better than the worst row kept is not opened */
    int dead=0; if(tn==tk&&V->tx!=99){ if(!V->tx&&V->w<63){ int64_t e=desc?-(qtop(V)*f):V->mn*f; dead=tworse(e,rb,H[0].s,H[0].r); } }
    if(dead&&!nf&&!qmask){ n+=m; qskip++; continue; }
    uint32_t k=qpassm(F,nf,m,b0); if(qerr) return 0; if(!k) continue; n+=k; if(dead) continue; qopen++;
    if(V->tx){ if(V->tx!=99) qwide(V,m); for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; double y=qnum(V,i); if(y!=y) continue; int64_t s=dord(y); tput(H,desc?-1-s:s,rb+i); } continue; }
    if(V->w>32){ qwide(V,m); for(uint32_t j=0;j<k;j++){ uint32_t i=qall?j:qsel[j]; uint64_t x=bitsat(V->p,i,V->w); if(V->hn&&x==V->wnv) continue; int64_t y=(V->mn+(int64_t)x)*f; tput(H,desc?-y:y,rb+i); } continue; }
    qunp(V,m); const uint32_t*v=V->v; uint32_t nv=V->nv,hn=V->hn; int64_t mn=V->mn;
    if(!qall){ for(uint32_t j=0;j<k;j++){ uint32_t i=qsel[j],x=v[i]; if(hn&&x==nv) continue; int64_t y=(mn+x)*f; tput(H,desc?-y:y,rb+i); } continue; }
    for(uint32_t i=0;i<m;){ if(tn<tk){ uint32_t x=v[i]; if(!(hn&&x==nv)){ int64_t y=(mn+x)*f; tput(H,desc?-y:y,rb+i); } i++; continue; }
      /* limit in this block's own numbers: rows at or past it are passed over 4 at a time. Later rows never replace an equal value kept earlier */
      int64_t w=desc?-H[0].s:H[0].s; int64_t q=fdiv(w,f)-mn; int ex=(w==(q+mn)*f); uint32_t e=i+64<m?i+64:m;
      if(desc){ /* keep x > w, or equal in an earlier row */ int64_t lim=q; int eq=ex&&rb+i<H[0].r; if(eq) lim--; if(lim<0){ for(;i<e;i++){ uint32_t x=v[i]; if(hn&&x==nv) continue; tput(H,-((mn+x)*f),rb+i); } continue; } if(lim>=0xffffffffLL) break;
        v128_t L=wasm_i32x4_splat((int)(uint32_t)lim),N=wasm_i32x4_splat((int)nv); for(;i<e;i+=4){ v128_t x=wasm_v128_load(v+i),g=wasm_u32x4_gt(x,L); if(hn) g=wasm_v128_andnot(g,wasm_i32x4_eq(x,N)); uint32_t t=wasm_i32x4_bitmask(g); while(t){ uint32_t z=i+(uint32_t)__builtin_ctz(t); t&=t-1; if(z<m) tput(H,-((mn+v[z])*f),rb+z); } } if(i>m) i=m; }
      else { int64_t lim=q+(ex?0:1); if(ex&&rb+i<H[0].r) lim++; if(lim<=0) break; if(lim>0xffffffffLL){ for(;i<e;i++){ uint32_t x=v[i]; if(hn&&x==nv) continue; tput(H,(mn+x)*f,rb+i); } continue; }
        v128_t L=wasm_i32x4_splat((int)(uint32_t)lim),N=wasm_i32x4_splat((int)nv); for(;i<e;i+=4){ v128_t x=wasm_v128_load(v+i),g=wasm_u32x4_lt(x,L); if(hn) g=wasm_v128_andnot(g,wasm_i32x4_eq(x,N)); uint32_t t=wasm_i32x4_bitmask(g); while(t){ uint32_t z=i+(uint32_t)__builtin_ctz(t); t&=t-1; if(z<m) tput(H,(mn+v[z])*f,rb+z); } } if(i>m) i=m; } } }
  return n; }

/* ---- the cells of some rows, all columns, in one call. P[c] = column data, KS[c] = kind | scale<<8 (| 65536 = the column holds just these n rows, one after another), off[c*n+i] = where row i's block starts (text: where its bytes start behind the lengths).
   Numbers go to out[c*n+i] (NaN = empty). Text: out holds its length in bytes (-1 = empty), the bytes go one after the other to tx. Returns the room the text needs; when that is over cap, nothing past cap is written. flag: 1 = a letter beyond plain ones, 2 = a cell that starts inside a letter ---- */
static uint32_t cflag; __attribute__((export_name("qCellsFlag"))) uint32_t qCellsFlag(void){ return cflag; }
__attribute__((export_name("qCells"))) uint32_t qCells(const uint32_t*P,const uint32_t*KS,const uint32_t*off,uint32_t nc,uint32_t rows,const uint32_t*ids,uint32_t n,double*out,uint8_t*tx,uint32_t cap){ uint32_t at=0; cflag=0;
  for(uint32_t c=0;c<nc;c++,off+=n,out+=n){ const uint8_t*o=(const uint8_t*)P[c]; uint32_t kind=KS[c]&255,sc=KS[c]>>8&255,own=KS[c]>>16,R=own?n:rows; const uint8_t*lo=0; uint64_t nv=0; int have=0;
    for(uint32_t i=0;i<n;i++){ uint32_t r=own?i:ids[i],b0=r&~1023u,m=R-b0<1024?R-b0:1024,q=r&1023;
      if(kind==2){ out[i]=((const double*)o)[r]; continue; }
      if(kind==3){ const uint32_t*L=(const uint32_t*)o+b0; uint32_t l=L[q]; if(l==0xffffffffu){ out[i]=-1; continue; } const uint8_t*s=o+4*R+off[i]+txsum(L,q); out[i]=l; if(at+l<=cap){ uint32_t any=0; for(uint32_t k=0;k<l;k++){ tx[at+k]=s[k]; any|=s[k]; } if(any&128){ cflag|=1; if((s[0]&0xc0)==0x80) cflag|=2; } } at+=l; continue; }
      const uint8_t*b=o+off[i]; uint32_t w=b[8]; uint64_t x=bitsat(b+16,q,w); if(b[9]){ if(b!=lo){ lo=b; have=0; } if(!have){ have=1; nv=0; if(w&&w<=25){ static uint32_t t[1024+8]; unp25(b+16,w,m,t); uint32_t g=0; for(uint32_t k=0;k<m;k++) g=t[k]>g?t[k]:g; nv=g; } else for(uint32_t k=0;k<m;k++){ uint64_t y=bitsat(b+16,k,w); if(y>nv) nv=y; } } if(x==nv){ out[i]=0.0/0.0; continue; } }
      double v=(double)(*(const int64_t*)b+(int64_t)x); out[i]=sc?v/P10[sc]:v; } }
  return at; }

/* ---- a whole column as plain numbers (NaN = empty) or, for word columns, as word numbers ---- */
__attribute__((export_name("qColF64"))) void qColF64(const uint8_t*o,uint32_t kind,uint32_t scale,uint32_t rows,double*d){ if(kind==2){ memcpy(d,o,8ul*rows); return; } double p=P10[scale]; QC C={o,0,1}; QB*b=&qb[0];
  for(uint32_t b0=0;b0<rows;b0+=1024,d+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; qhead(&C,b,m); if(b->w>32){ qwide(b,m); for(uint32_t i=0;i<m;i++){ uint64_t x=bitsat(b->p,i,b->w); d[i]=b->hn&&x==b->wnv?0.0/0.0:(double)(b->mn+(int64_t)x)/p; } continue; }
    if(!b->w){ double y=b->hn?0.0/0.0:(double)b->mn/p; for(uint32_t i=0;i<m;i++) d[i]=y; continue; }
    b->tx=0; qunp(b,m); const uint32_t*v=b->v; uint32_t nv=b->nv,hn=b->hn; int64_t mn=b->mn; int64_t top=qtop(b);
    if(mn>-9007199254740992LL&&top<9007199254740992LL){ v128_t M=wasm_f64x2_splat((double)mn),S=wasm_f64x2_splat(p),N=wasm_i32x4_splat((int)nv),Q=wasm_f64x2_splat(0.0/0.0); int dv=scale!=0; uint32_t i=0; for(;i+2<=m;i+=2){ v128_t x=wasm_v128_load64_zero(v+i),y=wasm_f64x2_add(wasm_f64x2_convert_low_u32x4(x),M); if(dv) y=wasm_f64x2_div(y,S); if(hn) y=wasm_v128_bitselect(Q,y,wasm_i64x2_extend_low_i32x4(wasm_i32x4_eq(x,N))); wasm_v128_store(d+i,y); } for(;i<m;i++) d[i]=hn&&v[i]==nv?0.0/0.0:((double)v[i]+(double)mn)/p; }
    else for(uint32_t i=0;i<m;i++) d[i]=hn&&v[i]==nv?0.0/0.0:(double)(mn+(int64_t)v[i])/p; } }
__attribute__((export_name("qColU32"))) uint32_t qColU32(const uint8_t*o,uint32_t rows,uint32_t*d){ QC C={o,0,1}; QB*b=&qb[0]; for(uint32_t b0=0;b0<rows;b0+=1024,d+=1024){ uint32_t m=rows-b0<1024?rows-b0:1024; qhead(&C,b,m); if(b->w>32) return 1; b->tx=0; qunp(b,m); const uint32_t*v=b->v; uint32_t nv=b->nv,hn=b->hn,mn=(uint32_t)b->mn; if(hn) for(uint32_t i=0;i<m;i++) d[i]=v[i]==nv?0xffffffffu:v[i]+mn; else for(uint32_t i=0;i<m;i++) d[i]=v[i]+mn; } return 0; }
/* text lengths in letters as JavaScript counts them (for one text cut into cells). Returns 1 when a cell starts inside a letter */
__attribute__((export_name("qLen16"))) uint32_t qLen16(const uint32_t*L,uint32_t rows,const uint8_t*p,uint32_t*d){ uint32_t bad=0; for(uint32_t i=0;i<rows;i++){ uint32_t l=L[i]; if(l==0xffffffffu){ d[i]=l; continue; } uint32_t n=0,k=0; if(l&&(p[0]&0xc0)==0x80) bad=1; for(;k+16<=l;k+=16){ v128_t x=wasm_v128_load(p+k); if(!wasm_v128_any_true(wasm_v128_and(x,wasm_i8x16_splat(-128)))) n+=16; else n+=16-(uint32_t)__builtin_popcount(wasm_i8x16_bitmask(wasm_i8x16_lt(x,wasm_i8x16_splat(-64))))+(uint32_t)__builtin_popcount(wasm_i8x16_bitmask(wasm_u8x16_ge(x,wasm_i8x16_splat((char)0xf0)))); } for(;k<l;k++) n+=((p[k]&0xc0)!=0x80)+(p[k]>=0xf0); d[i]=n; p+=l; } return bad; }
