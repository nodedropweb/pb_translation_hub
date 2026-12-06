-- Migration 021: drupal.org-Benutzernummer (uid) der Personen für den Maintainer-Scan über /drupalorg-api/project-maintainers.
-- Nur eine technische Nummer, öffentlich wie das Profil. NULL, bis die Person das erste Mal über die Schnittstelle gesehen wurde.
ALTER TABLE store_people ADD COLUMN IF NOT EXISTS uid INT NULL AFTER username;
ALTER TABLE store_people ADD KEY IF NOT EXISTS idx_store_people_uid (uid);
