#ifndef LEH_KERNEL_C
#define LEH_KERNEL_C
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#define LEH_DMAX 4
#define LEH_TMAX 12
#define LEH_BOX_CAP 2000000LL
__extension__ typedef __int128 leh_i128;
__extension__ typedef unsigned __int128 leh_u128;
typedef struct { uint64_t w[4]; } leh_u256;
static leh_u256 leh_neg256(leh_u256 a) {
 leh_u128 c=1;
 for(int i=0;i<4;i++){leh_u128 s=(leh_u128)(~a.w[i])+c;a.w[i]=(uint64_t)s;c=s>>64;}
 return a;
}
static leh_u256 leh_add256(leh_u256 a,leh_u256 b) {
 leh_u128 c=0;
 for(int i=0;i<4;i++){leh_u128 s=(leh_u128)a.w[i]+b.w[i]+c;a.w[i]=(uint64_t)s;c=s>>64;}
 return a;
}
static leh_u256 leh_mul256(leh_i128 a,leh_i128 b) {
 leh_u256 r={{0,0,0,0}}; int ng=(a<0)^(b<0);
 leh_u128 ua=(a<0)?(leh_u128)(-(a+1))+1U:(leh_u128)a, ub=(b<0)?(leh_u128)(-(b+1))+1U:(leh_u128)b;
 uint64_t x[2]={(uint64_t)ua,(uint64_t)(ua>>64)}, y[2]={(uint64_t)ub,(uint64_t)(ub>>64)};
 for(int i=0;i<2;i++){
  leh_u128 c=0;
  for(int j=0;j<2;j++){leh_u128 p=(leh_u128)x[i]*y[j]+r.w[i+j]+c;r.w[i+j]=(uint64_t)p;c=p>>64;}
  r.w[i+2]+=(uint64_t)c;
 }
 return ng?leh_neg256(r):r;
}
static int leh_gt256(leh_u256 a,leh_u256 b) {
 int sa=(int)(a.w[3]>>63), sb=(int)(b.w[3]>>63);
 if(sa!=sb) return sa<sb;
 for(int i=3;i>=0;i--) if(a.w[i]!=b.w[i]) return a.w[i]>b.w[i];
 return 0;
}
static int leh_div256(leh_u256 n,leh_i128 d,leh_i128 *qo) {
 if(!d) return -1;
 int nn=(int)(n.w[3]>>63), dn=(d<0);
 if(nn) n=leh_neg256(n);
 leh_u128 ud=dn?(leh_u128)(-(d+1))+1U:(leh_u128)d, rem=0, q=0;
 for(int b=255;b>=0;b--){
  int hi=(int)(rem>>127);
  rem=(rem<<1)|((n.w[b>>6]>>(b&63))&1ULL);
  if(hi||rem>=ud){rem-=ud;if(b>=127)return -1;q|=((leh_u128)1<<b);}
 }
 if(rem) return -1;
 *qo=(nn^dn)?-(leh_i128)q:(leh_i128)q;
 return 0;
}
static int leh_gram(int n,const int64_t *B,leh_i128 *dg,leh_i128 lm[4][4]) {
 leh_i128 M[4][4], pv=1;
 for(int i=0;i<n;i++) for(int j=0;j<n;j++){
  leh_i128 s=0; for(int c=0;c<n;c++) s+=(leh_i128)B[i*n+c]*B[j*n+c];
  M[i][j]=s; lm[i][j]=0;
 }
 for(int k=0;k<n;k++){
  if(M[k][k]<=0) return -1;
  dg[k]=M[k][k];
  for(int i=k+1;i<n;i++){
   lm[i][k]=M[i][k];
   for(int j=k+1;j<n;j++)
    if(leh_div256(leh_add256(leh_mul256(M[i][j],M[k][k]),leh_mul256(-M[i][k],M[k][j])),pv,&M[i][j])) return -1;
  }
  pv=M[k][k];
 }
 return 0;
}
static leh_i128 leh_det128(int n,const leh_i128 *A) {
 leh_i128 M[25], pv=1, sg=1;
 memcpy(M,A,sizeof(leh_i128)*(size_t)(n*n));
 for(int k=0;k<n-1;k++){
  if(!M[k*n+k]){
   int p=k+1; while(p<n&&!M[p*n+k]) p++;
   if(p==n) return 0;
   for(int j=0;j<n;j++){leh_i128 t=M[k*n+j];M[k*n+j]=M[p*n+j];M[p*n+j]=t;}
   sg=-sg;
  }
  for(int i=k+1;i<n;i++) for(int j=k+1;j<n;j++) M[i*n+j]=(M[i*n+j]*M[k*n+k]-M[i*n+k]*M[k*n+j])/pv;
  pv=M[k*n+k];
 }
 return sg*M[n*n-1];
}
static leh_i128 leh_adj128(int n,const leh_i128 *A,leh_i128 *adj) {
 leh_i128 S[16];
 for(int i=0;i<n;i++) for(int j=0;j<n;j++){
  int q=0;
  for(int r=0;r<n;r++) for(int c=0;c<n;c++) if(r!=i&&c!=j) S[q++]=A[r*n+c];
  adj[j*n+i]=(((i+j)&1)?-1:1)*(n>1?leh_det128(n-1,S):(leh_i128)1);
 }
 return leh_det128(n,A);
}
static int leh_lll(int d,const int64_t *Bi,int64_t *Bo,int64_t *Uo) {
 memcpy(Bo,Bi,sizeof(int64_t)*(size_t)(d*d));
 for(int i=0;i<d*d;i++) Uo[i]=(i%(d+1)==0)?1:0;
 leh_i128 dg[4], lm[4][4], U1[16];
 if(leh_gram(d,Bo,dg,lm)) return -1;
 for(int k=1,sw=0;k<d;){
  for(int j=k-1;j>=0;j--){
   leh_i128 mg=(lm[k][j]<0)?-lm[k][j]:lm[k][j];
   if(2*mg>dg[j]){
    leh_i128 qi=(2*mg+dg[j])/(2*dg[j]);
    int64_t q=(int64_t)((lm[k][j]<0)?-qi:qi);
    if(q){
     for(int c=0;c<d;c++){Bo[k*d+c]-=q*Bo[j*d+c];Uo[k*d+c]-=q*Uo[j*d+c];}
     if(leh_gram(d,Bo,dg,lm)) return -1;
    }
   }
  }
  leh_i128 dm2=(k==1)?1:dg[k-2];
  if(leh_gt256(leh_mul256(3*dg[k-1],dg[k-1]),
               leh_add256(leh_mul256(4*dg[k],dm2),leh_mul256(4*lm[k][k-1],lm[k][k-1])))){
   for(int c=0;c<d;c++){
    int64_t t=Bo[(k-1)*d+c];Bo[(k-1)*d+c]=Bo[k*d+c];Bo[k*d+c]=t;
    t=Uo[(k-1)*d+c];Uo[(k-1)*d+c]=Uo[k*d+c];Uo[k*d+c]=t;
   }
   if(leh_gram(d,Bo,dg,lm)||++sw>4096) return -1;
   k=(k>1)?(k-1):1;
  } else k++;
 }
 for(int i=0;i<d*d;i++) U1[i]=Uo[i];
 leh_i128 du=leh_det128(d,U1);
 return (du==1||du==-1)?0:-2;
}
static void leh_mm(int d,int c,const int64_t *V,int64_t *mn,int64_t *mx) {
 *mn=*mx=V[c];
 for(int i=1;i<=d;i++){if(V[i*d+c]<*mn)*mn=V[i*d+c];if(V[i*d+c]>*mx)*mx=V[i*d+c];}
}
static double leh_bbox(int d,const int64_t *V) {
 double v=1.0; int64_t mn, mx;
 for(int c=0;c<d;c++){leh_mm(d,c,V,&mn,&mx);v*=(double)(mx-mn+1);}
 return v;
}
int leh_apply_ambient(int d,const int64_t *Vi,const int64_t *M,const int64_t *sh,int64_t *Vo) {
 if(d<1||d>LEH_DMAX||!Vi||!M||!Vo) return -1;
 int64_t T[20]; leh_i128 M1[16];
 for(int i=0;i<=d;i++) for(int c=0;c<d;c++){
  leh_i128 s=sh?sh[c]:0;
  for(int r=0;r<d;r++) s+=(leh_i128)Vi[i*d+r]*M[r*d+c];
  T[i*d+c]=(int64_t)s;
 }
 memcpy(Vo,T,sizeof(int64_t)*(size_t)((d+1)*d));
 for(int i=0;i<d*d;i++) M1[i]=M[i];
 leh_i128 dm=leh_det128(d,M1);
 return (dm==1||dm==-1)?0:-3;
}
int leh_deskew(int d,const int64_t *Vi,int64_t *Vr,int64_t *Wo,double *rat) {
 if(d<1||d>LEH_DMAX||!Vi||!Vr||!Wo) return -1;
 int64_t ET[16], Br[16], U[16]; leh_i128 E1[16];
 for(int i=0;i<d;i++) for(int c=0;c<d;c++){int64_t e=Vi[(i+1)*d+c]-Vi[c];ET[c*d+i]=e;E1[i*d+c]=e;}
 if(!leh_det128(d,E1)||leh_lll(d,ET,Br,U)) return -2;
 double bi=leh_bbox(d,Vi);
 for(int r=0;r<d;r++) for(int c=0;c<d;c++) Wo[r*d+c]=U[c*d+r];
 for(int c=0;c<d;c++) Vr[c]=0;
 for(int i=0;i<d;i++) for(int c=0;c<d;c++) Vr[(i+1)*d+c]=Br[c*d+i];
 double br=leh_bbox(d,Vr);
 if(rat) *rat=(br>0.0)?(bi/br):1.0;
 return 0;
}
static int64_t leh_cnt(int d,const int64_t *V,int t,int in_o) {
 if(!t) return in_o?0:1;
 leh_i128 M[16], adj[16], bx=1;
 for(int r=0;r<d;r++) for(int c=0;c<d;c++) M[r*d+c]=V[(c+1)*d+r]-V[r];
 leh_i128 dt=leh_adj128(d,M,adj), s=(dt>0)?1:-1, ad=dt*s;
 if(!dt) return -1;
 int64_t lo[4], hi[4], x[4], ct=0, mn, mx;
 for(int c=0;c<d;c++){
  leh_mm(d,c,V,&mn,&mx); lo[c]=(int64_t)t*mn; hi[c]=(int64_t)t*mx; x[c]=lo[c];
  if((bx*=(leh_i128)(hi[c]-lo[c]+1))>LEH_BOX_CAP) return -2;
 }
 for(;;){
  leh_i128 sm=0, y[4]; int ok=1;
  for(int c=0;c<d;c++) y[c]=(leh_i128)x[c]-(leh_i128)t*V[c];
  for(int r=0;r<d&&ok;r++){
   leh_i128 l=0; for(int c=0;c<d;c++) l+=adj[r*d+c]*y[c];
   l*=s; ok=in_o?(l>0):(l>=0); sm+=l;
  }
  if(ok&&(in_o?(sm<(leh_i128)t*ad):(sm<=(leh_i128)t*ad))) ct++;
  int c=0; while(c<d&&++x[c]>hi[c]){x[c]=lo[c];c++;}
  if(c==d) break;
 }
 return ct;
}
static int leh_cone(int d,const int64_t *V,int64_t *h) {
 int n=d+1; leh_i128 W[25], adj[25], bx=1;
 for(int r=0;r<n;r++) for(int c=0;c<n;c++) W[r*n+c]=(r<d)?V[c*d+r]:1;
 leh_i128 dt=leh_adj128(n,W,adj), s=(dt>0)?1:-1, ad=dt*s;
 if(!dt) return -1;
 int64_t lo[5], hi[5], y[5];
 for(int r=0;r<n;r++){
  lo[r]=hi[r]=0;
  for(int c=0;c<n;c++){if(W[r*n+c]<0)lo[r]+=(int64_t)W[r*n+c];else hi[r]+=(int64_t)W[r*n+c];}
  y[r]=lo[r];
  if((bx*=(leh_i128)(hi[r]-lo[r]+1))>LEH_BOX_CAP) return -2;
 }
 for(int k=0;k<=d;k++) h[k]=0;
 for(;;){
  int ok=1;
  for(int r=0;r<n&&ok;r++){
   leh_i128 l=0; for(int c=0;c<n;c++) l+=adj[r*n+c]*y[c];
   l*=s; ok=(l>=0&&l<ad);
  }
  if(ok) h[y[d]]++;
  int c=0; while(c<n&&++y[c]>hi[c]){y[c]=lo[c];c++;}
  if(c==n) break;
 }
 return 0;
}
static int64_t leh_bin(int64_t a,int d) {
 leh_i128 nm=1, dn=1;
 for(int j=0;j<d;j++){nm*=(a-j);dn*=(j+1);}
 return (int64_t)(nm/dn);
}
static int64_t leh_ev(int d,const int64_t *h,int64_t t) {
 int64_t s=0; for(int k=0;k<=d;k++) s+=h[k]*leh_bin(t+d-k,d);
 return s;
}
int leh_ehrhart(int d,const int64_t *Vi,int T,int64_t *Vro,int64_t *Wo,
                int64_t *ho,int64_t *No,int64_t *Lo,int64_t *Lio,double *rat) {
 if(d<1||d>LEH_DMAX||T<d+1||T>LEH_TMAX||!Vi||!ho||!No) return -1;
 int64_t Vr[20], W[16], L[13], Li[13], hc[5], sm=0;
 if(leh_deskew(d,Vi,Vr,W,rat)) return -2;
 for(int t=0;t<=T;t++) if((L[t]=leh_cnt(d,Vr,t,0))<0||(Li[t]=leh_cnt(d,Vr,t,1))<0) return -3;
 for(int k=0;k<=d;k++){
  ho[k]=0;
  for(int j=0;j<=k;j++) ho[k]+=((j&1)?-1:1)*leh_bin(d+1,j)*L[k-j];
 }
 for(int t=d+1;t<=T;t++) if(leh_ev(d,ho,t)!=L[t]) return -4;
 if(leh_cone(d,Vr,hc)) return -5;
 leh_i128 Ei[16], Er[16];
 for(int i=0;i<d;i++) for(int c=0;c<d;c++){Ei[i*d+c]=Vi[(i+1)*d+c]-Vi[c];Er[i*d+c]=Vr[(i+1)*d+c]-Vr[c];}
 leh_i128 di=leh_det128(d,Ei), dr=leh_det128(d,Er);
 if(di<0) di=-di;
 if(dr<0) dr=-dr;
 if(di!=dr) return -6;
 for(int k=0;k<=d;k++){if(hc[k]!=ho[k]||ho[k]<0)return -7;sm+=ho[k];}
 if((leh_i128)sm!=di||ho[d]!=Li[1]) return -8;
 for(int t=1;t<=T;t++) if(Li[t]!=((d&1)?-1:1)*leh_ev(d,ho,-t)) return -9;
 for(int k=0;k<=d;k++) No[k]=0;
 for(int k=0;k<=d;k++){
  int64_t pl[5]={1,0,0,0,0};
  for(int j=0;j<d;j++){
   int64_t a=d-k-j;
   for(int i=j+1;i>=0;i--) pl[i]=(i?pl[i-1]:0)+a*pl[i];
  }
  for(int i=0;i<=d;i++) No[i]+=ho[k]*pl[i];
 }
 if(Vro) memcpy(Vro,Vr,sizeof(int64_t)*(size_t)((d+1)*d));
 if(Wo) memcpy(Wo,W,sizeof(int64_t)*(size_t)(d*d));
 if(Lo) memcpy(Lo,L,sizeof(int64_t)*(size_t)(T+1));
 if(Lio) memcpy(Lio,Li,sizeof(int64_t)*(size_t)(T+1));
 return 0;
}
int leh_selfcheck(void) {
 const int64_t rv[12]={0,0,0,1,0,0,0,1,0,1,1,13}, Mb[9]={2,0,0,0,1,0,0,0,1};
 const int64_t S1[9]={1,7,31,0,1,5,0,0,1}, S2[9]={1,0,0,4,1,0,9,3,1}, sh[3]={-17,43,-89};
 const int64_t dg[12]={0,0,0,1,0,0,2,0,0,0,1,0};
 int64_t Va[12], Vs[12], Vr[12], W[9], h[4], N[4]; double rt=0.0;
 if(leh_apply_ambient(3,rv,S1,NULL,Va)||leh_apply_ambient(3,Va,S2,sh,Vs)) return 1;
 if(leh_ehrhart(3,Vs,5,Vr,W,h,N,NULL,NULL,&rt)) return 2;
 if(h[0]!=1||h[1]||h[2]!=12||h[3]||N[1]!=-1||!(rt>1000.0)) return 3;
 return (leh_apply_ambient(3,rv,Mb,NULL,Va)==-3&&leh_ehrhart(3,dg,5,NULL,NULL,h,N,NULL,NULL,NULL)<0)?0:4;
}
static double leh_cx(const double *x,int n,int i) {
 return (n>0&&x&&isfinite(x[i%n]))?x[i%n]:0.0;
}
int leh_port(const double *x,int n,double *y,int m) {
 if(!y||m<1||n<0||(!x&&n>0)) return -1;
 int64_t r=(n==0)?13:(1+(int64_t)llround(9.0*(1.0+tanh(leh_cx(x,n,0)))));
 if(r<1) r=1;
 if(r>19) r=19;
 int64_t a=(n==0)?7:(2+(int64_t)llround(8.0*fabs(tanh(leh_cx(x,n,1)))));
 int64_t b=(n==0)?19:(3+(int64_t)llround(15.0*fabs(tanh(leh_cx(x,n,2)))));
 int64_t c=(n==0)?5:(1+(int64_t)llround(6.0*fabs(tanh(leh_cx(x,n,3)))));
 int64_t V0[12]={0,0,0,1,0,0,0,1,0,1,1,r}, S1[9]={1,a,b,0,1,c,0,0,1}, S2[9]={1,0,0,c,1,0,a,2,1};
 int64_t sh[3]={-11,23,-37}, Va[12], Vs[12], h[4], N[4], L[6], Li[6]; double rt=1.0;
 if(leh_apply_ambient(3,V0,S1,NULL,Va)||leh_apply_ambient(3,Va,S2,sh,Vs)) return -2;
 if(leh_ehrhart(3,Vs,5,NULL,NULL,h,N,L,Li,&rt)) return -2;
 double o[12]={(double)r,(double)h[0],(double)h[1],(double)h[2],(double)h[3],(double)N[0],
               (double)N[1],(double)N[2],(double)N[3],(double)L[2],(double)Li[2],log10(rt>1.0?rt:1.0)};
 int k=(m<12)?m:12;
 for(int i=0;i<k;i++){if(!isfinite(o[i])||fabs(o[i])>1e9)return -2;y[i]=o[i];}
 return k;
}
#endif
