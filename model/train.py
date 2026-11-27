"""Entraîne le modèle « Tempo maison » sur Open-Meteo (archive) + éCO2mix (RTE/ODRE), évalue, exporte en JSON."""
import json, numpy as np, pandas as pd
from datetime import date, timedelta
from sklearn.linear_model import Ridge, LinearRegression
from algo import holidays, run_season, GAMMA, KAPPA

S = json.load(open("./sites.json"))
TW = {s[0]: s[3] for s in S["temp"]}

def pc(v):  # courbe de puissance générique : démarrage 3 m/s, nominale 12 m/s, coupure 25 m/s
    x = np.clip((v - 3) / 9, 0, 1)
    return np.where(v > 25, 0, x * x * (3 - 2 * x))

def tday(times):
    t = pd.DatetimeIndex(pd.to_datetime(times, utc=True)).tz_convert("Europe/Paris")
    return (t - pd.Timedelta(hours=6)).date

# ——— météo Open-Meteo → journées Tempo ———
w = pd.read_pickle("data/om_wind.pkl"); w["d"] = tday(w.time); w["pc"] = pc(w.wind_speed_100m)
W = w.pivot_table(index="d", columns="site", values="pc", aggfunc="mean").add_prefix("pc_")
t = pd.read_pickle("data/om_temp.pkl"); t["d"] = tday(t.time)
T = t.pivot_table(index="d", columns="site", values="temperature_2m", aggfunc="mean")
R = t.pivot_table(index="d", columns="site", values="shortwave_radiation", aggfunc="sum")
wts = np.array([TW[c] for c in T.columns]); wts = wts / wts.sum()
met = pd.DataFrame({"temp": T.values @ wts, "rad": R[T.columns].values @ wts}, index=T.index).join(W)

el = pd.read_pickle("./daily.pkl"); el["d"] = pd.to_datetime(el.date).dt.date
el = el.set_index("d")[["cons", "wind", "solar", "net", "netmax", "color"]]
df = el.join(met, how="inner").sort_index()
df = df[df.index <= date(2026, 11, 24)]
PCS = [c for c in df if c.startswith("pc_")]

def is_bridge(d):
    h = holidays(d.year)
    return (d.weekday() == 0 and d + timedelta(1) in h) or (d.weekday() == 4 and d - timedelta(1) in h)

def feats(idx, temp):
    """Variables explicatives de la consommation. temp : série de températures France (alignée sur idx)."""
    t0 = np.asarray(temp, float)
    t1 = np.r_[t0[0], t0[:-1]]; t2 = np.r_[t1[0], t1[:-1]]
    te = 0.6 * t0 + 0.28 * t1 + 0.12 * t2
    X = {
        "hdd17": np.maximum(0, 17 - te), "hdd12": np.maximum(0, 12 - te), "hdd7": np.maximum(0, 7 - te),
        "hdd2": np.maximum(0, 2 - te), "cdd20": np.maximum(0, te - 20), "cdd24": np.maximum(0, te - 24),
    }
    wk = np.array([float(d.weekday() < 5 and d not in holidays(d.year)) for d in idx])
    X["hdd12_wk"] = X["hdd12"] * wk
    for k in range(7): X[f"dow{k}"] = np.array([float(d.weekday() == k) for d in idx])
    X["hol"] = np.array([float(d in holidays(d.year)) for d in idx])
    X["bridge"] = np.array([float(is_bridge(d)) for d in idx])
    X["xmas"] = np.array([float((d.month == 12 and d.day >= 22) or (d.month == 1 and d.day <= 2)) for d in idx])
    X["aug"] = np.array([float(d.month == 8 and d.day <= 25) for d in idx])
    doy = np.array([d.timetuple().tm_yday for d in idx])
    for k in (1, 2):
        X[f"cos{k}"] = np.cos(2 * np.pi * k * doy / 365.25); X[f"sin{k}"] = np.sin(2 * np.pi * k * doy / 365.25)
    return pd.DataFrame(X, index=idx)

CONS_COLS = None
def fit(train_mask):
    global CONS_COLS
    d = df[train_mask]
    X = feats(d.index, d.temp)
    # niveau structurel (sobriété 2022, Covid) : variables muettes ; en prévision, le niveau est recalé sur les 28 derniers jours
    X["sob"] = [float(x >= date(2022, 10, 1)) for x in d.index]
    X["covid"] = [float(date(2020, 3, 17) <= x <= date(2020, 5, 10)) for x in d.index]
    CONS_COLS = list(X.columns)
    mc = Ridge(alpha=0.5).fit(X, d.cons)
    cap = df.wind.shift(1).rolling(365, min_periods=200).quantile(0.98)
    scap = df.solar.shift(1).rolling(365, min_periods=200).quantile(0.98)
    ok = cap.loc[d.index].notna()
    mw = LinearRegression(positive=True).fit(d.loc[ok, PCS], d.wind[ok] / cap.loc[d.index][ok])
    sx = pd.DataFrame({"rad": d.rad / 1000, "rad2": (d.rad / 1000) ** 2}, index=d.index)
    oks = scap.loc[d.index].notna()
    ms = LinearRegression().fit(sx[oks], d.solar[oks] / scap.loc[d.index][oks])
    return mc, mw, ms, cap, scap

def predict(mc, mw, ms, cap, scap, idx, temp, pcs, rad):
    X = feats(idx, temp); X["sob"] = [float(x >= date(2022, 10, 1)) for x in idx]; X["covid"] = 0.0
    cons = mc.predict(X[CONS_COLS])
    wind = np.clip(mw.predict(pcs), 0, 1) * cap.reindex(idx).values
    sx = pd.DataFrame({"rad": np.asarray(rad) / 1000, "rad2": (np.asarray(rad) / 1000) ** 2}, index=idx)
    sol = np.clip(ms.predict(sx), 0, 1) * scap.reindex(idx).values
    return cons, wind, sol

if __name__ == "__main__":
    split = date(2023, 9, 1)
    mc, mw, ms, cap, scap = fit((df.index >= date(2016, 1, 3)) & (df.index < split))
    te = df[df.index >= date(2016, 1, 3)]
    cons, wind, sol = predict(mc, mw, ms, cap, scap, te.index, te.temp, te[PCS], te.rad)
    P = pd.DataFrame({"cons_p": cons, "wind_p": wind, "sol_p": sol}, index=te.index).join(te)
    P["net_p"] = P.cons_p - P.wind_p - P.sol_p
    # recalage du niveau : résidu moyen de la conso sur les 28 jours précédents (connu en temps réel)
    P["bias"] = (P.cons - P.cons_p).shift(2).rolling(28, min_periods=10).mean().fillna(0)
    P["net_pb"] = P.net_p + P.bias
    win = lambda s: s[[x.month in (11, 12, 1, 2, 3) for x in s.index]]
    for part, s in [("train", P[P.index < split]), ("test", P[P.index >= split])]:
        s = win(s.dropna(subset=["wind_p"]))
        for k, kp in [("cons", "cons_p"), ("wind", "wind_p"), ("solar", "sol_p"), ("net", "net_p"), ("net", "net_pb")]:
            e = s[kp] - s[k]
            print(f"{part:5s} {kp:7s} MAE {e.abs().mean():6.0f} MW ({e.abs().mean() / s[k].mean() * 100:4.1f} %) biais {e.mean():6.0f}  corr {np.corrcoef(s[kp], s[k])[0, 1]:.3f}")
    P.to_pickle("./pred.pkl")
