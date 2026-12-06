-- Migration 012: Welche Websites nutzen das Modul pb_localizer?
--
-- pb_localizer sendet bei jeder Anfrage an den Hub den Header `X-PB-Site-Url` (nur Schema + Host der Website,
-- abschaltbar im Modul). Der Hub zählt daraus je Website: erste/letzte Anfrage, Anfragen pro Tag, Sprachen.
-- Datensparsamkeit (so steht es in der README des Moduls): KEINE IP-Adressen, KEINE Besucherdaten;
-- Anfragen ohne Header werden nur als Summe unter site_host = '' gezählt; alles ältere als 90 Tage wird gelöscht.

CREATE TABLE IF NOT EXISTS site_usage_sites (
  site_host       VARCHAR(190) NOT NULL PRIMARY KEY,  -- z. B. https://example.com  ('' = ohne Kennung)
  first_seen      DATETIME NOT NULL,
  last_seen       DATETIME NOT NULL,
  total_requests  BIGINT NOT NULL DEFAULT 0,
  languages       VARCHAR(255) NOT NULL DEFAULT '',   -- Komma-Liste, z. B. de,fr
  KEY idx_site_usage_last_seen (last_seen)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS site_usage_daily (
  site_host  VARCHAR(190) NOT NULL,
  day        DATE NOT NULL,
  requests   INT NOT NULL DEFAULT 0,
  PRIMARY KEY (site_host, day),
  KEY idx_site_usage_daily_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
