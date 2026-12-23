// Copyright (c) 2026 LFC Foundry. MIT License.
// Kernels for "rows worth a look" (rb/rules.js). No statics, no stack: every pointer is the caller's.
#include <stdint.h>
#define X(n) __attribute__((export_name(n)))
typedef uint8_t u8; typedef uint32_t u32; typedef uint64_t u64;
#define P1 0x9E3779B97F4A7C15ull
#define P2 0xD6E8FEB86659FD93ull
static inline u64 mix(u64 h){ h^=h>>32; h*=P2; h^=h>>29; h*=P1; h^=h>>32; return h; }
static inline u64 hb(const u8*p,u32 n){ u64 h=n*P1; while(n>=8){ h=(h^*(const u64*)p)*P2; h^=h>>31; p+=8; n-=8; } u64 t=0; for(u32 k=0;k<n;k++) t|=(u64)p[k]<<(8*k); h=mix(h^t); return h?h:1; }
// 64-bit fingerprint of n texts (0 = empty). st/en: text i is b[st[i]..en[i])
X("hash") void hash(const u8*b,const u32*st,const u32*en,u32 n,u64*o){ for(u32 i=0;i<n;i++){ u32 a=st[i],e=en[i]; o[i]=e==a?0:hb(b+a,e-a); } }
X("keyI") void keyI(const int32_t*v,const u8*nb,u32 n,u64*o){ for(u32 i=0;i<n;i++) o[i]=nb&&((nb[i>>3]>>(i&7))&1)?0:mix(((u64)(u32)v[i])+(1ull<<40)); }
// numbers held as decimals: only when every one is a whole number (returns 0 otherwise); the same number has the same key as in keyI
X("keyF") u32 keyF(const double*v,u32 n,u64*o){ for(u32 i=0;i<n;i++){ double x=v[i]; if(x!=x){o[i]=0;continue;} if(!(x>=-2147483648.0&&x<=2147483647.0)) return 0; int32_t w=(int32_t)x; if((double)w!=x) return 0; o[i]=mix(((u64)(u32)w)+(1ull<<40)); } return 1; }
// key -> number by first sight; 0 is the empty cell. K: keys seen so far (K[0]=0), first[k]: where new k was first seen (+base). returns the count, or 0 past cap
X("intern") u32 intern(const u64*k,u32 n,u32*tab,u32 mask,u64*K,u32 d,u32 cap,u32*first,u32 base,u32*out){
  for(u32 i=0;i<n;i++){ u64 x=k[i]; if(!x){out[i]=0;continue;} u32 q=(u32)(x>>20)&mask,c; for(;;){ c=tab[q]; if(!c){ if(d>=cap) return 0; tab[q]=c=d; K[d]=x; first[d]=base+i; d++; break; } if(K[c]==x) break; q=(q+1)&mask; } out[i]=c; } return d; }
X("take") void take(const u32*codes,u32 n,const u32*map,u32*out){ for(u32 i=0;i<n;i++) out[i]=map[codes[i]]; }
X("take16") void take16(const uint16_t*codes,u32 n,const u32*map,u32*out){ for(u32 i=0;i<n;i++) out[i]=map[codes[i]]; }
X("count") void count(const u32*c,u32 n,u32*cnt){ for(u32 i=0;i<n;i++) cnt[c[i]]++; }
// two spellings keys of one text. o[0]: its words in any order (in their own order when it holds digits or is a short code: ES-CM is not CM-ES); o[1]: its letters and digits run together. Capitals and punctuation do not count, but signs that carry
// meaning stay (+ # % & $ < > =, a minus right before or after a word on its own, and the breaks between numbers). returns 0 for texts with bytes above 127 (the caller folds accents first)
static inline u32 cls(u8 c){ return c-'0'<10u?2:(u8)((c|32)-'a')<26u?1:c>127?4:(c=='+'||c=='#'||c=='%'||c=='&'||c=='$'||c=='<'||c=='>'||c=='='||c=='*'||c=='@')?3:0; }
X("spell") u32 spell(const u8*b,u32 n,u32 fold,u64*o){ u64 sum=0,w=0,all=P1,ord=P1; u32 last=0,dig=0,nw=0,wl=0,gap=0,lw=0,tl=0;
  for(u32 i=0;i<=n;i++){ u8 c=i<n?b[i]:0; u32 k=i<n?cls(c):0; if(k==4){ if(!fold) return 0; k=1; }
    if(!k&&c=='-'&&i<n){ u32 pv=i&&cls(b[i-1]),nx=i+1<n&&cls(b[i+1]); if((pv&&!nx)||(nx&&!pv&&cls(b[i+1])==2)) k=3; }   // A-  or  -5
    if(!k){ if(wl){ u64 h=mix(w+wl); sum+=h; ord=(ord^h)*P2; ord^=ord>>29; nw++; } w=0; wl=0; if(i<n){ gap=1; } continue; }
    if(k==2) dig=1; if(k==1&&c<128) c|=32; if(gap&&last==2&&k==2) all=(all^0xffff)*P2; gap=0; last=k; w=(w^c)*P2; w^=w>>31; wl++; tl++; if(wl>lw)lw=wl; all=(all^c)*P2; all^=all>>31; }
  u64 h=mix(all); o[1]=nw?(h?h:1):0; h=mix((dig||lw<4||tl<8?ord:sum)+nw); o[0]=nw?(h?h:1):0; return 1; }
