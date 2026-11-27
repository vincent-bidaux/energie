-- Couleurs officielles (RTE)
CREATE TABLE IF NOT EXISTS days (
  date TEXT PRIMARY KEY,
  color TEXT NOT NULL CHECK (color IN ('BLUE','WHITE','RED')),
  fallback INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Signaux PP (jours de période de pointe, mécanisme de capacité RTE)
CREATE TABLE IF NOT EXISTS pp (
  date TEXT PRIMARY KEY,
  is_pp INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Prévisions brutes par source externe
CREATE TABLE IF NOT EXISTS forecasts (
  source TEXT NOT NULL,
  date TEXT NOT NULL,
  color TEXT,
  p_blue REAL, p_white REAL, p_red REAL,
  note TEXT,
  temp REAL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (source, date)
);

-- Historique des prévisions consensus (pour mesurer la fiabilité plus tard)
CREATE TABLE IF NOT EXISTS forecast_log (
  date TEXT NOT NULL,
  horizon INTEGER NOT NULL,
  color TEXT NOT NULL,
  p_blue REAL, p_white REAL, p_red REAL,
  logged_on TEXT NOT NULL,
  PRIMARY KEY (date, horizon)
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER NOT NULL
);

-- Comptes (connexion par code envoyé par email)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_login INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS login_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS code_requests (
  email TEXT NOT NULL,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS code_requests_email ON code_requests(email, created_at);
CREATE INDEX IF NOT EXISTS code_requests_ip ON code_requests(ip, created_at);

-- Préférences synchronisées (JSON)
CREATE TABLE IF NOT EXISTS prefs (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Alertes email déjà envoyées
CREATE TABLE IF NOT EXISTS alert_log (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  color TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, date)
);
