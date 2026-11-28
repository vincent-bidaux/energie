# Tableau de bord énergie — [energie.abpq.cc/dashboard](https://energie.abpq.cc/dashboard/)

Électricité (Linky), gaz (Gazpar) et Tempo au même endroit : la consommation de la veille, le coût réel au tarif Tempo, les comparaisons d'une année sur l'autre (jour, semaine, mois, saison), la journée type, le talon, la signature énergétique du chauffage, et un **mode écran** 16:9 pour iPad ou écran mural.

## Vues

| Vue | Contenu |
|---|---|
| **Résumé** | Électricité et gaz de la veille, Tempo du jour et du lendemain, 30 derniers jours, mois en cours face à l'an dernier, 12 derniers mois en €, saison Tempo (effacement des jours rouges), quelle option est la moins chère, talon, puissance maximale, hivers comparés |
| **Électricité** | Jour (courbe 30 min, heures creuses, couleur Tempo, habitude), Semaine, Mois, Année (fantômes = période précédente), répartition par couleur Tempo, journée type semaine/week-end |
| **Gaz** | Semaine, Mois, Saison (sept. → août), température, degrés-jours, kWh/DJU (corrigé du froid), signature énergétique |
| **Comparer** | Par mois ou en cumul, sur 4 ans : électricité, gaz ou coût total. Tableau mois par mois et écart |
| **Mode écran** | Une page sans défilement pour un écran 16:9 ou un iPad : heure, Tempo, hier, 30 jours, mois, 12 mois, saison de chauffe, talon. Se rafraîchit toutes les 10 min, garde l'écran allumé |
| **Réglages** | Connexion, jeton Linky, état des sources, puissance souscrite, prix du gaz par période, lien d'écran |

Design : thème clair/sombre automatique, mobile d'abord, barre latérale à partir de 1 024 px, cartes sur 2 ou 3 colonnes.

## Accès

- Les **vraies données** ne sont visibles que par le compte dont l'email figure dans le secret `DASHBOARD_EMAILS` (même connexion par code que l'app Tempo, cookie partagé).
- Un **écran** (iPad, écran mural) peut recevoir une clé en lecture seule : Réglages → Écrans → « Créer un lien pour un écran ». La clé est stockée hachée ; la recréer révoque l'ancienne.
- Tout le monde d'autre voit un **aperçu fictif** (données générées, mais couleurs Tempo et météo réelles).

## Sources de données

### Électricité — Linky via Conso API

