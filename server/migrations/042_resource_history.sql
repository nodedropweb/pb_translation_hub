-- Migration 042: Ressourcenmonitor über Monate (Store-Bereich, "Ressourcen")
--
--  - store_resource_history: alle 5 Minuten je Bestandteil (Hub-App, Datenbank, LanguageTool, Webserver) Durchschnitt und
--    Spitze von Arbeitsspeicher und CPU, dazu der Netzverkehr der Hub-App. 400 Tage lang.
--  - store_resource_sizes: einmal am Tag der belegte Speicherplatz (Datenbank, Dateien, Profilbilder).
-- Nur technische Zahlen, keine Inhalte und keine Angaben zu Personen.

CREATE TABLE IF NOT EXISTS store_resource_history (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sampled_at  DATETIME     NOT NULL,
  component   VARCHAR(20)  NOT NULL,
  mem_avg_mb  INT          NOT NULL DEFAULT 0,
  mem_max_mb  INT          NOT NULL DEFAULT 0,
  cpu_avg_pct DECIMAL(8,2) NOT NULL DEFAULT 0,
  cpu_max_pct DECIMAL(8,2) NOT NULL DEFAULT 0,
  rx_kb       INT          NULL,
  tx_kb       INT          NULL,
  KEY idx_store_resource_history_at (sampled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_resource_sizes (
  day        DATE NOT NULL PRIMARY KEY,
  db_mb      INT  NOT NULL DEFAULT 0,
  files_mb   INT  NOT NULL DEFAULT 0,
  uploads_mb INT  NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
