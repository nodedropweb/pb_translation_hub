# 6. Data and API

[Back to the overview](README.md)

## Data model

```mermaid
erDiagram
  projects ||--o{ translations : "per language"
  projects ||--o{ translation_suggestions : "history"
  projects ||--o| store_module_docs : "use cases"
  store_module_docs ||--o{ store_module_docs_i18n : "per language"
  projects ||--o{ store_project_people : ""
  store_people ||--o{ store_project_people : ""
  projects ||--o{ store_project_orgs : ""
  store_organizations ||--o{ store_project_orgs : ""
  projects ||--o{ store_search_text : "per language"
  projects ||--o{ project_install_snapshots : "per measurement"
  users ||--o{ ai_queue_jobs : ""
  ai_queue_jobs ||--o{ ai_queue_items : ""
```

The lines show the logical relation through the machine name; the database does not enforce foreign keys throughout.

### Core

| Table | Key | Important columns |
|---|---|---|
| `projects` | `machine_name` | `title`, `data` (complete JSON:API object), `changed`; computed: `semver_min`, `semver_max`, `src_hash` |
| `translations` | `machine_name`, `langcode` | `title`, `summary`, `body`, `screenshot_alts`, `source_hash`, `is_reviewed`, `updated_at` |
| `translation_suggestions` | `id` | as above, plus `user_id`, `suggestion_type` (`ai`, `manual`, `deepl`) |
| `glossary_terms` | `id` | `lang_code`, `source_word`, `word_forms`, `preferred_word`, `explanation` |
| `sync_events` | per module, type, language, day | `new_module`, `description_changed`, `stale` |
| `ai_queue_jobs`, `ai_queue_items` | | job and status per module |
| `ignored_projects`, `priority_projects` | | hidden or prioritised modules |
| `users` | `id` | `role`, `user_type`, `is_active`, `target_languages`, encrypted keys |

### Store, search, runs, operations

| Group | Tables |
|---|---|
| Editorial | `store_picks`, `store_pick_texts`, `store_pick_settings`, `store_category_texts`, `store_project_meta`, `store_project_texts` |
| People, organizations | `store_people`, `store_organizations`, `store_project_people`, `store_project_orgs`, `store_org_items`, `store_org_state` |
| Ratings, trends | `store_ratings`, `project_install_snapshots`, `store_usage_history` |
| Search | `store_search_text`, `store_search_meta`, `store_search_categories`, `store_search_synonyms` |
| Themes | `store_themes`, `store_theme_usage`, `store_theme_releases` |
| Use cases | `store_module_docs`, `store_module_docs_i18n` (`source`: `ai` or `human`) |
| Runs, report | `store_scrape_settings`, `store_scrape_runs`, `store_scrape_log`, `store_report_settings`, `store_push_keys`, `store_push_subscriptions`, `store_resource_samples` |
| Data exchange | `store_exchange_state` ([fetching data from another hub](11-cloudron.md#fetching-data-from-another-hub)) |
| Administration | `site_settings`, `site_usage_sites`, `site_usage_daily`, `schema_migrations` |

In `source` columns, `manual` or `human` means: **automation keeps its hands off.**

### Files (`server/data`)

| Path | Content |
|---|---|
| `translations/<lang>/<module>.json` | delivered translation |
| `translations/<lang>/_categories.json` | category names, **only** as a file |
| `metadata/<module>.json` | raw data from drupal.org |
| `status.json` | sync state |
| `audit_backups/` | backups made before fixes |
| `exchange/` | data package for other hubs, if offered |
| `agent-docs/` | sparse checkout of the use cases |

## Public API

Base: `https://<hub address>/api`. No login, JSON. There is **no versioning** and no promised stability. Requests are [limited](10-requirements.md#built-in-limits) per address (response `429`).

| Address | Parameters | Cache header |
|---|---|---|
| `GET`/`HEAD /health` | | |
| `GET /languages` | | |
| `GET /<lang>/<module>.json` | | |
| `GET /categories/names` | `langcode` | |
| `GET /store/search` | `q`, `lang`, `core`, `category`, `sort` (`popular`, `new`, `az`), `limit` (≤ 50), `offset`, `covered`, `maintained`, `active`, `cards` | 60 s |
| `GET /store/category-counts` | `core`, `covered`, `maintained`, `active` | 300 s |
| `GET /store/category-texts` | language | 300 s |
| `GET /store/projects` | `names` (1 to 50), `langcode` | 300 s |
| `GET /store/docs` | `names` (≤ 50), language | 300 s |
| `GET /store/picks` | language | 300 s |
| `GET /store/trending` | `days` (1 to 60), `limit` (≤ 50) | 300 s |
| `POST /store/ratings` | `machine_name`, `stars`, `site_id` (UUID v4) | |

`core` is the Drupal version as a number, for example `11000000`.

### Examples (shortened, from the running hub)

Approved translation, `GET /de/token.json`:

```json
{
  "machine_name": "token",
  "title": "Token",
  "body": {
    "value": "<p>Stellt Platzhaltervariablen (Tokens) sowie eine Schnittstelle …</p>",
    "summary": "…"
  },
  "screenshot_alts": {},
  "is_reviewed": true,
  "source_hash": "…",
  "updated": 0
}
```

Translations that do not exist **or are not approved** answer with `404`. Clients should also respect `is_reviewed` and **filter the HTML themselves**, even though the hub filters already. `updated` is a Unix timestamp (shortened here).

Search, `GET /store/search?q=redirect&lang=en&core=11000000&limit=2`:

```json
{"query":"redirect","total":865,"results":[
  {"machine_name":"redirect","score":230.71},
  {"machine_name":"login_redirect_per_role","score":181.6}]}
```

With `cards=1` each hit carries an object in the format of the drupal.org JSON:API (without the description text), so the client need not ask drupal.org for it.

Use cases, `GET /store/docs?names=token&langcode=de`:

```json
{"docs":{"token":{"version":"1.17.x","summary":"Token provides …",
  "use_cases":["Fügen Sie einem benutzerdefinierten Konfigurationsformular …"],
  "use_cases_lang":"de","keywords":["…"]}},
 "source":{"name":"agent-module-documentation","author":"Marcus Johansson",
  "license":"MIT","ai_generated":true}}
```

Trends, `GET /store/trending?days=7&limit=2`:

```json
{"ready":true,"as_of":"2026-11-19","since":"2026-11-17","days":2,
 "trending":[{"machine_name":"phpmailer","installs":86,"delta":86,"pct":430,"is_new":true}]}
```

`days` in the answer is the **actual** span between the two measurements and can be shorter than requested.

## Authentication

`POST /api/auth/login` returns a token (JWT, 7 days), sent as `Authorization: Bearer …`. Locking, role changes and a new password take effect immediately. `401` means not logged in, `403` not permitted. All routes with their access level: [API reference](api-reference.md).

## What a stable API still needs

Versioning, an OpenAPI description, a batch request for translations, consistent language parameters (`lang` and `langcode`), English error messages.
