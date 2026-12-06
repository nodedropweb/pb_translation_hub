-- Migration 041: Drupal-Versionen der Themes nur noch aus stabilen Releases.
--
-- Bisher zählten auch Betas und Dev-Stände: ein Theme, dessen einzige Version für Drupal 11 eine Beta war, erschien im Store als
-- "für Drupal 11". lib/themes.js (releaseInfo) wertet jetzt nur stabile Releases aus. Damit die Paketdateien aller Themes neu
-- gelesen werden (der Lauf für die Release-Daten tut das nach dem Alter), gilt der gespeicherte Stand als veraltet.

UPDATE store_theme_releases SET checked_at = '2000-01-01 00:00:00';
