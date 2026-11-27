"""Construit le jeu de données journalier (journée Tempo 6h→6h) à partir des données ODRE/RTE."""
import pandas as pd, numpy as np, json

D = "data/"
REG_W = {  # poids régionaux ≈ population (approximation de la « température France »)
    11: 12.3, 84: 8.1, 75: 6.1, 76: 6.0, 32: 6.0, 44: 5.6, 93: 5.1, 52: 3.9, 53: 3.4, 28: 3.3, 27: 2.8, 24: 2.6,
}

# --- Électricité : consommation, éolien, solaire (pas 15/30 min) ---
e = pd.concat([pd.read_csv(D + f, sep=";") for f in ["eco2mix-national-cons-def.csv", "eco2mix-national-tr.csv"]])
e["t"] = pd.to_datetime(e["date_heure"], utc=True).dt.tz_convert("Europe/Paris")
e = e.dropna(subset=["consommation"]).drop_duplicates("t").sort_values("t")
e["eolien"] = e["eolien"].fillna(0); e["solaire"] = e["solaire"].fillna(0)
e["net"] = e["consommation"] - e["eolien"] - e["solaire"]
# journée Tempo : de 6h à 6h → on décale de 6h
e["tday"] = (e["t"] - pd.Timedelta(hours=6)).dt.date.astype(str)
e["hour"] = pd.to_datetime(e["date_heure"], utc=True).dt.floor("h")
hourly = e.groupby(["tday", "hour"])[["consommation", "eolien", "solaire", "net"]].mean().reset_index()
day = hourly.groupby("tday").agg(cons=("consommation", "mean"), wind=("eolien", "mean"), solar=("solaire", "mean"),
                                 net=("net", "mean"), netmax=("net", "max"), n=("net", "size")).reset_index()
day = day[day.n >= 22].drop(columns="n").rename(columns={"tday": "date"})

# --- Température régionale journalière → température France pondérée ---
t = pd.read_csv(D + "temperature-quotidienne-regionale.csv", sep=";")
t["date"] = pd.to_datetime(t["date"]).dt.date.astype(str)
t["w"] = t["code_insee_region"].map(REG_W)
t = t.dropna(subset=["w", "tmoy"])
tf = t.groupby("date").apply(lambda g: pd.Series({"temp": np.average(g.tmoy, weights=g.w), "tmin": np.average(g.tmin, weights=g.w), "tmax": np.average(g.tmax, weights=g.w)}), include_groups=False).reset_index()
treg = t.pivot_table(index="date", columns="code_insee_region", values="tmoy").add_prefix("t_").reset_index()

# --- Vent 100 m et rayonnement tri-horaires régionaux → moyennes journée Tempo ---
w = pd.read_csv(D + "rayonnement-solaire-vitesse-vent-tri-horaires-regionaux.csv", sep=";")
w["t"] = pd.to_datetime(w["date"], utc=True).dt.tz_convert("Europe/Paris")
w["tday"] = (w["t"] - pd.Timedelta(hours=6)).dt.date.astype(str)
wv = w.pivot_table(index="tday", columns="code_insee_region", values="uv100", aggfunc="mean").add_prefix("v_")
# vent au cube moyen (≈ énergie), plafonné à 13 m/s (puissance nominale)
w["v3"] = np.clip(w["uv100"], 0, 13) ** 3
wv3 = w.pivot_table(index="tday", columns="code_insee_region", values="v3", aggfunc="mean").add_prefix("v3_")
ws = w.pivot_table(index="tday", columns="code_insee_region", values="ssrd03h", aggfunc="sum").add_prefix("s_")
wx = pd.concat([wv, wv3, ws], axis=1).reset_index().rename(columns={"tday": "date"})

c = pd.read_csv(D + "colors.csv")
df = day.merge(tf, on="date", how="left").merge(treg, on="date", how="left").merge(wx, on="date", how="left").merge(c, on="date", how="left")
df.to_pickle("./daily.pkl")
print(df.shape, df.date.min(), df.date.max())
print(df[["date", "cons", "wind", "solar", "net", "netmax", "temp", "color"]].tail(5).to_string())
print(df[["cons", "wind", "solar", "net", "temp"]].describe().round(1).to_string())
