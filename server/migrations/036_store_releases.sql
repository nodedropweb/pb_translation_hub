-- Migration 036: Wann kam das neueste Release eines Moduls? (pb_store, Sortierung "Zuletzt aktualisiert")
--
-- Quelle: dieselben Composer-Daten von packages.drupal.org wie in 034 (extra.drupal.datestamp je Release). Neue Releases meldet
-- dort der Änderungsdienst (metadata/changes.json); store_scan_state merkt sich, bis wohin er gelesen ist.
-- Alle Module werden einmal neu gelesen, damit das Datum nicht erst nach 14 Tagen da ist.

ALTER TABLE store_dependency_state
  ADD COLUMN IF NOT EXISTS released_at INT UNSIGNED DEFAULT NULL,
  ADD KEY IF NOT EXISTS idx_dependency_state_released (released_at);

CREATE TABLE IF NOT EXISTS store_scan_state (
  name  VARCHAR(32) NOT NULL PRIMARY KEY,
  value VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

UPDATE store_dependency_state SET checked_at = '2000-01-01 00:00:00';
