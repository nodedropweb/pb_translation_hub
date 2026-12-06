# 2. How we use drupal.org

[Back to the overview](README.md)

The hub lives on data the Drupal community provides. This chapter lists **every request**, including the ones that are not solved well.

## The rules we measure ourselves against

The page [Drupal.org APIs](https://www.drupal.org/drupalorg/api) asks (in essence) to use the APIs respectfully, send a suitable user agent, **make requests from a single thread**, cache results where possible, and says abuse will be blocked. The [robots.txt](https://www.drupal.org/robots.txt) states `Crawl-delay: 10` for crawlers.

## User agent

The hub's runs send:

```text
User-Agent: PBTranslationHub/<version> (+<operator contact URL>)
```

The contact comes from `SYNC_CONTACT`; it is set on our hub. All of the hub's requests to drupal.org send this user agent.

## All requests made by the hub

| Purpose | Address | Trigger | Pause | Code |
|---|---|---|---|---|
| Full sync | `GET /jsonapi/index/project_modules` | click, schedule (weekday) | 300 ms per page | `index.js` |
| Incremental sync | `GET /jsonapi/node/project_module` | daily, click | 300 ms per page | `index.js` |
| Single module | `GET /jsonapi/node/project_module` | click | single | `routes/sync.js` |
| Install numbers | `GET /jsonapi/index/project_modules` (two fields) | about weekly | 300 ms per page | `lib/installSnapshots.js` |
| "Maintained" / "active" | `GET /drupalorg-api/project-browser-filters` | search index rebuild and refresh | single, at most 2 retries | `lib/storeSearch.js` |
| Maintainers | `GET /drupalorg-api/project-maintainers?nid=…` | automatic run | **at least 10 s** | `lib/maintainerScraper.js` |
| New person: name, picture | `GET /u/<name>` (HTML page), else `GET /api-d7/user.json` | unknown people only | at least 10 s | same |
| Organizations: lists | `GET /api-d7/node.json?type=project_…&limit=50` | weekly sweep | **at least 10 s** | `lib/orgScraper.js` |
| Themes: number of sites | `GET /api-d7/node.json?type=project_theme&limit=50` | weekly, unless the sweep has read them already | **at least 10 s** | same |
| Organizations: items | `GET /api-d7/field_collection_item/<id>.json` | open items | at least 10 s | same |
| Organizations: profile, logo address | `GET /api-d7/node/<nid>.json`, `/api-d7/file/<fid>.json` | new or older than 30 days | at least 10 s | same |
| Usage history | `GET /project/usage/<name>` (HTML page) | script only | at least 10 s | `lib/usageHistory.js` |
| Categories | `GET /jsonapi/taxonomy_term/module_categories` | call of the hub address `/api/categories`, **at most once an hour** | none | `routes/categories.js` |
| Unknown module | `GET /jsonapi/node/project_module` | **logged in** only: call for a module the hub does not have | single | `routes/projects.js` |
| Debugging | `GET /jsonapi/node/project_module` | with the debug key only (switched off on the running hub) | 1 s | `routes/sync.js` |

The editors' browsers also load logos (`git.drupalcode.org/…/-/avatar` or drupal.org) and images inside descriptions directly. The same applies to screenshots in the editor.

## The sync in detail

![The sync page: last runs, quick sync, schedule and full sync.](../images/en/03-sync.png)

*The sync page: last runs, quick sync, schedule and full sync.*

### Full sync

- Pages of 50 projects, `filter[status]=1`, `sort=machine_name`.
- Instead of growing offsets it pages by the **last machine name** (`filter[waterfall] machine_name > …`). This stays fast with tens of thousands of projects and can be resumed.
- `include=field_module_categories,field_maintenance_status,field_development_status,uid,field_project_images`, so one request per page is enough.
- If the cursor stops moving, the run aborts instead of looping forever.
- Order of magnitude: about 1,300 requests.

### Incremental sync

- `filter[changed] > last run − 1 hour`, `sort=-changed`, pages of 50.
- The baseline is the **start** of the last successful run, so changes made during a run are not lost.

### What happens to each response

1. If `changed` is the same and the raw file exists, the module is **skipped** (nothing is written).
2. Otherwise the hub compares old and new text and records `new_module`, `description_changed` and, per language, `stale` (`sync_events`, the basis of the weekly charts).
3. Raw data is stored as a JSON file and in `projects.data`.
4. All changes of a page go into **one** database statement.

The sync does not delete modules from the catalogue when they disappear from drupal.org. The search index only takes published modules with releases.

### Error handling (`lib/drupalApi.js`)

| Response | Behaviour |
|---|---|
| 429, 502, 503, 504, timeout, connection reset | up to 5 retries, 2 s, 4 s, 8 s … at most 60 s, with jitter; `Retry-After` takes precedence (at most 120 s) |
| other errors | the run stops and shows a message; the next run continues |
| stop by an admin | the request in flight is aborted immediately |

## Maintainers and organizations

The project lists of drupal.org contain neither maintainers nor the names of supporters. The hub fetches them separately and deliberately slowly.

**Order for maintainers:** popular projects never read before (1,000 installs or more), then projects created in the last 30 days, then by installs. A project is read again only if it changed or the entry is older than 90 days; failed ones after 1 day at the earliest, empty ones after 7 days. The 90 days are lengthened per project by 0 to 20 days (derived from the name) so that re-reads do not all fall due on the same day. At most 6,000 projects a day are read again (`MAINTAINER_DAILY_CAP`, 0 = no limit); never-read projects always go first and are not held back by the limit. A burst of changed projects is therefore worked off over several days.

**When throttled (429 or 403):** stop asking immediately, wait 15 minutes, then twice as long, at most 6 hours. `Retry-After` is the lower bound. The project stays in the queue.

**Configurable** in the interface: on/off, time windows, pause (10 to 3600 seconds, less is not possible), number per run.

**Stored** are references: name, profile URL, picture **URL**, user ID; for organizations name, URLs, logo URL, headquarters and a short text (at most 900 characters). No image copies. **Data maintained by hand is never overwritten.**

If drupal.org does not show an organization publicly (the answer is an empty shell, for example for organizations that were not approved or were deleted), that is no error of the hub: the run counts it as "unavailable" and asks again only after 7 days.

This is **personal data** from public profiles. There is no way yet for the people concerned to request deletion themselves; editors can change or delete entries. A later run can create deleted people again.

**Status:** about 62,000 projects are still waiting for their maintainers, about 9 days of continuous running (roughly 13 seconds per request).

## If drupal.org changes

| Dependency | Risk |
|---|---|
| `project/usage` (HTML) | if the markup changes, the parser returns nothing; nothing is overwritten |
| `/u/<name>` (HTML) | same; fallback to `api-d7/user.json` (no picture) |
| `api-d7` | according to the API page the prefix may change |
| `drupalorg-api/…` | interfaces for Project Browser and the `drupalorg` project, not promised to third parties |

## Deviations and what we should change

Fixed on 25 November 2026: requests without user agent and without caching, and the image proxy. Still open:

| Deviation | Today | Proposal |
|---|---|---|
| JSON:API pacing | sync and measurement pause 300 ms, not 10 s | ask the infrastructure team which pace they want for JSON:API; the value is configurable (`SYNC_DELAY_MS`) |
| "Single thread" | sync, measurement and maintainer run can overlap | one shared queue for all requests to drupal.org |
| robots.txt | the crawler rules disallow URLs with `sort` parameters; our API requests use `sort` for paging | clarify whether robots.txt is meant to apply to the documented interfaces |
| Pages instead of interfaces | profile pages and usage pages are read as HTML | ask for fields in the interfaces (a person's picture, weekly history) |

**Wishes for drupal.org** that would make many of these requests unnecessary: maintainers and supporters as relationships in `jsonapi/index/project_modules`, the picture URL in the maintainer interface, and a "changes since …" query for usage numbers.

## What the Drupal modules request themselves

Both modules still fetch **base data directly from drupal.org**; the hub does not mirror it for them (exception: search in Project Store).

| Module | Addresses | Caching | User agent |
|---|---|---|---|
| PB Localizer | `jsonapi/index/project_modules`, `jsonapi/taxonomy_term/module_categories` | Project Browser's own; the module disables the page cache for these requests | Drupal's default |
| Project Store | `jsonapi/index/project_modules` (lists, details), `jsonapi/taxonomy_term/module_categories`, `api-d7/node.json` (license, links, release notes), `updates.drupal.org/release-history/<project>/current`; only if enabled (default: off) the project page for maintainers | lists 1 h, details 6 h, categories 24 h, failures 60 s | `ProjectStore/<version> (Drupal/<version>)` |

Project Store sends the requests for a module page in parallel so that it appears quickly. Without hub search it also asks for the module count per category (one small request per category, cached 6 h). With hub search, hits and card data come from the hub, which takes load off drupal.org.
