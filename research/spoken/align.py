import json, sys, bisect, collections
from functools import lru_cache
sys.setrecursionlimit(10000)
exec(open('/tmp/ea/scripts/analyze.py').read().split("def align(")[0].replace("RECS=sys.argv[1].split(',')",""))
ref=json.load(open('/tmp/tb/node_modules/@tilawa/core/assets/ref-v3.json'))
order=[(1,a) for a in range(1,8)]+[(2,a) for a in range(1,142)]
AY={(a['s'],a['a']):a for a in ref['ayahs']}
d=json.load(open(sys.argv[1]))
heard=[];cur=[];cc=[]
for p,s,c in d['phonemes']+[['|',10**9,1]]:
    if p=='|':
        if cur: heard.append((''.join(cur), st*40, en*40, min(cc)))
        cur=[];cc=[]
    else:
        if not cur: st=s
        cur.append(p); cc.append(c); en=s+1
words=[];meta=[];gidx={}
for (s,a) in order:
    A=AY[(s,a)]; segs=A['p'].split('|')
    for k in range(len(A['w'])):
        f=set([segs[k]])|set(A['waqf'][k])|set(A['iso'][k])
        if k==len(A['w'])-1 and A.get('we'): f.add(A['we'])
        gidx[(s,a,k+1)]=len(words)
        words.append([segs[k]]+sorted(x for x in f if x and x!=segs[k]))
        meta.append((s,a,k+1,A['w'][k],segs[k],A['waqf'][k][0] if A['waqf'][k] else ''))
# lock timeline (monotone)
tl=[]
for t,state,cands in d['positions']:
    if state!='locked': continue
    g=gidx.get(tuple(cands[0]))
    if g is None: continue
    if tl and g < tl[-1][1]-3: continue
    tl.append((t,g))
times=[t for t,_ in tl]
def est(tend):
    k=bisect.bisect_left(times,tend)
    if k>=len(tl): return tl[-1][1]
    return tl[k][1]
@lru_cache(None)
def cost(i,j):
    h=heard[i][0]; f=words[j]
    return min(lev(h,x) for x in f)/max(3,len(f[0]))
@lru_cache(None)
def cost2(i,j):
    h=heard[i][0]; f=[a+b for a in words[j] for b in words[j+1]]
    return min(lev(h,x) for x in f)/max(3,len(f[0]))
B=45
n,m=len(heard),len(words)
INF=1e18
rows_dp=[dict() for _ in range(n+1)]; back={}
rows_dp[0][0]=0.0
band=[(max(0,est(heard[i][2])-B), min(m,est(heard[i][2])+B)) for i in range(n)]
for i in range(n+1):
    row=rows_dp[i]
    if not row: continue
    hi=band[i][1] if i<n else m
    # ref skips within the row (left to right)
    j=min(row)
    top=max(max(row),hi) if i<n else m
    while j<top:
        if j in row:
            v=row[j]+1
            if v<row.get(j+1,INF): row[j+1]=v; back[(i,j+1)]=(i,j,'s')
        j+=1
    if i==n: break
    lo,hi=band[i]
    nxt=rows_dp[i+1]
    for j,v in list(row.items()):
        if j<lo-B or j>hi+B: continue
        if j<m and lo<=j<=hi:
            c=v+cost(i,j)
            if c<nxt.get(j+1,INF): nxt[j+1]=c; back[(i+1,j+1)]=(i,j,'m')
            if j+1<m:
                c=v+cost2(i,j)+0.3
                if c<nxt.get(j+2,INF): nxt[j+2]=c; back[(i+1,j+2)]=(i,j,'2')
        c=v+1
        if c<nxt.get(j,INF): nxt[j]=c; back[(i+1,j)]=(i,j,'x')
last=rows_dp[n]
endj=m if m in last else min(last,key=lambda j:last[j]+(m-j))
out=[None]*m; mode=['miss']*m; k=(n,endj)
while k!=(0,0):
    pi,pj,t=back[k]
    if t=='m': out[pj]=heard[pi][0]; mode[pj]='m'
    if t=='2': out[pj]=heard[pi][0]; out[pj+1]=heard[pi][0]; mode[pj]=mode[pj+1]='joined'
    k=(pi,pj)
rows=[]
for j,(mt,h) in enumerate(zip(meta,out)):
    f=words[j]
    if h is None: stt='miss'
    elif mode[j]=='joined':
        jj=j if (j+1<m and out[j+1]==h and mode[j+1]=='joined' and (j==0 or out[j-1]!=h)) else j-1
        f2=[a+b for a in words[jj] for b in words[jj+1]]
        dd=min(lev(h,x) for x in f2)
        stt='ok' if dd==0 else ('near' if dd<=1 else 'diff')
    elif h in f: stt='ok'
    else: stt='near' if min(lev(h,x) for x in f)<=1 else 'diff'
    rows.append(dict(s=mt[0],a=mt[1],w=mt[2],written=mt[3],spoken=mt[4],spoken_waqf=mt[5],heard=h or '',status=stt))
json.dump(rows,open(sys.argv[2],'w'),ensure_ascii=False)
print(len(rows), dict(collections.Counter(r['status'] for r in rows)), 'heard words', n, 'locks', len(tl))
