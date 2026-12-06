-- Migration 024: Tagesbericht, Push-Benachrichtigungen und Ressourcen-Messwerte (Store-Bereich, "Läufe")
--
--  - store_report_settings: eine Zeile (id = 1): Bericht an/aus, Uhrzeit, Zeitzone, Sprache der Nachricht, Datum des letzten Versands.
--  - store_push_keys: eine Zeile (id = 1): VAPID-Schlüssel für Web-Push, beim ersten Gebrauch erzeugt (kein Eintrag in der Konfiguration nötig).
--  - store_push_subscriptions: ein Eintrag je Gerät (Browser) eines Admins, das Nachrichten bekommen will.
--  - store_resource_samples: alle 5 Minuten ein Messwert (RAM, CPU, Last, Platz, Datenbankgröße), 14 Tage lang.
-- Datensparsamkeit: keine Inhalte, nur technische Zahlen und die Adressen der Geräte, die der Browser dafür vergibt.

CREATE TABLE IF NOT EXISTS store_report_settings (
  id             TINYINT      NOT NULL PRIMARY KEY,
  enabled        TINYINT(1)   NOT NULL DEFAULT 0,
  send_time      CHAR(5)      NOT NULL DEFAULT '08:00',
  timezone       VARCHAR(60)  NOT NULL DEFAULT 'Europe/Berlin',
  lang           CHAR(2)      NOT NULL DEFAULT 'de',
  last_sent_date DATE         NULL,
  updated_by     INT          NULL,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_push_keys (
  id          TINYINT      NOT NULL PRIMARY KEY,
  public_key  VARCHAR(200) NOT NULL,
  private_key VARCHAR(200) NOT NULL,
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_push_subscriptions (
  id           INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id      INT          NOT NULL,
  endpoint_hash CHAR(64)    NOT NULL,
  endpoint     TEXT         NOT NULL,
  p256dh       VARCHAR(200) NOT NULL,
  auth         VARCHAR(100) NOT NULL,
  label        VARCHAR(120) NULL,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_ok_at   DATETIME     NULL,
  fail_count   INT          NOT NULL DEFAULT 0,
  UNIQUE KEY uq_store_push_endpoint (endpoint_hash),
  KEY idx_store_push_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_resource_samples (
  id            INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sampled_at    DATETIME     NOT NULL,
  node_rss_mb   INT          NOT NULL DEFAULT 0,
  node_cpu_pct  DECIMAL(6,2) NOT NULL DEFAULT 0,
  loop_p99_ms   DECIMAL(8,2) NOT NULL DEFAULT 0,
  load1         DECIMAL(6,2) NOT NULL DEFAULT 0,
  mem_used_mb   INT          NOT NULL DEFAULT 0,
  mem_total_mb  INT          NOT NULL DEFAULT 0,
  disk_free_gb  DECIMAL(8,1) NOT NULL DEFAULT 0,
  disk_total_gb DECIMAL(8,1) NOT NULL DEFAULT 0,
  db_size_mb    INT          NOT NULL DEFAULT 0,
  db_threads    INT          NOT NULL DEFAULT 0,
  KEY idx_store_resource_samples_at (sampled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
