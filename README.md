# PB Translation Hub

[Deutsche Fassung](README.de.md) · [Documentation / Dokumentation](docs/README.md)

A server for Drupal module data. It reads public information about Drupal modules from drupal.org, has the texts **translated and reviewed by people**, and **adds** data that drupal.org does not provide: multilingual search, use cases, ratings, trends, information on maintainers and supporters.

Two Drupal modules use it:

- [PB Localizer](https://www.drupal.org/project/pb_localizer): an extension of Project Browser that shows translated module descriptions and categories.
- [Project Store](https://www.drupal.org/project/project_store): a separate, store-style interface for finding modules.

The hub was created for **Drupal e. V.**, the German Drupal association, to make getting started with Drupal easier in your own language.

![The start page of the hub: module list with filters and status per Drupal version.](docs/images/en/01-module-list.png)

## What it does

| Area | Details |
|---|---|
| Sync | reads the module catalogue from drupal.org (quick, daily and full) with pacing and a contact in the user agent |
| Translating | editor with the English original beside the translation, glossary, spell check (LanguageTool), AI pre-translation with your own key, review queue |
| Audit | checks approved texts for titles, module names, links and glossary terms |
| Store data | search index with synonyms, use cases, picks, maintainers, organizations, ratings, runs |
| API | public read API for the Drupal modules, see [API reference](docs/en/api-reference.md) |

More screenshots and the full description are in the [documentation](docs/en/README.md).

## Architecture

```
Drupal sites (PB Localizer, Project Store)
        │  JSON
        ▼
  web server with TLS (host)
        │  127.0.0.1:5173
        ▼
  client      nginx + SvelteKit app, proxies /api/
        │
  server      Node.js 22 / Express, port 9901
     │   └──  languagetool (spell check, internal)
     ▼
  db          MariaDB 11.8
```

| Folder | Content |
|---|---|
| `web_client` | the interface (SvelteKit, Svelte 5, TypeScript) |
| `server` | API, sync, jobs, database migrations (`server/migrations`) |
| `flutter_client` | the earlier Flutter interface, no longer deployed |
| `docs` | documentation in English and German, screenshots |
| `scripts` | rollout, backup, restore, secret rotation |
| `tools` | helpers (privacy texts, test site, front web server) |

## Quick start (local)

Requirement: Docker with Compose.

```bash
git clone https://github.com/nodedropweb/pb_translation_hub.git
cd pb_translation_hub
cp server/.env.example server/.env   # set JWT_SECRET, ENCRYPTION_KEY and the database values
printf 'DB_ROOT_PASSWORD=change-me\nDB_PASSWORD=change-me\n' > .env   # for docker compose; DB_PASSWORD must match server/.env
docker compose up -d --build
```

Open `http://localhost:5173`. The first administrator is not created by the interface: register, then set `role = 'admin'` and `is_active = 1` for the account in the `users` table. Then start a sync on the "Sync" page. Please be considerate: a full sync is about 1,300 requests to drupal.org; "Reload a single module" is enough for trying things out. Set `SYNC_CONTACT` so that drupal.org knows who is asking.

Details: [Operations and development](docs/en/07-operations.md).

## Data and secrets

The repository holds code and documentation only. It does **not** contain:

- `server/.env` and `.env` (passwords, keys, `JWT_SECRET`, `ENCRYPTION_KEY`),
- live data (`server/data`, `server/uploads`) and database dumps,
- backups.

Back up the secrets separately. Without `ENCRYPTION_KEY` the stored AI keys cannot be read after a move. How to back up and restore the data is described in [Operations, "Backup"](docs/en/07-operations.md#backup).

## Documents

| Document | Content |
|---|---|
| [docs/en/README.md](docs/en/README.md) | technical documentation, 10 chapters |
| [DEPLOYMENT.md](DEPLOYMENT.md) | deploying to a server with `deploy.sh` |
| [AGENTS.md](AGENTS.md) | map for developers and AI coding agents |
| [CONTRIBUTING.md](CONTRIBUTING.md) | how to contribute |
| [CHANGELOG.md](CHANGELOG.md) | changes |
| [docs/alt](docs/alt) | older documents, partly outdated |

## License

No license file yet. `package.json` states GPL-2.0-or-later, `server/package.json` ISC. This still has to be decided before the code is passed on.
