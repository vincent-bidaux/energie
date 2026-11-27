"""Étape 1 : l'algorithme RTE rejoué avec la consommation nette RÉELLE (borne haute de ce qu'on peut atteindre)."""
import pandas as pd, numpy as np
from datetime import date
from algo import normalise, run_season, season_of

df=pd.read_pickle("./daily.pkl")
df["d"]=pd.to_datetime(df.date).dt.date
df=df.set_index("d").sort_index()
# température : avant 2016, pas de données régionales → on ne peut pas normaliser ; on commence à la saison 2017-2018
df["cstd"]=normalise(df.net, df.temp)

def evaluate(p=None, seasons=range(2017,2026), verbose=False, known_stocks=False):
    tot={}; rows=[]
    for s in seasons:
        sub=df[(df.index>=date(s,9,1))&(df.index<=date(s+1,8,31))].dropna(subset=["color"])
        known = dict(zip(sub.index, sub.color)) if known_stocks else None
        pred=run_season(list(sub.index), list(sub.cstd), p)
        if known_stocks:
            # variante « stocks réels » : chaque jour décidé seul, avec les stocks restants réels
            pred=[]; sr,sw=22,43
            from algo import thresholds, allowed
            for d,c,true in zip(sub.index, sub.cstd, sub.color):
                jour=(d-date(s,9,1)).days+1; tbr,tr=thresholds(jour,sw+sr,sr,p); al=allowed(d); col="BLUE"
                if np.isfinite(c):
                    if "RED" in al and sr>0 and c>tr: col="RED"
                    elif "WHITE" in al and sw>0 and c>tbr: col="WHITE"
                pred.append(col); sr-= true=="RED"; sw-= true=="WHITE"
        t=pd.crosstab(pd.Series(list(sub.color),name="vrai"), pd.Series(pred,name="prévu"))
        acc=(np.array(pred)==sub.color.values).mean()
        hit={k:((np.array(pred)==k)&(sub.color.values==k)).sum() for k in ["WHITE","RED"]}
        n={k:(sub.color.values==k).sum() for k in ["WHITE","RED"]}
        rows.append((f"{s}-{s+1}",round(acc*100,1),f"{hit['WHITE']}/{n['WHITE']}",f"{hit['RED']}/{n['RED']}"))
        for k in ["WHITE","RED"]:
            tot.setdefault(k,[0,0]); tot[k][0]+=hit[k]; tot[k][1]+=n[k]
        tot.setdefault("acc",[0,0]); tot["acc"][0]+=(np.array(pred)==sub.color.values).sum(); tot["acc"][1]+=len(sub)
    if verbose:
        print(pd.DataFrame(rows,columns=["saison","justesse %","blancs vus","rouges vus"]).to_string(index=False))
    return {k:(v[0]/v[1] if v[1] else 0) for k,v in tot.items()}, tot

if __name__=="__main__":
    print("== Paramètres officiels, décisions séquentielles (stocks simulés)")
    r,_=evaluate(verbose=True); print({k:round(v*100,1) for k,v in r.items()})
    print("== Paramètres officiels, stocks réels")
    r,_=evaluate(verbose=True, known_stocks=True); print({k:round(v*100,1) for k,v in r.items()})
