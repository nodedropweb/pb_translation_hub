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

### Faster: import into a local MySQL first

Importing the converted dump straight into the app is slow with a large hub, because MySQL rebuilds the table `projects` for each generated column. On a test run with the live data (about 63,000 projects) this took almost two hours. A quicker way is to import once into any MySQL 8 server and then move the result with `mysqldump`, which writes the generated columns in the table definition and needs no rebuild:

```bash
mysqldump --single-transaction --set-gtid-purged=OFF DB | gzip > hub-mysql.sql.gz
zcat hub-mysql.sql.gz | mysql --max-allowed-packet=256M -h "$HOST" -u "$USER" -p "$DB"
```

Loading this dump into the app database took about four minutes. Stop the app before the import and start it afterwards; on start the hub migrates and aligns the collations by itself.

### Check the result

Compare these numbers between the old and the new hub: projects (`SELECT COUNT(*) FROM projects`), users, and translations per language (`SELECT langcode, COUNT(*) FROM translations GROUP BY langcode`). The translation files under `hub-data/translations/<language>/` match the table rows, plus the helper files `_categories.json` and `_config.json`. Stored AI keys (`users.google_ai_key`, `users.deepl_api_key`) are readable only with the old `ENCRYPTION_KEY`.

## Fetching data from another hub

Instead of loading a database dump, a new hub can fetch its content from an existing one (`lib/dataExchange.js`). This is done under *Sync → Data exchange with another hub* (admins only) and works on any installation, not only on Cloudron.

1. On the **source hub**, switch on "Offer own data as a package for other hubs". It then creates a package once a day, available under `/api/exchange/manifest`. The package is **public**.
2. On the **new hub**, check the address and switch on "Fetch data every night", or press "Fetch now".

Both are off on a new installation.

**What is transferred:** projects, themes, organizations and their assignment, translations, use cases and keywords, dependencies, category texts, picks, glossary, installation counts, and the lists of ignored and priority projects.

**What is not transferred:** accounts, e-mail addresses, keys, names and profiles of maintainers, who translated something, earlier versions, ratings, usage by websites, push data, settings, legal notice and privacy policy. Images uploaded on the source hub do not move either.

**What happens to existing data:**

| Here on the new hub | During the exchange |
|---|---|
| entry is missing | is added |
| unchanged since the last exchange | gets the new state |
| own, older AI text | replaced by the newer AI text |
| own, newer AI text | stays |
| written, changed or approved by hand | stays |
| deleted | stays deleted until the source hub has a new state |

Only the package parts that changed are fetched. Afterwards the hub rebuilds its search index.

**Cost**, measured with the data of the live hub: the package is about 83 MB and takes about 30 seconds to create. The **first** exchange into an empty MySQL database imported about 239,000 entries in about 31 minutes; it runs in the background. If the app is restarted meanwhile, the next run picks up again.

## Resources

Measured with the data of the live hub (about 63,000 projects, about 21,900 translations):

| | Size |
|---|---|
| Memory when idle | about 125 MB (the package sets a limit of 1.5 GB) |
| Database | about 1 GB (936 MB data, 76 MB indexes) |
| Files in `/app/data` | about 860 MB, nearly all of it translation files |
| App code | 28 MB |
| Docker image | about 2.7 GB (Cloudron base image, pulled once) |

Plan about 2 GB of disk space for the data and about 3 GB for the image, and at least 1 GB of memory for the app. Memory use rises during sync, audit and AI runs; this was not measured.

## Installing

See the README of the package repository: build with `cloudron build`, install with `cloudron install`, then edit `/app/data/config.env` (administrator, `SYNC_CONTACT`) and start a sync.
