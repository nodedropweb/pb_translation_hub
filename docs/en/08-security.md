# 8. Security: vulnerabilities found and how they were fixed

[Back to the overview](README.md) · As of 25 November 2026, after the fixes were deployed

## Status

On 25 November 2026 the hub was reviewed, the vulnerabilities found were fixed and deployed to the running server. **One item is still open** ([below](#still-open)).

| No. | Vulnerability | Severity | Status |
|---|---|---|---|
| S1 | Image proxy served foreign pages under the hub's address | critical | **fixed** |
| S2 | Profile picture upload accepted any file extension | critical | **fixed** |
| S3 | Anonymous requests could overload the server | high | **fixed** |
| S4 | Image proxy reached internal addresses | high | **fixed** |
| S5 | Unencrypted access through port 5173 | high | **fixed** |
| S6 | Permissions were not checked everywhere | high | **fixed** |
| S7 | The login limit was shared by everyone | medium | **fixed** |
| S8 | Logins could not be revoked | medium | **fixed** |
| S9 | AI keys were sent to the browser in plain text | medium | **fixed** |
| S10 | History with user names was public | medium | **fixed** |
| S11 | Anonymous requests triggered third-party calls | medium | **fixed** |
| S12 | Server configuration | medium | **fixed** |
| S13 | No regular backup | high (operations) | **fixed**, with a second copy on another machine |
| S14 | Delivered text was not filtered on the server | medium | **fixed** |
| S15 | Ratings and usage numbers can be faked | low | **made harder**, cannot be prevented |
| S16 | Further hardening | low | **fixed** |
| S17 | Language code and module name became file paths unchecked | high | **fixed** (found while fixing) |

## How it was tested

| Test | Result |
|---|---|
| Automated server tests (`node --test`) | all passed |
| Test run against a separate, empty test environment (101 checks: permissions, login, keys, paths, uploads, filter, limits) | all passed |
| Checks of the running hub from outside (38 checks, without login, no attacks) | all passed |
| Comparison of 73 responses used by the Drupal modules before and after deployment | unchanged |
| Trial restore of a backup | row counts identical |
| `npm audit` for server and interface | no known vulnerabilities (previously 9 in the server, one critical) |

**Limits:** this is not an independent security audit. Operating system, firewall and the other services on the machine were not examined. A third-party review makes sense before wide use.

---

## What was fixed

### S1 and S4: image proxy

The address `/api/image-proxy` fetched any URL and returned it with its content type, including HTML. A crafted link could have run scripts in the hub's name; internal services could also be queried. **Fix:** the address has been removed. The interface loads screenshots directly, without a referrer.

### S2: profile pictures

The file's **content** is now checked (PNG, JPEG, WebP, GIF; no SVG). Name and extension are assigned by the server. `/uploads/` serves images only, with `nosniff` and a policy that forbids any execution.

### S3: overload

The module view no longer loads the whole list to find the "next module". Without login there are at most 100 modules per request and no "next module". Requests without login are limited per address ([values](10-requirements.md#built-in-limits)). Also fixed: the web server of the interface reuses connections and no longer breaks down under load.

### S5: port 5173

The container is only reachable from the machine itself (`127.0.0.1` and `::1`). The port is closed from outside.

### S6: permissions

| Action | Now allowed for |
|---|---|
| reset all approvals, control the sync, import files, restore all ignored modules | admin |
| withdraw an approval, ignore modules, fetch a single module | reviewers and admins |
| overwrite an approved, current translation (also by AI or DeepL) | reviewers and admins |
| translate outdated or missing texts | everyone assigned to the language |
| save, translate, audit in a language | only with that language on the account (admins: all) |

Running AI jobs also stop when an account is locked or loses the language.

### S7 to S9: login and keys

- The server recognises the real address behind the two web servers; prepended, invented values do not help. Limits apply per address **and** per user name.
- Status and role are read from the database on **every** request. Locking, demoting and a new password take effect immediately.
- Passwords need at least 8 characters.
- All stored AI keys are encrypted with a separate key, including those previously stored in plain text. Older backups may still contain them unencrypted.
- AI keys are no longer sent to the browser. The interface only shows "stored" and the last four characters.

### S10 and S11

History and name suggestions require login. Categories from drupal.org are cached for an hour; unknown modules are fetched only for logged-in users. All requests to drupal.org use the hub's user agent. Unsplash is rate limited and cached without login, and the usage report only accepts the intended address.

### S12 and S13: server

Debug key removed; strict Content-Security-Policy for interface and API; the old database dump is no longer imported automatically; permissions on `.env` and backups tightened; new random database passwords that are no longer in the compose file, and a separate `ENCRYPTION_KEY` (`scripts/rotate-secrets.sh`). **Daily backup** at 03:45 server time (UTC) with verification of the dump, 14 copies. A second machine in another place fetches them daily, verifies them and keeps 60 (`scripts/pull-backup.sh`). It has to be switched on for that; the copies are not additionally encrypted there, and the `.env` files are deliberately not included.

### S14: HTML

Every newly stored description (by hand, from AI, from DeepL or imported) passes an allowlist (`lib/sanitizeContent.js`). Elements that are not allowed remain as **readable text**, embedded frames become links. The filter was first applied to all of the more than 21,000 existing translations (as a trial only): words would have disappeared in just one, which is broken in the original. Existing data was **not** changed; older texts with dangerous parts (106 fields, mostly code samples) are filtered on delivery. Links to hosts the original never mentions make the AI try again and are removed if necessary; the audit reports them.

### S15

In addition to the limit per identifier there is now one per address, and one address can report only a few different site names. Invented values remain possible; treat the numbers as hints.

### S16

Server and web server run without root, the program code is read-only; images and packages are pinned; generic error messages; restoring through the API has been removed (`restore.sh` remains); dependencies updated.

### S17: paths

Language code and module name from requests became file names without checks in some places. Logged-in users could have written files outside the translation folder, and category names could be read from other folders even without login. **Fix:** central validation of all language codes and names.

---

## Still open

| Item | What to do |
|---|---|
| **PB Localizer** sends the site address by default | switch the default to "off" in a new module release |

## Privacy

**Stored:** per account user name, name, e-mail, password (hash only), languages, profile picture, encrypted AI keys; from sites, for ratings the fingerprint of a random identifier and, if PB Localizer sends it, the site address (at most 90 days). The application server stores no IP addresses in the database.

**Web server logs:** to fend off attacks and to find faults, the web server in front of the hub keeps addresses for **seven days** (legitimate interest, Art. 6(1)(f) GDPR) in files of their own; its access log records nothing from "?" on, so no search words. Its error log can contain the search word when a search fails. The web server of the interface (container `client`) keeps no access log; its error log does not know the caller's address. The application server still holds addresses in memory only, to limit requests. Template, deletion rule and instructions are in `tools/front-webserver/`.

**Open:** requests logged before the change of 29 November 2026 stay in the general logs for up to 14 days; maintainers' names and picture URLs are personal data without a deletion path of their own for the people concerned; a privacy policy should be checked before wider use.

## Reporting vulnerabilities

A dedicated reporting channel still has to be set up. Until then please do **not** use public issues; contact the operators directly.
