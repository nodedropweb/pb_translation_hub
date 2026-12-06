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

## Installieren

Siehe die README des Paket-Repositorys: mit `cloudron build` bauen, mit `cloudron install` installieren, dann `/app/data/config.env` bearbeiten (Administrator, `SYNC_CONTACT`) und einen Sync starten.
