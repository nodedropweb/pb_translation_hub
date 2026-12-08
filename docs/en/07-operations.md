# 7. Operations and development

[Back to the overview](README.md)

## Setup on the server

A single server, Docker Compose with four services (`db`, `server`, `languagetool`, `client`), in front of it a web server with TLS that forwards to the `client` container (port 5173). On the server that port is bound **locally only**; application server and interface web server run without root.

| Storage | Content |
|---|---|
| `db_data` (volume) | database |
| `server/data` | translation files, raw data, audit backups |
| `server/uploads` | profile pictures |

## Running it locally

Requirement: Docker with Compose.

1. Copy `server/.env.example` to `server/.env` and set at least `JWT_SECRET`, `DB_PASSWORD` and the other database values. Adjust the passwords in `docker-compose.yml`.
2. Start:

```bash
docker compose up -d --build
```

3. Interface: `http://localhost:5173`; the server directly (only through `docker-compose.override.yml`): port 9901.
4. Register. The interface does not create the **first admin**; set `role = 'admin'` and `is_active = 1` in the `users` table.
5. Start a sync on the "Sync" page. **Please be considerate:** a full sync is about 1,300 requests to drupal.org. "Reload a single module" is enough for trying things out.
6. Set `SYNC_CONTACT` so that drupal.org knows who is asking.

The shipped compose file is meant for local use: it imports a database dump on first start (`server/data/db_export.sql.gz`; remove the line if there is none) and publishes port 5173 on all addresses. **On a server** bind the port as `127.0.0.1:5173:80` and `[::1]:5173:80`. The folders `server/data` and `server/uploads` must belong to user 1000.

Developing the interface: in `web_client` run `npm install`, then `npm run dev`; type check with `npm run check`.

## Settings (`server/.env`)

