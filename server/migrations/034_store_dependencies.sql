-- Migration 034: Welche Module bauen auf welchen anderen auf? (pb_store, "Erweiterungen zu diesem Modul")
--
-- Quelle: die Composer-Daten von packages.drupal.org (require), je Modul das neueste stabile Release.
-- store_module_requires  Modul → benötigtes drupal.org-Projekt (oder Untermodul, siehe store_package_aliases)
-- store_package_aliases  Paketname eines Untermoduls → Projekt, zu dem es gehört
-- store_dependency_state wann ein Modul zuletzt gelesen wurde (für das erneute Lesen)

CREATE TABLE IF NOT EXISTS store_module_requires (
  machine_name  VARCHAR(64) NOT NULL,
  requires_name VARCHAR(64) NOT NULL,
  PRIMARY KEY (machine_name, requires_name),
  KEY idx_module_requires_target (requires_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_package_aliases (
  package_name VARCHAR(64) NOT NULL PRIMARY KEY,
  project_name VARCHAR(64) NOT NULL DEFAULT '',   -- leer: gelesen, aber keinem Projekt zuzuordnen
  checked_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_package_aliases_project (project_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_dependency_state (
  machine_name VARCHAR(64) NOT NULL PRIMARY KEY,
  version      VARCHAR(40) NOT NULL DEFAULT '',
  status       ENUM('ok','none','failed') NOT NULL DEFAULT 'ok',
  checked_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dependency_state_checked (checked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
