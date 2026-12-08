# 5. Search, store data and modules

[Back to the overview](README.md)

## Search (`lib/storeSearch.js`)

![Search index, test search and synonyms.](../images/en/09-store-search.png)

*Store data, "Search" tab: index status, test search, synonyms.*

### Index

| Table | Content |
|---|---|
| `store_search_text` | per module and language: title, machine name as words, summary, plain text (up to 4,000 characters) plus use cases and keywords; four FULLTEXT indexes |
| `store_search_meta` | installs, compatible Drupal versions, security coverage, maintained, in development, creation date |
| `store_search_categories` | category assignments |

Published modules with at least one release are included. Translated texts are added for languages with at least 100 translations. Modules whose security coverage was revoked never appear.

### How a search runs

1. Up to 6 words made of letters and digits.
2. A rough word stem, so that the German "Formulare" also finds "Formular" (not a real stemmer).
3. Add the language's synonyms (at most 12 words).
4. First **all** words must occur; if that finds nothing, one is enough.
5. Words of 5 characters or more are also found inside titles and summaries.

### Ranking

| Feature | Weight |
|---|---|
| Hit in title and machine name | × 6 |
| Hit in summary | × 2 |
| Hit in text | × 1 |
| Synonym in title / summary | × 4 / × 1.5 |
| Module is named exactly like a synonym | + 45 |
| Machine name exact / starts with | + 60 / + 12 |
| Title exact / starts with | + 40 / + 8 |
| Hit in the chosen language | + 1.5 |
| Popularity | + 4 × log10(installs + 1) |

The weights are chosen by hand. `scripts/search-eval.js` helps to assess changes.

**Filters:** Drupal version, category, covered by security advisories, maintained, in active development. "Maintained" and "active" use drupal.org's status lists for Project Browser. Without a search term the same address returns lists by popularity, date or title.

## Suggestions while typing (Project Store)

From the second character, 200 ms after the last keystroke:

| Group | Content |
|---|---|
| Modules | up to 5, most popular first, respecting the chosen filters |
| Use cases | up to 3 from exactly these modules, the best fitting one per module; labelled "Generated automatically" |
| Categories | up to 2 whose name contains the search text |
| Show all results | runs the full search |

Modules appear first, use cases follow. Stale responses are discarded. Arrow keys, Enter and Esc work; the list is marked up as a combobox for screen readers.

![Search suggestions for "redirect".](../images/en/13-store-search-suggestions.png)

*Suggestions for "redirect": modules and matching use cases.*

## Store data

![Store data, "Gaps" tab.](../images/en/07-store-gaps.png)

*"Gaps" tab with a maintainer run in progress.*

| Tab | Function |
|---|---|
| Gaps | missing information on popular modules |
| Projects | maintainers, supporters, links, images, license, short text per language, hide |
| People, Organizations | maintain and protect profiles |
| Picks | tiles on the start page |
| Categories | description texts |
| Ratings | view, hide abuse |
| Search | status, synonyms, rebuild |
| Use cases | translate, estimate cost |
| Runs | control automatic requests, daily report |

**Precedence:** values set by hand beat drupal.org; automatically collected ones only fill gaps.

**Maintainers and supporting organizations:** the hub reads both from drupal.org itself.

| | When the hub notices a change |
|---|---|
| Maintainers | new projects and projects changed on drupal.org usually within a day, unchanged ones after about 90 to 110 days |
| Supporting organizations (entered on the project) | with the weekly pass over all projects, so usually within a little over a week |

If one of these lists is changed and saved under *Projects*, it counts as set by hand for this project: the hub no longer syncs it, even if someone is added on drupal.org. To return to syncing, save the list empty; supporting organizations then reappear with the next pass, maintainers only when the project is due again. The hub does not read organizations from a person's own profile.

### Picks

![Automatic picks.](../images/en/08-store-picks.png)

Picks set by hand come first. The rest is filled by a **daily random selection**: only modules for Drupal 11 or 12, with a summary, coverage not revoked, not hidden, with a minimum number of installs (configurable, default 300), at most two per category. Randomness is derived from the date: the same selection all day, also after a restart. It is not a judgement of quality.

### Trends

Based on the install measurements: growth in percent compared with a measurement at least *n* days old. At least 50 installs and 5 new ones; small baselines are raised to 20 so that 3 → 30 does not lead everything; newcomers with more than 1,000 installs are ignored (probably a measurement gap).

### Ratings

