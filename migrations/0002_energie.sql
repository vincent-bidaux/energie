-- Tableau de bord énergie (energie.abpq.cc/dashboard)
-- Ces tables sont aussi créées automatiquement par le Worker (src/energie/schema.js).
CREATE TABLE IF NOT EXISTS e_elec (
  date TEXT PRIMARY KEY, wh INTEGER, curve TEXT, pmax INTEGER, pmax_at TEXT, src TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS e_gas (
  date TEXT PRIMARY KEY, kwh REAL, m3 REAL, conv REAL, temp REAL, kind TEXT, src TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS e_weather (
  date TEXT PRIMARY KEY, tmin REAL, tmax REAL, tmean REAL, updated_at INTEGER NOT NULL
);
