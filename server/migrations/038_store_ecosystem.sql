-- Migration 038: Welche Module ordnen die Betreuer welchem Projekt zu? (pb_store, "Erweiterungen zu diesem Modul")
--
-- Quelle: das Feld field_project_ecosystem in den Projektlisten von api-d7, die der Organisations-Lauf ohnehin holt
-- (orgScraper.js). Eine Zeile heißt: Die Betreuer von machine_name haben es als verwandt mit dem Projekt target_nid markiert
-- oder als dessen Erweiterung.

CREATE TABLE IF NOT EXISTS store_project_ecosystem (
  machine_name VARCHAR(64)  NOT NULL,
  target_nid   INT UNSIGNED NOT NULL,
  PRIMARY KEY (machine_name, target_nid),
  KEY idx_project_ecosystem_target (target_nid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
