-- Migration 017: Bewertungen von Modulen durch Seiten, die den Store nutzen (pb_store, siehe STORE_DATA.md)
--
-- Eine Stimme (1 bis 5 Sterne) je Seite und Modul, später änderbar. Die Seite wird nur über eine zufällige Kennung erkannt,
-- die das Modul selbst erzeugt (keine Adresse, kein Name, keine IP). Gespeichert wird nur der SHA-256 der Kennung.
-- Reviewer können einzelne Stimmen ausblenden (hidden = 1). Der Durchschnitt wird erst ab 5 Stimmen öffentlich.

CREATE TABLE IF NOT EXISTS store_ratings (
  machine_name  VARCHAR(64) NOT NULL,
  site_hash     CHAR(64)    NOT NULL,                  -- sha256 der Kennung der Seite
  stars         TINYINT UNSIGNED NOT NULL,             -- 1 bis 5
  hidden        TINYINT(1)  NOT NULL DEFAULT 0,
  created_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (machine_name, site_hash),
  KEY idx_store_ratings_visible (machine_name, hidden),
  KEY idx_store_ratings_site (site_hash),
  KEY idx_store_ratings_recent (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
