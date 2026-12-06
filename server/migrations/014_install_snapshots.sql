-- Migration 014: Tägliche Messung der Install-Zahlen ("Hot" im Modul-Store, pb_store)
--
-- drupal.org liefert nur den aktuellen Wert (field_active_installs_total). Ein Trend braucht einen
-- Verlauf, den nur ein Server mit Speicher bilden kann. Der Hub liest einmal täglich die Liste der
-- Projekte (nach Installs sortiert, bis zu einer Mindestzahl) und speichert je Tag einen Wert.
-- Datensparsamkeit: nur Projektname, Tag, Zahl. Alles älter als 120 Tage wird gelöscht.

CREATE TABLE IF NOT EXISTS project_install_snapshots (
  machine_name  VARCHAR(64)  NOT NULL,
  day           DATE         NOT NULL,
  installs      INT UNSIGNED NOT NULL,
  PRIMARY KEY (machine_name, day),
  KEY idx_install_snapshots_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
