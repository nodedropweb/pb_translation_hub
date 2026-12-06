# Deployment

Putting the hub on a server and updating it. The full operating description (settings, backup, security) is in [`docs/en/07-operations.md`](docs/en/07-operations.md) ([Deutsch](docs/de/07-betrieb.md)).

## Production setup

| Component | Detail |
|---|---|
| Server | `drupaltutorials.de` (SSH alias `sithis`), Ubuntu |
| Address | `https://pb.drupaltutorials.de` |
| Folder on the server | `/home/<user>/pb_translation_hub` (not a Git checkout; code arrives by rsync) |
| Web server | nginx with Let's Encrypt on the host, forwards to `127.0.0.1:5173` |
| Containers | `db` (MariaDB 11.8), `server` (Node.js 22, port 9901), `languagetool`, `client` (nginx with the SvelteKit app, proxies `/api/`) |
| Storage | volume `db_data`, folders `server/data` and `server/uploads` next to the compose file |

```
Internet → nginx on the host (443, TLS) → 127.0.0.1:5173 → client ──/api/──► server:9901 ──► db
                                                                              └──► languagetool
```

## Before the first start

Two files exist **only on the server** and never in Git:

- `server/.env`: `JWT_SECRET`, `ENCRYPTION_KEY`, database values, API keys, `SYNC_CONTACT`, `CORS_ALLOWED_ORIGINS`. The list is in [operations, "Settings"](docs/en/07-operations.md#settings-serverenv). Start from `server/.env.example`.
- `.env` next to `docker-compose.yml`: `DB_ROOT_PASSWORD` and `DB_PASSWORD` for compose. `DB_PASSWORD` must match `server/.env`.

The folders `server/data` and `server/uploads` must belong to the user the containers run as (1000). `deploy.sh` takes care of this before it restarts.

## Updating: `deploy.sh`

Run from a checkout of the repository, with SSH access to the server:

```bash
REMOTE_HOST=sithis ./deploy.sh              # transfer the code, rebuild, rolling restart
REMOTE_HOST=sithis ./deploy.sh --db-backup  # dump the database first (recommended with migrations)
REMOTE_HOST=sithis ./deploy.sh --no-build   # transfer the code, only restart the containers
```

What it does: rsync of the code (never `server/.env`, `.env`, `server/data`, `server/uploads`), then `server` and `client` are rebuilt and restarted one after the other. The `db` container stays up. Pending migrations in `server/migrations/` run when the server starts; a failing migration stops the server with exit code 1 and `deploy.sh` reports it.

Before deploying, check that no bulk translation is running. The AI queue resumes after a restart; the use case job has to be started again.

## Controlled roll-out: `scripts/rollout.sh`

For larger changes, in single steps (see [`ROLLOUT.md`](ROLLOUT.md), German):

```bash
REMOTE_HOST=sithis ./scripts/rollout.sh preflight        # read only: is everything ready
REMOTE_HOST=sithis ./scripts/rollout.sh backup           # full backup, local and on the server
REMOTE_HOST=sithis ./scripts/rollout.sh deploy --yes
REMOTE_HOST=sithis ./scripts/rollout.sh verify           # before/after comparison, smoke tests
REMOTE_HOST=sithis ./scripts/rollout.sh rollback-code --yes
REMOTE_HOST=sithis ./scripts/rollout.sh rollback-data <archive> --yes
```

## Migrations

Schema changes are numbered files `NNN_description.sql` in `server/migrations/`. The runner (`server/db_migrate.js`) reads them in order, skips the ones already recorded in `schema_migrations` and runs each pending one in a transaction. Write them additively (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`); no `DROP` or `RENAME` without agreement. Never edit a migration that has run in production.

## Backup and restore

`./backup.sh` pulls a database dump and `server/data/translations` from the live server into `backups/`. `./restore.sh <archive> --target local|remote` puts it back and **overwrites** the data. `server/data/metadata`, `server/data/agent-docs` and the `.env` files are not in the archive; see [operations, "Backup"](docs/en/07-operations.md#backup).

On the server, `scripts/server-backup.sh` runs daily by cron and keeps 14 copies in `~/backups/daily`.

## Connecting a Drupal site

In the Drupal module PB Localizer set the hub address (`https://pb.drupaltutorials.de`). The module fetches finished translations; it does not translate on the site. Details: [chapter 5](docs/en/05-search-store-modules.md) and [chapter 6](docs/en/06-data-api.md).
