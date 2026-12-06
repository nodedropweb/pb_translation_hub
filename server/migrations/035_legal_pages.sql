-- Migration 035: Impressum und Datenschutzerklärung des Hubs, je Sprache (siehe lib/legalPages.js)
--
-- Die Texte pflegt ein Administrator unter "Verwaltung". Angezeigt (und in der Fußzeile verlinkt) wird nur, was
-- veröffentlicht ist.

CREATE TABLE IF NOT EXISTS legal_pages (
  page       VARCHAR(20)  NOT NULL,             -- 'imprint' | 'privacy'
  lang       VARCHAR(10)  NOT NULL,             -- 'de' | 'en'
  title      VARCHAR(200) NOT NULL DEFAULT '',
  body       MEDIUMTEXT   NOT NULL,             -- wie eingegeben: HTML oder einfacher Text
  published  TINYINT(1)   NOT NULL DEFAULT 0,
  updated_by INT          NULL,
  updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (page, lang)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
