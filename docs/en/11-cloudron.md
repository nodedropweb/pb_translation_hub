# 11. Running the hub on Cloudron

[Back to the overview](README.md)

The hub can run as a [Cloudron](https://www.cloudron.io/) app. The package lives in its own repository, [`pb_translation_hub-cloudron`](https://github.com/nodedropweb/pb_translation_hub-cloudron). It builds the hub's source code (as a Git submodule) into one image.

## What is different from Docker Compose

| Topic | Docker Compose (this repository) | Cloudron |
|---|---|---|
| Database | MariaDB 11.8 container | the **MySQL** addon (MySQL 8.4) |
| Interface | nginx container with the SvelteKit app | the Node.js server serves it (`SERVE_CLIENT_DIR`) |
| Settings | `server/.env`, `.env` | environment built by `start.sh` from the Cloudron addons, `/app/data/config.env` and `/app/data/secrets.env` |
| Data | `server/data`, `server/uploads` | links into `/app/data` (addon `localstorage`, part of the Cloudron backup) |
| Spell check | LanguageTool container | optional external server (`LANGUAGETOOL_URL`) |
| First administrator | by hand in the `users` table | `HUB_ADMIN_USER` and `HUB_ADMIN_PASSWORD` in `config.env`, once |
| Reverse proxy | host nginx, `TRUST_PROXY=2` | Cloudron's nginx, `TRUST_PROXY=1` |

## MySQL instead of MariaDB

Cloudron offers MySQL, not MariaDB. Three things in the hub are MariaDB-only; `server/lib/sqlCompat.js` handles them, and **on MariaDB it changes nothing**:

- `ADD COLUMN`, `ADD KEY` and `CREATE INDEX` with `IF NOT EXISTS` (used in 35 of the 40 migrations). On MySQL the runner checks `information_schema` and leaves out what already exists.
- `DROP FOREIGN KEY IF EXISTS` (migration 030), handled the same way.
- The collations `utf8mb4_uca1400_ai_ci` and `_as_ci`. MySQL's equivalents are `utf8mb4_0900_ai_ci` and `_as_ci`; the audit queries pick the right name at start.

All 40 migrations run on MySQL 8.0 and 8.4-class servers; `server/tests/sqlCompat.test.js` covers the rewriting. New migrations should keep using the existing forms; the layer rewrites them.

Not covered by a test: the full-text search (`MATCH ... AGAINST ... IN BOOLEAN MODE`) ranks results with MySQL's own formula, so the order of search results can differ from MariaDB.

## Moving existing data to Cloudron

A database dump from MariaDB (`backup.sh`) can be imported into the MySQL database of the app with the script `server/scripts/mariadb-to-mysql.py`. It replaces the collation names and handles the generated columns of the table `projects` (`semver_min`, `semver_max`, `src_hash`, `project_type`), which MySQL would otherwise refuse to fill during the import:

```bash
python3 server/scripts/mariadb-to-mysql.py db.sql.gz \
  | mysql --max-allowed-packet=256M -h "$HOST" -u "$USER" -p "$DB"
```

Copy `translations/` from the archive into `/app/data/hub-data/translations`. Take `JWT_SECRET` and `ENCRYPTION_KEY` over from the old `server/.env` into `/app/data/secrets.env`, otherwise users have to sign in again and stored AI keys become unreadable.

## Installing

See the README of the package repository: build with `cloudron build`, install with `cloudron install`, then edit `/app/data/config.env` (administrator, `SYNC_CONTACT`) and start a sync.
