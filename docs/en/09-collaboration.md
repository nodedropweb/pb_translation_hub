# 9. Working together with Project Browser

[Back to the overview](README.md)

This chapter is a **basis for discussion**. None of it has been agreed.

## Where we start from

- The impulse for the interface was [Tim Sharp's observation](01-architecture.md#tim-sharps-starting-point) that suitable modules are hard to find.
- Project Browser is the way Drupal sites find modules. We build **on** it: PB Localizer is a source for it and uses its base class for drupal.org.
- Project Store is a **testing ground for interface and features**. It overlaps with Project Browser; we say so openly.
- Some things that matter to us need data created **centrally**: reviewed translations, multilingual search, ratings, trends. Where that centre is and who runs it is open.

## Integration points

| Building block | Usable today as | What would be needed first |
|---|---|---|
| Translated module texts | JSON per module and language | batch request, stable version, quality rules per language, labelling of machine text |
| Translated category names | `GET /categories/names` | stable version |
| Search and filters | a source or search service | load tests, privacy, better language support |
| Use cases | `GET /store/docs` | human review or clear labelling |
| Maintainers, supporters | `GET /store/projects` | better taken directly from drupal.org interfaces |
| Trends | `GET /store/trending` | would belong best on drupal.org itself |
| Ratings | `POST /store/ratings` | a decision in principle, abuse protection, moderation |
| Interface ideas | search suggestions, use cases in hits, picks | designing together |

## Possible paths

| Path | Benefit | Price |
|---|---|---|
| **A. Bring features into Project Browser**, hub only as a data source | one interface | coordination, rework |
| **B. Bring data to drupal.org** (maintainers, trends, use cases) | fewer requests, one source | effort for the infrastructure team |
| **C. Hub as a community service** (for example at the Drupal Association) | clear responsibility | license, operations, cost, hardening |
| **D. PB Localizer alone** as a slim add-on | possible right away | covers translations only |

The paths do not exclude each other.

## Our homework first

1. Close the [open security items](08-security.md#still-open) and have the hub reviewed independently.
2. Settle the license and publish the code in a public repository.
3. Unify requests to drupal.org ([deviations](02-drupal-org.md#deviations-and-what-we-should-change)).
4. Move code and messages to English step by step.
5. Watch load on the running server ([requirements](10-requirements.md)), add a second person to operations.
6. Reconsider defaults: `replace_project_browser` and sending the site address.

## Questions for the Project Browser team

1. Which of these features do you or your users really miss, and which not?
2. Should multilingual support be solved in Project Browser itself, in a source, or on drupal.org?
3. What quality must a translation have, and may it be pre-translated by machine?
4. Would extra data through another source (plugin) be the right connection? What is missing in the plugin API for that?
5. What is your view on ratings?
6. Who should run such a service?
7. Which overlap between Project Store and Project Browser should we remove?

## Questions for the drupal.org infrastructure team

1. Which request pace do you want for JSON:API and `api-d7`?
2. Does robots.txt also apply to these interfaces?
3. Could maintainers, supporters, profile pictures and usage history become fields?
4. May third parties use the `drupalorg-api` addresses?
