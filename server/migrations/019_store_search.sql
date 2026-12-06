-- Migration 019: Suchindex für den Store (siehe lib/storeSearch.js)
--
-- Je Projekt und Sprache eine Zeile mit Titel, Zusammenfassung und Klartext der Beschreibung (FULLTEXT),
-- dazu Metadaten für Filter und Ranking. Der Index wird aus `projects` und `translations` gebaut und
-- jederzeit neu aufgebaut; er enthält nichts, was nicht schon im Hub steht.

CREATE TABLE IF NOT EXISTS store_search_text (
  machine_name VARCHAR(255) NOT NULL,
  lang         VARCHAR(10)  NOT NULL DEFAULT 'en',
  title        VARCHAR(255) NOT NULL DEFAULT '',
  name_words   VARCHAR(255) NOT NULL DEFAULT '',   -- Kurzname mit Leerzeichen statt "_" (admin_toolbar → admin toolbar)
  summary      TEXT         NULL,
  body_text    MEDIUMTEXT   NULL,                  -- Klartext, gekürzt
  PRIMARY KEY (machine_name, lang),
  KEY idx_search_lang (lang),
  FULLTEXT KEY ft_title (title, name_words),
  FULLTEXT KEY ft_summary (summary),
  FULLTEXT KEY ft_body (body_text),
  FULLTEXT KEY ft_all (title, name_words, summary, body_text)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_search_meta (
  machine_name VARCHAR(255) NOT NULL,
  installs     INT          NOT NULL DEFAULT 0,
  semver_min   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  semver_max   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  revoked      TINYINT(1)   NOT NULL DEFAULT 0,    -- Sicherheitsabdeckung entzogen
  built_at     DATETIME     NOT NULL,
  PRIMARY KEY (machine_name),
  KEY idx_search_installs (installs)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_search_categories (
  machine_name  VARCHAR(255) NOT NULL,
  category_uuid CHAR(36)     NOT NULL,
  PRIMARY KEY (machine_name, category_uuid),
  KEY idx_search_cat (category_uuid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
