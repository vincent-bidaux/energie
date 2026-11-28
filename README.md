# Énergie — [energie.abpq.cc](https://energie.abpq.cc)

Deux apps sur le même Worker Cloudflare :

- **[/dashboard](https://energie.abpq.cc/dashboard/)** : tableau de bord électricité (Linky) + gaz (Gazpar) + Tempo. Consommation de la veille, coûts réels au tarif Tempo, comparaisons d'une année sur l'autre, mode écran 16:9. Documentation : **[docs/ENERGIE.md](docs/ENERGIE.md)**.
- **[/tempo](https://energie.abpq.cc/tempo/)** : l'app Tempo, autonome (ci-dessous).

L'ancien domaine `tempo.abpq.cc` redirige vers `/tempo/` ; son API (`/api/v1/*`) et son calendrier (`/calendar.ics`) restent servis tels quels.

## Tempo

Couleur Tempo EDF d'aujourd'hui et de demain, prévisions jusqu'à J+15, calendrier de la saison (septembre → août) et historique depuis 2014. Application web mobile, thème sombre, sans pisteur.

- **Aujourd'hui** : couleur en cours, heures pleines/creuses, prix du kWh, demain (officiel ou prévision), prévisions à 15 jours, jours restants, grille des prix.
- **Calendrier** : saison du 1er septembre au 31 août, période rouge mise en avant, prévisions et tendance.
- **Historique** : une grille par saison (mois × jours), rouges et blancs cumulés comparés aux saisons passées, répartition par mois.
- **Réglages** : compte par code email (sans mot de passe), alertes email la veille d'un jour rouge ou blanc, palettes, liens d'intégration.

Règles, sources, crédits et méthode de prévision : **[docs/TEMPO.md](docs/TEMPO.md)**. Notre modèle de prévision : **[docs/MODELE.md](docs/MODELE.md)** (entraînement dans `model/`).

## API publique (CORS ouvert)

| Endpoint | Contenu |
|---|---|
| `GET /api/v1/now` | Aujourd'hui, demain, période HP/HC en cours, prix, jours restants |
| `GET /api/v1/now?format=txt` | `BLUE;WHITE;HP;BLUE;0.1654`, pour un ESP32 ou un écran e-ink : aujourd'hui, demain, période, couleur en cours, prix |
| `GET /api/v1/forecast` | Prévisions consensus J+1 → J+15 (probabilités par source), tendance jusqu'au 31 août |
| `GET /api/v1/season[/2025-2026]` | Toutes les couleurs d'une saison, compteurs et faits marquants |
| `GET /api/v1/seasons` | Résumé de toutes les saisons depuis 2014-2015 |
| `GET /calendar.ics` | Calendrier à s'abonner. Ajouter `?previsions=0` pour exclure les prévisions. |
| `GET /api/v1/app` | Données complètes de l'app |

Une couleur `UNKNOWN` ou `null` veut dire que RTE n'a pas encore publié la couleur.

## Architecture

- **Cloudflare Worker** (`src/worker.js`) avec des assets statiques (`public/`), une base **D1** `tempo` et un binding **send_email** pour les codes de connexion et les alertes.
- **Cron** :
  - `*/5 8-11 * * *` (UTC) : guette la publication de la couleur de demain, puis envoie les alertes.
  - `7 * * * *` : rafraîchissement complet (RTE, PP, prévisions, contrôle de la saison, rattrapage de l'historique, journal des prévisions).
- Après chaque passage, un **instantané JSON** est stocké dans `meta.snapshot`. L'API le lit en une seule ligne.
- Front en vanilla JS, sans build. Préférences en `localStorage`, synchronisées si un compte est ouvert.

```
src/
  worker.js     routes HTTP + cron
  ingest.js     ingestion, repli, instantané
  sources.js    appels RTE, Jour Tempo, Calendrier Tempo EDF, Open DPE
  forecast.js   prévision consensus + tendance
  model.js      notre modèle : météo d'ensemble → conso nette → algorithme RTE
  model.json    coefficients entraînés (généré par model/export.py)
  rules.js      règles Tempo, jours fériés, saisons
  tariffs.js    grille de prix
  auth.js       connexion par code email, préférences
  alerts.js     emails la veille d'un jour rouge/blanc
  ics.js        flux iCalendar
  energie/      tableau de bord énergie (voir docs/ENERGIE.md)
public/tempo/      app Tempo : index.html, styles.css, app.js, icônes, manifest
public/dashboard/  tableau de bord énergie
migrations/     schéma D1
```

## Développement

À coller **en une fois** :

```bash
npm install && npm test && npm run local
```

`npm run local` lance l'ingestion complète sur une base SQLite simulée (`node:sqlite`) et affiche un résumé. L'instantané est écrit dans `/tmp/snapshot.json`.

Le déploiement est automatique via **Workers Builds** à chaque push sur `main` (`npx wrangler deploy`). Pour relancer l'ingestion à la main (secret `ADMIN_TOKEN`) :

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://energie.abpq.cc/api/admin/run
```

## Crédits

- Couleurs officielles : **RTE**.
- Repli : « RTE, via Jour Tempo ».
- Prévisions : [Calendrier Tempo EDF](https://www.calendrier-tempo.fr) (CC BY 4.0) et [Open DPE](https://open-dpe.fr/tempo-forecast/).
- Notre modèle : météo [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0, ensemble ECMWF), consommation éCO2mix RTE via [ODRÉ](https://odre.opendatasoft.com/).

Tempo n'est affilié ni à EDF ni à RTE. Seule la couleur publiée par RTE fait foi.
