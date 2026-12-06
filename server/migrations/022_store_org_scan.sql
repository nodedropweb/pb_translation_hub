-- Migration 022: Automatische Erfassung der Unterstützer-Organisationen (pb_store, siehe STORE_DATA.md)
--
-- drupal.org kennt je Projekt die Organisationen als "Field Collection" (field_supporting_organizations); jeder Eintrag
-- verweist auf einen Organisations-Knoten mit Name, Adresse und Logo. Der Hub liest erst alle Projektlisten (50 je Abruf),
-- dann die Einträge, dann die Organisationen (je einmal, auch mit dem Logo) und schreibt Verweise in store_project_orgs.
--  - store_organizations.nid: Knotennummer der Organisation auf drupal.org (NULL bei von Hand angelegten).
--  - store_org_items: ein Eintrag je Field-Collection-Element (item_id), org_nid wird im zweiten Schritt gefüllt.
--  - store_org_state: Fortschritt der Listendurchläufe und Marken für Organisationen, die nicht gelesen werden konnten.
-- Von Hand gepflegte Organisationen und Verweise werden nie überschrieben.

ALTER TABLE store_organizations ADD COLUMN IF NOT EXISTS nid INT NULL AFTER id;
ALTER TABLE store_organizations ADD COLUMN IF NOT EXISTS checked_at DATETIME NULL;
ALTER TABLE store_organizations ADD UNIQUE KEY IF NOT EXISTS uq_store_organizations_nid (nid);

CREATE TABLE IF NOT EXISTS store_org_items (
  item_id       INT          NOT NULL PRIMARY KEY,
  project_nid   INT          NOT NULL,
  machine_name  VARCHAR(64)  NOT NULL,
  position      INT          NOT NULL DEFAULT 0,
  org_nid       INT          NULL,
  status        ENUM('pending','ok','gone') NOT NULL DEFAULT 'pending',
  KEY idx_store_org_items_project (machine_name),
  KEY idx_store_org_items_status (status),
  KEY idx_store_org_items_org (org_nid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS store_org_state (
  name        VARCHAR(60)  NOT NULL PRIMARY KEY,
  value       VARCHAR(200) NOT NULL DEFAULT '',
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
