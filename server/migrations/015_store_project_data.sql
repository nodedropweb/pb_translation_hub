-- Migration 015: Sprachunabhängige Projekt-Metadaten für das Modul pb_store (siehe STORE_DATA.md)
--
-- Personen und Organisationen sind eigene Datensätze, auf die Projekte verweisen: "Dave Reid" wird einmal
-- gepflegt und heißt in jeder Sprache gleich. Nur der Kurztext (store_project_texts) gilt je Sprache.
-- source = 'scraped' (automatisch geholt) oder 'manual' (von Hand). Von Hand gesetzte Werte überschreibt
-- die Automatik nie; locked = 1 schützt zusätzlich einzelne Datensätze.
-- Datensparsamkeit: nur Anzeigename, Profil-URL und Bild-URL, keine Bild-Kopien, keine E-Mail-Adressen.

CREATE TABLE IF NOT EXISTS store_people (
  username      VARCHAR(100) NOT NULL PRIMARY KEY,      -- drupal.org-Benutzername, z. B. dave-reid
  display_name  VARCHAR(190) NOT NULL,
  profile_url   VARCHAR(500) NULL,
  picture_url   VARCHAR(500) NULL,
  source        ENUM('scraped','manual') NOT NULL DEFAULT 'manual',
  locked        TINYINT(1)   NOT NULL DEFAULT 0,
  updated_by    INT          NULL,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_organizations (
  id            INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(190) NOT NULL,
  url           VARCHAR(500) NULL,
  logo_url      VARCHAR(500) NULL,
  source        ENUM('scraped','manual') NOT NULL DEFAULT 'manual',
  locked        TINYINT(1)   NOT NULL DEFAULT 0,
  updated_by    INT          NULL,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_store_organizations_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_project_people (
  machine_name  VARCHAR(64)  NOT NULL,
  username      VARCHAR(100) NOT NULL,
  position      INT          NOT NULL DEFAULT 0,
  source        ENUM('scraped','manual') NOT NULL DEFAULT 'manual',
  PRIMARY KEY (machine_name, username),
  KEY idx_store_project_people_user (username),
  CONSTRAINT fk_store_pp_person FOREIGN KEY (username) REFERENCES store_people (username) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_project_orgs (
  machine_name  VARCHAR(64)  NOT NULL,
  org_id        INT          NOT NULL,
  position      INT          NOT NULL DEFAULT 0,
  source        ENUM('scraped','manual') NOT NULL DEFAULT 'manual',
  PRIMARY KEY (machine_name, org_id),
  KEY idx_store_project_orgs_org (org_id),
  CONSTRAINT fk_store_po_org FOREIGN KEY (org_id) REFERENCES store_organizations (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_project_meta (
  machine_name  VARCHAR(64)  NOT NULL PRIMARY KEY,
  logo_url      VARCHAR(500) NULL,
  banner_url    VARCHAR(500) NULL,
  license       VARCHAR(190) NULL,
  homepage_url  VARCHAR(500) NULL,
  docs_url      VARCHAR(500) NULL,
  issues_url    VARCHAR(500) NULL,
  source_url    VARCHAR(500) NULL,
  donate_url    VARCHAR(500) NULL,
  demo_url      VARCHAR(500) NULL,
  hidden        TINYINT(1)   NOT NULL DEFAULT 0,        -- 1 = nicht im Store zeigen
  field_sources JSON         NULL,                      -- {"logo_url":"manual", ...}
  updated_by    INT          NULL,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_project_texts (
  machine_name  VARCHAR(64)  NOT NULL,
  langcode      VARCHAR(12)  NOT NULL,                  -- 'en' = Ausgangstext
  tagline       VARCHAR(300) NOT NULL DEFAULT '',
  PRIMARY KEY (machine_name, langcode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