[Conso API](https://conso.boris.sh) relaie les API « Metering Data » d'Enedis pour les particuliers. Après consentement (compte Enedis), on obtient un jeton valable 3 ans, qui contient le PRM.

- Jeton : à coller dans Réglages (stocké dans D1) ou en secret `CONSO_TOKEN` (prioritaire).
- Le Worker appelle, à 8 h, 10 h, 13 h et 19 h tant que la veille manque : consommation journalière, puissance max, courbe de charge 30 min (10 derniers jours).
- Rattrapage de l'historique : 8 requêtes par heure au plus (journalier et puissance par tranches de 365 jours, courbe par tranches de 7 jours), jusqu'à ce qu'Enedis ne renvoie plus rien.
- La **courbe de charge** n'existe que si l'enregistrement horaire est activé dans l'[espace Enedis](https://mon-compte-particulier.enedis.fr) (« Gérer l'accès à mes données »). Sans elle, les heures creuses et le coût sont estimés (part d'heures creuses moyenne).
- Format lu : réponses v5 (`grandeur[].points[{d, v}]`) et anciennes (`interval_reading`). Horodatage en début ou en fin d'intervalle détecté automatiquement, pas de 10, 15, 30 ou 60 min.

### Gaz — Gazpar via GRDF

GRDF n'ouvre pas d'API aux particuliers (l'API ADICT est réservée aux entreprises). On utilise [pygazpar](https://github.com/ssenart/pygazpar), qui se connecte à l'espace client GRDF.

- Script : `scripts/gazpar_push.py`. Il envoie les relevés journaliers à `POST /api/energie/ingest` (jeton `INGEST_TOKEN`).
- Planification : `.github/workflows/gazpar.yml` (GitHub Actions, 2 fois par jour). Premier passage : 3 ans d'historique, ensuite les 14 derniers jours.
- Si GRDF bloque les adresses de GitHub, le même script tourne sur le Raspberry Pi (cron) :

  ```bash
  pip install pygazpar && GRDF_USERNAME=… GRDF_PASSWORD=… INGEST_TOKEN=… python3 scripts/gazpar_push.py
  ```

### Météo — Open-Meteo

Température moyenne journalière du lieu (La Rochelle par défaut) : archive ERA5 pour l'historique, prévisions pour les 10 derniers jours. Sert aux degrés-jours (DJU base 17 °C, méthode SDES) et à la signature énergétique.

### Tempo

Couleurs lues dans l'instantané de l'app Tempo (même Worker, même base). Prix Tempo historiques dans `src/tariffs.js` (grilles depuis février 2023).

## Calculs

- **Journée Tempo** : de 6 h à 6 h. Les créneaux 0 h–6 h d'un jour civil sont facturés aux heures creuses de la couleur de la veille.
- **Coût électricité** = Σ (kWh du créneau × prix Tempo de sa couleur et de sa période à la date) + abonnement Tempo au prorata (puissance des réglages).
- **Coût gaz** = kWh × prix des réglages + abonnement au prorata. Par défaut : prix repère CRE chauffage de novembre 2026 (0,1576 €/kWh, 360,79 €/an) — à remplacer par le contrat EDF.
- **Habitude** : moyenne des 4 mêmes jours de semaine précédents.
- **Gaz attendu** : régression kWh = a + b × DJU sur les 2 dernières années.
- **Talon** : 3ᵉ plus faible créneau de 30 min du jour (en W), médiane sur 30 jours.
- **Quelle option ?** : consommation des 365 derniers jours rejouée aux prix en vigueur en Tempo, Heures creuses (22 h–6 h) et Base, abonnement compris (grilles EDF au 1ᵉʳ août 2026, `src/energie/prices.js`).
- **Comparaisons** : toujours à période égale quand la période est en cours.

## API (`/api/energie/…`)

| Méthode | Chemin | Accès | Rôle |
|---|---|---|---|
| GET | `/dashboard` | public (aperçu) / propriétaire / écran | Séries journalières, Tempo, simulation, état |
| GET | `/curves?from=&days=` | idem | Courbes 30 min (31 jours max) |
| GET | `/profile?from=&to=` | idem | Journée type moyenne |
| GET, PUT | `/settings` | propriétaire | Réglages |
| PUT, DELETE | `/linky` | propriétaire | Jeton Conso API |
| POST | `/sync` | propriétaire ou `ADMIN_TOKEN` | Synchronisation immédiate |
| POST, DELETE | `/screen-key` | propriétaire | Clé d'écran |
| GET, POST | `/ingest` | `INGEST_TOKEN` | Import externe (gaz, électricité) |

Corps accepté par `/ingest` : `{ pygazpar: [lignes pygazpar] }`, `{ gas: [{ date, kwh, m3? }] }`, `{ elec: [{ date, wh?, curve?: [48 Wh], pmax? }] }`.

## Stockage (D1, base `tempo`)

Tables `e_elec` (une ligne par jour : Wh, courbe JSON de 48 créneaux en Wh, puissance max), `e_gas`, `e_weather`, créées automatiquement par le Worker (`src/energie/schema.js`, copie dans `migrations/0002_energie.sql`). L'instantané calculé est gardé dans `meta['e:dashboard']` et recalculé chaque heure et après chaque import.

## Code

```
src/energie/
  api.js        routes /api/energie/*, accès, synchronisation, cron
  linky.js      Conso API : appels, lecture des formats, rattrapage
  ingest.js     import externe (pygazpar, JSON)
  weather.js    Open-Meteo
  dashboard.js  calcul des séries, coûts, simulation, courbes, journée type
  demo.js       données fictives de l'aperçu
  prices.js     abonnements, prix Base / HP-HC, prix du gaz
  settings.js   réglages
  tempo.js      couleurs Tempo
public/dashboard/
  index.html, styles.css, app.js (vues), charts.js (graphiques SVG), util.js, ui.js
scripts/gazpar_push.py, .github/workflows/gazpar.yml
```
