-- Profilbilder und Namen aktuell halten (lib/profileRefresh.js): wann ein Profil zuletzt gelesen wurde und ob ein
-- Modul ein kaputtes Bild gemeldet hat. Als Startwert gilt der Zeitpunkt der letzten Änderung des Datensatzes, damit
-- nach dem Einspielen nicht alle Profile gleichzeitig fällig sind.
ALTER TABLE store_people ADD COLUMN IF NOT EXISTS profile_checked_at DATETIME NULL;
ALTER TABLE store_people ADD COLUMN IF NOT EXISTS refresh_requested_at DATETIME NULL;
UPDATE store_people SET profile_checked_at = updated_at, updated_at = updated_at WHERE profile_checked_at IS NULL;
ALTER TABLE store_people ADD INDEX IF NOT EXISTS idx_store_people_refresh (refresh_requested_at, profile_checked_at);
