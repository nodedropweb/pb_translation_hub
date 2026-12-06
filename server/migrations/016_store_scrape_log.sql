-- Migration 016: Protokoll der automatischen Maintainer-Suche (pb_store, siehe STORE_DATA.md)
--
-- Je Projekt und Art ein Eintrag: wann zuletzt gelesen und welcher Stand des Projekts (`changed` von drupal.org)
-- dabei galt. So wird eine Projektseite nur erneut gelesen, wenn sich das Projekt geändert hat oder der Eintrag
-- alt ist. Datensparsamkeit: keine Inhalte, nur Zeitpunkt und Ergebnis.

CREATE TABLE IF NOT EXISTS store_scrape_log (
  machine_name  VARCHAR(64) NOT NULL,
  kind          VARCHAR(20) NOT NULL DEFAULT 'maintainers',
  scraped_at    DATETIME    NOT NULL,
  node_changed  VARCHAR(40) NULL,                       -- `changed` des Projekts beim Lesen
  status        ENUM('ok','empty','failed') NOT NULL,
  people_count  INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (machine_name, kind),
  KEY idx_store_scrape_log_at (scraped_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
