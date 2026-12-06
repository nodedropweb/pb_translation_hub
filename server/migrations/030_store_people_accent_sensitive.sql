-- Migration 030: Benutzernamen der Personen unterscheiden Akzente
--
-- store_people.username (Primärschlüssel) und store_project_people.username hatten die Kollation utf8mb4_uca1400_ai_ci, die
-- Akzente ignoriert: "gabor-x", "gábor-x" und "gàbor-x" galten als dieselbe Person. INSERT IGNORE hätte die zweite still
-- verworfen und dem Projekt den falschen Maintainer zugeordnet. drupal.org kennt diese Namen als verschiedene Benutzer.
-- Neu: utf8mb4_uca1400_as_ci (Akzente zählen, Groß-/Kleinschreibung nicht). Die Kennungen sind klein geschrieben und
-- Zeichen für Zeichen dieselben wie bisher; es gehen keine Zeilen verloren. Der Fremdschlüssel muss kurz weg, weil beide
-- Spalten dieselbe Kollation haben müssen.

ALTER TABLE store_project_people DROP FOREIGN KEY IF EXISTS fk_store_pp_person;
ALTER TABLE store_people MODIFY username VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci NOT NULL;
ALTER TABLE store_project_people MODIFY username VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci NOT NULL;
ALTER TABLE store_project_people ADD CONSTRAINT fk_store_pp_person FOREIGN KEY (username) REFERENCES store_people (username) ON DELETE CASCADE ON UPDATE CASCADE;
