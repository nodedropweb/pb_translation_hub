# PB Translation Hub: technical documentation

As of 25 November 2026 · [Deutsche Fassung](../de/README.md)

The hub is a server that reads public information about Drupal modules from drupal.org, has it **translated and reviewed by people**, and **adds** data (multilingual search, use cases, ratings, trends, information on maintainers and supporters). Two Drupal modules use it: **PB Localizer** (an extension of Project Browser) and **Project Store** (a separate interface).

## To the Project Browser team

This documentation discloses how the hub works, including where it is not good enough yet:

- **every request to drupal.org**, with pacing, user agent and the places where we deviate from the [API rules](https://www.drupal.org/drupalorg/api) ([chapter 2](02-drupal-org.md)),
- **what the code does**: when the hub does what, and why ([chapter 1](01-architecture.md)),
- **the translation process**, including the AI instructions, checks and limits ([chapter 3](03-translation.md), [chapter 4](04-languages.md)),
- **the security vulnerabilities found, how they were fixed and what is open** ([chapter 8](08-security.md)),
- **what operation requires** and how that grows with languages and sites ([chapter 10](10-requirements.md)).

The hub does not replace Project Browser, and none of this has been agreed with the Project Browser team. It grew out of a practical need: module descriptions in German. Which parts are useful to the Drupal community, and where they belong, is something we would like to work out together. Our questions are in [chapter 9](09-collaboration.md).

## Contents

| Chapter | Audience | Topics |
|---|---|---|
| [1. Architecture and processes](01-architecture.md) | everyone; developers from "Processes" on | history, components, schedules, state, code map |
| [2. How we use drupal.org](02-drupal-org.md) | developers, infrastructure | every address, trigger, pacing, error handling, deviations |
| [3. Translation](03-translation.md) | translators and developers | simple workflow, glossary, AI pre-translation, checks |
| [4. Languages](04-languages.md) | everyone | what works today, what a new language costs, limits |
| [5. Search, store data and modules](05-search-store-modules.md) | developers | search ranking, trends, picks, behaviour of the Drupal modules |
| [6. Data and API](06-data-api.md) | developers | data model, public API with examples |
| [All API routes](api-reference.md) | developers | complete list |
| [7. Operations and development](07-operations.md) | operators | containers, settings, tests, deployment, backup |
| [8. Security](08-security.md) | operators, developers | vulnerabilities found, fixes, open items |
| [9. Working together](09-collaboration.md) | Project Browser team | integration points, limits, open questions |
| [10. System requirements and growth](10-requirements.md) | operators | current use, more languages, more sites |
| [11. Running on Cloudron](11-cloudron.md) | operators | one-container package, MySQL instead of MariaDB, moving data |

## Key figures (25 November 2026)

| Figure | Value |
|---|---|
| Modules in the hub's catalogue | 63,156, of which 12,206 for Drupal 11 or newer |
| German translations (all approved) | 21,163 |
| Other languages | trials only (for example French 9, of which 7 approved) |
| Language codes the hub offers | 87 |
| Modules in the store (Drupal 11) with translation, per audit | 11,785 of 11,861 |
| Modules with use cases | 8,791, of which 8,774 in German |
| Maintainers / organizations | about 5,240 / 2,546 |
| Database | about 1 GB |
| Accounts | 1 |
| Sites that reported their address (30 days) | 3 |
| Automated server tests | 144, all passing (`node --test`) |

The last three rows say honestly where the project stands: **an early stage with little use, run by one person.**

## Short glossary

| Term | Meaning |
|---|---|
| **Sync** | fetching data from drupal.org |
| **API** | fixed address through which programs exchange data |
| **Container (Docker)** | self-contained package running one part of the server |
| **Approval, review** | a person confirms a translation |
| **Maintainers** | the people looking after a module |
| **Machine name** | technical short name of a module, such as `pathauto` |
| **Migration** | controlled change of the database structure |
| **Token (AI)** | the unit AI services charge by |
| **Outdated** | the English text changed after the translation |

## Thanks

- **Tim Sharp** for proposing to the Drupal community a project browser in the style of [flathub.org](https://flathub.org). Project Store grew out of that idea.
- **Marcus Johansson** for [agent-module-documentation](https://github.com/Drupal-AI/agent-module-documentation) (MIT), the source of use cases and keywords, and for [explicitly agreeing](01-architecture.md#the-use-cases-source-and-permission) to their use.
- **drupal.org** and the people who run its interfaces. The hub would not exist without them.

## About this documentation

All statements come from the source code and the running installation. Where something has not been measured or tested, the text says so. Figures are snapshots. Screenshots show the English interface; translated content in them is mostly German, because that is the maintained language. Code comments and many server messages are still German.
