# AGENTS.md: map for developers and AI coding agents

PB Translation Hub: a server for Drupal module data (translations, search, store data). The full description is in [`docs/en/README.md`](docs/en/README.md) ([Deutsch](docs/de/README.md)). This file is only the map. If it disagrees with the code, the code wins; if it disagrees with `docs/`, `docs/` wins.

## Stack

| Layer | Technology |
|---|---|
| Interface | SvelteKit single-page app (Svelte 5, TypeScript, Vite) in `web_client`, served by nginx |
| Backend | Node.js 22, Express 5, `mysql2` in `server` |
| Database | MariaDB 11.8 (uses MariaDB syntax such as `ADD COLUMN IF NOT EXISTS`) |
| Spell check | LanguageTool in its own container, reached through `/api/languagetool` |
| AI | the person's own Google Gemini or DeepL key (stored encrypted with `ENCRYPTION_KEY`) |
| Production | Docker Compose with `db`, `server`, `languagetool`, `client`; host web server with TLS in front |

`flutter_client` is the earlier interface. It is not deployed and not maintained; do not extend it.

## Layout

```
web_client/                 the interface
  src/routes/               pages: / (dashboard), review/[machine], sync, audit, categories,
                            analytics, glossary, store, sites, admin, settings, legal, login, register
  src/lib/api/              client.ts, types.ts (all calls to /api)
  src/lib/components/       shared components; store/ holds the tabs of the "Store" page
  src/lib/state/            Svelte 5 rune state (auth, theme, queue, ...)
  src/lib/i18n/             en.ts: English texts; the key is the German text used in the code, e.g. t('Synchronisierung')
server/
  index.js                  Express app, mounts routes, runs migrations on start
  db_migrate.js             migration runner
  migrations/               NNN_description.sql, 001 to 043
  routes/                   admin, ai, aiQueue, audit, auth, categories, dashboard, exchange,
                            glossary, languagetool, legal, projects, siteUsage, store, storeData, storeRatings,
                            sync, syncSchedule, translations
  lib/                      about 50 modules: sync and scrape jobs, search, audit, checks, report, security
  scripts/                  one-off and cron jobs (import-agent-docs, rebuild-search-index, audit-cli, ...)
  tests/                    node --test
  data/                     live data, not in Git (translations, metadata, agent-docs, audit files)
  uploads/                  profile pictures, not in Git
scripts/                    rollout.sh, server-backup.sh, pull-backup.sh, rotate-secrets.sh
backup.sh, restore.sh       back up and restore database + data/translations
deploy.sh                   rsync + rolling restart
docs/                       en/, de/, images/, html/ (build of the HTML edition), alt/ (older documents)
```

The complete list of routes is in [`docs/en/api-reference.md`](docs/en/api-reference.md). The data model is in [`docs/en/06-data-api.md`](docs/en/06-data-api.md).

## Run and test

```bash
docker compose up -d --build          # whole stack, interface at http://localhost:5173
cd server && npm ci && node --test tests/*.test.js
cd web_client && npm install && npm run dev      # interface with hot reload
cd web_client && npm run check                   # type check
```

Setup, settings and the first administrator: [`docs/en/07-operations.md`](docs/en/07-operations.md).

## Rules for changes

- **Database:** use the shared pool with prepared statements. New columns and tables go into a **new numbered migration** in `server/migrations/`, written additively (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`). No `DROP` or `RENAME` without agreement. Never edit a migration that has run in production.
- **drupal.org:** every request needs the configured pacing, the user agent with `SYNC_CONTACT`, and the existing error handling. Do not shorten delays (`SYNC_DELAY_MS` minimum 100 ms, `STORE_SCRAPE_DELAY_MS` minimum 10,000 ms). Chapter 2 of the documentation lists all addresses; new ones are added there.
- **Secrets:** `server/.env` and `.env` are never committed. Do not print keys, tokens or passwords. AI keys belong to the person who entered them and are stored encrypted.
- **Personal data:** the database holds user accounts. Do not put exports, dumps or screenshots with real e-mail addresses into the repository (`server/data`, `backups/` and `*.sql` are ignored).
- **Interface texts:** in components write the German text in `t('...')` and add the English translation to `web_client/src/lib/i18n/en.ts` under the same key. Do not hard-code English strings in components.
- **Review rights:** routes of the review queue check the role; keep the check when changing them (HTTP 403 otherwise).
- **Bulk AI translation** is capped per request. Raise the cap only together with the timeout on the client.
- **Documentation** exists in English and German (`docs/en`, `docs/de`). Change both and keep the screenshots in `docs/images` (German) and `docs/images/en` (English) in step with the interface.

## Deployment

See [`DEPLOYMENT.md`](DEPLOYMENT.md). In short: `scripts/rollout.sh` (`preflight`, `backup`, `deploy`, `verify`; `rollback-code`, `rollback-data`) or `./deploy.sh`. Check first that no bulk translation is running.
