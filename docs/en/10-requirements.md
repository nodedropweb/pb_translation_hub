# 10. System requirements and growth

[Back to the overview](README.md) · As of 25 November 2026

**Labels:** *measured* = determined on the running hub or on a local copy. *Projection* = derived from the measurements, not tried.

## Today (measured)

### The server

| Property | Value |
|---|---|
| Type | virtual machine (KVM) |
| Processor | 6 virtual cores (AMD Ryzen 7 3700X) |
| Memory | 14 GB |
| Disk | 293 GB, 172 GB free |
| System | Ubuntu 26.04, Docker 29, Docker Compose 5 |
| Also on the same machine | a mail server and further services (about 18 containers in total) |
| Average load | 0.07 (next to nothing) |

### What the hub uses

| Part | Memory | CPU when idle |
|---|---|---|
| Database (buffer set to 1 GB) | 1.2 to 1.6 GB | below 1 % |
| LanguageTool (Java, at most 1.5 GB heap) | 1.7 GB | below 5 % |
| Application server | 80 to 130 MB, 905 MB peak in 14 days | below 2 % |
| Web server of the interface | below 10 MB | about 0 % |
| **Total** | **about 3 to 3.5 GB** | |

| Disk space | Size |
|---|---|
| Database | 2.0 GB |
| Files (raw data, use cases, translations) | about 0.9 GB |
| Container images | about 2.2 GB |
| Daily backup, 14 copies of 145 MB | about 2 GB |
| **Total** | **about 7 to 8 GB**, plus backups taken before deployments (about 0.3 GB each) |

## Minimum and recommended equipment (projection)

| Use | Cores | Memory | Disk |
|---|---|---|---|
| Trying it out, one language, without LanguageTool | 2 | 4 GB | 20 GB |
| **One language in operation** | **2 to 4** | **6 GB** | **20 GB** |
| Up to about 5 languages, a few hundred sites | 4 | 8 GB | 40 GB |
| Today's server | 6 | 14 GB (shared) | 293 GB |

Also required: Docker with Compose, a web server with TLS in front, outgoing connections to drupal.org (and depending on use Gemini, DeepL, GitHub, Unsplash).

## More languages

### What one fully maintained language occupies (measured on German, 21,163 modules)

| Part | Size |
|---|---|
| Translations | 73 MB |
| History (earlier versions) | 64 MB |
| Search index including full-text index | about 290 MB |
| Use cases | 29 MB |
| Delivered files | 101 MB |
| **Total** | **about 0.55 GB** |

Limiting a language to the roughly 12,000 modules in the store (Drupal 11), it is about **0.35 GB**.

### Projection

| Complete languages | Database | Total disk incl. 14 backups | Database buffer | Recommended memory | Daily search index rebuild |
|---|---|---|---|---|---|
| 1 (today) | 1.7 GB | 8 GB | 1 GB | 6 GB | under 1 min (measured: 40 to 53 s) |
| 5 | 3.5 GB | 15 GB | 2 GB | 8 GB | about 2 min |
| 10 | 6 GB | 22 GB | 3 GB | 12 GB | about 3 min |
| 25 | 13 GB | 45 GB | 6 GB | 16 GB | about 6 min |
| 50 | 24 GB | 80 GB | 10 GB | 32 GB | about 12 min |
| 87 (all codes) | 41 GB | 130 GB | 16 GB | 48 GB or a separate database server | about 20 min |