- 1 to 5 stars, **one vote per site and module**.
- A random site identifier is sent; only its SHA-256 is stored. No address, no name.
- An average appears from **5** votes on.
- Limits per hour: 60 votes per identifier, 120 per address, 5,000 in total.
- Abuse can be made harder, not prevented: identifiers can be invented ([S15](08-security.md#s15)).

### Themes

Themes have their own tables, so the store's module lists and search answer as before. In the editorial area they are kept in `projects` like modules and are translated the same way. The switch **All / Modules / Themes** of the project list (parameter `type=module|theme` on `/api/projects`, `/api/projects/names`, `/api/projects/filter-counts`, `/api/projects/:machine_name` and `/api/ai/queue`) picks one kind; without it everything counts. The Drupal versions of themes are added to `projects` from the package data, so the version filter works for them too. Themes alone are sorted by number of sites, so the AI queue translates the most used first. `lib/themes.js` brings them together from three sources:

- **Project list** of drupal.org (the JSON:API list the Project Browser uses, filtered to themes), once a day, about 70 requests: title, description, logo, pictures, security coverage and status. It waits while the module sync runs and also updates `projects`, so descriptions can be translated. Themes that a complete run no longer sees leave the store, unless more than a tenth would go. `THEME_SYNC=off` switches it off.
- **Number of sites**: `project_usage` in the api-d7 lists of the themes (about 70 requests with a pause of at least 10 s, so about 12 minutes). The theme run reads them weekly itself, so they do not wait behind the module lists. It shares the position with the organization sweep: what one of them has read, the other does not load again, and an interrupted pass is resumed.
- **Releases** from packages.drupal.org: newest version, its date and the Drupal versions that at least one release supports. Read in the same run as the dependencies of modules (so never two streams), each theme again after 14 days or when the change feed names it.

`GET /api/store/themes` lists themes (`sort=popular|new|az|updated`) or searches them (`q`, also in the translations of `lang`), with `core`, `covered`, `maintained`, `active`, `org` (only the themes of one supporting organization), `limit`, `offset` and `cards=1` (card data with up to four pictures; themes keep them in their description, so they are taken from there, from drupal.org only). With `core`, themes whose releases are not read yet are left out. Themes with revoked security coverage never appear.

### Extensions of a module

`lib/dependencyScraper.js` reads the Composer data of each module from packages.drupal.org (newest stable release) and stores which projects it needs; submodules are assigned to their project. Modules are read one after another with a pause of 300 ms (`RELEASE_DELAY_MS`, at least 100), each again after 14 days; the run ends on 429 or 403. Names that cannot be Composer packages (sandbox projects are named after their node number; a few others contain spaces, capitals or start with an underscore) do not exist at packages.drupal.org: the run skips them and the progress display does not count them. It starts five minutes after the server starts; `DEPENDENCY_SCAN=off` switches it off. `GET /api/store/extensions` lists the modules that need a module, most used first.

### Modules of an organization

`lib/storeOrgs.js` uses the assignments of the supporting organizations (read from drupal.org, plus those the editors entered). Only modules in the search index count, without revoked security coverage and, with `core`, only compatible ones. `GET /api/store/orgs` suggests organizations (at least two characters, at most 20), `GET /api/store/orgs/:id` gives one of them, and `GET /api/store/search?org=…` lists its modules with the usual filters and sort orders. Maintainers name the organizations themselves, so a list can be incomplete.

### Latest release and keywords

The dependency scan stores when the newest release of each module came (`extra.drupal.datestamp`). Every hour the hub asks the change feed of packages.drupal.org which packages changed and reads those again; after a longer pause the feed answers "resync", and the regular scan catches up. `GET /api/store/search?sort=updated` sorts by that date.

The keywords of the use cases are kept one per row (`store_module_keywords`, filled by the import). `lib/storeTopics.js` suggests keywords that at least three compatible modules share, and `?topic=…` limits search and lists to them. The keywords are English and generated automatically.

The same list also holds the modules whose maintainers connect them with the module in the "Ecosystem" field of drupal.org. The organization sweep (`lib/orgScraper.js`) reads that field from the api-d7 project lists it loads anyway, so it is as old as the last sweep (weekly). Each result says `requires` and `ecosystem`; `counts` gives the number of each kind, and `?kind=requires` or `?kind=ecosystem` lists one of them.

### Use cases

![Translating use cases.](../images/en/10-store-use-cases.png)

![The use case box on a module page in Project Store.](../images/en/14-store-use-cases.png)

Source and the author's agreement: [chapter 1](01-architecture.md#the-use-cases-source-and-permission).

The import fetches only `usage.md` and `data.json` from the repository (sparse checkout), takes the newest version line per module, at most 40 use cases and 30 keywords, and records the commit. The API returns source, author, license and `ai_generated: true`.

### Supporter suggestions

drupal.org's lists contain no sponsor names, but many descriptions mention them. When an editor opens a project, the hub looks for lists following "sponsored by", "supporters" and the like and offers up to 15 names (former ones marked). Nothing is fetched. A click uses the existing organization or **creates it immediately**; it is assigned to the project only after saving.

### Runs and report

Four runs fetch data from outside: **themes** (theme list and number of sites), **organizations** (with ecosystem links), **maintainers** (profiles first) and **release data** (releases and dependencies, plus the hourly change feed). On the "Runs" tab an admin sets:

- **the order**: the highest run with work takes its turn. When a higher one has work again, the lower one stops after the current request ("gave way") and carries on later. The theme run is short and is read to the end.
- **at the same time or one after another**: two runs, but never two against the same server, or everything one after another. So the three runs at drupal.org never work side by side. With "one after another", the hourly change feed waits for its turn too.
- **per run** on or off and time windows, for organizations and maintainers also the pause between requests.

A run started by hand does not give way and works even when switched off; nothing else runs against the same server then. After "Stop" a run rests for 30 minutes, after errors for an hour, after a block for 6 hours. The control is in `lib/runControl.js`, the work of the runs in `lib/runners.js`. The daily module sync, the install measurement and the search index rebuild keep their own schedules.


![The "Runs" tab.](../images/en/11-store-runs.png)

*"Runs" tab: time windows, daily report, resource use.*

## Analytics and installations

![Analytics.](../images/en/06-analytics.png)

*Analytics: status per Drupal version and per week.*

The "Installs" page (admins only) counts requests from PB Localizer, grouped by the address the module sends along. This is self-reported and can be faked. The application server stores no IP addresses for it. Data is deleted after 90 days.

## PB Localizer (module)

A source for Project Browser (`ProxyDrupalDotOrgJsonApi`, built on Project Browser's drupal.org source).

1. Queries drupal.org as usual.
2. Fetches `GET /api/<lang>/<module>.json` from the hub for each module.
3. Takes over title, summary and description **only if approved**; descriptions pass through Drupal's `Xss::filterAdmin`.
4. Marks translated titles with `[HUB:<lang>]`.

| Behaviour | Value |
|---|---|
| Availability | quick probe (2 s); after a failure no requests for 60 s |
| Fallback | local files (`public://pb_localizer/…` or shipped) |
| Own hub | address configurable; HTTPS and public addresses only |
| **Site address** | sent as `X-PB-Site-Url`, **enabled by default**, can be disabled |

**Needs improvement:** translations are fetched one module after another and are not cached by the module itself. A batch request would be much faster. In our view the site address should only be sent after consent.

## Project Store (module)

A separate page under "Extend" (`/admin/modules/store`), permission `administer modules`, Drupal 11.1+ and 12, PHP 8.3, lifecycle *experimental*.

![Project Store start page.](../images/en/00-store-start.png)

*Project Store start page.*

| Setting | Default | Effect |
|---|---|---|
| `use_hub_translations` | on | translations and extra data from the hub |
| `use_hub_search` | on | search and lists from the hub, falling back to drupal.org |
| `ratings_enabled` | on | ratings |
| `hub_url` | community hub | own hub possible (HTTPS; HTTP locally only) |
| `replace_project_browser` | on | hides Project Browser's tab for drupal.org modules on the "Extend" page; the store's tab takes its place |
| `scrape_maintainers` | off | read maintainers from the project page |
| `allow_ui_install` | off | install from the interface through Package Manager |

Cache lifetimes for hub data: search 5 min, picks 1 min, trends 30 min, use cases 1 h, languages 24 h, "does not exist" 1 h, failures 60 s. Descriptions pass through the module's own HTML filter. Writing actions are POST only with CSRF protection.

**What the hub learns:** requested module names, language, search terms, Drupal version; for ratings the random identifier. **Without a hub** the module shows drupal.org's English data; hub features disappear.

**Relationship to Project Browser:** `replace_project_browser` is on by default. Project Browser stays installed and its tabs for recipes and core modules remain, but its tab for drupal.org modules disappears. For two projects meant to exist side by side this is not a good default, and we put it up for discussion ([chapter 9](09-collaboration.md)).
