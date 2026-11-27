import pandas as pd, numpy as np
from datetime import date
from algo import run_season, GAMMA, KAPPA
P=pd.read_pickle("pred.pkl").sort_index()
q4=P.net.shift(1).rolling(365,min_periods=300).quantile(.4); q8=P.net.shift(1).rolling(365,min_periods=300).quantile(.8)
tq=P.temp.shift(1).rolling(365,min_periods=300).quantile(.3)
den=(q8-q4)*np.exp(-GAMMA*(tq-KAPPA))
def score(net_est,label,seasons):
    cstd=(net_est-q4)/den
    tot=np.zeros(5,int)
    for s in seasons:
        sub=P[(P.index>=date(s,9,1))&(P.index<=date(s+1,8,31))].dropna(subset=["color"])
        pred=np.array(run_season(list(sub.index),list(cstd.reindex(sub.index))));y=sub.color.values
        tot+=[((pred=="WHITE")&(y=="WHITE")).sum(),(y=="WHITE").sum(),((pred=="RED")&(y=="RED")).sum(),(y=="RED").sum(),(pred==y).sum()]
        n=len(y)
    nall=sum(len(P[(P.index>=date(s,9,1))&(P.index<=date(s+1,8,31))].dropna(subset=["color"])) for s in seasons)
    print(f"{label:30s} justesse {tot[4]/nall*100:5.1f} %  blancs {tot[0]}/{tot[1]} ({tot[0]/tot[1]*100:.0f} %)  rouges {tot[2]}/{tot[3]} ({tot[2]/tot[3]*100:.0f} %)")
for name,ss in [("train 2017→2023",range(2017,2023)),("TEST 2023→2026",range(2023,2026))]:
    print("==",name)
    score(P.net,"net réel",ss)
    score(P.net_p,"net prédit (météo réelle)",ss)
