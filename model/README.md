# Modèle « Tempo maison » — entraînement hors ligne

Voir [docs/MODELE.md](../docs/MODELE.md) pour la méthode et les résultats.

À coller **en une fois** (depuis ce dossier, avec `TEMPO_ADMIN_TOKEN` défini pour le relais Open-Meteo) :

```bash
pip install -r requirements.txt && mkdir -p data && python3 pull_hist.py && python3 pull_prev.py && python3 build.py && python3 backtest_algo.py && python3 train.py && python3 bt3.py && python3 bt_horizon.py && python3 export.py
```

`build.py` attend dans `data/` les exports ODRE (éCO2mix national définitif + temps réel, températures régionales, vent/rayonnement régionaux) et `colors.csv` (couleurs RTE) : les commandes de téléchargement sont en tête de `docs/MODELE.md`.

`export.py` écrit `../src/model.json`, chargé par le Worker (`src/model.js`).
