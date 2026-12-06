-- Migration 023: Einstellungen und Verlauf der automatischen Läufe im Store-Bereich (Maintainer, Organisationen)
--
-- Bisher stand "an/aus" in Umgebungsvariablen (STORE_MAINTAINER_SCRAPE, STORE_ORG_SCAN). Jetzt steht es hier und lässt
-- sich im Store-Bereich unter "Läufe" ändern, ohne Neustart. Gibt es für einen Lauf noch keine Zeile, gelten die
-- Vorgaben im Code (an, immer, 10 s Pause, Umgebungsvariablen als Rückfall).
--  - mode: 'always' (immer, wenn etwas zu tun ist) oder 'windows' (nur in den Zeitfenstern).
--  - windows: JSON-Liste [{days:[1..7 = Mo..So], from:"HH:MM", to:"HH:MM"}], Zeiten in `timezone`.
--  - delay_seconds: Pause zwischen zwei Abrufen bei drupal.org; nie unter 10 (Crawl-delay der robots.txt).

CREATE TABLE IF NOT EXISTS store_scrape_settings (
  kind           VARCHAR(20)  NOT NULL PRIMARY KEY,
  enabled        TINYINT(1)   NOT NULL DEFAULT 1,
  mode           ENUM('always','windows') NOT NULL DEFAULT 'always',
  windows        TEXT         NULL,
  timezone       VARCHAR(60)  NOT NULL DEFAULT 'Europe/Berlin',
  delay_seconds  INT          NOT NULL DEFAULT 10,
  batch          INT          NOT NULL DEFAULT 200,
  updated_by     INT          NULL,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Verlauf: ein Eintrag je beendetem Lauf (die letzten 200 bleiben).
CREATE TABLE IF NOT EXISTS store_scrape_runs (
  id           INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind         VARCHAR(20)  NOT NULL,
  started_at   DATETIME     NOT NULL,
  ended_at     DATETIME     NOT NULL,
  trigger_type ENUM('auto','manual') NOT NULL DEFAULT 'auto',
  stopped      VARCHAR(30)  NULL,
  result       TEXT         NULL,
  KEY idx_store_scrape_runs_kind (kind, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
