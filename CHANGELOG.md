# Changelog

All notable changes to this project are documented in this file.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).  
Dates are in `YYYY-MM-DD` format.

---

## [Unreleased]

### Changed (maintainer run, 2026-12-06)
- At most 1,500 projects a day are read again (`MAINTAINER_DAILY_CAP`, 0 = no limit); never-read projects are not held back. The 90-day age limit is lengthened per project by 0 to 20 days. A burst of changes (6,561 projects on 2026-12-01) is worked off over several days instead of 28 hours at a stretch.
- The "Progress" window counts a project as done only if it is not due for a re-read.

### Changed (order of the themes, deployed 2026-12-01)
- A search for themes keeps a chosen order (newest, title, latest release). Without install numbers, "popular" falls back to the newest release instead of the title.

### Changed (pace of the release data, deployed 2026-12-01)
- The pause between two package files is 300 ms instead of 500 ms and can be set with `RELEASE_DELAY_MS` (at least 100). Measured on 2026-12-01 against packages.drupal.org: 114 instead of 87 packages a minute, no throttling.

### Added (themes in the progress window, deployed 2026-12-01)
- The "Fortschritt" window has a row for themes: how many have their releases read, the time left and when the list was last synced.

### Changed (German wording, deployed 2026-12-01)
- The German interface and documentation say "Projektverantwortliche" (short: "Verantwortliche") instead of "Maintainer" and "Betreuer".

### Added (control of the runs, deployed 2026-12-01)
- "Runs" tab: the order of the runs (themes, organizations, maintainers, release data), two at a time (never two against the same server) or one after another, and on/off and time windows for themes and release data too. One coordinator (`lib/runControl.js`, `lib/runners.js`) replaces the separate timers; `lib/scrapeScheduler.js` is only an empty shell. `PUT /api/admin/store/scrape-control`. Settings in `site_settings` (`run_control`); the default order keeps the earlier behaviour.
- The progress window lists the runs in this order and counts the runs ahead into each remaining time.

### Added (themes for the store, deployed 2026-12-01)
- The hub collects themes for the store (migration 039, `lib/themes.js`): a daily read of the theme list of drupal.org (about 70 requests), the number of sites from the organization sweep (no extra requests), and releases with compatible Drupal versions from packages.drupal.org in the run for module dependencies. `THEME_SYNC=off` switches the daily list off.
- `GET /api/store/themes`: list and search, with the filters of the modules and card data with pictures. Module endpoints are unchanged.
- The release data row of the progress window counts themes too.

### Changed (progress window, deployed 2026-11-30)
- The window behind the "Fortschritt" button also shows the reading of release data (packages.drupal.org): state, done of total and time left, from the pace of the last 15 minutes. It runs beside the other runs; the overall time is the longest one. The daily remainder (less than 100 modules) shows no time left.

### Fixed (progress window, deployed 2026-11-30)
- Organizations showed "under an hour" although all lists were read: organizations that drupal.org does not let the hub read counted as open work. They are still tried again daily, and the window says how many there are.

### Added (ecosystem relations, deployed 2026-11-30)
- The organization sweep also keeps which projects a project's maintainers connect it with (`field_project_ecosystem` in the api-d7 lists it already loads; migration 038). No extra requests; filled in with the next sweep.
- `GET /api/store/extensions` lists modules that require a module or are connected with it, and says which (`requires`, `ecosystem`).
- `counts` per kind, and `?kind=requires|ecosystem` lists one kind.

### Added (latest release and keywords, deployed 2026-11-30)
- The dependency scan also stores the date of the newest release (migration 036; all modules are read once more). A new hourly run reads the modules that `packages.drupal.org/8/metadata/changes.json` reports as changed. `GET /api/store/search?sort=updated` sorts by that date, with and without search words, and answers with `sort` and `released` per result.
- Keywords of the use cases as a filter (migration 037, `lib/storeTopics.js`): `GET /api/store/topics?q=…`, `GET /api/store/search?topic=…` (the answer repeats `topic`), and `topics` in `GET /api/store/docs` for a single module. Only keywords that at least three modules share.

### Added (modules of an organization, deployed 2026-11-30)
- `GET /api/store/orgs?q=…&core=…&limit=…` suggests organizations by name (those beginning with the input first, then by number of modules), `GET /api/store/orgs/:id?core=…` gives one organization with the number of its modules (`lib/storeOrgs.js`).
- `GET /api/store/search?org=…` limits search and lists to the modules of an organization; the answer repeats `org`, so that the store can tell a hub without the parameter.

### Added (legal notice and privacy policy, deployed 2026-11-30)
- Pages `/legal/imprint` and `/legal/privacy` in German and English, edited by administrators (migration 035, `lib/legalPages.js`, `routes/legal.js`, `LegalEditor.svelte`). Published pages are linked in the footer, on the sign-in page and at registration. Templates in `web_client/src/lib/legalTemplates.ts` (draft, no legal advice); placeholders block publishing.

### Added (extensions of a module, deployed 2026-11-30)
- `lib/dependencyScraper.js` (migration 034) reads what each module requires from packages.drupal.org (newest stable release, 500 ms pause, every 14 days, stops on 429/403; `DEPENDENCY_SCAN=off` switches it off). Submodule packages are mapped to their project. By hand: `scripts/run-dependency-scan.js --limit N`.
- `GET /api/store/extensions?module=…&core=…&limit=…&offset=…&cards=1` lists the modules that need a module, most used first, for the store.

### Fixed (deployed 2026-11-25)
- Completeness check (AI translation and audit): headings and tables count only if they have content. Broken source HTML (`<h2>Title<h2/>`, a stray `<table>`) no longer makes a complete translation fail.

### Fixed and added (deployed 2026-11-25)
- Code in module descriptions: raw HTML/PHP inside `<code>` is escaped and multi-line code becomes `<pre><code>` for the review view, before AI translation and in the output to modules (`lib/codeBlocks.js`). Stored texts are unchanged. 94 German translations that lost such code before still need to be redone.
- Profile pictures stay current (`lib/profileRefresh.js`, migration 033): daily rotation (200 profiles), old profiles are read along during the maintainer scan, button "Profil neu lesen" on the people tab, public report endpoint `POST /api/store/people/:username/broken-picture` for modules.

### Added (single organizations, imported live once, code not yet deployed)
- `scripts/import-org.js <nid|node link>` and `importOrganizations()` in `lib/orgScraper.js` read single organizations from drupal.org even if no project lists them as a supporter. Drupal e.V. (node 2930483) was imported this way on 2026-11-22.

### Added (audit dashboard, prepared, not deployed)
- Button "Fehlende Module übersetzen" on the audit dashboard: queues up to 2,000 modules without a translation (most popular first) in the existing AI queue, with a confirmation step. Client only; no server change.

### Fixed (people with accents in their user names, local only, not deployed)

- **Migration 030: `store_people.username` and `store_project_people.username` now tell accents apart** (`utf8mb4_uca1400_as_ci`, case still ignored). With the old accent-insensitive collation `gabor-x`, `gábor-x` and `gàbor-x` counted as one person and `INSERT IGNORE` silently dropped the second, which could give a project the wrong maintainer. The foreign key is dropped and added again around the change; no rows are lost (checked locally: same counts before and after, join, cascade and case-insensitive match still work).

### Fixed (a popular project without maintainers kept waiting, local only for the order change)

- **`upgrade_status` (69,541 installs) had no maintainers.** drupal.org lists one maintainer, the user name `gábor hojtsy` (with a space and an accent). The scanner reads that name correctly; the project itself was never taken up by a scan because the queue put projects created in the last 30 days before every other unread project, and new ones keep coming. Popular unread projects (1,000 installs or more) now come first (`POPULAR_INSTALLS` in `lib/maintainerScraper.js`).
- **Scan chosen projects once:** `node scripts/run-maintainer-scrape.js --names upgrade_status,token` reads exactly these projects, also if they were read before (`names` option of `selectCandidates()`); hand-kept maintainers stay untouched. Used once on the live hub for `upgrade_status`: Gábor Hojtsy (user 4166, with picture) is now recorded by the scanner, not by hand.

