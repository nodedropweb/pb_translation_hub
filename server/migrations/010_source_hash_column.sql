-- Migration 010: Stored generated column für den Quelltext-Hash (Stale-Erkennung).
--
-- Bisher berechnete jede Listen-/Zähl-Abfrage MD5(CONCAT(JSON_EXTRACT(...))) über
-- alle ~41k Zeilen samt großem JSON-Blob (siehe 008: dasselbe Problem bei semver).
-- Die Formel entspricht exakt der bisherigen Stale-Prüfung und der Berechnung
-- im Backend (title + body.summary + body.value), jetzt einmalig beim Schreiben.
--
-- Hinweis: ADD COLUMN ... STORED baut die Tabelle um (einmalig, bei ~41k Zeilen
-- und ~500 MB grob ein bis zwei Minuten). Der Server läuft währenddessen.

ALTER TABLE projects
  ADD COLUMN src_hash CHAR(32)
    AS (MD5(CONCAT(
      IFNULL(JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.title')), ''),
      IFNULL(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.summary')), 'null'), ''),
      IFNULL(JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.value')), '')
    ))) STORED;

CREATE INDEX idx_projects_src_hash ON projects (src_hash);

-- Beschleunigt Status-Joins/Zähler pro Sprache.
CREATE INDEX idx_translations_lang_reviewed ON translations (langcode, is_reviewed);