| Name | Required | Purpose |
|---|---|---|
| `JWT_SECRET` | yes | signs logins |
| `ENCRYPTION_KEY` | recommended | encrypts AI keys; without it `JWT_SECRET` is used, and changing that makes all keys unreadable |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT` | yes (limit: no) | database |
| `CORS_ALLOWED_ORIGINS` | recommended | without it every origin is allowed |
| `SYNC_CONTACT` | recommended | contact URL in the user agent |
| `SYNC_DELAY_MS` | no (300, minimum 100) | pause during sync |
| `STORE_SCRAPE_DELAY_MS` | no (minimum 10,000) | pause for maintainers |
| `AUTO_SYNC_INTERVAL_HOURS` | no (24) | catch-up rule after start |
| `GEMINI_MODEL`, `GEMINI_MODEL_LABEL`, `GEMINI_PRICE_INPUT_PER_M`, `GEMINI_PRICE_OUTPUT_PER_M` | no | model and prices |
| `LANGUAGETOOL_URL` | no | spell check service |
| `UNSPLASH_ACCESS_KEY` | no | background photos |
| `HELP_VIDEO_DE`, `HELP_VIDEO_EN` | no | help videos |
| `PB_DEBUG_KEY` | no, omit in production | debugging |
| `TRUST_PROXY` | no (2) | number of web servers in front; if wrong, limits do not work properly |
| `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_SEARCH_PER_MINUTE`, `RATE_LIMIT_LISTS_PER_MINUTE`, `RATE_LIMIT_UNSPLASH_PER_HOUR` | no (2400, 300, 240, 60) | limits per address without login |

AI keys are **not** configured here: every person stores their own.

## Unsplash

The interface optionally shows Unsplash photos as background (otherwise a colour gradient).

| Aspect | Implementation (`unsplash.js`) |
|---|---|
| Key | one key of the operator (`UNSPLASH_ACCESS_KEY`), unlike the AI services |
| Request | the server asks for a random photo matching keywords of the chosen colour theme |
| Attribution | name and profile of the photographer and Unsplash are linked, with referral parameters |
| Usage report | the server reports the use to Unsplash, as its guidelines require |
| Outage or no key | replacement photo from picsum.photos |
| Privacy | the **browser** loads the picture directly from the picture service, which sees the IP address. This only happens when somebody chooses "Photo" |

The colour gradient is the default. The Drupal modules do not use Unsplash.

## Other external services

| Service | Used for | Without it |
|---|---|---|
| drupal.org | [chapter 2](02-drupal-org.md) | existing data stays and ages |
| Google Gemini, DeepL | translating, with the person's key | by hand |
| GitHub | use cases | existing data stays |
| Browser push services | daily report on the phone | no report there |

## Tests

```bash
node --test tests/*.test.js
```

In the `server` folder, after `npm ci`. 144 tests, all passing on 25 November 2026. They mainly cover pure functions (parsers, checks, time windows, ranking). There are **no comprehensive automated tests** for the API and the interface, and no pipeline.

## Legal notice and privacy policy

An administrator maintains both under **Administration**, each in German and English. The text is HTML or plain text. Only a published page appears in the footer, on the sign-in page and at registration. If a language is missing, visitors see the English or the existing version.

"Insert template" provides a draft that describes what the hub processes. It is not legal advice. Everything in `[[double brackets]]` has to be filled in, otherwise the page cannot be published. When the processing changes, adjust the template (`web_client/src/lib/legalTemplates.ts`) and the published text.

## Deployment

`scripts/rollout.sh` with the steps `preflight`, `backup`, `deploy`, `verify`; back with `rollback-code` and `rollback-data`. Instructions: `ROLLOUT.md` (German). `deploy.sh` hands the data folders to the service user before restarting. The code is in the Git repository `nodedropweb/pb_translation_hub` on GitHub (since 6 December 2026, private for now). Live data, `.env` files and backups are not part of it.

Before deploying, check whether a bulk translation is running. The AI queue resumes after a restart; the use case job has to be started again.

## Backup

- **Daily on the server:** `scripts/server-backup.sh` via cron (03:45 server time): database, translation files, profile pictures; the dump is verified, 14 copies are kept in `~/backups/daily`.
- **Before deploying:** `rollout.sh backup` (also copies to your own machine). Restore with `restore.sh`.
- **Second copy:** `scripts/pull-backup.sh` runs on another machine (here Windows with WSL, task created by `scripts/windows-pull-task.ps1`, daily at noon and after logon). It fetches new copies over SSH, verifies them, keeps 60 and reports problems in `WARNUNG.txt` and a pop-up window. The `.env` files are not included: keep `server/.env` and `.env` safe separately, otherwise new passwords must be set after a restore and the AI keys entered again.

### What a backup contains, and a restore on a new machine

| Data | In the `backup.sh` archive | Otherwise |
|---|---|---|
| Database (translations, users, ratings, store data, scraped catalogue) | yes | |
| `server/data/translations` (translation files, category names) | yes | |
| `server/data/metadata` (about 500 MB, raw data from drupal.org) | **no** | comes back with a sync, or copy it with `rsync` from the server |
| `server/data/agent-docs` (about 200 MB, use case sources) | **no** | comes back with the use case import, or `rsync` |
| `server/.env`, `.env` | **no** | keep them safe separately |

Restore:

1. `git clone https://github.com/nodedropweb/pb_translation_hub.git`, put `server/.env` and `.env` in place.
2. `docker compose up -d --build`.
3. Pull an archive with `./backup.sh` (from the live server) or take an existing one, then `./restore.sh backups/<archive> --target local`. This **overwrites** the existing data.
4. Optional: copy `metadata` and `agent-docs` from the old machine so that nothing has to be fetched from drupal.org again.

Only the newest archive is needed. The folder `backups/` is not under Git.

## Renewing secrets

`bash scripts/rotate-secrets.sh --yes` (on the server) sets new database passwords and a separate `ENCRYPTION_KEY`, re-encrypts stored AI keys and backs up first.

## Monitoring

The "Runs" tab shows resource use (memory, CPU, database size, disk space) and can send a daily push report. There are no outage alerts.

## Open points around the project

- **License unclear:** no license file; `package.json` says GPL-2.0-or-later, `server/package.json` ISC.
- Older documents (`docs/alt`, `DATABASE.md`, `DATA_STRUCTURE.md`) partly describe the earlier state. This documentation takes precedence.
- One operator, one account, no redundancy, load not measured.

## Resource monitor

Under *Store data → Resources* (administrators only) the hub shows what it needs over months: memory, CPU, network traffic and disk space, live and for 24 hours up to 90 days, with CSV export and a print view for a report. Average and peak are stored every 5 minutes for 400 days (`lib/resourceMonitor.js`).

The container of the hub app measures itself; this also works in the Cloudron app. The database, LanguageTool and web server only appear if `scripts/container-stats.sh` runs once a minute on the host:

```
* * * * * /path/to/pb_translation_hub/scripts/container-stats.sh
```

The hub itself gets no access to Docker for this.