### Added (category numbers with filters, local only, not deployed)

- **`GET /api/store/category-counts?core=&covered=&maintained=&active=`** (public, cached 5 minutes): the number of modules per category with the same filters as the list, so the side list of the store matches what a category shows when filters are on (`categoryCounts()` in `lib/storeSearch.js`). The module asks for it only when a filter is on and keeps drupal.org's numbers if the hub does not answer.

### Added (filters and translatable use cases, local only, not deployed)

- **Filters for the store list** like the Project Browser: `covered` (security advisory coverage), `maintained`, `active` (in active development) as `GET /api/store/search?covered=1&maintained=1&active=1`, for searches and lists. Migration 029 adds the columns to `store_search_meta`; the index build fills them. Which statuses count as maintained or active is read from drupal.org (`/drupalorg-api/project-browser-filters`) at each build, nothing is hard-coded; if drupal.org does not answer, the old values stay. 11,859 Drupal 11 modules: 7,987 covered, 11,361 maintained, 7,696 both.
- **Use cases are translatable per module.** `scripts/translate-agent-docs.js` translates keywords and use cases with Gemini and the key of a user (dry run with a cost estimate by default; `--yes` to run; the glossary is used; results are checked for count and shape before they are saved). `GET/PUT /api/admin/store/docs/:name[/:lang]` lets reviewers read and correct a translation by hand; hand-written texts (`source = 'human'`, migration 028) are never overwritten by the AI. `GET /api/store/docs` already returns translated texts when they exist.

### Added (use cases and keywords for the store, local only, not deployed)

- **Use cases and keywords from `Drupal-AI/agent-module-documentation` (MIT, Marcus Johansson).** For about 8,800 Drupal 11 projects the repository has a short summary, a long summary, 15 to 30 use cases in plain words and keywords. `scripts/import-agent-docs.js` reads `usage.md` and `data.json` (dry run by default; `--sync` makes a sparse git checkout, `--yes` writes), `lib/agentDocs.js` parses them (tests in `tests/agentDocs.test.js`), migration 027 adds `store_module_docs` and `store_module_docs_i18n`. The texts are AI generated and not reviewed; the API says so.
- **Search:** use cases and keywords are added to the text the index searches (`withDocs()` in `lib/storeSearch.js`), in the full rebuild and in the incremental refresh. A module whose docs were imported is re-indexed by the nightly rebuild.
- **`GET /api/store/docs?names=a,b&langcode=de`** (public, up to 50 names): summary, use cases and keywords per module, with `use_cases_lang` (translated use cases once they exist, otherwise English) and the source with license.
- The server image now has `git` (Dockerfile).

### Added (audit dashboard)

- **The Audit page starts with a dashboard.** Four key numbers (share translated, modules without translation, modules without their own summary, open audit findings), coverage by popularity rank (top 50, 250, 1,000, 5,000, rest), audit findings per check (click a bar to filter the list below), the categories with the most gaps, and the most popular modules without a translation. The numbers come live from the database for the modules the store shows (Drupal 11, security coverage not revoked), cached for 5 minutes (`GET /api/audit/dashboard`, `lib/auditDashboard.js`).

### Fixed (review counter lagging behind)

- **The "Review" bubble in the navigation was always a step behind.** After approving or withdrawing a translation the page asked for the new number at once, but the server still answered from a 20-second cache, so the bubble (and the "last module approved" confetti check) used the old number. The server now checks a cheap stamp of the data (last change, number of translations, approvals, ignored and all projects) on every request and recomputes as soon as it changed (`lib/stampedCache.js`, 60 s only as an upper limit). The client also refreshes the number every 45 s while the tab is visible and when you return to the tab (so approvals by other reviewers show up), when the filter in the address changes, and when you change language or Drupal version on the dashboard (before, the bubble kept the old selection).

### Added (progress button)

- **"Fortschritt" button in the store area** (all tabs, top right) with a window: one big number ("About 9.9 days", with the expected finish day), an overall bar, one bar per run (organizations, maintainers) with state, done/total and time left, and one line for problems (blocks, errors, pauses in 24 h). The button itself shows the time left. Updates every 30 s. `GET /api/admin/store/progress` (`server/lib/progress.js`). The estimate ignores time windows (a note says so when some are set).

### Added (automatic daily picks)

- **The hub picks 5 to 10 modules at random every day** for the store's slider (`server/lib/autoPicks.js`, migration `026_store_auto_picks.sql`). Picks set by hand always come first; the automatic ones fill up to the wished total. The selection is stable for the whole day (random from the date and a counter, nothing stored) and changes at midnight (Europe/Berlin). Only modules for Drupal 11 or 12 with a summary, intact security coverage, not hidden or ignored and with at least `min_installs` installs (default 300) are considered, at most two per category. In the store area → Empfehlungen: switch on/off, number (1 to 10), minimum installs, today's list and "Neu würfeln". `GET /api/store/picks` marks automatic entries with `auto: true`. Saving a later send time for the daily report now makes the report due today again.

### Added (store lists from the hub)

- **Lists without a search word come from the hub**: `GET /api/store/search?q=&sort=popular|new|az&category=&core=&limit=&offset=&cards=1` now lists modules from the search index (`storeSearch.browse()`), filtered by core version, security coverage and category, in about 0.1 s instead of the 2 to 4 s drupal.org needs for a list it has not served before. Order "az" follows drupal.org (by character code, `utf8mb4_bin`: "A11Y" before "A11y"); "new" uses the creation date (migration `025_store_search_created.sql`, filled by the next index rebuild). The Project Store module (1.0.0-alpha4) uses it and falls back to drupal.org when the hub is silent or returns an empty list.

### Added (daily report, push, resource use)

- **Daily report on your phone** (Web Push, Android Chrome; iPhone only as a home-screen app): the "Läufe" tab has a report card with progress of both runs (read in 24 h, still open, estimated time left), problems (blocks, errors) and the hub's resource use. Admins switch the report on, choose the time, time zone and language, sign a device up ("Auf diesem Gerät einschalten") and can send a test message. New `lib/push.js` (VAPID keys are created on first use and kept in `store_push_keys`, no configuration), `lib/dailyReport.js`, `lib/reportScheduler.js`, service worker `static/push-sw.js`, dependency `web-push`. Migration `024_store_report_push.sql`.
- **Resource use**: `lib/resourceSampler.js` records every 5 minutes (14 days): hub server memory, CPU (share of one core) and longest event-loop delay, machine load, memory and free disk space, database size and connections. Memory of the database and LanguageTool containers is not recorded (needs Docker access).

### Added (runs panel, tour language)

- **Store area → "Läufe" (Runs)**: one panel for the maintainer scan and the organizations scan (`ScrapeTab.svelte`, `ScrapeCard.svelte`). Shows state, pause after a block, progress, open work, list-pass progress per project type and a history of finished runs (`store_scrape_runs`). Admins can switch each run on or off, choose "always" or any number of time windows (weekdays, from/to, time zone; windows over midnight belong to the day they start), set the pause between requests (never below 10 s) and the batch size, start now, stop, and begin a new pass of the organizations scan. Settings live in `store_scrape_settings` (migration `023_store_scrape_settings.sql`) and apply immediately; `STORE_MAINTAINER_SCRAPE=0` / `STORE_ORG_SCAN=0` only remain as the default when no row exists. New `lib/scrapeSettings.js`, `lib/scrapeScheduler.js`; the runs check before every request whether they may continue.
- **Tour asks for the language first** on a user's first login (German / English, shown before step 1; a choice that changes the language reloads the page and the tour continues at the welcome step). The steps are built per language, so the tour now follows the interface language. A repeated tour from the settings skips the question.

### Added (organizations)

- **Supporting organizations are collected automatically** (second scan, `server/lib/orgScraper.js`, migration `022_store_org_scan.sql`): project lists from `api-d7/node.json?type=project_…` (50 per request, about 1,300 requests for all projects), then the `field_collection_item` entries, then each organization once (name, address, logo via `file/<fid>.json`, re-checked every 30 days). Links go to `store_project_orgs` with `source='scraped'`; hand-made organizations and links are never overwritten. Runs before the maintainer scan so only one stream of requests hits drupal.org (10 s crawl delay, pause on 429/403). `STORE_ORG_SCAN=0` turns it off; progress is in `/admin/store/scrape-status` (`organizations`).

