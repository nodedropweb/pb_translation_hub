-- Migration 037: Stichwörter je Modul einzeln (pb_store, Filter nach Anwendungsfall).
--
-- Quelle: die englischen Stichwörter aus store_module_docs (automatisch erzeugt, siehe agentDocs.js). Der Import hält die Tabelle
-- aktuell; hier wird sie einmal aus dem vorhandenen Bestand gefüllt.

CREATE TABLE IF NOT EXISTS store_module_keywords (
  machine_name VARCHAR(255) NOT NULL,
  keyword      VARCHAR(60)  NOT NULL,
  PRIMARY KEY (machine_name, keyword),
  KEY idx_module_keywords_keyword (keyword)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO store_module_keywords (machine_name, keyword)
SELECT d.machine_name, LOWER(TRIM(j.keyword))
  FROM store_module_docs d,
       JSON_TABLE(d.keywords, '$[*]' COLUMNS (keyword VARCHAR(255) PATH '$')) j
 WHERE CHAR_LENGTH(TRIM(j.keyword)) BETWEEN 2 AND 60;
