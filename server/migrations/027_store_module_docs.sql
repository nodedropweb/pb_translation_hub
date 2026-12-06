-- Migration 027: Anwendungsfälle und Stichwörter je Modul (Quelle: Drupal-AI/agent-module-documentation, MIT)
--
-- Das Repository https://github.com/Drupal-AI/agent-module-documentation (Marcus Johansson, Drupal-AI) beschreibt
-- jedes Drupal-11-Modul in drei Teilen (Kurzfassung, ausführliche Fassung, 15 bis 30 Anwendungsfälle in einfachen
-- Worten) und führt Stichwörter. Der Hub liest es (lib/agentDocs.js, scripts/import-agent-docs.js) und nutzt es für
--  - die Suche: Anwendungsfälle und Stichwörter gehen in den Index (lib/storeSearch.js),
--  - die Modulseite im Store: "Wofür kann ich das nutzen?" (GET /api/store/docs).
-- Die Texte sind von KI erzeugt und nicht gegengelesen; sie werden im Store so gekennzeichnet.
--  - store_module_docs: die englische Quelle, je Modul die neueste Versionslinie.
--  - store_module_docs_i18n: übersetzte Stichwörter und (auf Abruf) Anwendungsfälle je Sprache.

CREATE TABLE IF NOT EXISTS store_module_docs (
  machine_name   VARCHAR(255) NOT NULL,
  version        VARCHAR(20)  NOT NULL DEFAULT '',
  short_summary  TEXT         NULL,
  long_summary   MEDIUMTEXT   NULL,
  use_cases      MEDIUMTEXT   NULL,                 -- JSON-Liste
  keywords       TEXT         NULL,                 -- JSON-Liste
  source_commit  VARCHAR(40)  NOT NULL DEFAULT '',
  imported_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (machine_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_module_docs_i18n (
  machine_name   VARCHAR(255) NOT NULL,
  lang           VARCHAR(10)  NOT NULL,
  keywords       TEXT         NULL,                 -- JSON-Liste, übersetzt
  use_cases      MEDIUMTEXT   NULL,                 -- JSON-Liste, übersetzt (auf Abruf)
  translated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (machine_name, lang)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
