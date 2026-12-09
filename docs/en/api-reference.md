# All routes of the hub API

[Back to the overview](README.md) · In addition, saving and translating work only in your own languages ([permissions](08-security.md#s6-permissions)). Generated from the source code on 25 November 2026. All addresses start with `/api`, except `/` (startup message).

Access: **public** = no login, **account** = any approved account, **reviewer** = reviewers and admins, **admin**, **debug key** = secret debugging key.

## General

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/` | public | Status page of the application server |
| `GET` | `/api/health` | public | Check availability |

## Background photos

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/unsplash/random-bg` | public | Random background photo |
| `POST` | `/api/unsplash/track-download` | public | Report use of a photo to Unsplash |

## Administration

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/admin/users/active` | admin | Active users |
| `PATCH` | `/api/admin/users/:id/deactivate` | admin | Lock a user |
| `GET` | `/api/admin/users/pending` | admin | Pending registrations |
| `POST` | `/api/admin/users/:id/approve` | admin | Approve a user |
| `DELETE` | `/api/admin/users/:id` | admin | Delete a user |
| `GET` | `/api/admin/settings` | admin | Read settings |
| `PUT` | `/api/admin/settings` | admin | Save settings |
| `GET` | `/api/legal` | public | Which legal pages are published |
| `GET` | `/api/legal/:page` | public | Legal notice (`imprint`) or privacy policy (`privacy`), `?lang=en` |
| `GET` | `/api/admin/legal` | admin | Read all versions |
| `PUT` | `/api/admin/legal/:page/:lang` | admin | Save and publish a version |

## Data exchange between hubs

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/exchange/manifest` | public | Table of contents of the data package (404 if not offered) |
| `GET` | `/api/exchange/files/:file` | public | One part of the package (`ndjson.gz`), 120 requests per hour |
| `GET` | `/api/admin/exchange` | admin | Settings and state |
| `PUT` | `/api/admin/exchange` | admin | Save offering, fetching and the address |
| `POST` | `/api/admin/exchange/run` | admin | Fetch now |

## AI translation

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/ai/stale-machine-names` | account | Names of outdated translations |
| `POST` | `/api/ai/translate-bulk` | account | Translate several modules with Gemini |
| `GET` | `/api/ai/model-info` | account | Active AI model and prices |
| `POST` | `/api/ai/estimate-cost` | account | Estimate cost |
| `POST` | `/api/ai/deepl-translate` | account | Translate one module with DeepL |
| `GET` | `/api/ai/deepl-usage` | account | DeepL usage |

## AI queue

| Method | Address | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/ai/queue` | account | Create an AI job |
| `GET` | `/api/ai/queue` | account | List jobs |
| `GET` | `/api/ai/queue/:id` | account | One job with its errors |
| `POST` | `/api/ai/queue/:id/pause` | account | Pause a job |
| `POST` | `/api/ai/queue/:id/resume` | account | Resume a job |
| `POST` | `/api/ai/queue/:id/cancel` | account | Cancel a job |
| `DELETE` | `/api/ai/queue/:id` | account | Remove a finished job |
| `POST` | `/api/ai/queue/clear-finished` | account | Remove all finished jobs |
| `POST` | `/api/ai/queue/:id/retry-failed` | account | Retry failed items |

## Audit

| Method | Address | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/audit/run` | reviewer | Start an audit run |
| `GET` | `/api/audit/dashboard` | reviewer | Coverage figures |
| `GET` | `/api/audit/status` | reviewer | Audit run status |
| `GET` | `/api/audit/findings` | reviewer | Findings |
| `GET` | `/api/audit/finding-detail` | reviewer | A finding compared |
| `GET` | `/api/audit/module` | reviewer | Findings of a module for the editor |
| `POST` | `/api/audit/recheck` | reviewer | Check a module again |
| `POST` | `/api/audit/verify-assignments` | reviewer | Resolve unclear assignments with AI |
| `POST` | `/api/audit/fix-title` | reviewer | Reset a title |
| `POST` | `/api/audit/fix-titles` | reviewer | Reset titles in bulk |
| `POST` | `/api/audit/remove-translation` | reviewer | Remove a misassigned translation (with backup) |
| `POST` | `/api/audit/fix-assignments` | reviewer | Fix assignments in bulk |
| `POST` | `/api/audit/fix-markup` | reviewer | Fix code markup |
| `POST` | `/api/audit/fix-markups` | reviewer | Fix code markup in bulk |
| `GET` | `/api/audit/case` | reviewer | One case with before and after |
| `GET` | `/api/audit/lanes` | reviewer | Findings by effort |
| `GET` | `/api/audit/queue` | reviewer | Next case |
| `POST` | `/api/audit/apply` | reviewer | Apply a fix |
| `POST` | `/api/audit/apply-batch` | reviewer | Apply fixes in bulk |
| `GET` | `/api/audit/actions` | reviewer | Recently applied fixes |
| `POST` | `/api/audit/undo` | reviewer | Undo a fix |

## Accounts

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/auth/registration-status` | public | Is registration open? |
| `POST` | `/api/auth/register` | public | Register (rate limited) |
| `POST` | `/api/auth/login` | public | Log in (rate limited) |
| `GET` | `/api/auth/me` | account | Own profile |
| `PUT` | `/api/user/profile` | account | Save profile and AI keys |
| `PUT` | `/api/user/password` | account | Change password |
| `POST` | `/api/user/avatar` | account | Upload profile picture |

## Categories

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/autocomplete` | account | Autocomplete for the module search |
| `GET` | `/api/categories` | public | Categories with translation |
| `GET` | `/api/categories/names` | public | Translated category names |
| `POST` | `/api/categories/translate` | reviewer | Save category names |
| `POST` | `/api/categories/import-local` | admin | Import categories from a local cache |

## Analytics

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/dashboard/weekly` | public | Weekly history |

## Glossary

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/glossary` | account | Read the glossary |
| `POST` | `/api/glossary` | reviewer | Create a term |
| `PUT` | `/api/glossary/:id` | reviewer | Change a term |
| `DELETE` | `/api/glossary/:id` | reviewer | Delete a term |

## Spell check

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/languagetool/status` | account | Is the spell check available? |
| `POST` | `/api/languagetool/check` | account | Check a text |

## Modules

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/languages` | public | Supported languages |
| `GET` | `/api/projects` | public | Module list with filters (approved content only without login) |
| `GET` | `/api/projects/names` | account | Names of a result list only |
| `GET` | `/api/projects/filter-counts` | public | Counts for the filters |
| `GET` | `/api/stats` | public | Totals |
| `GET` | `/api/projects/:machine_name` | public | One module with translation |
| `POST` | `/api/projects/:machine_name/ignore` | reviewer | Ignore a module |
| `DELETE` | `/api/projects/:machine_name/ignore` | reviewer | Stop ignoring |
| `DELETE` | `/api/projects/ignore-all` | admin | Restore all ignored modules |
| `GET` | `/api/config/help-videos` | public | URLs of the help videos |

## Installations

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/admin/sites` | admin | Sites using the hub |

## Store

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/store/picks` | public | Picks |
| `GET` | `/api/store/category-texts` | public | Category descriptions |
| `GET` | `/api/admin/store/picks` | reviewer | Picks for editing |
| `PUT` | `/api/admin/store/picks` | reviewer | Save picks |
| `PUT` | `/api/admin/store/category-texts` | reviewer | Save category descriptions |
| `GET` | `/api/store/search` | public | Search and lists |
| `GET` | `/api/store/category-counts` | public | Count per category |
| `GET` | `/api/store/docs` | public | Use cases and keywords |
| `GET` | `/api/store/extensions` | public | Modules that need `?module=…` or are connected with it |
| `GET` | `/api/store/orgs` | public | Organizations whose name contains `?q=…` |
| `GET` | `/api/store/orgs/:id` | public | One organization with the number of its modules |
| `GET` | `/api/store/topics` | public | Keywords that contain `?q=…` |
| `GET` | `/api/store/themes` | public | Themes: list, or search with `?q=…` |
| `GET` | `/api/admin/store/docs-translate/status` | reviewer | Bulk translation status |
| `POST` | `/api/admin/store/docs-translate/estimate` | reviewer | Estimate cost |
| `POST` | `/api/admin/store/docs-translate/start` | reviewer | Start bulk translation |
| `POST` | `/api/admin/store/docs-translate/stop` | reviewer | Stop bulk translation |
| `GET` | `/api/admin/store/docs/:name` | reviewer | Use cases for editing |
| `PUT` | `/api/admin/store/docs/:name/:lang` | reviewer | Save a hand-corrected translation |
| `GET` | `/api/admin/store/auto-picks` | reviewer | View automatic picks |
| `PUT` | `/api/admin/store/auto-picks` | reviewer | Save their settings |
| `POST` | `/api/admin/store/auto-picks/reroll` | reviewer | Roll again |
| `GET` | `/api/admin/store/search-status` | reviewer | Search index status |
| `GET` | `/api/admin/store/search-synonyms` | reviewer | Read synonyms |
| `PUT` | `/api/admin/store/search-synonyms` | reviewer | Save synonyms |
| `POST` | `/api/admin/store/search-rebuild` | admin | Rebuild the search index |
| `GET` | `/api/store/trending` | public | Biggest growth |
| `POST` | `/api/admin/store/snapshot` | admin | Measure install numbers now |

## Store data

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/store/projects` | public | Extra information about modules |
| `GET` | `/api/admin/store/people` | reviewer | People |
| `PUT` | `/api/admin/store/people/:username` | reviewer | Save a person |
| `DELETE` | `/api/admin/store/people/:username` | admin | Delete a person |
| `GET` | `/api/admin/store/orgs` | reviewer | Organizations |
| `POST` | `/api/admin/store/orgs` | reviewer | Create an organization |
| `PUT` | `/api/admin/store/orgs/:id` | reviewer | Change an organization |
| `DELETE` | `/api/admin/store/orgs/:id` | admin | Delete an organization |
| `GET` | `/api/admin/store/projects/:name` | reviewer | Information of a module |
| `GET` | `/api/admin/store/projects/:name/supporter-suggestions` | reviewer | Suggest supporters |
| `PUT` | `/api/admin/store/projects/:name` | reviewer | Save a module's information |
| `GET` | `/api/admin/store/coverage` | reviewer | Gaps |
| `GET` | `/api/admin/store/scrape-status` | reviewer | Maintainer run status |
| `GET` | `/api/admin/store/scrape` | reviewer | Status and settings of runs |
| `PUT` | `/api/admin/store/scrape-control` | admin | Order of the runs and how many at a time |
| `PUT` | `/api/admin/store/scrape/:kind/settings` | admin | Configure a run |
| `POST` | `/api/admin/store/scrape/:kind/start` | admin | Start a run |
| `POST` | `/api/admin/store/scrape/:kind/stop` | admin | Stop a run |
| `POST` | `/api/admin/store/scrape/organizations/restart` | admin | Read organizations from the start |
| `GET` | `/api/admin/store/progress` | reviewer | Progress of all runs |
| `GET` | `/api/admin/store/report` | reviewer | Daily report |
| `PUT` | `/api/admin/store/report/settings` | admin | Configure the report |
| `POST` | `/api/admin/store/report/subscribe` | admin | Subscribe a device |
| `POST` | `/api/admin/store/report/unsubscribe` | admin | Unsubscribe a device |
| `POST` | `/api/admin/store/report/test` | admin | Test message |
| `POST` | `/api/admin/store/scrape-maintainers` | admin | Manual maintainer run |
| `POST` | `/api/admin/store/scrape-stop` | admin | Stop maintainer run |

## Ratings

| Method | Address | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/store/ratings` | public | Submit a rating |
| `GET` | `/api/admin/store/ratings` | reviewer | View ratings |
| `POST` | `/api/admin/store/ratings/hide` | reviewer | Hide a vote |
| `POST` | `/api/admin/store/ratings/hide-site` | reviewer | Hide all votes of a site |

## Sync

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/debug/sync/inspect/:machine_name` | debug key | Debug: compare stored data with drupal.org |
| `POST` | `/api/debug/sync/force/:machine_name` | debug key | Debug: force sync of a module |
| `POST` | `/api/debug/sync/quick` | debug key | Debug: quick sync with log |
| `POST` | `/api/sync/project/:machine_name` | reviewer | Sync one module |
| `GET` | `/api/sync/status` | public | Sync status |
| `POST` | `/api/sync/start` | admin | Start full sync |
| `POST` | `/api/sync/stop` | admin | Stop sync |
| `POST` | `/api/sync/translations` | admin | Import translation files |
| `POST` | `/api/sync/quick` | admin | Start quick sync |
| `POST` | `/api/sync/priority` | admin | Import priority list |

## Schedule

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/sync/schedule` | account | Read schedule |
| `PUT` | `/api/sync/schedule` | admin | Save schedule |

## Translations

| Method | Address | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/translations/:langcode/:machine_name` | account | Read a translation |
| `POST` | `/api/translations/:langcode/:machine_name` | account | Save; approval for reviewers and admins only |
| `PATCH` | `/api/translations/:langcode/:machine_name/unreview` | reviewer | Withdraw approval |
| `POST` | `/api/translations/unreview-all` | admin | Withdraw all approvals of a language |
| `GET` | `/api/suggestions/:langcode/:machine_name` | account | Earlier versions and suggestions |
| `POST` | `/api/suggestions/:langcode/:machine_name` | account | Save a suggestion |
| `DELETE` | `/api/suggestions/:id` | account | Delete a suggestion |
| `POST` | `/api/import-local` | admin | Import modules from a local cache |
| `GET` | `/api/debug/:langcode/:filename` | debug key | Debug: also unreviewed translations |
| `GET` | `/api/:langcode/:filename` | public | Translation file (approved only without login) |
