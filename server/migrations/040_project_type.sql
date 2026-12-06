-- Migration 040: Art eines Projekts (Modul, Theme, Distribution, …) für den Umschalter "Module / Themes" der Redaktion.
-- Wie bei 008 und 010 eine gespeicherte Spalte: Aus dem JSON gelesen, kostet die Frage sonst bei jeder Liste Sekunden.
-- ADD COLUMN ... STORED baut die Tabelle einmal um (rund 63.000 Zeilen, grob ein bis drei Minuten).

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS project_type VARCHAR(40)
    AS (IFNULL(JSON_UNQUOTE(JSON_EXTRACT(data, '$.type')), '')) STORED;

CREATE INDEX IF NOT EXISTS idx_projects_type ON projects (project_type, machine_name);