### Changed

- **Maintainer scan uses drupal.org's own endpoint** `/drupalorg-api/project-maintainers?nid=…` (found in the `drupalorg` project on git.drupalcode.org, `DrupalOrgController::projectMaintainers`) instead of parsing the HTML project page. One JSON request per project returns all maintainers with their user number; the profile is only read for new people (real name, exact `/u/` name, picture). New migration `021_store_people_uid.sql` (`store_people.uid`). Same rules as before (10 s crawl-delay, honest User-Agent, pause on 429/403). Known people only get their `uid` set; name, picture and locks stay untouched. The old page parser stays in `maintainerParser.js` unused.

### Added

- **Hub interface in English** (for people who do not read German): `web_client/src/lib/i18n.svelte.ts` + `i18n/en.ts`. The texts in the code
  stay German and are the keys: `t('Anmelden')`; `en.ts` holds the English texts, a missing entry shows German. The language is the saved
  choice (DE/EN switch in the top bar and on the sign-in and registration pages), else the browser language (German → German,
  anything else → English); changing it reloads the page. Server error messages and audit findings are translated on the client
  (`ts()`, dictionary plus patterns). Not yet English: some progress texts the server builds, and nested reasons in audit details.
- Store area: new tab "Suche" (`SearchTab.svelte`): state of the search index with a rebuild button (admins), a trial search that shows the hit list as the store would (Drupal 11 filter), and an editor for the synonyms (search word → extra words, per language; saved with `PUT /api/admin/store/search-synonyms`). Local only until the next rollout.
- Store search (stages A and B, local only until the next rollout): own search index in the hub instead of drupal.org's full text search. Migrations `019_store_search.sql` (index tables) and `020_store_search_synonyms.sql`, `server/lib/storeSearch.js` (ranking: exact name, title and short name first, then summary and text, popularity as a factor; English and translated texts; coarse stemming for German; infix hits such as "formular" in "Kontaktformular"; synonyms such as "kontaktformular" → "webform contact form"; card data for the result list so the module does not ask drupal.org), `GET /api/store/search?q=&lang=&core=&category=&limit=&offset=&cards=1`, `POST /api/admin/store/search-rebuild`, `GET /api/admin/store/search-status`, `GET/PUT /api/admin/store/search-synonyms`, `server/lib/searchSynonymsSeed.json` (138 German entries), nightly rebuild, `scripts/rebuild-search-index.js`, `scripts/search-eval.js` with `tests/fixtures/search-queries.json` (30 English and 20 German queries). Measured on those queries: drupal.org top1 10/30, hub 21/30 (English); German 12/20 with all 20 in the top 5 (drupal.org finds nothing for German words).
- Audit as a reviewer workbench, stage 1 (plan: `AUDIT_REVIEWER_PLAN.md`): lanes "Automatisch / Entscheiden / Von Hand" (`effort` on every finding, `server/lib/auditCase.js`), case view that shows the fix as before/after and moves on to the next case (Enter = apply, S = skip), batch preview with checkboxes (cases with 8+ changes are not preselected), "Zuletzt gemacht" with undo from the backup. Routes: `GET /api/audit/lanes`, `/audit/queue`, `/audit/case`, `POST /audit/apply`, `/audit/apply-batch`, `GET /audit/actions`, `POST /audit/undo`, `GET /audit/findings?effort=`. UI: `AuditWorkbench.svelte`. Local only until the next rollout.
- New audit checks: `markup` (code and commands in the right tag, with automatic fix; `server/lib/codeMarkup.js`) and `structure` (unclosed/stray tags, only when the original is intact; `server/lib/htmlStructure.js`). Tested against all translations (no text changes outside the fix, no broken HTML, repeatable).
- Supporter suggestions from the description text: `server/lib/supporterSuggestions.js` (finds lists under headings/sentences such as "Past sponsors" or "sponsored by"; nothing is fetched or stored), `GET /api/admin/store/projects/:name/supporter-suggestions`, and a "Vorschläge aus dem Beschreibungstext" box in the project editor (one click adopts a suggestion: existing organization or a new one). Tests: `server/tests/supporterSuggestions.test.js`. Local only until the next rollout.
- Weekly usage history (opt-in, CLI only): migration `018_store_usage_history.sql`, `server/lib/usageHistory.js` (parser for the weekly table of `/project/usage/<name>`, growth calculation, runner with ≥10 s pause), `node scripts/run-usage-history.js N [--dry]`, tests in `server/tests/usageHistory.test.js`. Not yet wired into the trending ranking or the admin UI.
- `/store` → Empfehlungen: sticky save bar with unsaved-changes warning (leaving the page asks first; "Verwerfen"). Before, picks were easy to lose because saving was a button far up the page.
- Language-independent project metadata for `pb_store` (plan: `STORE_DATA.md`): migration `015_store_project_data.sql`
  (`store_people`, `store_organizations`, `store_project_people`, `store_project_orgs`, `store_project_meta`,
  `store_project_texts`), routes in `server/routes/storeData.js`: public `GET /api/store/projects?names=&langcode=`
  (maintainers, supporters, links, license, tagline with English fallback; a person has one name in every language),
  reviewer/admin `GET/PUT /api/admin/store/people`, `…/orgs`, `…/projects/:name`, `GET /api/admin/store/coverage`
  (which of the most-installed projects lack maintainers or a tagline), admin-only deletes. Validation in
  `server/lib/storeProjectData.js` (`node --test server/tests/storeProjectData.test.js`). The picks and category-text
  admin routes are now open to reviewers too.
- Maintainer automation for the store data: migration `016_store_scrape_log.sql`, `server/lib/maintainerParser.js` (reads the
  Maintainers block of a drupal.org project page: user name, profile URL, picture URL only from `https://www.drupal.org/files/`;
  the real name comes once per new person from the public profile in `api-d7/user`), `server/lib/maintainerScraper.js`
  (strictly sequential, at least 10 s between requests = robots.txt Crawl-delay, honest User-Agent, backoff on 429/5xx;
  most-installed first; a page is only read again when the project's `changed` differs or the entry is older than 90 days;
  projects with hand-set maintainers are skipped; hand-set or locked people are never overwritten; only links are stored).
  **Runs by itself** (off only with `STORE_MAINTAINER_SCRAPE=0`): first run 2 min after start, then batch after batch
  (`STORE_SCRAPE_BATCH`, default 200) until nothing is left, then an hourly look for new or changed projects. **Every project
  counts, whatever its install number**: never-read projects first (most installed first among them). On HTTP 429/403 the hub
  stops asking, pauses 15 min (doubling, at most 6 h, never less than Retry-After) and retries the same project; the Lücken tab
  shows the pause. `STORE_SCRAPE_DELAY_MS` can only raise the 10 s pause. Admins can start a
  run in the Store → Lücken tab, or `docker compose exec server node scripts/run-maintainer-scrape.js 10 [--dry]`.
  `GET /api/admin/store/scrape-status`, admin `POST /api/admin/store/scrape-maintainers`.
  Tests: `node --test server/tests/maintainerParser.test.js server/tests/maintainerScraper.test.js`.
