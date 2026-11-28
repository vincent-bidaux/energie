// Schéma D1 du tableau de bord énergie. Créé à la volée (Workers Builds n'applique pas les migrations).
// Copie de référence : migrations/0002_energie.sql
export const SCHEMA = [
  // Électricité (Linky via Conso API) : une ligne par jour civil (heure de Paris)
  //   wh    : consommation du jour publiée par Enedis (Wh)
  //   curve : 48 créneaux de 30 min en Wh (JSON), créneau 0 = 00:00–00:30
  //   pmax  : puissance maximale atteinte (VA), pmax_at : heure "HH:MM"
  `CREATE TABLE IF NOT EXISTS e_elec (
    date TEXT PRIMARY KEY, wh INTEGER, curve TEXT, pmax INTEGER, pmax_at TEXT, src TEXT, updated_at INTEGER NOT NULL)`,
  // Gaz (Gazpar via GRDF) : une ligne par journée gazière
  `CREATE TABLE IF NOT EXISTS e_gas (
    date TEXT PRIMARY KEY, kwh REAL, m3 REAL, conv REAL, temp REAL, kind TEXT, src TEXT, updated_at INTEGER NOT NULL)`,
  // Météo journalière du lieu (Open-Meteo)
  `CREATE TABLE IF NOT EXISTS e_weather (
    date TEXT PRIMARY KEY, tmin REAL, tmax REAL, tmean REAL, updated_at INTEGER NOT NULL)`,
];

let ready = null;
export function ensureSchema(env) {
  if (!ready) ready = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => { ready = null; throw e; });
  return ready;
}
