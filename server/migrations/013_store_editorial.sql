-- Migration 013: Redaktionelle Daten für das Modul pb_store ("Modul-Store")
--
-- Diese Daten gibt es bei drupal.org nirgends: Empfehlungen (Slider), deren Texte je Sprache und
-- Beschreibungen der Kategorien. Sie werden hier von Admins gepflegt und von pb_store über
-- GET /api/store/picks und GET /api/store/category-texts gelesen.
-- Datensparsamkeit: keine personenbezogenen Daten.

CREATE TABLE IF NOT EXISTS store_picks (
  machine_name  VARCHAR(64)  NOT NULL PRIMARY KEY,   -- Projekt auf drupal.org, z. B. metatag
  position      INT          NOT NULL DEFAULT 0,     -- Reihenfolge im Slider (klein = zuerst)
  banner_url    VARCHAR(500) NULL,                   -- https-Bild für den Slider (optional)
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_store_picks_position (position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_pick_texts (
  machine_name  VARCHAR(64)  NOT NULL,
  langcode      VARCHAR(12)  NOT NULL,               -- 'en' = Ausgangstext, sonst z. B. de, pt-br
  headline      VARCHAR(190) NOT NULL DEFAULT '',
  text          VARCHAR(500) NOT NULL DEFAULT '',
  PRIMARY KEY (machine_name, langcode),
  CONSTRAINT fk_store_pick_texts_pick FOREIGN KEY (machine_name) REFERENCES store_picks (machine_name) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_category_texts (
  category_uuid CHAR(36)     NOT NULL,               -- UUID des Begriffs auf drupal.org
  langcode      VARCHAR(12)  NOT NULL,
  description   VARCHAR(500) NOT NULL DEFAULT '',
  PRIMARY KEY (category_uuid, langcode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