- Module ratings for `pb_store`: migration `017_store_ratings.sql` (`store_ratings`: one vote of 1 to 5 stars per site and module, only the
  SHA-256 of the site's random id is stored, `hidden` for moderation), `server/lib/storeRatings.js`, `server/routes/storeRatings.js`:
  public `POST /api/store/ratings` ({machine_name, stars, site_id = random UUID v4 of the site}; a repeat vote replaces the stars; rate limit per
  site id 60/h and overall 1000/h because behind the proxy IPs are not usable; unknown projects refused), the average is part of the bundle
  `GET /api/store/projects` as `rating {count, average}` and only public from 5 visible votes; reviewer/admin `GET /api/admin/store/ratings`,
  `POST /api/admin/store/ratings/hide` and `/hide-site`. Hub UI: Store → Bewertungen (totals, most rated, recent votes, hide/show a vote or all votes of a site).
  No IP, no address, no free text. Tests: `node --test server/tests/storeRatings.test.js`.
- Progress and clean-up for background runs: AI translation queue jobs can now be removed (`DELETE /api/ai/queue/:id` for finished
  or cancelled jobs, `POST /api/ai/queue/clear-finished`; running or paused jobs must be cancelled first), the Sync tab has
  "Entfernen" per job and "Beendete entfernen". A progress indicator with remaining time is shown in the top navigation on every page
  for AI jobs (`web_client/src/lib/state/aiQueue.svelte.ts`, pace measured in the browser) and for the maintainer run
  (`scrapeStatus.svelte.ts`; the server sends `progress` with `eta_seconds` from `lib/progressEstimate.js`). The maintainer run shows
  done/total, the current project and a stop button (`POST /api/admin/store/scrape-stop`) in Store → Lücken.
  Tests: `node --test server/tests/progressEstimate.test.js`.
- Hub UI for the store data, route `/store` (menu entry "Store", reviewers and admins): tabs *Lücken* (most-installed
  projects with missing maintainers/tagline, jump to the editor, admin can start the install measurement),
  *Projekte* (search, then edit maintainers in order, supporters, links/images/license with "von Hand" badges, hide flag,
  tagline per language), *Personen* (people and organizations, one record each, same name in every language),
  *Empfehlungen* (slider picks, order, banner, headline/text per language) and *Kategorien* (description per language).
  Components in `web_client/src/lib/components/store/`. `GET /api/store/category-texts?exact=1` returns only the language's own
  texts (no English fallback) for the editor.

- Editorial data for the `pb_store` module (module store): migration `013_store_editorial.sql`
  (tables `store_picks`, `store_pick_texts`, `store_category_texts`), routes in `server/routes/store.js`:
  public `GET /api/store/picks?langcode=` and `GET /api/store/category-texts?langcode=`
  (English fallback per field), admin-only `GET/PUT /api/admin/store/picks` and
  `PUT /api/admin/store/category-texts`. Validation in `server/lib/storeEditorial.js`
  (`node --test server/tests/storeEditorial.test.js`). `store` is now a reserved URL prefix.
  No personal data. Not yet in the admin UI (Flutter): the data is set through the admin API.
- Install-number history for "Hot" in `pb_store`: migration `014_install_snapshots.sql`
  (`project_install_snapshots`, one value per project and measurement day, kept 120 days), weekly measurement
  `server/lib/installSnapshots.js` (drupal.org publishes weekly usage numbers, see node/329620; sequential, polite, sparse fields,
  only projects with at least 20 installs; first check 3 min after start, then every 6 h, measures when the last
  measurement is at least 7 days old), ranking in `server/lib/trending.js`, public `GET /api/store/trending?days=7&limit=12`
  (`ready:false` until two days exist), admin `POST /api/admin/store/snapshot`
  (`node --test server/tests/trending.test.js`).

---

## [2.4.0] — 2026-08-22

### Security

A full security-coverage review (see the companion pb_localizer application) surfaced several findings in this codebase, all fixed here:

- **Critical: credential leak in git history.** `server/check_pass.js` (a bcrypt hash plus a plaintext password candidate) was tracked in the public repo. File removed and added to `.gitignore`. **The affected password still needs to be rotated manually** — the leak remains in git history until a history rewrite is performed.
- **Critical: zip-slip in the backup upload.** `POST /api/upload-backup` now requires `isAdmin` (previously any logged-in user) and extracts `.zip` archives via `adm-zip` with a path-containment check instead of a shelled-out `unzip`. Added a generic upload size limit (100 MB) and file-type filter to the `multer` handler.
- **Critical: open proxy via `/api/image-proxy`.** The server now resolves the target via DNS and blocks private/loopback/link-local addresses (including the cloud metadata range) before making the request.
- **High: SSRF in `/api/unsplash/track-download`.** `download_location` must now point exactly to `api.unsplash.com`.
- **High: path traversal in the file-serving routes.** New `safeTranslationPath()` guard in `routes/translations.js` validates `langcode`/`filename` against a whitelist and enforces that the resolved path stays inside `TRANSLATIONS_DIR` — applied to `GET /translations/:langcode/:machine_name`, `GET /debug/:langcode/:filename` and `GET /:langcode/:filename`.
- **High: missing auth on `POST /api/categories/import-local`.** Now requires `isAdmin`; `langcode` is additionally validated against a whitelist before being used in a file path.
- **High: hardcoded JWT secret fallback.** `index.js` now hard-fails at startup if `JWT_SECRET` is unset, instead of falling back to a default visible in source.
- **High: no rate limiting on login/registration.** Added `express-rate-limit` (15 attempts/15 min per IP) to `POST /api/auth/login` and `/api/auth/register`.
- **Medium: missing auth on `POST /api/sync/quick` and `/api/sync/project/:machine_name`.** Both now require `authenticateToken`, consistent with the other sync routes.
- **Medium: missing auth on `POST /api/import-local`.** Now requires `authenticateToken` + `isAdmin`.
- **Medium: missing role check on `POST /api/categories/translate`.** Now requires `isReviewerOrAdmin`, matching `glossary.js`.
- **Medium: unparameterized batch insert in `POST /api/sync/priority`.** Manual string escaping replaced with `db.query('... VALUES ?', [batch])` using an array placeholder.
- **Medium: hardcoded DB password fallback (`'drupal'`)** removed from `index.js` and 8 maintenance/migration scripts; all now hard-fail if `DB_PASSWORD` is unset.
- **Medium: Gemini/DeepL API keys stored in plaintext.** New `lib/secretCrypto.js` (AES-256-GCM, key from `ENCRYPTION_KEY` or derived from `JWT_SECRET`) encrypts `users.google_ai_key`/`deepl_api_key` on save; reads (login, `/auth/me`, every AI call in `routes/ai.js`) decrypt transparently. Existing plaintext keys keep working unchanged and get encrypted automatically on the next profile save.
- **Low: CORS with no origin restriction.** Optional allowlist via `CORS_ALLOWED_ORIGINS` (comma-separated); without the env var set, behavior stays open as before, so this can't break a deployment that hasn't set it yet.
- **Low: no security headers.** Added `helmet` as global middleware (CSP disabled, since the Flutter-web SPA is partly served from the same origin).
- **Low: timing attack on the debug-key comparison.** `requireDebugKey` (in `routes/sync.js` and `routes/translations.js`) now uses `crypto.timingSafeEqual()` instead of `!==`.
- **Dependencies:** `npm audit fix` resolved 5 reported vulnerabilities in `axios`, `body-parser`, `form-data`, `multer` and `qs` (0 remaining).

### Added

#### Analyse-Dashboard — Kompatibilität, Übersetzungsbedarf & Wochen-Verläufe
- **`server/migrations/009_sync_events.sql`** — neue Tabelle `sync_events` (Verlauf von `new_module` / `description_changed` / `stale` mit `event_date`).
- **`server/index.js`** — Helper `recordSyncEvents()` protokolliert vor jedem `projects`-Upsert neue Module, geänderte Beschreibungen und dadurch veraltete Übersetzungen (pro Sprache); in `syncProjects()` und allen Sync-Pfaden in **`server/routes/sync.js`** eingebunden.
- **`server/routes/dashboard.js`** — neuer Endpoint `GET /dashboard/weekly?type=new_description|stale&weeks=&langcode=` (Wochenbuckets + Modullisten). Kompatibilität/Bedarf nutzt weiterhin `/projects/filter-counts`.
- **`server/scripts/backfill_sync_events.js`** — einmaliger, idempotenter Backfill des Verlaufs aus `projects.changed`.
- **`flutter_client/lib/screens/analytics/analytics_screen.dart`** + **`providers/analytics_provider.dart`** — neuer „Statistik"-Screen (Route `/analytics`, Nav-Eintrag): Übersetzungsbedarf-Karten, Kompatibilitäts-Balken pro Drupal 9–12, zwei ausklappbare Wochenlisten (neue Beschreibungen / veraltet markiert).

#### Vollständiges Backup & Restore (DB + Übersetzungs-/Kategorie-Dateien)
- **`backup.sh`** / **`restore.sh`** — sichern bzw. restaurieren DB-Dump **und** den `data/translations/`-Baum (inkl. `_categories.json`, das nur als Datei existiert) in/aus einem Archiv `backups/pb_hub_backup_<stamp>.tar.gz`. Modi `--local` und Live-Server per SSH.

#### Stale-Massen-Übersetzung — alle veralteten Module per Knopfdruck neu übersetzen
- **`server/routes/ai.js`** — neuer Endpoint `GET /ai/stale-machine-names?langcode=X`: liefert alle Machine-Names, deren `source_hash` nicht mehr mit dem aktuellen englischen Text übereinstimmt, direkt aus der DB (kein Pagination-Limit).
- **`flutter_client/lib/screens/dashboard/dashboard_screen.dart`** — `_showStaleBulkTranslateDialog()`: spezieller Dialog für den Stale-Filter, der alle veralteten Module vorab abruft, Gesamtanzahl und Kostenschätzung anzeigt und ohne Count-Dropdown direkt startet.
- **`_executeBulkTranslationWithNames()`** — neue Methode, die eine explizite Machine-Name-Liste in Batches à 4 an `/ai/translate-bulk` schickt; orangefarbener Progress-Dialog; aktualisiert nach Abschluss automatisch den Stale-Filter.

#### Stale-Erkennung — veraltete Übersetzungen anzeigen & beheben
- **`server/routes/projects.js`** — `/projects/:machine_name` berechnet jetzt einen MD5-Hash über `title + body.summary + body.value` und vergleicht ihn mit `translations.source_hash`. Weicht der Hash ab, liefert die API `status: 'stale'`.
- **`flutter_client/lib/screens/editor/editor_screen.dart`** — neues Feld `_isStale`; wird beim Laden gesetzt, wenn der API-Status `'stale'` ist. Bei veralteter Übersetzung öffnet sich die englische Quell-Seitenleiste automatisch.
- **`flutter_client/lib/screens/editor/_editor_build_methods.dart`** — orangefarbener „Veraltet — Details"-Button in der Editor-Toolbar; öffnet `_showStaleDialog()`. Neue Methode `_useEnglishSource()` ersetzt Zusammenfassung und Body mit dem aktuellen englischen Original und setzt `_isStale` zurück.

#### Diff-Ansicht — Übersetzung vs. englische Quelle
- **`flutter_client/lib/utils/diff_utils.dart`** — Wort-Diff-Algorithmus (`DiffSpan`, `DiffOp`: equal / insert / delete). Liefert eine Liste von `DiffSpan`-Objekten für zwei Texte.
- **`flutter_client/lib/widgets/diff_view.dart`** — `DiffView`-Widget (inline farbkodierter Diff) und `showDiffSheet()` (Bottom-Sheet mit zweispaltigem Vergleich). Grün = Einfügung, Rot = Löschung.
- **`flutter_client/lib/screens/review/review_screen.dart`** — neuer „DIFF"-Button im Review-Screen-Header: öffnet `showDiffSheet()` mit Übersetzung (links) vs. englischer Quelle (rechts).

#### Debug-Sync-Endpunkte (geschützt via `PB_DEBUG_KEY`)
- **`server/routes/sync.js`** — drei neue Routen, nur erreichbar mit korrektem `X-PB-Debug-Key`-Header:
  - `GET /debug/sync/inspect/:machine_name` — vergleicht DB-Stand mit Live-Daten von Drupal.org (Title, Changed, Body-Länge).
  - `POST /debug/sync/force/:machine_name` — erzwingt Einzelmodul-Sync von Drupal.org in DB + Metadaten-Verzeichnis.
  - `POST /debug/sync/quick` — führt Quick-Sync für ein konfigurierbares Zeitfenster (`days`, Standard: 7) durch und gibt ein detailliertes Log zurück.

#### Automatischer Quick-Sync alle 7,5 Tage
- **`server/index.js`** — `scheduleQuickSync()` startet einen `setInterval` (7,5 Tage) nach dem Server-Start. Überspringt automatisch, wenn bereits ein Sync läuft oder kein `lastFullSync`-Timestamp vorhanden ist.

#### App-Icons (Android / iOS / Windows)
- **`appicons/`** — vollständige Icon-Sets für alle Plattformen hinzugefügt (Android Launcher-Icons, iOS-Größen 16–1024 px, Windows Tiles, Splash Screens, Store Logo).

#### Deutsches Intro-Audio
- **`flutter_client/web/audio/crwb_de.mp3`** — deutschsprachige Audioversion des Project-Browser-Localizer-Intros (ElevenLabs-Generierung) aktualisiert.

### Fixed

#### CKEditor — `<img>` Tags Preserved
- **`flutter_client/web/index.html`** — Added `img` to `htmlSupport.allow` configuration to prevent CKEditor 5 from stripping `<img>` tags on initialization or saving.

#### Docker — PM2-Cluster deaktiviert
- **`server/Dockerfile`** — PM2 läuft jetzt mit `-i 1` (Single-Instance) statt `-i max`. Cluster-Modus würde konkurrierende Sync-Prozesse erzeugen, da der Sync-Status im RAM gehalten wird.

---

## [2.3.0] — 2026-06-09

### Added

#### Glossary — Wortformen (Plurale & flektierte Formen)
- **`server/migrations/007_glossary_word_forms.sql`** — neue Spalte `word_forms TEXT NULL` in `glossary_terms`. Speichert kommagetrennte flektierte Formen (Plural, Genitiv, Dativ usw.), z.B. `"Inhalte,Inhalts,Inhalten"`.
- **`server/routes/glossary.js`** — GET normalisiert `word_forms` von Komma-String zu Array; POST/PUT nehmen ein `word_forms`-Array entgegen, speichern als String, geben in der Antwort wieder Array zurück.
- **`flutter_client/web/index.html`** — `_ckApplyGlossaryMarkers` baut pro Term eine RegExp-Alternation aus `source_word` + allen `word_forms`: `\b(Inhalt|Inhalte|Inhalts|Inhalten)\b`. Die exakte gematchte Form wird als `encodeURIComponent`-kodiertes Segment in den Marker-Namen geschrieben (`glossaryTerm:<id>:<uid>:<encodedForm>`).
- **`GlossaryHighlightPlugin`** — dekodiert die gematchte Form aus dem Marker-Namen und schreibt sie als `data-matched`-Attribut ans Highlight-`<span>`. Zusätzlich zu den bestehenden `data-preferred` und `data-explanation`.
- **Glossar-Tooltip** — zeigt jetzt die konkrete im Text gefundene Wortform an:
  - *Flektierte Form* (z.B. „Inhalte"): kleiner weißer Label „Inhalte" + Pfeil „↓ bevorzugte Übersetzung" + lila/fett „Inhalt".
  - *Grundform* (matched == preferred): nur die Grundform lila/fett, kein Pfeil.
- **`flutter_client/lib/screens/glossary/glossary_screen.dart`** — Chip-UI für Wortformen im Bearbeitungsdialog: Textfeld + „+"-Button zum Hinzufügen, „✕"-Chips zum Entfernen. In der Tabellenzeile werden Wortformen als kleinere Amber-Mini-Chips neben dem Grundform-Badge angezeigt.

#### Einstellung: Automatische Absatzformatierung (Auto-P)
- **`flutter_client/lib/providers/theme_provider.dart`** — neues Feld `autoAutop: bool` in `ThemeState`, persistiert als `pb-autoAutop` in `SharedPreferences`. Standard: `false`. Neue Methode `setAutoAutop(bool)`.
- **`flutter_client/lib/screens/settings/settings_screen.dart`** — Switch-Toggle im Bereich „Workflow & Spaß", direkt unter dem Large-UI-Toggle. Zweisprachig: DE „Automatische Absatzformatierung (¶ Auto-P)" / EN „Automatic Paragraph Formatting (¶ Auto-P)".
- **`flutter_client/lib/screens/review/review_screen.dart`** — am Ende von `_fetchData()`, nachdem alle Felder mit Inhalt befüllt wurden, wird `_autop()` automatisch auf Summary und Body angewendet, wenn `themeState.autoAutop == true`. Identisches Verhalten zum manuellen ¶-Button, aber ohne Snackbar-Meldung.

### Fixed

#### CKEditor — Init-Race-Condition
- **`flutter_client/web/index.html`** (`_ckBridge.init`) — `document.getElementById('cke_editor_<id>')` wird jetzt bis zu 10× mit 200 ms Abstand wiederholt, falls das DOM-Element beim ersten Aufruf noch nicht im Dokument ist. Zusätzlicher Retry (bis zu 3×, 500 ms) bei `ClassicEditor.create()`-Rejection.
- **`flutter_client/lib/widgets/ckeditor_field_web_impl.dart`** — 3-Sekunden-Safety-Net: falls `onReady` nach dem `bridge.init`-Aufruf nie feuert, wird der Editor zerstört und neu initialisiert. `didUpdateWidget` aktualisiert `_lastContent` nun immer, auch wenn `_editorReady` noch `false` ist.

#### Glossar-Tooltip — Stabilität (mouseover/mouseout)
- **`flutter_client/web/index.html`** — `mouseover`- und `mouseout`-Handler nutzen jetzt `relatedTarget`, um zu prüfen ob die Maus den Highlight-Span wirklich verlässt. Interne Bewegungen innerhalb des Spans lösen kein Hide mehr aus. `clearTimeout` wird im `mouseover`-Handler nur noch aufgerufen wenn die Maus tatsächlich über einem Highlight-Element ist.

---

## [2.2.0] — 2026-06-02

### Added

#### DeepL Integration
- **`POST /ai/deepl-translate`** — translates a single module's summary and body via the DeepL API using the authenticated user's personal `deepl_api_key`. Automatically selects `api-free.deepl.com` for keys ending in `:fx` and `api.deepl.com` for Pro keys. Sends `tag_handling: 'html'` to preserve markup. Saves the result as both a `translations` record and a `translation_suggestions` row (type `'deepl'`).
- **`GET /ai/deepl-usage`** — proxies a call to `GET /v2/usage` on the DeepL API with the user's key. Returns `character_count`, `character_limit`, and (for Pro accounts) per-product breakdowns and billing period timestamps. Used by the sidebar usage widget.
- **DeepL sidebar widget** (`_DeeplUsageWidget`) — shown in the navigation sidebar whenever the logged-in user has a `deepl_api_key` stored in their profile. Displays a colour-coded progress bar (green → amber → red at 70 %/90 %) plus formatted character counts. Has a manual refresh button. For unlimited keys, shows "unbegrenzt / unlimited" instead of a bar.
- **`server/migrations/006_suggestion_type_deepl.sql`** — extends the `suggestion_type` ENUM on `translation_suggestions` from `('ai','manual')` to `('ai','manual','deepl')`. This migration caused the original 500 error ("Data truncated") and is now applied automatically on server start.
- **DeepL button in Editor** — joins the existing Gemini and DeepL buttons in the translation pane header. Disabled while any other AI translation is in progress.
- **`User-Agent: PBTranslationHub/1.0`** header added to all DeepL API requests (`/v2/translate` and `/v2/usage`) as required by the DeepL API guidelines.

#### Review Screen — Tablet Layout
- **`_buildReviewHeaderTablet`** — new responsive header variant for screen widths between 600 dp and 1099 dp (covers the BEYNIVAN M986-EEA tablet at ~1000 dp landscape). Identical one-row layout to the desktop header, but keyboard-shortcut hints (`Strg+→`, `Strg+Enter`) are omitted from button labels to prevent overflow.

#### Editor — Off-Canvas Source Pane
- **Clipboard/Prompt button** added to the "Englische Quelle" off-canvas drawer header, identical to the PROMPT button already present in the Review Screen header. Copies `buildTranslationPrompt(…)` with the current English source text.

#### Translation Prompt Improvements
- Labels `"Summary:"` and `"Main Description:"` removed from the copied clipboard text; the two blocks are now separated by a blank line and a bare `---` separator. The AI instruction still explains that the first block is the summary and the second is the body.
- Explicit rule added: **do not wrap output in markdown code fences** (no triple backtick html blocks). Fixes Gemini/Deepseek returning fenced code blocks instead of raw HTML.

#### Ignored Modules — Bulk Unignore
- **`DELETE /projects/ignore-all`** — new server endpoint (auth required). Deletes all rows from `ignored_projects` and returns `{success, count}`.
- **Dashboard "Alle wieder einreihen" button** — appears only when the "Ignoriert" filter is active. Opens a language-aware confirmation dialog (DE/EN). On confirm, calls the bulk-unignore endpoint and switches the filter to "all".
- **Editor "Einreihen" button** — shown in the editor header whenever `meta.is_ignored === true` for the current module. Calls `DELETE /projects/:name/ignore` for the single module.

#### Login Screen — Image Slideshow
- **Manual image slider** with `‹`/`›` navigation arrows, animated progress dots, and crossfade transitions. Each `›` click either shows the next cached slide or fetches a new image from `/unsplash/random-bg`.
- **Auto-play toggle** button above the dots; starts/stops a 6-second auto-advance timer (uses the same lazy-fetch mechanism to avoid unnecessary API calls).
- **Mandatory Unsplash attribution** shown bottom-left for every API-sourced image: photographer name and "Unsplash" both link with `?utm_source=pb_translation_hub&utm_medium=referral` to comply with Unsplash API terms and maintain Production-tier access (50,000 requests/hour).

#### Themes
- **Pearl theme** (`'pearl'`) — clean flat design with solid lavender background (`#ECE8F9`, 100 % opaque overlay), pure white cards, minimal blur (`glassBlur: 1.0`), and soft purple accent (`#8B7FD4`). Replaces the former "Hell/Light" theme.
- **Stage theme** (`'stage'`) — concert/event aesthetic: dark smaragd-teal background (`#0C2222`), warm orange accent (`#F58620`), 80 % teal overlay. Background keyword: `concert,neon,stage,festival,dark`.
- **"Hell/Light" button** in the sidebar and Settings now maps to `pearl` (the internal theme ID). Users who had `light` saved in `SharedPreferences` are automatically migrated to `pearl` on next load.

#### Review List Screen — Toolbar
- **"Aktualisieren / Refresh"** and **"Freigaben zurücksetzen / Reset published"** moved from floating icon buttons in the page header into the search toolbar. Both are now `OutlinedButton.icon` with visible labels and loading spinners.

### Fixed
- **DeepL 500 error** — inserting a suggestion with `suggestion_type = 'deepl'` truncated the ENUM column. Fixed by migration 006.
- **Light-theme readability** — `GlassContainer` sections in the Study and Help screens used `Colors.white.withValues(alpha: 0.04)` backgrounds (invisible on light). All hardcoded near-transparent white containers replaced with `attrs.bgCard`.
- **Keyboard-chip visibility** in Help screen (Shortcut section) — `Colors.white.withOpacity(0.1)` backgrounds replaced with `attrs.bgInput` / `attrs.borderMain`.

---

## [2.1.0] — 2026-06-02

### Added

#### Glossary Term Highlighting (CKEditor 5 Plugin)
- **`server/migrations/005_create_glossary_terms.sql`** — new `glossary_terms` table (`id`, `lang_code`, `source_word`, `preferred_word`, `explanation`, `created_by`, timestamps). Indexed on `lang_code` and `source_word`.
- **`server/routes/glossary.js`** — REST API: `GET /glossary` (filterable by `?langcode=`), `POST /glossary`, `PUT /glossary/:id`, `DELETE /glossary/:id`. Write endpoints require `reviewer` or `admin` role.
- **`GlossaryHighlightPlugin`** in `web/index.html` — CKEditor 5 plugin using `markerToHighlight` (editing-only, never pollutes `getData()`). Markers carry `affectsData: false` so undo/redo ignores them.
- **`_ckApplyGlossaryMarkers(editor)`** — applies `glossaryTerm:<id>:<uid>` model markers to every block element; uses `\b` word-boundary regex (case-insensitive). Runs inside `model.change()`.
- **`_ckBridge.setGlobalGlossary(termsJson)`** — global glossary store. Calling this method re-applies markers in all active CKEditor instances immediately.
- **Floating tooltip** (`#_ck_glossary_tip`) — appears on hover over `.ck-glossary-highlight` spans; shows preferred translation and explanation. Positioned to stay within the viewport.
- **`flutter_client/lib/utils/ck_glossary.dart`** — shared Dart utilities:
  - `loadCkEditorGlossary(api, langcode)` — fetches `/glossary` and calls `setGlobalGlossary` on the bridge. Called from both `ReviewScreen` and `EditorScreen` on mount and language change.
  - `setCkEditorTheme(themeId)` — sets CSS custom properties on `#_ck_glossary_tip` and `:root` via `dart:html` directly (no JS bridge needed). Covers all 5 themes.
- **`flutter_client/lib/screens/glossary/glossary_screen.dart`** — management UI for glossary terms. Reviewers and admins can add, edit, and delete terms. Shows the current target language's terms with source word, preferred translation, and explanation. Accessible via sidebar navigation item.
- **Glossary loading in `EditorScreen`** — `_loadGlossary()` added (was previously only in `ReviewScreen`); triggered 400 ms after `initState` and on language change via `ref.listen`.
- **Glossary loading in `ReviewScreen`** — refactored to call shared `loadCkEditorGlossary`; also triggered on language change.
- **Markers re-applied after `setData`** — a 300 ms debounced call to `_ckApplyGlossaryMarkers` runs inside the `change:data` listener so markers are refreshed after any content change.

#### Theme-aware Glossary Styling
- **CSS custom properties** `--ck-hl-bg` and `--ck-hl-border` on `:root` control the highlight mark colour; `--tip-*` variables on `#_ck_glossary_tip` control the floating tooltip. Both are updated by `setCkEditorTheme()`.
- **Per-theme colour sets** in `ck_glossary.dart`: dark (amber highlight, purple tooltip), light (purple highlight + tooltip), glassy (cyan), nature (green), liquid (sky-blue).
- **`app_layout.dart`** calls `setCkEditorTheme(themeState.themeId)` on every `build()` — tooltip and highlight colours update instantly when the user switches themes.

#### Developer Experience
- **`api_client.dart` WSL / non-standard-port detection** — `baseUrl` and `serverOrigin` now recognise any non-standard port (not 80/443) as a development environment, resolving to `host:9901`. Previously only `localhost` / `127.0.0.1` were detected, causing login failures when accessing via WSL IP.

#### Logging & Diagnostics
- **`LogService`** (`lib/services/log_service.dart`) — in-memory ring buffer for `INFO` / `WARNING` / `ERROR` entries with timestamps and optional details. Integrates into Dio interceptors.
- **Log download** (`lib/services/log_downloader_web.dart` / `_stub.dart`) — exports the log buffer as a JSON file via a `dart:html` Blob download on web.

#### Audio Player
- **`audio_player_web.dart` / `audio_player_stub.dart`** — conditional import wrapping `dart:html AudioElement` for web. Used by the CRWB Study Screen for TTS audio playback without native dependencies.

#### CKEditor 5 Web Implementation
- **`ckeditor_field_web_impl.dart`** — full web-only CKEditor 5 implementation extracted from `ckeditor_field.dart`. Registered via `ui_web.platformViewRegistry`. Handles `init`, `setData`, `destroy`, suppression CSS, and `didUpdateWidget` pushes.
- **`ckeditor_field_stub.dart`** — non-web stub that satisfies the conditional import on desktop.

### Fixed
- **Glossary markers not shown in `EditorScreen`** — `loadCkEditorGlossary` was only called from `ReviewScreen`. Now also called from `EditorScreen`.

---

## [2.0.0] — 2026-05-31

### Breaking Changes
- **User Management System** — users now have a `user_type` (`translator` / `reviewer`) and an `is_active` flag. Existing users in the database must have `is_active = 1` set manually if they were created before this release, or re-activated via the admin panel.
- **Role-based Review Queue Access** — users with `user_type = 'translator'` can no longer access the review queue. The router redirects them to the dashboard, and the server returns HTTP 403 on review endpoints.
- **DB Migrations Required** — migrations `003_users_registration_fields.sql` and `004_users_requested_role.sql` add new columns to the `users` table. The migration runner applies them automatically on server start.

### Added
- **4-step Registration Wizard** (`register_screen.dart`) — self-service account creation: Account → Role → Languages → API Keys. Registration can be disabled globally via `site_settings.registration_enabled`.
- **Pending Users Panel** — admin screen listing accounts with `is_active = 0`. Admins assign a role (`translator` / `reviewer`) and activate each account. A badge appears next to users who requested the `reviewer` role.
- **Active Users Panel** — admin screen listing accounts with `is_active = 1`. Admins can deactivate (ban) or permanently delete users.
- **`GET /auth/registration-status`** — public endpoint; returns `{ enabled: true/false }`.
- **`GET /admin/users/active`** — list active users.
- **`PATCH /admin/users/:id/deactivate`** — deactivate an active user.
- **Confetti** — `confetti` package integrated. `ConfettiController` in editor and review screens fires on save/approve. A 900 ms navigation delay ensures the animation is visible before the route changes. Toggle in Settings screen.
- **Splash Screen** — `lib/widgets/splash_screen.dart` (Flutter widget) + HTML preloader in `web/index.html`. Minimum display time 2200 ms. Dismisses on the `flutter-first-frame` event.
- **Logo** — `assets/images/logo.png` displayed in the sidebar (44×44) and topbar mini logo (34×34). App name changed from "TRANSLATION SUITE" to "TRANSLATION HUB".
- **Bilingual Filter Buttons** — each dashboard filter shows the German label (bold, 13 px) and the English label (grey, 10 px) stacked vertically.
- **Split Diff View** — `review_diff_view.dart`: original text on top (red-tinted background), corrected text below (green-tinted). Replaces the previous overlapping diff display.
- **Optimistic Navigation in Review Screen** — `_goToNextReview()` is synchronous (`void`); the save POST runs in the background while the app immediately navigates to the next item in the queue.
- **`inheritedQueue` in Review Screen** — the full review queue is passed from `review_list_screen.dart` to `review_screen.dart` to eliminate the race condition that caused duplicate modules to appear.
- **Review List Shows Translated Titles** — `review_list_screen.dart` uses `meta.translation.title` and `meta.translation.summary` instead of the English originals, so reviewers see the target-language content.
- **`review_sidebar.dart` as `StatefulWidget`** — sidebar has an internal `_showSourceCode` toggle to switch between rendered preview and raw HTML source view. Includes a copy-to-clipboard button.
- **Off-Canvas Toggle Button Moved to Left** — the review screen sidebar toggle button is now on the left side of the header.
- **English Source Removed from Main Editor Area** — in the review screen, the English source is shown exclusively inside the sidebar. The "Visual Comparison" and "Source Code" tabs have been removed; only "Direct Editor" and "Preview" tabs remain. The "Compare Only" button has been removed.
- **Sync Progress Shows Real Total** — `total` is read from `meta.count` in the first Drupal.org API response. The progress bar shows "X modules …" while the total is not yet known, then switches to "X / Y" once the first page responds.
- **DB Migration System** — `server/db_migrate.js` + `server/migrations/NNN_*.sql`. Tracks applied versions in `schema_migrations`. Runs automatically on server start. Exits with code 1 on failure.
- **New DB Columns** — `users.target_languages` (JSON array), `users.user_type` (ENUM), `users.requested_role` (VARCHAR), `users.deepl_api_key` (VARCHAR), `projects.changed` (BIGINT).
- **`deploy.sh` Rolling Restart** — server and client containers are rebuilt without taking the database offline. No `docker compose down`.
- **`deploy.sh --db-backup` Flag** — creates a compressed `mysqldump` in `~/backups/` before the deploy begins.
- **Migrations Log in deploy.sh** — the deploy script waits for the server container log to confirm that migrations completed successfully.
- **`watch_stale.sh`** — shell script to monitor stale translations on the server.
- **New Flutter files:** `register_screen.dart`, `splash_screen.dart`, `page_transition.dart`.
- **New server files:** `db_migrate.js`, `migrations/001–004_*.sql`, `watch_stale.sh`.

### Changed
- **Bulk Translation Limit** — reduced from 200 to 150 modules per request for improved server stability.
- **Dio `receiveTimeout` for Bulk Route** — increased to 10 minutes to accommodate large bulk translation batches.
- **Server Response Performance** — `res.json()` is sent immediately after the DB write. `fs.writeJson` (file-system backup) runs asynchronously in the background.

### Fixed
- **Duplicate Modules in Review Queue** — caused by a race condition where the review screen fetched the queue independently from the list screen. Queue is now passed as `inheritedQueue`.
- **Sync Progress Showing "1731 / 100"** — the total was hardcoded to 100. It is now read from `meta.count` in the first API response.
- **Confetti Not Visible in Review Screen** — immediate navigation after approval left no time for the animation. A 900 ms delay is now applied before navigation.
- **Splash Screen Logo Not Visible** — `frameBuilder` was not used for the async asset image, causing the logo to be invisible during the first frame. Fixed with proper async asset loading.
- **Review Cards Showing English Text** — `review_list_screen.dart` now reads titles and summaries from `meta.translation` instead of the English `attributes`.

---

## [1.5.0] — 2026-05-25

### Changed
- **Fleather replaces Quill.js as the WYSIWYG editor** across the entire Flutter client.
  - Added `fleather: ^1.26.0` and `parchment: ^1.25.1` to `pubspec.yaml`.
  - Removed the Quill CDN `<link>` and `<script>` tags from `web/index.html`.
  - `editor_html_toolbar.dart` rewritten — now takes a `FleatherController` instead of
    an `onExecCommand` callback. Toolbar buttons use `ParchmentStyle.containsSame()` /
    `controller.formatSelection()` for proper toggle semantics on every attribute.
  - `_editor_quill_bridge.dart` (part file) rewritten into a pure HTML-utility file;
    all DOM / `dart:html` Quill bridge code removed.
  - `editor_screen.dart` migrated to `FleatherController` + `FleatherEditor` for both
    the Summary and Body fields. `TextEditingController` remains the HTML source-of-truth
    for API saving; a listener on `FleatherController` auto-encodes the Parchment document
    to HTML via `ParchmentHtmlCodec` on every edit.
  - `_editor_build_methods.dart` rewritten — visual containers now use `FleatherTheme` +
    `FleatherEditor` (dark theme, all required `FleatherThemeData` fields). Fixed-height
    `SizedBox` wrappers replaced with `constraints: BoxConstraints(minHeight: …)` so
    editors grow with content.
  - `review_screen.dart` fully migrated: Quill visual-editor `HtmlElementView` platform
    views removed; `FleatherEditor` inserted in their place. CodeMirror HTML source iframes
    retained for the source-view toggle. The `quill-change` DOM event listener, `_execCommand`,
    `_setJsPendingContent`, and all `_syncHtmlToReviewIFrame`/`_syncHtmlToReviewVisual`
    calls replaced by `_reloadFleatherControllers()` and `_syncToSourceIFrame()`.

### Removed
- Quill.js CDN dependencies (`quill.snow.css`, `quill.js` 1.3.6) — no longer loaded.
- All `dart:html`-based `document.createElement` / `ScriptElement` hacks that were used
  to pass content into Quill iframes.

---

## [1.4.0] — 2026-05-24

### Added
- **"Can't Read, Won't Buy" study screen** (`lib/screens/help/crwb_study_screen.dart`)
  — All 32 pages of the Common Sense Advisory (2006) study embedded as native Flutter
  content. The screen is always available offline and is independent of the external
  PDF URL. Content includes: Executive Summary, survey demographics (2,430 consumers /
  8 countries), all 8 key findings with animated bar charts, the visitor abandonment
  funnel (expandable tiles), four conclusion cards, and a formal citation block.
- Route `/help/crwb` registered in GoRouter (inside the authenticated ShellRoute).
- **Video panel error/loading states** in `HelpScreen` — a skeleton spinner is shown
  while the server responds; an amber warning banner replaces the empty space when the
  server is unreachable or `HELP_VIDEO_DE` / `HELP_VIDEO_EN` are not set in `.env`.

### Changed
- "Originalstudie lesen (PDF)" button in `HelpScreen` now navigates to `/help/crwb`
  (internal screen) instead of opening the external PDF URL.
- `help_screen.dart` now imports `go_router` for `context.push()`; the unused
  `TokenStorage` import was removed.

---

## [1.3.1] — 2026-05-24

### Fixed
- **Help screen keyboard shortcuts corrected** — three shortcuts (`Ctrl+Alt+K`, `Ctrl+Alt+H`, `Ctrl+Alt+O`) that have never been implemented in the editor were removed from the shortcuts panel.
- **Preview shortcut modifier corrected** — help screen now shows `Alt+P` (not `Ctrl+Alt+P`) for "Toggle Preview", matching the actual binding in `editor_screen.dart`.

### Changed
- `_shortcutRow()` in `HelpScreen` accepts an optional `showCtrl` parameter for rows with non-standard modifiers.
- Removed the "All shortcuts use CTRL + ALT" claim from the shortcuts panel description.

---

## [1.3.0] — 2026-05-24

### Added
- **`ModuleLogo` widget** (`lib/widgets/module_logo.dart`) — unified, CORS-safe module
  logo loader with a 3-level cascade: primary `logoUrl` → `fallbackLogoUrl` → letter avatar.

### Fixed
- **Project card logos invisible in browser** — all logo requests now go through `/api/image-proxy`.
- **Letter fallback for modules with broken GitLab avatar** — modules without a GitLab repository now show the `project_browser` logo via the `fallbackLogoUrl` cascade.

---

## [1.2.0] — 2026-05-22

### Added
- **Dashboard filter wrapping** — filter buttons use a `Wrap` widget; flow to a second line on tablet portrait viewports (~768 px).
- **Android 14 support** — `targetSdk = 34`; `INTERNET` permission and `android:enableOnBackInvokedCallback="true"` added.

### Changed
- **AI Bulk Translation dialog — progress messages** — progress now reports module numbers instead of batch numbers.
- **AI Bulk Translation dialog — defaults** — default selection changed from 24 to 25; option list changed to `[25, 50, 100, 200]`.
- **Profile screen** — removed the redundant "Max Batch Size" slider (the control in the AI dialog is sufficient).

### Fixed
- **`dart analyze` warnings** — removed unused variables; fixed `activeColor` → `activeThumbColor` on `Switch` widgets.

---

## [1.1.0] — 2026-05-20

### Added
- **`CachedNetworkImage` throughout** — replaced every `Image.network()` call.
- **`RepaintBoundary` on background images** — login screen and app layout backgrounds isolated from main render tree.
- **Help screen** (`screens/help/help_screen.dart`) — GDPR-compliant help center with consent-gated YouTube video embeds.

### Changed
- **`Color.withOpacity()` → `.withValues(alpha:)`** — migrated all Flutter color opacity calls to the non-deprecated API.

### Fixed
- **`GlassContainer` broken opacity** — `.withValues(alpha: )` (empty value) fixed to `0.1`.

---

## [1.0.0] — 2026-04-xx

### Added
- **Flutter client** — full replacement of the previous React client. Built with Riverpod, GoRouter, Dio, and a Glassmorphism dark-mode-first UI.
- **Server modularisation** — `server/index.js` split into separate route modules.
- **ProxyManager** — `is_reviewed` quality gate, URL normalization, port-detection logic.
- **MariaDB** as primary data store, replacing the previous SQLite setup.
- **Docker Compose** three-service stack (`db`, `server`, `client`).
- **`deploy.sh`** — automated rsync + Docker build + hot-swap script; supports `--client-only` flag.

---

## Version numbering

Versions follow [Semantic Versioning](https://semver.org/):
- **MAJOR** — breaking changes to the Shadow API contract, DB schema, or access control model
- **MINOR** — new features, new endpoints, new UI screens
- **PATCH** — bug fixes, performance improvements, documentation updates
