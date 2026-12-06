-- Migration 020: Synonyme für die Suche des Stores (siehe lib/storeSearch.js)
--
-- Ein Suchwort in einer Sprache kann auf weitere Wörter (meist englische Modulnamen und Fachbegriffe) verweisen:
-- "kontaktformular" → "webform contact form". Die Tabelle wird beim ersten Start aus lib/searchSynonymsSeed.json
-- gefüllt und kann danach in der Datenbank (später in der Oberfläche) gepflegt werden.

CREATE TABLE IF NOT EXISTS store_search_synonyms (
  lang      VARCHAR(10)  NOT NULL,
  term      VARCHAR(60)  NOT NULL,
  expansion VARCHAR(255) NOT NULL,
  PRIMARY KEY (lang, term)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
