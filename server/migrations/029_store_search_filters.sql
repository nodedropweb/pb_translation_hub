-- Migration 029: Filter des Stores nach Sicherheitsabdeckung, Pflegestatus und Entwicklungsstand
--
-- Wie der Project Browser (drupal.org: security_coverage = covered, maintenance_status, development_status) kann der Store
-- die Liste einschränken. Der Hub merkt sich je Modul, ob es von der Sicherheitsrichtlinie abgedeckt (covered), gepflegt
-- (maintained) und in aktiver Entwicklung (active) ist. Welche Statuswerte "gepflegt" und "aktiv" heißen, liest der Hub beim
-- Indexbau von drupal.org (/drupalorg-api/project-browser-filters), nichts davon ist fest eingetragen.
-- NULL bedeutet "unbekannt" (die Statuslisten waren nicht erreichbar): solche Module fallen beim Filtern heraus.

ALTER TABLE store_search_meta ADD COLUMN IF NOT EXISTS covered    TINYINT(1) NULL;
ALTER TABLE store_search_meta ADD COLUMN IF NOT EXISTS maintained TINYINT(1) NULL;
ALTER TABLE store_search_meta ADD COLUMN IF NOT EXISTS active     TINYINT(1) NULL;