// row numbers grouped by code; pos has d+1 slots
X("group") void group(const u32*c,const u32*cnt,u32 d,u32 N,u32*pos,u32*perm){ u32 s=0; for(u32 v=0;v<d;v++){pos[v]=s;s+=cnt[v];} for(u32 i=0;i<N;i++)perm[pos[c[i]]++]=i; for(u32 v=d;v>0;v--)pos[v]=pos[v-1]; pos[0]=0; pos[d]=N; }
// rows that differ from the usual value of their group here, over groups with use[v]; gives up past lim (returns 0xffffffff). Never more than the whole table's count, so parts can be added up
X("bad") u32 bad(const u32*b,const u32*pos,const u32*perm,u32 d,const u8*use,u32 lim,u32*h){ u32 B=0;
  for(u32 v=1;v<d;v++){ u32 p=pos[v],q=pos[v+1]; if(q-p<2||!use[v])continue; u32 mx=0,t=0;
    for(u32 i=p;i<q;i++){ u32 x=b[perm[i]]; if(!x)continue; u32 k=++h[x]; t++; if(k>mx)mx=k; if(B+t-mx>lim){ for(u32 j=p;j<=i;j++)h[b[perm[j]]]=0; return 0xffffffffu; } }
    for(u32 i=p;i<q;i++)h[b[perm[i]]]=0; B+=t-mx; } return B; }
// what each group holds: v, value, rows
X("tri") u32 tri(const u32*b,const u32*pos,const u32*perm,u32 d,const u8*use,u32*h,u32*o){ u32 k=0; for(u32 v=1;v<d;v++){ if(!use[v])continue; u32 p=pos[v],q=pos[v+1]; for(u32 i=p;i<q;i++){ u32 x=b[perm[i]]; if(x)h[x]++; } for(u32 i=p;i<q;i++){ u32 x=b[perm[i]]; if(x&&h[x]){ o[3*k]=v;o[3*k+1]=x;o[3*k+2]=h[x];k++; h[x]=0; } } } return k; }
// the helpers' lists for one pair, joined: lists hold (group, value, rows) in whole-table numbers. at: d+1 slots. f: finds (group, usual, odd, odd rows, group rows, usual rows).
// mo: usual value of each group (0 when it covers under 90%) and its rows. S: rows, G: rows with the usual value, V: groups, M: groups whose usual value is not the table's commonest (top)
X("fold") u32 fold(const u32*t,u32 n,u32 d,u32*at,u32*ord,u32*h,u32 minT,u32 top,u32*st,u32*f,u32 cap,u32*mo){ for(u32 i=0;i<=d;i++)at[i]=0; for(u32 i=0;i<n;i++)at[t[3*i]+1]++; for(u32 v=0;v<d;v++)at[v+1]+=at[v]; for(u32 i=0;i<n;i++)ord[at[t[3*i]]++]=i; for(u32 v=d;v>0;v--)at[v]=at[v-1]; at[0]=0;
  u32 S=0,G=0,V=0,M=0,k=0,R=0; for(u32 v=1;v<d;v++){ u32 p=at[v],q=at[v+1]; if(p==q)continue; u32 T=0,mx=0,m=0; for(u32 i=p;i<q;i++){ const u32*e=t+3*ord[i]; u32 c=(h[e[1]]+=e[2]); T+=e[2]; if(c>mx){mx=c;m=e[1];} }
    if(T>=minT){ mo[2*v]=mx*10>=T*9?m:0;mo[2*v+1]=T; S+=T;G+=mx;V++; if(m!=top){M++;R+=T;} if(mx<T) for(u32 i=p;i<q;i++){ const u32*e=t+3*ord[i]; u32 x=e[1],c=h[x]; if(!c||x==m)continue; h[x]=0; if(c*10<=T&&k<cap){u32*o=f+6*k;o[0]=v;o[1]=m;o[2]=x;o[3]=c;o[4]=T;o[5]=mx;k++;} } }
    for(u32 i=p;i<q;i++)h[t[3*ord[i]+1]]=0; } st[0]=S;st[1]=G;st[2]=V;st[3]=M;st[4]=R; return k; }
// rows where a==v and b==x, for a list of finds: slot[v] = 1 + first find of group v, nxt = next find of the same group
X("rowsOf") u32 rowsOf(const u32*a,const u32*b,u32 n,const u32*slot,const u32*nxt,const u32*x,u32*o,u32 cap){ u32 k=0; for(u32 i=0;i<n;i++){ u32 s=slot[a[i]]; while(s){ if(x[s-1]==b[i]){ if(k<cap){o[2*k]=s-1;o[2*k+1]=i;k++;} break; } s=nxt[s-1]; } } return k; }
