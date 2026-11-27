import json, numpy as np, pandas as pd
from datetime import date
import train as T
from algo import thresholds, allowed, GAMMA, KAPPA

# modèle entraîné jusqu'au 31/10/2024 uniquement (test honnête sur les hivers 2024-25 et 2025-26)
mc, mw, ms, cap, scap = T.fit((T.df.index >= date(2016,1,3)) & (T.df.index < date(2024,11,1)))
df = T.df
q4 = df.net.shift(1).rolling(365, min_periods=300).quantile(.4); q8 = df.net.shift(1).rolling(365, min_periods=300).quantile(.8)
tq = df.temp.shift(1).rolling(365, min_periods=300).quantile(.3)
den = (q8 - q4) * np.exp(-GAMMA * (tq - KAPPA))
TW = T.TW

def daily(tag, var, h):
    p = pd.read_pickle(f"data/prev_{tag}.pkl"); col = var if h == 0 else f"{var}_previous_day{h}"
    p["d"] = T.tday(p.time)
    if tag == "wind":
        p["pc"] = T.pc(p[col]); return p.pivot_table(index="d", columns="site", values="pc", aggfunc="mean").add_prefix("pc_")
    agg = "mean" if tag == "temp" else "sum"
    return p.pivot_table(index="d", columns="site", values=col, aggfunc=agg)

def met(h):
    t = daily("temp", "temperature_2m", h); r = daily("rad", "shortwave_radiation", h); w = daily("wind", "wind_speed_100m", h)
    wts = np.array([TW[c] for c in t.columns]); wts = wts / wts.sum()
    m = pd.DataFrame({"temp": t.values @ wts, "rad": r[t.columns].values @ wts}, index=t.index).join(w)
    return m.dropna()

colors = df.color.dropna()
def season_start(d): return date(d.year if d.month >= 9 else d.year - 1, 9, 1)
res = {}
for h in [0, 1, 2, 3, 5, 7]:
    m = met(h)
    idx = [d for d in m.index if d in df.index and d.month in (11, 12, 1, 2, 3)]
    m = m.loc[idx]
    cons, wind, sol = T.predict(mc, mw, ms, cap, scap, m.index, m.temp, m[T.PCS], m.rad)
    net = pd.Series(cons - wind - sol, index=m.index)
    cstd = (net - q4.reindex(m.index)) / den.reindex(m.index)
    pred = []; truth = []
    for d, c in cstd.items():
        ss = season_start(d)
        past = colors[(colors.index >= ss) & (colors.index < d)]
        sr = 22 - (past == "RED").sum(); sw = 43 - (past == "WHITE").sum()
        jour = (d - ss).days + 1
        tbr, tr = thresholds(jour, sw + sr, sr)
        al = allowed(d); col = "BLUE"
        if "RED" in al and sr > 0 and c > tr: col = "RED"
        elif "WHITE" in al and sw > 0 and c > tbr: col = "WHITE"
        pred.append(col); truth.append(colors.get(d))
    pred = np.array(pred); truth = np.array(truth)
    netr = df.net.reindex(m.index)
    res[h] = dict(
        mae=float((net - netr).abs().mean()), n=len(pred), acc=(pred == truth).mean(),
        w=f"{((pred=='WHITE')&(truth=='WHITE')).sum()}/{(truth=='WHITE').sum()}",
        r=f"{((pred=='RED')&(truth=='RED')).sum()}/{(truth=='RED').sum()}",
        nb=f"{((pred!='BLUE')&(truth!='BLUE')).sum()}/{(truth!='BLUE').sum()}",
        fa=int(((pred!='BLUE')&(truth=='BLUE')).sum()), sd=float((net-netr).std()))
    print(f"J+{h}: conso nette MAE {res[h]['mae']:5.0f} MW (σ {res[h]['sd']:5.0f})  justesse {res[h]['acc']*100:5.1f} %  blancs {res[h]['w']}  rouges {res[h]['r']}  non-bleus {res[h]['nb']}  fausses alertes {res[h]['fa']}  ({res[h]['n']} j)")
json.dump({str(k): v for k, v in res.items()}, open("horizon.json", "w"), default=str)
