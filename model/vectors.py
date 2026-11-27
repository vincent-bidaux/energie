import json, numpy as np, pandas as pd
from datetime import date
import train as T
mc, mw, ms, cap, scap = T.fit((T.df.index >= date(2016,1,3)))
M=json.load(open("../src/model.json"))
df=T.df; days=[date(2025,1,8),date(2025,12,24),date(2026,3,30),date(2026,11,20),date(2026,7,14)]
out=[]
for d in days:
    i=df.index.get_loc(d); sub=df.iloc[i-2:i+1]
    cons,wind,sol=T.predict(mc,mw,ms,cap,scap,sub.index,sub.temp,sub[T.PCS],sub.rad)
    st=M["state"]
    out.append({"date":d.isoformat(),"t0":sub.temp.iloc[2],"t1":sub.temp.iloc[1],"t2":sub.temp.iloc[0],
      "pc":{c.replace("pc_",""):float(sub[c].iloc[2]) for c in T.PCS},"rad":float(sub.rad.iloc[2]),
      "cons":float(cons[2]),"cf":float(wind[2]/cap.loc[d]),"scf":float(sol[2]/scap.loc[d])})
json.dump(out,open("data/vectors.json","w"))
