# Tempo : règles, sources de données et méthode de prévision

Dernière vérification : 27 novembre 2026. Tempo (cette app) n'est affiliée ni à EDF ni à RTE.

## 1. Les règles de l'option Tempo

| Règle | Détail | Source |
|---|---|---|
| Saison | Du **1er septembre au 31 août** | [Connaissance des Énergies](https://www.connaissancedesenergies.org/questions-et-reponses-energies/fourniture-delectricite-quest-ce-que-loption-tempo) |
| Quotas | **22 rouges, 43 blancs, 300 bleus** (301 les saisons bissextiles, vérifié sur 2015-16, 2019-20 et 2023-24). Le nombre de rouges est fixé par l'arrêté du 26 juillet 2013. | [EDF](https://particulier.edf.fr/fr/accueil/facture-et-contrat/contrat/consulter-les-jours-ejp-et-tempo/option-tempo/details-de-l-option.html), données RTE |
| Journée Tempo | De **6 h à 6 h** le lendemain. Heures creuses 22 h–6 h, pleines 6 h–22 h. Les heures creuses qui suivent un jour rouge (0 h–6 h) restent au tarif rouge, même un jour férié. | [Selectra](https://selectra.info/energie/fournisseurs/edf/tempo), [Hello Watt](https://www.hellowatt.fr/blog/cre-reforme-tempo-novembre-2026/) |
| Dimanche | Toujours **bleu** | EDF |
| Samedi | Bleu ou blanc, **jamais rouge** | EDF |
| Blancs | Toute l'année sauf le dimanche | EDF |
| Rouges | Du **1er novembre au 31 mars**, du lundi au vendredi, **jamais un jour férié national**. Au plus 5 de suite. | EDF |
| 24 et 31 décembre | **Jamais rouges** depuis le 1er novembre 2026 | [Délibération CRE n° 2026-189 du 21/10/2026](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/261021_2026-189_algorithme_de_tirage_jours_Tempo.pdf) |
| Publication | RTE publie la couleur du lendemain **la veille à 10 h 30**. Seule cette publication fait foi. À partir du 1er novembre 2027, un rouge pourra être publié dès J-2. | [Selectra](https://selectra.info/energie/actualites/marche/tempo-couleur-demain-pre-signalement-rte-8h), délibération CRE |

### La réforme de l'hiver 2026-2027 (délibération CRE du 21 octobre 2026)

- Les **jours rouges** sont tirés avec la méthode des **jours de période de pointe (PP)** du mécanisme de capacité. La CRE écrit qu'un jour PP correspondra à un jour rouge Tempo.
- RTE publie les jours PP **dès J-2 avant 12 h** quand c'est possible, et au plus tard la veille à 9 h 30. Une décision PP publiée n'est jamais annulée. Un PP connu à J-2 annonce donc un rouge à J-2. Il y a deux exceptions : un PP déclenché par EcoWatt après 10 h 30 la veille, et les 24 et 31 décembre.
- Le PP du 26 novembre 2026 correspond bien au premier rouge Tempo de la saison.
- Les **jours blancs** sont toujours tirés par l'ancien algorithme (voir § 3).
- Un **tunnel mensuel** encadre le cumul des rouges depuis le 1er novembre ([note RTE du 18/11/2026](https://www.services-rte.com/files/live/sites/services-rte/files/methode_selection_jourspp_2026-11-18.pdf)) :

| Fin de | Min | Courbe guide | Max |
|---|---|---|---|
| Novembre | 0 | 1 | 3 |
| Décembre | 6 | 6 | 6 |
| Janvier | 13 | 16 | 19 |
| Février | 20 | 21 | 22 |
| Mars | 22 | 22 | 22 |

## 2. Sources de données utilisées par l'app

| Usage | Source | Accès | Crédit et licence |
|---|---|---|---|
| Couleurs officielles J et J+1 | RTE, Portail Services : `https://www.services-rte.com/cms/open_data/v1/tempoLight` | JSON public, sans clé (non documenté) | [Calendrier Tempo RTE](https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/calendrier-des-offres-de-fourniture-de-type-tempo.html) |
| Historique par saison, depuis 2014-2015 | RTE : `…/cms/open_data/v1/tempo?season=2025-2026` | JSON public, sans clé | RTE. Données aussi sur [data.gouv.fr « Tempo Like Supply Contract »](https://www.data.gouv.fr/datasets/tempo-like-supply-contract) |
| Jours PP (rouge annoncé jusqu'à J-2) | RTE : `https://www.services-rte.com/api/public/signalsPp` | JSON public, sans clé | [Signaux PP](https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/signaux-pp.html) |
| Repli si RTE ne répond pas | [Jour Tempo](https://jourtempo.fr/api/) : `https://jourtempo.fr/api/v1/tempo.json` | JSON, sans clé, CORS ouvert. Au plus un appel toutes les 10 min. | « RTE, via Jour Tempo » |
| Prévisions J+2 à J+15 | [Calendrier Tempo EDF](https://www.calendrier-tempo.fr/api-tempo) : `/api/predictions` | JSON, sans clé | **CC BY 4.0**, citer calendrier-tempo.fr avec un lien |
| Prévisions J+1 à J+9 | [Open DPE](https://open-dpe.fr/tempo-forecast/) : `https://open-dpe.fr/assets/tempo_days_lite.json` | JSON, sans clé | Page sous CC BY 4.0 |
| Notre modèle | Météo [Open-Meteo](https://open-meteo.com/) (ensemble ECMWF) et éCO2mix RTE via [ODRÉ](https://odre.opendatasoft.com/) | JSON, sans clé | Open-Meteo CC BY 4.0, RTE Licence Ouverte |
| Prix du kWh | Grille du tarif réglementé au 1er août 2026 | — | [EDF](https://particulier.edf.fr/fr/accueil/guide-energie/electricite/prix-electricite-fournisseurs.html), [Moneyvox](https://www.moneyvox.fr/energie/actualites/110948/electricite-ce-qui-va-changer-pour-les-jours-rouges-de-option-tempo-edf-et-des-eld), [Quelle Énergie](https://www.quelleenergie.fr/energie/fournisseurs-electricite/tempo-edf) |

Prix TTC au 1er août 2026, identiques quelle que soit la puissance :

| Couleur | Heures creuses | Heures pleines |
|---|---|---|
| Bleu | 0,1356 € | 0,1654 € |
| Blanc | 0,1536 € | 0,1921 € |
| Rouge | 0,1615 € | 0,7295 € |

Le tarif réglementé est révisé chaque 1er février et 1er août. Il faut alors mettre à jour `src/tariffs.js`.

### Autres sources connues mais non utilisées

- **API officielle RTE « Tempo Like Supply Contract »** ([data.rte-france.com](https://data.rte-france.com/catalog/-/api/consumption/Tempo-Like-Supply-Contract/v1.1)) : OAuth2 obligatoire, ne couvre que J+1.
- **[api-couleur-tempo.fr](https://www.api-couleur-tempo.fr/)** (Jean-Baptiste Romain, [code](https://github.com/jbromain/rte-tempo)) : couleurs J et J+1, sans clé. Très utilisée en domotique.
- **[Kelwatt](https://www.kelwatt.fr/fournisseurs/edf/tempo/previsions-jours-rouges-blancs)** et **[fournisseurs-electricite.com](https://www.fournisseurs-electricite.com/fournisseurs/edf/tarifs/tempo/prevision)** : prévisions à 7 et 9 jours, en HTML seulement, sans API.
- **[tempo.lhoir.me](https://tempo.lhoir.me)** : API, ICS et RSS, sous licence CC BY-NC.
- Intégrations Home Assistant : [hekmon/rtetempo](https://github.com/hekmon/rtetempo), [tartempio/TempoVision](https://github.com/tartempio/TempoVision), [ha-calendrier-tempo](https://github.com/thomasissa-png/ha-calendrier-tempo).
- Projet ouvert de prévision : [neodatsu/previs_edf_tempo](https://github.com/neodatsu/previs_edf_tempo). Il utilise les constantes simplifiées de 2014-2015, que RTE dit périmées.

## 3. Comment RTE choisit les couleurs

### Blancs : algorithme historique (toujours en vigueur)

Source : RTE, « [Méthode de choix des jours Tempo](https://www.services-rte.com/files/live/sites/services-rte/files/M%C3%A9thode%20de%20choix%20des%20jours%20Tempo%20indice%202.pdf) », indice 2 du 07/01/2025.

- Consommation nette : C_nette = consommation − (éolien + solaire), sommée de 6 h à 6 h.
- Normalisation sur un an glissant :
  `C_std = (C_nette − q0,4) / ((q0,8 − q0,4) · e^(−γ·(q_temp0,3 − κ)))`, avec γ = −0,1176 et κ = 8,3042 °C.
- Seuils :
  - `Seuil_Blanc+Rouge = 4,00 − 0,015 · JourTempo − 0,026 · Stock(Blanc+Rouge)`
  - `Seuil_Rouge = 3,15 − 0,010 · JourTempo − 0,031 · Stock(Rouge)`
- Décision : rouge si C_std > Seuil_Rouge, sinon blanc si C_std > Seuil_Blanc+Rouge, sinon bleu. Les contraintes du § 1 s'appliquent dans tous les cas.

### Rouges : méthode PP (depuis le 1er novembre 2026)

Sources : notes RTE du [30/09/2026](https://www.services-rte.com/files/live/sites/services-rte/files/methode_selection_jourspp_2026-09-30.pdf) et du [18/11/2026](https://www.services-rte.com/files/live/sites/services-rte/files/methode_selection_jourspp_2026-11-18.pdf).

- Grandeur comparée : la **pointe horaire** de la consommation résiduelle prévue (consommation − éolien − solaire).
- Elle est comparée à un seuil en MW qui dépend du jour et du nombre de PP restant à tirer. Ce seuil est calibré sur 200 scénarios climatiques, puis ajusté vers la courbe guide.
- RTE n'a pas publié les tableaux de seuils ni les coefficients λ1 et λ2. On ne peut donc pas reproduire exactement l'algorithme.

**RTE ne publie aucune probabilité de couleur.** Sa seule annonce anticipée est le signal PP.

## 4. La prévision de l'app (« consensus »)

Pour chaque jour non publié, de J+1 à J+15 (`src/forecast.js`) :

1. **Règles.** On ne garde que les couleurs possibles : dimanche bleu, samedi jamais rouge, rouge seulement du 1/11 au 31/03 en semaine, hors fériés et hors 24 et 31 décembre. Les quotas restants et le plafond du tunnel mensuel sont aussi appliqués.
2. **Signal PP.** Si RTE a annoncé un jour PP, le jour est rouge à 97 %.
3. **Moyenne pondérée** des probabilités, avec un poids qui dépend de l'horizon :
   - **Tempo maison**, notre modèle (poids 0,6 → 0,3) : reproduction de l'algorithme RTE à partir d'une météo d'ensemble ECMWF, voir **[MODELE.md](MODELE.md)** ;
   - Calendrier Tempo EDF (poids 0,3 → 0,4) ;
   - Open DPE (poids 0,1 → 0,15) ;
   - **tendance historique** (poids 0,2) : fréquence de chaque couleur à ± 10 jours de la même date, pour le même type de jour (semaine, samedi, dimanche, férié), sur les saisons complètes depuis 2014-2015.
4. On renormalise sur les couleurs possibles. La couleur affichée est la plus probable, et la confiance est sa probabilité.

Au-delà de J+15, le calendrier affiche une **tendance** :

- pour les blancs : la fréquence historique ;
- pour les rouges : les rouges attendus d'après la courbe guide RTE, répartis sur les jours éligibles du mois.

Ce n'est pas une prévision.

Chaque prévision quotidienne est enregistrée (table `forecast_log`) pour mesurer plus tard la fiabilité de l'app à chaque horizon.

### Fiabilité des prévisionnistes (repères)

L'agent de recherche a recalculé la justesse de Calendrier Tempo EDF à partir de son [historique publié](https://www.calendrier-tempo.fr/historique-previsions.csv) : 285 jours, du 16/02 au 27/11/2026.

| Horizon | Justesse globale | Jours non bleus bien prévus |
|---|---|---|
| J-1 | 95 % | 21/33 |
| J-3 | 93 % | 15/33 |
| J-7 | 89 % | 15/33 |

Un prédicteur naïf « toujours bleu » obtiendrait 88 %. Il faut donc juger une prévision sur les jours blancs et rouges.

Les sources divergent souvent. Le 27/11/2026, pour le lundi 30/11 :

- Calendrier Tempo EDF : rouge 47 % ;
- Kelwatt : blanc 54 % ;
- Open DPE : blanc 98 %.

Le même jour, Open DPE donnait le 28/11 bleu, alors que la couleur officielle publiée est blanche. C'est pourquoi son poids est plus faible.

## 5. Prévision maison

C'est fait : voir **[MODELE.md](MODELE.md)**. À J+1, sur les hivers 2024-2026, le modèle voit 87 % des jours non bleus.

Pistes d'amélioration :

- **Données ouvertes sans clé** :
  - consommation prévue J et J+1 sur [ODRÉ éCO2mix](https://odre.opendatasoft.com/explore/dataset/eco2mix-national-tr/) ;
  - météo d'ensemble ECMWF à 10 jours sur [Open-Meteo](https://open-meteo.com/). L'usage est non commercial, et le quota est partagé par IP : il faut mettre en cache.
- **Avec un compte RTE gratuit (OAuth2)** :
  - consommation hebdomadaire J+3 à J+9 ;
  - prévisions éolien et solaire (Generation Forecast v2).
- Idée : estimer la pointe résiduelle avec l'ensemble météo, puis la comparer à l'historique des jours PP (`pp-jours.csv` de [Jour Tempo](https://jourtempo.fr/api/), depuis 2017).
