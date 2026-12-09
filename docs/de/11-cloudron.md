# 11. Der Hub auf Cloudron

[Zurück zur Übersicht](README.md)

Der Hub läuft auch als [Cloudron](https://www.cloudron.io/)-App. Das Paket liegt in einem eigenen Repository, [`pb_translation_hub-cloudron`](https://github.com/nodedropweb/pb_translation_hub-cloudron). Es baut den Quellcode des Hubs (als Git-Submodul) zu einem einzigen Image.

## Was anders ist als bei Docker Compose

| Thema | Docker Compose (dieses Repository) | Cloudron |
|---|---|---|
| Datenbank | MariaDB-11.8-Container | das **MySQL**-Addon (MySQL 8.4) |
| Oberfläche | nginx-Container mit der SvelteKit-App | der Node.js-Server liefert sie aus (`SERVE_CLIENT_DIR`) |
| Einstellungen | `server/.env`, `.env` | Umgebung, die `start.sh` aus den Cloudron-Addons, `/app/data/config.env` und `/app/data/secrets.env` zusammenstellt |
| Daten | `server/data`, `server/uploads` | Links nach `/app/data` (Addon `localstorage`, Teil des Cloudron-Backups) |
| Rechtschreibprüfung | LanguageTool-Container | optionaler externer Server (`LANGUAGETOOL_URL`) |
| Erster Administrator | von Hand in der Tabelle `users` | einmalig `HUB_ADMIN_USER` und `HUB_ADMIN_PASSWORD` in `config.env` |
| Reverse-Proxy | nginx auf dem Host, `TRUST_PROXY=2` | nginx von Cloudron, `TRUST_PROXY=1` |

## MySQL statt MariaDB

Cloudron bietet MySQL, nicht MariaDB. Drei Dinge im Hub gibt es nur in MariaDB; `server/lib/sqlCompat.js` fängt sie ab, und **auf MariaDB ändert es nichts**:

- `ADD COLUMN`, `ADD KEY` und `CREATE INDEX` mit `IF NOT EXISTS` (in 35 der 40 Migrationen). Auf MySQL prüft der Läufer `information_schema` und lässt weg, was schon da ist.
- `DROP FOREIGN KEY IF EXISTS` (Migration 030), genauso behandelt.
- Die Kollationen `utf8mb4_uca1400_ai_ci` und `_as_ci`. In MySQL heißen die Entsprechungen `utf8mb4_0900_ai_ci` und `_as_ci`; die Audit-Abfragen wählen beim Start den richtigen Namen.

Alle 40 Migrationen laufen auf MySQL 8.0; `server/tests/sqlCompat.test.js` prüft das Umschreiben. Neue Migrationen sollen bei den bisherigen Formen bleiben, die Schicht schreibt sie um.

Nicht durch einen Test abgedeckt: Die Volltextsuche (`MATCH ... AGAINST ... IN BOOLEAN MODE`) bewertet Treffer mit der Formel von MySQL, die Reihenfolge der Suchergebnisse kann daher von MariaDB abweichen.

## Bestehende Daten nach Cloudron übernehmen

Ein Datenbankabzug von MariaDB (`backup.sh`) lässt sich in die MySQL-Datenbank der App einspielen, mit dem Skript `server/scripts/mariadb-to-mysql.py`. Es ersetzt die Kollationsnamen und behandelt die erzeugten Spalten der Tabelle `projects` (`semver_min`, `semver_max`, `src_hash`, `project_type`), die MySQL beim Import sonst nicht befüllen lässt:

```bash
python3 server/scripts/mariadb-to-mysql.py db.sql.gz \
  | mysql --max-allowed-packet=256M -h "$HOST" -u "$USER" -p "$DB"
```

`translations/` aus dem Archiv nach `/app/data/hub-data/translations` kopieren. `JWT_SECRET` und `ENCRYPTION_KEY` aus der alten `server/.env` in `/app/data/secrets.env` übernehmen, sonst müssen sich alle neu anmelden und gespeicherte KI-Schlüssel sind nicht mehr lesbar.

### Schneller: erst in eine lokale MySQL einspielen

Den umgewandelten Abzug direkt in die App einzuspielen dauert bei einem großen Hub lange, weil MySQL die Tabelle `projects` für jede erzeugte Spalte neu aufbaut. Bei einem Testlauf mit den Livedaten (rund 63.000 Projekte) waren das fast zwei Stunden. Schneller geht es, wenn man einmal in einen beliebigen MySQL-8-Server einspielt und das Ergebnis dann mit `mysqldump` umzieht. Dieser schreibt die erzeugten Spalten in die Tabellendefinition und braucht keinen Umbau:

```bash
mysqldump --single-transaction --set-gtid-purged=OFF DB | gzip > hub-mysql.sql.gz
zcat hub-mysql.sql.gz | mysql --max-allowed-packet=256M -h "$HOST" -u "$USER" -p "$DB"
```

Das Einspielen dieses Abzugs in die App-Datenbank dauerte etwa vier Minuten. Die App vor dem Import anhalten und danach starten; beim Start migriert der Hub und gleicht die Kollationen selbst an.

### Ergebnis prüfen

Diese Zahlen zwischen altem und neuem Hub vergleichen: Projekte (`SELECT COUNT(*) FROM projects`), Benutzer und Übersetzungen je Sprache (`SELECT langcode, COUNT(*) FROM translations GROUP BY langcode`). Die Übersetzungsdateien unter `hub-data/translations/<Sprache>/` entsprechen den Tabellenzeilen, dazu kommen die Hilfsdateien `_categories.json` und `_config.json`. Gespeicherte KI-Schlüssel (`users.google_ai_key`, `users.deepl_api_key`) sind nur mit dem alten `ENCRYPTION_KEY` lesbar.

## Daten laufend von einem anderen Hub holen

Statt eines Datenbankabzugs kann ein neuer Hub seine Inhalte direkt von einem bestehenden holen (`lib/dataExchange.js`). Das geht unter *Synchronisierung → Datenabgleich mit einem anderen Hub* (nur Admins) und funktioniert auf jeder Installation, nicht nur auf Cloudron.

1. Auf dem **Ausgangs-Hub** "Eigene Daten als Paket für andere Hubs bereitstellen" einschalten. Er erzeugt dann einmal am Tag ein Paket unter `/api/exchange/manifest`. Das Paket ist **öffentlich**.
2. Auf dem **neuen Hub** die Adresse prüfen und "Jede Nacht Daten holen" einschalten oder "Jetzt holen" drücken.

Beides ist bei einer neuen Installation ausgeschaltet.

**Was übertragen wird:** Projekte, Themes, Organisationen und ihre Zuordnung, Übersetzungen, Anwendungsfälle und Stichwörter, Abhängigkeiten, Kategorietexte, Empfehlungen, Glossar, Installationszahlen sowie die Listen ignorierter und bevorzugter Projekte.

**Was nicht übertragen wird:** Konten, E-Mail-Adressen, Schlüssel, Namen und Profile von Betreuern, wer etwas übersetzt hat, frühere Fassungen, Bewertungen, die Nutzung durch Websites, Push-Daten, Einstellungen, Impressum und Datenschutzerklärung. Bilder, die auf dem Ausgangs-Hub hochgeladen wurden, wandern auch nicht mit.

**Was mit vorhandenen Daten geschieht:**

| Hier auf dem neuen Hub | Beim Abgleich |
|---|---|
| Eintrag fehlt | wird ergänzt |
| unverändert seit dem letzten Abgleich | bekommt den neuen Stand |
| eigener, älterer KI-Text | der neuere KI-Text ersetzt ihn |
| eigener, neuerer KI-Text | bleibt |
| von Hand geschrieben, geändert oder freigegeben | bleibt |
| gelöscht | bleibt gelöscht, bis der Ausgangs-Hub einen neuen Stand hat |

Geholt werden nur die Paketteile, die sich geändert haben. Danach baut der Hub seinen Suchindex neu.

**Aufwand**, gemessen mit den Daten des Live-Hubs: Das Paket ist etwa 83 MB groß und in rund 30 Sekunden erzeugt. Der **erste** Abgleich in eine leere MySQL-Datenbank hat rund 239.000 Einträge übernommen und etwa 31 Minuten gedauert; er läuft im Hintergrund. Wird die App währenddessen neu gestartet, setzt der nächste Lauf wieder auf.

## Ressourcenbedarf

Gemessen mit den Daten des Live-Hubs (rund 63.000 Projekte, rund 21.900 Übersetzungen):

| | Größe |
|---|---|
| Arbeitsspeicher im Leerlauf | etwa 125 MB (das Paket setzt ein Limit von 1,5 GB) |
| Datenbank | etwa 1 GB (936 MB Daten, 76 MB Indizes) |
| Dateien in `/app/data` | etwa 860 MB, fast nur Übersetzungsdateien |
| App-Code | 28 MB |
| Docker-Image | etwa 2,7 GB (Cloudron-Basisimage, wird einmal geladen) |

Für die Daten etwa 2 GB Speicher einplanen, für das Image etwa 3 GB, dazu mindestens 1 GB Arbeitsspeicher für die App. Bei Sync, Audit und KI-Läufen steigt der Speicherverbrauch; das wurde nicht gemessen.

## Installieren

Siehe die README des Paket-Repositorys: mit `cloudron build` bauen, mit `cloudron install` installieren, dann `/app/data/config.env` bearbeiten (Administrator, `SYNC_CONTACT`) und einen Sync starten.
