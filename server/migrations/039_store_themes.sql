-- Migration 039: Themes für den Store (pb_store). Eigene Tabellen: Die Suche und die Listen der Module bleiben, wie sie sind.
--
-- store_themes: eine Zeile je Theme aus der Projektliste von drupal.org (lib/themes.js, syncThemes).
-- store_theme_usage: Zahl der Websites, aus den Projektlisten von api-d7, die der Organisations-Lauf ohnehin holt.
-- store_theme_releases: neuestes Release und passende Drupal-Versionen, aus packages.drupal.org.
-- Drei Tabellen, weil jede Quelle in ihrem eigenen Takt kommt und nichts auf die andere warten soll.

CREATE TABLE IF NOT EXISTS store_themes (
  machine_name VARCHAR(64)   NOT NULL,
  title        VARCHAR(255)  NOT NULL,
  summary      VARCHAR(1000) NOT NULL DEFAULT '',
  body_text    TEXT          NULL,
  covered      TINYINT(1)    NOT NULL DEFAULT 0,
  revoked      TINYINT(1)    NOT NULL DEFAULT 0,
  maintained   TINYINT(1)    NULL,
  active       TINYINT(1)    NULL,
  created      DATETIME      NULL,
  seen_at      DATETIME      NOT NULL,
  PRIMARY KEY (machine_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_theme_usage (
  machine_name VARCHAR(64)  NOT NULL,
  installs     INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at   DATETIME     NOT NULL,
  PRIMARY KEY (machine_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_theme_releases (
  machine_name VARCHAR(64)     NOT NULL,
  version      VARCHAR(40)     NOT NULL DEFAULT '',
  status       VARCHAR(10)     NOT NULL DEFAULT 'ok',
  semver_min   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  semver_max   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  released_at  INT UNSIGNED    NULL,
  checked_at   DATETIME        NOT NULL,
  PRIMARY KEY (machine_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
