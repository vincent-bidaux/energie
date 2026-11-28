#!/usr/bin/env python3
"""Relève Gazpar (GRDF) → tableau de bord énergie.

Se connecte à l'espace GRDF avec pygazpar, récupère les consommations journalières
et les envoie à POST /api/energie/ingest. Prévu pour GitHub Actions (voir
.github/workflows/gazpar.yml) ou un Raspberry Pi (cron).

Variables d'environnement :
  GRDF_USERNAME, GRDF_PASSWORD   identifiants de l'espace client GRDF (monespace.grdf.fr)
  GRDF_PCE                       facultatif : numéro de PCE (sinon le premier du compte)
  INGEST_TOKEN                   jeton partagé avec le Worker (secret INGEST_TOKEN)
  ENERGIE_URL                    facultatif, défaut https://energie.abpq.cc
  GAZPAR_DAYS                    facultatif : nombre de jours à récupérer (sinon automatique)
"""
import json
import os
import sys
import urllib.request

URL = os.environ.get("ENERGIE_URL", "https://energie.abpq.cc").rstrip("/")
TOKEN = os.environ.get("INGEST_TOKEN", "")


def call(method, path, body=None):
    data = json.dumps(body, default=str).encode() if body is not None else None
    req = urllib.request.Request(f"{URL}{path}", data=data, method=method, headers={
        "authorization": f"Bearer {TOKEN}",
        "content-type": "application/json",
        "user-agent": "gazpar-push (energie.abpq.cc)",
    })
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"{}")


def main():
    user, pwd = os.environ.get("GRDF_USERNAME"), os.environ.get("GRDF_PASSWORD")
    if not (user and pwd and TOKEN):
        print("::notice::GRDF_USERNAME, GRDF_PASSWORD ou INGEST_TOKEN manquant : rien à faire.")
        return 0
    import pygazpar

    # Profondeur : tout l'historique (3 ans) au premier passage, sinon les 14 derniers jours
    days = os.environ.get("GAZPAR_DAYS")
    if not days:
        try:
            state = call("GET", "/api/energie/ingest")
            days = 14 if state.get("gas") else 1095
        except Exception as e:  # noqa: BLE001
            print(f"État du serveur illisible ({e}) : 30 jours.")
            days = 30
    days = int(days)

    try:
        client = pygazpar.Client(pygazpar.JsonWebDataSource(username=user, password=pwd))
        client.login()
        pce = os.environ.get("GRDF_PCE") or client.get_pce_identifiers()[0]
        rows = []
        # GRDF limite la longueur des requêtes : par tranches d'un an
        from datetime import date, timedelta
        end = date.today()
        start_all = end - timedelta(days=days)
        cur = start_all
        while cur < end:
            nxt = min(end, cur + timedelta(days=365))
            data = client.load_date_range(pce, cur, nxt, [pygazpar.Frequency.DAILY])
            daily = pygazpar.Frequency.DAILY
            rows += data.get(daily) or data.get(daily.value) or []
            cur = nxt
    except Exception as e:  # noqa: BLE001
        msg = f"{type(e).__name__}: {e}"
        print(f"::error::Échec GRDF : {msg}")
        try:
            call("POST", "/api/energie/ingest", {"source": "pygazpar", "error": msg[:200]})
        except Exception:  # noqa: BLE001
            pass
        return 1

    if not rows:
        print("Aucune donnée renvoyée par GRDF.")
        return 0
    res = call("POST", "/api/energie/ingest", {"source": "pygazpar", "pygazpar": rows})
    print(f"Envoyé : {res.get('gas')} jours de gaz ({rows[0].get('time_period')} → {rows[-1].get('time_period')}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
