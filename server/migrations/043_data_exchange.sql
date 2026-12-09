-- Migration 043: Datenabgleich zwischen Hubs (lib/dataExchange.js)
--
-- Merkt sich je übernommenem Eintrag, wie er beim Übernehmen aussah. Steht der Eintrag noch genauso da, darf ein neuerer
-- Stand vom Ausgangs-Hub ihn ersetzen; wurde er hier geändert, bleibt er. Unter kind '_file' steht, welche Fassung jeder
-- Datei schon eingelesen ist.

CREATE TABLE IF NOT EXISTS store_exchange_state (
  kind      VARCHAR(40) NOT NULL,
  item_key  CHAR(40)    NOT NULL,
  hash      CHAR(64)    NOT NULL,
  PRIMARY KEY (kind, item_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
