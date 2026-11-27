# Tempo maison : notre modèle de prévision

Le modèle reproduit l'algorithme que RTE a publié pour choisir les couleurs Tempo. Il l'alimente avec une prévision de la consommation électrique nette, calculée à partir d'une météo d'ensemble (51 scénarios ECMWF). On obtient ainsi une probabilité de bleu, blanc et rouge pour chaque jour, de J+1 à J+14.

Dernier entraînement : 27 novembre 2026, sur les données jusqu'au 24 novembre 2026.

## 1. Principe

```
météo (température, vent à 100 m, rayonnement)
  → consommation prévue − éolien prévu − solaire prévu   = consommation nette
  → normalisation RTE (C_std)
  → comparaison aux seuils blanc et rouge du jour, qui dépendent des jours restants
  → couleur, décidée jour après jour avec mise à jour des stocks
```

La chaîne est calculée pour chacun des 51 membres de l'ensemble ECMWF, avec 4 tirages d'erreur de modèle (σ = 1,5 GW), soit 204 trajectoires. La probabilité d'une couleur est la part des trajectoires qui la donnent.

### Algorithme RTE (méthode des jours Tempo, indice 2)

Source : [RTE, « Méthode de choix des jours Tempo »](https://www.services-rte.com/files/live/sites/services-rte/files/M%C3%A9thode%20de%20choix%20des%20jours%20Tempo%20indice%202.pdf).

- Consommation nette = consommation − éolien − solaire, en moyenne sur la journée Tempo (6 h → 6 h).
- `C_std = (C_nette − q40) / ((q80 − q40) · exp(0,1176 · (qT30 − 8,3042)))`
  - q40 et q80 : quantiles 40 % et 80 % de la consommation nette sur l'année glissante ;
  - qT30 : quantile 30 % de la température France sur la même période.
- `Seuil blanc = 4,00 − 0,015 · jour − 0,026 · (blancs + rouges restants)`
- `Seuil rouge = 3,15 − 0,010 · jour − 0,031 · rouges restants`
- La variable « jour » vaut 1 au 1er septembre.
- Contraintes appliquées :
  - dimanche toujours bleu, samedi jamais rouge ;
  - rouge seulement du 1/11 au 31/03, hors fériés, hors 24 et 31 décembre depuis 2026, au plus 5 de suite.

**Depuis le 1er novembre 2026**, les rouges suivent la méthode des jours PP, dont RTE ne publie ni les seuils ni les coefficients. Le modèle garde donc le seuil rouge historique et y ajoute :

- le **plafond mensuel** du tunnel RTE (3 rouges cumulés fin novembre, 6 fin décembre, 19 fin janvier, 22 ensuite) ;
- un **rappel vers la courbe guide** : le seuil rouge monte de 0,12 par rouge d'avance sur la courbe, et baisse d'autant par rouge de retard.

Si RTE a déjà annoncé un jour PP, le consensus le compte comme rouge à 97 %.

### Prévision de la consommation nette

Ce sont des modèles linéaires, entraînés sur 2016 → 2026 (`model/train.py`) et évalués à l'identique dans le Worker (`src/model.js`).

- **Consommation.** Régression ridge avec :
  - les degrés-jours de chauffage (seuils 17, 12, 7 et 2 °C) et de climatisation (20 et 24 °C), calculés sur une température lissée (0,6 · J + 0,28 · J-1 + 0,12 · J-2) ;
  - le jour de la semaine, les fériés et les ponts ;
  - la période de Noël et le mois d'août ;
  - la saisonnalité (deux harmoniques) ;
  - le niveau « sobriété » depuis octobre 2022.

  La température France est la moyenne pondérée par la population de 12 villes.
- **Éolien.** Facteur de charge = combinaison positive d'une courbe de puissance générique (démarrage 3 m/s, nominal 12 m/s, coupure 25 m/s) appliquée au vent à 100 m de 11 zones de parcs. Il est multiplié par la capacité apparente, soit le 98e centile de la production journalière sur 365 jours.
- **Solaire.** Facteur de charge en fonction du rayonnement moyen des 12 villes, multiplié par la capacité apparente.

L'état glissant (q40, q80, qT30, capacités) est recalculé chaque jour par le Worker. Il utilise les données éCO2mix des 365 derniers jours (ODRÉ) et l'archive Open-Meteo.

## 2. Résultats

### a. L'algorithme seul, avec la consommation nette réelle

Rejoué sur 9 saisons (2017-2018 → 2025-2026) :

| | Justesse | Blancs retrouvés | Rouges retrouvés |
|---|---|---|---|
| Paramètres officiels RTE | 94,5 % | 78 % | 77 % |

- Le recalage des seuils (entraînement 2017 → 2023, validation 2023 → 2026) n'a rien amélioré : les paramètres officiels sont les meilleurs.
- L'écart restant vient des données que RTE utilise réellement : sa propre prévision la veille, sa propre température, un historique glissant légèrement différent.
- La saison **2025-2026** est nettement moins bien reproduite : 10 rouges sur 22. RTE a peut-être ajusté ses paramètres. À surveiller.

### b. Prévision de la consommation nette, hivers 2023 → 2026 (hors entraînement, météo réelle)

| | Erreur moyenne | Corrélation |
|---|---|---|
| Consommation | 1 165 MW (2,0 %) | 0,980 |
| Éolien | 789 MW (10,6 %) | 0,976 |
| Solaire | 338 MW (16,8 %) | 0,934 |
| **Consommation nette** | **1 301 MW (2,6 %)** | **0,985** |

Avec cette consommation prévue et une météo parfaite, on retrouve **76 % des blancs et 73 % des rouges**, presque autant qu'avec la consommation réelle (79 % et 74 %).

### c. Avec de vraies prévisions météo, par horizon

Hivers 2024-2025 et 2025-2026, du 1er novembre au 31 mars, soit 326 jours, dont 82 blancs et 44 rouges.

- Les prévisions ECMWF utilisées sont celles qui étaient disponibles N jours avant (archive « previous runs » d'Open-Meteo).
- Le modèle est entraîné uniquement jusqu'au 31/10/2024.
- Les stocks de jours restants sont supposés connus.

| Horizon | Erreur conso nette | Blancs vus | Rouges vus | Jours non bleus vus | Fausses alertes |
|---|---|---|---|---|---|
| J+1 | 1,5 GW | 66/82 | 30/44 | 109/126 (87 %) | 12 |
| J+2 | 1,6 GW | 68/82 | 30/44 | 113/126 | 13 |
| J+3 | 1,9 GW | 67/82 | 30/44 | 112/126 | 16 |
| J+5 | 2,5 GW | 54/82 | 30/44 | 102/126 | 26 |
| J+7 | 3,8 GW | 51/82 | 29/44 | 101/126 | 35 |

Point de comparaison : sur février → novembre 2026, Calendrier Tempo EDF a vu 21 jours non bleus sur 33 la veille (64 %), d'après son historique publié. Les périodes ne sont pas identiques, la comparaison reste indicative.

## 3. Dans l'app

- Le modèle tourne toutes les 3 heures (cron horaire) et occupe la source `tempo-maison` du consensus.
- Son poids dépend de l'horizon :

| Source | J+1 à J+3 | J+4 à J+7 | Au‑delà |
|---|---|---|---|
| Tempo maison | 0,6 | 0,45 | 0,3 |
| Calendrier Tempo EDF | 0,3 | 0,4 | 0,4 |
| Open DPE | 0,1 | 0,15 | 0,15 |
| Historique | 0,2 | 0,2 | 0,2 |

- La fiche d'un jour montre la jauge « Pourquoi, selon notre modèle » : l'indice prévu (médiane et intervalle 10–90 %) face aux seuils blanc et rouge, et la consommation nette prévue.
- Chaque prévision consensus est enregistrée (`forecast_log`) pour mesurer la fiabilité réelle au fil de l'hiver.

## 4. Limites

- **Rouges sous le régime PP** : approximation, faute de seuils publiés par RTE. Les signaux PP officiels (dès J-2) restent prioritaires.
- **Blancs** : la CRE indique que l'algorithme est « mis à jour à partir des données prospectives les plus récentes ». Des écarts sont possibles si RTE a changé ses paramètres.
- **Météo** : Open-Meteo est gratuit pour un usage non commercial (CC BY 4.0, quotas partagés par adresse IP). Une app commerciale demanderait une clé payante.
- **Pas de prise en compte** de la disponibilité du parc de production, des imports et exports, ni des signaux EcoWatt.

## 5. Données et crédits

- **Consommation, éolien, solaire** : RTE éCO2mix via [ODRÉ](https://odre.opendatasoft.com/explore/dataset/eco2mix-national-cons-def/) (définitif) et [temps réel](https://odre.opendatasoft.com/explore/dataset/eco2mix-national-tr/), Licence Ouverte.
- **Températures régionales, vent et rayonnement régionaux** (explorés, non retenus car trop lissés pour l'éolien) :
  - [températures régionales](https://odre.opendatasoft.com/explore/dataset/temperature-quotidienne-regionale/) ;
  - [rayonnement et vent à 100 m](https://odre.opendatasoft.com/explore/dataset/rayonnement-solaire-vitesse-vent-tri-horaires-regionaux/).
- **Météo** : [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Modèles utilisés :
  - archive ERA5 pour l'entraînement ;
  - ECMWF IFS 0,25° (prévisions passées) pour le test par horizon ;
  - ensemble ECMWF IFS (51 membres) en production.
- **Couleurs Tempo** : RTE. **Jours PP** : RTE, via [Jour Tempo](https://jourtempo.fr/api/).

Téléchargement des exports ODRÉ utilisés par `model/build.py` (à coller **en une fois**, depuis `model/`) :

```bash
mkdir -p data && cd data && B="https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets" && for d in eco2mix-national-cons-def eco2mix-national-tr; do curl -s -o $d.csv "$B/$d/exports/csv?select=date_heure,consommation,prevision_j1,eolien,solaire&where=date_heure%3E%3D%222014-01-01%22&delimiter=%3B"; done && for d in temperature-quotidienne-regionale rayonnement-solaire-vitesse-vent-tri-horaires-regionaux; do curl -s -o $d.csv "$B/$d/exports/csv?delimiter=%3B"; done && cd ..
```
