-- Migration 018: wöchentliche Nutzungszahlen aus drupal.org (/project/usage/<name>), siehe STORE_DATA.md
--
-- Je Projekt und Woche eine Zeile (Gesamtzahl über alle Versionszweige). Gibt dem "Gerade angesagt"-Trend sofort
-- eine Vergleichsbasis, statt wochenlang eigene Messungen abzuwarten. Nur Zahlen, keine Inhalte.

CREATE TABLE IF NOT EXISTS store_usage_history (
  machine_name VARCHAR(64) NOT NULL,
  week_start   DATE        NOT NULL,
  installs     INT         NOT NULL,
  PRIMARY KEY (machine_name, week_start),
  KEY idx_store_usage_week (week_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
