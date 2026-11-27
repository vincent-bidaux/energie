"""Exporte le modèle (entraîné sur toutes les données disponibles) + l'état glissant initial, en JSON pour le Worker."""
import json, numpy as np, pandas as pd
from datetime import date
import train as T
mc, mw, ms, cap, scap = T.fit((T.df.index >= date(2016,1,3)))
df = T.df
last = df.index.max()
win = df[df.index > last - pd.Timedelta(days=365)]
# erreur du modèle (in-sample récent) pour le bruit ajouté aux membres de l'ensemble
cons, wind, sol = T.predict(mc, mw, ms, cap, scap, win.index, win.temp, win[T.PCS], win.rad)
err = (cons - wind - sol) - win.net.values
model = {
  "version": f"{date.today().isoformat()}",
  "trainedThrough": last.isoformat(),
  "sites": json.load(open("sites.json")),
  "cons": {"intercept": float(mc.intercept_), "coef": {k: float(v) for k, v in zip(T.CONS_COLS, mc.coef_)},
           "smoothing": [0.6, 0.28, 0.12]},
  "wind": {"intercept": float(mw.intercept_), "coef": {k.replace("pc_",""): float(v) for k, v in zip(T.PCS, mw.coef_)},
           "powerCurve": {"cutIn": 3, "rated": 12, "cutOut": 25}},
  "solar": {"intercept": float(ms.intercept_), "rad": float(ms.coef_[0]), "rad2": float(ms.coef_[1])},
  "algo": {"gamma": -0.1176, "kappa": 8.3042, "white": [4.00, 0.015, 0.026], "red": [3.15, 0.010, 0.031]},
  "state": {  # valeurs glissantes sur 365 j (mises à jour par le Worker)
    "asOf": last.isoformat(),
    "q40": float(win.net.quantile(.4)), "q80": float(win.net.quantile(.8)), "tq30": float(win.temp.quantile(.3)),
    "windCap": float(win.wind.quantile(.98)), "solarCap": float(win.solar.quantile(.98)),
  },
  "noise": {"modelSigma": float(np.std(err)), "bias": float(np.mean(err))},
  "skill": json.load(open("horizon.json")),
}
json.dump(model, open("../src/model.json", "w"), indent=1)
print(json.dumps({k: v for k, v in model.items() if k not in ("sites", "skill")}, indent=1)[:2500])
