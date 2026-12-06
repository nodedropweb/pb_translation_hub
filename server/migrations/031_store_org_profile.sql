-- Profilfelder der Organisationen (aus dem Organisations-Eintrag auf drupal.org, z. B. Drupal e.V.):
-- Kurzbeschreibung (reiner Text), Sitz und eigene Webseite. Werden nur bei automatisch eingelesenen, nicht
-- gesperrten Organisationen überschrieben; von Hand gepflegte Datensätze bleiben, wie sie sind.
ALTER TABLE store_organizations ADD COLUMN IF NOT EXISTS description TEXT NULL;
ALTER TABLE store_organizations ADD COLUMN IF NOT EXISTS headquarters VARCHAR(190) NULL;
ALTER TABLE store_organizations ADD COLUMN IF NOT EXISTS homepage_url VARCHAR(500) NULL;