Only the "today" row is measured. The others extrapolate linearly; in reality not every language needs the same buffer, while full-text indexes may slow down disproportionately with many languages. **From about 25 active languages** it is worth measuring whether a dedicated search engine makes sense. Languages without spaces between words probably need one earlier ([limits](04-languages.md#known-limits-for-other-languages)).

### What else grows with languages

| Item | Today | Effect |
|---|---|---|
| AI pre-translation | **measured:** about 2.5 s per module with two parallel requests | one store scope (12,000 modules) takes about **8 to 9 hours**; jobs run one after another, so 10 languages mean about 4 days without pause |
| LanguageTool | loads each language only when needed | with many languages in use at once, raise the heap to 2 to 3 GB |
| Backup | 145 MB per copy | roughly 40 MB more per language (projection) |
| Restore | **measured:** about 5 minutes for today's data | grows roughly with the database |
| People | | the real bottleneck, see [effort per language](04-languages.md#how-much-work-a-language-means) |

## More websites

### Are requests logged?

**Yes, in three places**, but none of them is a ready-made load report:

| Source | Records | Does not record | Retention |
|---|---|---|---|
| Log of the front web server | **every request** with time, address (IP), path without the part from "?" on, status, size, user agent | response times, search words | 7 days |
| "Installs" page | PB Localizer only (translations, category names), per reported site and day | **all requests from Project Store** | 90 days |
| "Runs" tab | memory, CPU, database size, disk space every 5 minutes | requests | 14 days |

The front web server logs the hub in files of its own, without search words in the access log, and deletes them after seven days (see [Security](08-security.md)). The log contains full IP addresses; that belongs in the privacy policy. The web server of the interface (container `client`) keeps no access log. A real load overview lacks response times and an evaluation per address and language.

### Actual load (measured, 11 to 25 November 2026)

| Figure | Value |
|---|---|
| Module requests in 14 days | about 31,000, **including many of our own tests** |
| Distinct senders per day | at most 10 |
| Peak | 103 per second, 1,513 per minute (mostly our own check runs) |
| Mix | three quarters translation files (about 3 KB each), then project data, search (about 18 KB each), use cases |

### Capacity (measured on a local copy with almost the full data set)

Test machine: 32 threads, 62 GB, **considerably stronger than the live server**. One request type at a time, 10 and 40 concurrent requests, no errors.

| Request | Requests per second | Response time (95 %) at 40 concurrent | Rough estimate on the live server |
|---|---|---|---|
| Translation file | about 1,200 | 41 ms | 250 to 400 |
| Project data (12 modules) | 700 to 790 | 73 ms | 150 to 250 |
| Use cases (12 modules) | about 850 | 60 ms | 170 to 280 |
| Count per category | 150 to 260 | 235 ms | 40 to 80 |
| **Search** | **53 to 87** | **675 ms** | **15 to 30** |

The "live" column is an estimate (a quarter to a third); no load test was run against the live server on purpose.

The test revealed an old fault, now fixed: the web server of the interface opened a new connection for every request and answered with errors from a few hundred requests per second.

### Projection

**Assumption** (not measured): an actively used site produces about 1,000 requests to the hub on a working day, and the peak is ten times the average. The modules cache responses themselves (Project Store 1 to 24 hours).

| Active sites | Requests per day | average per second | peak | Assessment |
|---|---|---|---|---|
| 4 | 4,000 | 0.05 | 1 | unnoticeable |
| 60 | 60,000 | 0.7 | 7 | no problem |
| 1,000 | 1 million | 12 | 120 | plausible with today's server; watch the search |
| 10,000 | 10 million | 120 | 1,200 | **no longer with this setup:** cache or CDN for translations, more cores, separate search |

More sites mainly cost **CPU**, more languages mainly **memory and disk**.

### Built-in limits

Without login, per address: 2,400 requests per minute, of which 300 searches and 240 list requests. That is above everything measured so far and configurable (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_SEARCH_PER_MINUTE`, `RATE_LIMIT_LISTS_PER_MINUTE`). Hosting providers where many sites share one address might need higher values.

## Suggested next steps for growth

1. Log response times in the web server and evaluate them weekly.
2. Include Project Store in the usage count (or count from the log without storing addresses).
3. Deliver translation files with `Cache-Control` so a CDN can hold them.
4. Offer a batch request for translations (fewer requests per page).
5. Run AI jobs in parallel per language.
6. Measure again before the fifth active language and before a few hundred sites.
