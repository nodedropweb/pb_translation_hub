# 6. Daten und Schnittstellen

[Zurück zur Übersicht](README.md)

## Datenmodell

```mermaid
erDiagram
  projects ||--o{ translations : "je Sprache"
  projects ||--o{ translation_suggestions : "Verlauf"
  projects ||--o| store_module_docs : "Anwendungsfälle"
  store_module_docs ||--o{ store_module_docs_i18n : "je Sprache"
  projects ||--o{ store_project_people : ""
  store_people ||--o{ store_project_people : ""
  projects ||--o{ store_project_orgs : ""
  store_organizations ||--o{ store_project_orgs : ""
  projects ||--o{ store_search_text : "je Sprache"
  projects ||--o{ project_install_snapshots : "je Messung"
  users ||--o{ ai_queue_jobs : ""
  ai_queue_jobs ||--o{ ai_queue_items : ""
```

Die Linien zeigen die fachliche Zuordnung über den Maschinennamen; Fremdschlüssel erzwingt die Datenbank nicht durchgehend.

### Kern

| Tabelle | Schlüssel | Wichtige Spalten |
|---|---|---|
| `projects` | `machine_name` | `title`, `data` (vollständiges JSON:API-Objekt), `changed`; berechnet: `semver_min`, `semver_max`, `src_hash` |
| `translations` | `machine_name`, `langcode` | `title`, `summary`, `body`, `screenshot_alts`, `source_hash`, `is_reviewed`, `updated_at` |
| `translation_suggestions` | `id` | wie oben, dazu `user_id`, `suggestion_type` (`ai`, `manual`, `deepl`) |
| `glossary_terms` | `id` | `lang_code`, `source_word`, `word_forms`, `preferred_word`, `explanation` |
| `sync_events` | je Modul, Art, Sprache, Tag | `new_module`, `description_changed`, `stale` |
| `ai_queue_jobs`, `ai_queue_items` | | Auftrag und Status je Modul |
| `ignored_projects`, `priority_projects` | | ausgeblendete bzw. bevorzugte Module |
| `users` | `id` | `role`, `user_type`, `is_active`, `target_languages`, verschlüsselte Schlüssel |

### Store, Suche, Läufe, Betrieb

| Gruppe | Tabellen |
|---|---|
| Redaktion | `store_picks`, `store_pick_texts`, `store_pick_settings`, `store_category_texts`, `store_project_meta`, `store_project_texts` |
| Personen, Organisationen | `store_people`, `store_organizations`, `store_project_people`, `store_project_orgs`, `store_org_items`, `store_org_state` |
| Bewertungen, Trends | `store_ratings`, `project_install_snapshots`, `store_usage_history` |
| Suche | `store_search_text`, `store_search_meta`, `store_search_categories`, `store_search_synonyms` |
| Themes | `store_themes`, `store_theme_usage`, `store_theme_releases` |
| Anwendungsfälle | `store_module_docs`, `store_module_docs_i18n` (`source`: `ai` oder `human`) |
| Läufe, Bericht | `store_scrape_settings`, `store_scrape_runs`, `store_scrape_log`, `store_report_settings`, `store_push_keys`, `store_push_subscriptions`, `store_resource_samples` |
| Datenabgleich | `store_exchange_state` ([Daten von einem anderen Hub holen](11-cloudron.md#daten-laufend-von-einem-anderen-hub-holen)) |
| Verwaltung | `site_settings`, `site_usage_sites`, `site_usage_daily`, `schema_migrations` |

In `source`-Spalten bedeutet `manual` bzw. `human`: **Automatik lässt die Finger davon.**

### Dateien (`server/data`)

| Pfad | Inhalt |
|---|---|
| `translations/<sprache>/<modul>.json` | ausgelieferte Übersetzung |
| `translations/<sprache>/_categories.json` | Kategorienamen, **nur** als Datei |
| `metadata/<modul>.json` | Rohdaten von drupal.org |
| `status.json` | Stand des Abgleichs |
| `audit_backups/` | Sicherungen vor Korrekturen |
| `exchange/` | Datenpaket für andere Hubs, falls bereitgestellt |
| `agent-docs/` | sparsamer Abzug der Anwendungsfälle |

## Öffentliche Schnittstellen

Basis: `https://<Adresse des Hubs>/api`. Keine Anmeldung, JSON. Es gibt **keine Versionierung** und keine zugesicherte Stabilität. Je Adresse ist die Menge [begrenzt](10-anforderungen.md#eingebaute-begrenzung) (Antwort `429`).

| Adresse | Parameter | Zwischenspeicher (Kopfzeile) |
|---|---|---|
| `GET`/`HEAD /health` | | |
| `GET /languages` | | |
| `GET /<sprache>/<modul>.json` | | |
| `GET /categories/names` | `langcode` | |
| `GET /store/search` | `q`, `lang`, `core`, `category`, `sort` (`popular`, `new`, `az`), `limit` (≤ 50), `offset`, `covered`, `maintained`, `active`, `cards` | 60 s |
| `GET /store/category-counts` | `core`, `covered`, `maintained`, `active` | 300 s |
| `GET /store/category-texts` | Sprache | 300 s |
| `GET /store/projects` | `names` (1 bis 50), `langcode` | 300 s |
| `GET /store/docs` | `names` (≤ 50), Sprache | 300 s |
| `GET /store/picks` | Sprache | 300 s |
| `GET /store/trending` | `days` (1 bis 60), `limit` (≤ 50) | 300 s |
| `POST /store/ratings` | `machine_name`, `stars`, `site_id` (UUID v4) | |

`core` ist die Drupal-Version als Zahl, etwa `11000000`.

### Beispiele (gekürzt, vom laufenden Hub)

Freigegebene Übersetzung, `GET /de/token.json`:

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

Nicht vorhandene **oder nicht freigegebene** Übersetzungen antworten mit `404`. Clients sollten außerdem `is_reviewed` beachten und das HTML **selbst filtern**, auch wenn der Hub bereits filtert. `updated` ist ein Unix-Zeitstempel (hier gekürzt).

Suche, `GET /store/search?q=redirect&lang=en&core=11000000&limit=2`:

```json
{"query":"redirect","total":865,"results":[
  {"machine_name":"redirect","score":230.71},
  {"machine_name":"login_redirect_per_role","score":181.6}]}
```

Mit `cards=1` hängt an jedem Treffer ein Objekt im Format der drupal.org-JSON:API (ohne Beschreibungstext), sodass der Client dafür nicht bei drupal.org nachfragen muss.

Anwendungsfälle, `GET /store/docs?names=token&langcode=de`:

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

`days` in der Antwort ist die **tatsächliche** Spanne zwischen den beiden Messungen und kann kürzer sein als angefragt.

## Anmeldung

`POST /api/auth/login` liefert ein Token (JWT, 7 Tage), gesendet als `Authorization: Bearer …`. Sperren, Rollenwechsel und ein neues Passwort wirken sofort. `401` heißt nicht angemeldet, `403` nicht berechtigt. Alle Adressen mit Zugang: [API-Referenz](api-referenz.md).

## Was für eine stabile API fehlt

Versionierung, Beschreibung nach OpenAPI, Sammelabruf für Übersetzungen, einheitliche Sprachparameter (`lang` und `langcode`), englische Fehlermeldungen.
