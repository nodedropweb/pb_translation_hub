# Alle Adressen der Hub-Schnittstelle

[Zurück zur Übersicht](README.md) · Zusätzlich gilt: Speichern und Übersetzen nur in den eigenen Sprachen ([Rechte](08-sicherheit.md#s6-rechte)). Aus dem Quellcode erzeugt am 25.11.2026. Alle Adressen beginnen mit `/api`, außer `/` (Startmeldung).

Zugang: **offen** = ohne Anmeldung, **Konto** = jedes freigeschaltete Konto, **Reviewer** = Reviewer und Admins, **Admin**, **Schlüssel** = geheimer Fehlersuch-Schlüssel.

## Allgemein

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/` | offen | Statusseite des Anwendungsservers |
| `GET` | `/api/health` | offen | Erreichbarkeit prüfen |

## Hintergrundfotos

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/unsplash/random-bg` | offen | Zufälliges Hintergrundfoto |
| `POST` | `/api/unsplash/track-download` | offen | Nutzung eines Fotos an Unsplash melden |

## Verwaltung

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/admin/users/active` | Admin | Aktive Benutzer |
| `PATCH` | `/api/admin/users/:id/deactivate` | Admin | Benutzer sperren |
| `GET` | `/api/admin/users/pending` | Admin | Offene Registrierungen |
| `POST` | `/api/admin/users/:id/approve` | Admin | Benutzer freischalten |
| `DELETE` | `/api/admin/users/:id` | Admin | Benutzer löschen |
| `GET` | `/api/admin/settings` | Admin | Einstellungen lesen |
| `PUT` | `/api/admin/settings` | Admin | Einstellungen speichern |
| `GET` | `/api/legal` | offen | Welche rechtlichen Seiten veröffentlicht sind |
| `GET` | `/api/legal/:page` | offen | Impressum (`imprint`) oder Datenschutzerklärung (`privacy`), `?lang=de` |
| `GET` | `/api/admin/legal` | Admin | Alle Fassungen lesen |
| `PUT` | `/api/admin/legal/:page/:lang` | Admin | Eine Fassung speichern und veröffentlichen |

## Datenabgleich zwischen Hubs

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/exchange/manifest` | offen | Inhaltsverzeichnis des Datenpakets (404, wenn nicht bereitgestellt) |
| `GET` | `/api/exchange/files/:file` | offen | Ein Teil des Pakets (`ndjson.gz`), 120 Abrufe je Stunde |
| `GET` | `/api/admin/exchange` | Admin | Einstellungen und Stand |
| `PUT` | `/api/admin/exchange` | Admin | Bereitstellen, Holen und Adresse speichern |
| `POST` | `/api/admin/exchange/run` | Admin | Jetzt holen |

## KI-Übersetzung

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/ai/stale-machine-names` | Konto | Namen veralteter Übersetzungen |
| `POST` | `/api/ai/translate-bulk` | Konto | Mehrere Module mit Gemini übersetzen |
| `GET` | `/api/ai/model-info` | Konto | Aktives KI-Modell und Preise |
| `POST` | `/api/ai/estimate-cost` | Konto | Kosten schätzen |
| `POST` | `/api/ai/deepl-translate` | Konto | Ein Modul mit DeepL übersetzen |
| `GET` | `/api/ai/deepl-usage` | Konto | Verbrauch bei DeepL |

## KI-Warteschlange

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `POST` | `/api/ai/queue` | Konto | KI-Auftrag anlegen |
| `GET` | `/api/ai/queue` | Konto | Aufträge ansehen |
| `GET` | `/api/ai/queue/:id` | Konto | Ein Auftrag mit Fehlerliste |
| `POST` | `/api/ai/queue/:id/pause` | Konto | Auftrag pausieren |
| `POST` | `/api/ai/queue/:id/resume` | Konto | Auftrag fortsetzen |
| `POST` | `/api/ai/queue/:id/cancel` | Konto | Auftrag abbrechen |
| `DELETE` | `/api/ai/queue/:id` | Konto | Beendeten Auftrag entfernen |
| `POST` | `/api/ai/queue/clear-finished` | Konto | Alle beendeten Aufträge entfernen |
| `POST` | `/api/ai/queue/:id/retry-failed` | Konto | Fehlgeschlagene erneut versuchen |

## Audit

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `POST` | `/api/audit/run` | Reviewer | Prüflauf starten |
| `GET` | `/api/audit/dashboard` | Reviewer | Kennzahlen zur Abdeckung |
| `GET` | `/api/audit/status` | Reviewer | Stand des Prüflaufs |
| `GET` | `/api/audit/findings` | Reviewer | Treffer |
| `GET` | `/api/audit/finding-detail` | Reviewer | Treffer im Vergleich |
| `GET` | `/api/audit/module` | Reviewer | Treffer eines Moduls für den Editor |
| `POST` | `/api/audit/recheck` | Reviewer | Modul erneut prüfen |
| `POST` | `/api/audit/verify-assignments` | Reviewer | Unklare Zuordnungen mit KI klären |
| `POST` | `/api/audit/fix-title` | Reviewer | Titel zurücksetzen |
| `POST` | `/api/audit/fix-titles` | Reviewer | Titel gesammelt zurücksetzen |
| `POST` | `/api/audit/remove-translation` | Reviewer | Falsch zugeordnete Übersetzung entfernen (mit Sicherung) |
| `POST` | `/api/audit/fix-assignments` | Reviewer | Zuordnungen gesammelt korrigieren |
| `POST` | `/api/audit/fix-markup` | Reviewer | Code-Auszeichnung korrigieren |
| `POST` | `/api/audit/fix-markups` | Reviewer | Code-Auszeichnung gesammelt korrigieren |
| `GET` | `/api/audit/case` | Reviewer | Ein Fall mit Vorher und Nachher |
| `GET` | `/api/audit/lanes` | Reviewer | Treffer nach Aufwand |
| `GET` | `/api/audit/queue` | Reviewer | Nächster Fall |
| `POST` | `/api/audit/apply` | Reviewer | Korrektur anwenden |
| `POST` | `/api/audit/apply-batch` | Reviewer | Korrekturen gesammelt anwenden |
| `GET` | `/api/audit/actions` | Reviewer | Zuletzt ausgeführte Korrekturen |
| `POST` | `/api/audit/undo` | Reviewer | Korrektur rückgängig machen |

## Konten

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/auth/registration-status` | offen | Ist die Registrierung offen? |
| `POST` | `/api/auth/register` | offen | Registrieren (Anzahl begrenzt) |
| `POST` | `/api/auth/login` | offen | Anmelden (Anzahl begrenzt) |
| `GET` | `/api/auth/me` | Konto | Eigenes Profil |
| `PUT` | `/api/user/profile` | Konto | Profil und KI-Schlüssel speichern |
| `PUT` | `/api/user/password` | Konto | Passwort ändern |
| `POST` | `/api/user/avatar` | Konto | Profilbild hochladen |

## Kategorien

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/autocomplete` | Konto | Vorschläge bei der Modulsuche |
| `GET` | `/api/categories` | offen | Kategorien mit Übersetzung |
| `GET` | `/api/categories/names` | offen | Übersetzte Kategorienamen |
| `POST` | `/api/categories/translate` | Reviewer | Kategorienamen speichern |
| `POST` | `/api/categories/import-local` | Admin | Kategorien aus lokalem Cache einlesen |

## Auswertungen

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/dashboard/weekly` | offen | Wochenverlauf |

## Glossar

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/glossary` | Konto | Glossar lesen |
| `POST` | `/api/glossary` | Reviewer | Begriff anlegen |
| `PUT` | `/api/glossary/:id` | Reviewer | Begriff ändern |
| `DELETE` | `/api/glossary/:id` | Reviewer | Begriff löschen |

## Sprachprüfung

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/languagetool/status` | Konto | Ist die Sprachprüfung verfügbar? |
| `POST` | `/api/languagetool/check` | Konto | Text prüfen |

## Module

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/languages` | offen | Unterstützte Sprachen |
| `GET` | `/api/projects` | offen | Modulliste mit Filtern (ohne Anmeldung nur Freigegebenes) |
| `GET` | `/api/projects/names` | Konto | Nur die Namen einer Trefferliste |
| `GET` | `/api/projects/filter-counts` | offen | Zahlen zu den Filtern |
| `GET` | `/api/stats` | offen | Gesamtzahlen |
| `GET` | `/api/projects/:machine_name` | offen | Ein Modul mit Übersetzung |
| `POST` | `/api/projects/:machine_name/ignore` | Reviewer | Modul ignorieren |
| `DELETE` | `/api/projects/:machine_name/ignore` | Reviewer | Ignorieren aufheben |
| `DELETE` | `/api/projects/ignore-all` | Admin | Alle ignorierten wieder aufnehmen |
| `GET` | `/api/config/help-videos` | offen | Adressen der Hilfevideos |

## Installationen

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/admin/sites` | Admin | Websites, die den Hub nutzen |

## Store

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/store/picks` | offen | Empfehlungen |
| `GET` | `/api/store/category-texts` | offen | Kategoriebeschreibungen |
| `GET` | `/api/admin/store/picks` | Reviewer | Empfehlungen zum Bearbeiten |
| `PUT` | `/api/admin/store/picks` | Reviewer | Empfehlungen speichern |
| `PUT` | `/api/admin/store/category-texts` | Reviewer | Kategoriebeschreibungen speichern |
| `GET` | `/api/store/search` | offen | Suche und Listen |
| `GET` | `/api/store/category-counts` | offen | Anzahl je Kategorie |
| `GET` | `/api/store/docs` | offen | Anwendungsfälle und Stichwörter |
| `GET` | `/api/store/extensions` | offen | Module, die `?module=…` benötigen oder damit verknüpft sind |
| `GET` | `/api/store/orgs` | offen | Organisationen, deren Name `?q=…` enthält |
| `GET` | `/api/store/orgs/:id` | offen | Eine Organisation mit der Zahl ihrer Module |
| `GET` | `/api/store/themes` | offen | Themes: Liste, mit `?q=…` Suche |
| `GET` | `/api/store/topics` | offen | Stichwörter, die `?q=…` enthalten |
| `GET` | `/api/admin/store/docs-translate/status` | Reviewer | Stand der Massenübersetzung |
| `POST` | `/api/admin/store/docs-translate/estimate` | Reviewer | Kosten schätzen |
| `POST` | `/api/admin/store/docs-translate/start` | Reviewer | Massenübersetzung starten |
| `POST` | `/api/admin/store/docs-translate/stop` | Reviewer | Massenübersetzung anhalten |
| `GET` | `/api/admin/store/docs/:name` | Reviewer | Anwendungsfälle zum Bearbeiten |
| `PUT` | `/api/admin/store/docs/:name/:lang` | Reviewer | Von Hand korrigierte Übersetzung speichern |
| `GET` | `/api/admin/store/auto-picks` | Reviewer | Automatische Empfehlungen ansehen |
| `PUT` | `/api/admin/store/auto-picks` | Reviewer | Einstellungen dazu speichern |
| `POST` | `/api/admin/store/auto-picks/reroll` | Reviewer | Neu würfeln |
| `GET` | `/api/admin/store/search-status` | Reviewer | Stand des Suchindex |
| `GET` | `/api/admin/store/search-synonyms` | Reviewer | Synonyme lesen |
| `PUT` | `/api/admin/store/search-synonyms` | Reviewer | Synonyme speichern |
| `POST` | `/api/admin/store/search-rebuild` | Admin | Suchindex neu aufbauen |
| `GET` | `/api/store/trending` | offen | Größter Zuwachs |
| `POST` | `/api/admin/store/snapshot` | Admin | Installationszahlen jetzt messen |

## Store-Angaben

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/store/projects` | offen | Zusatzangaben zu Modulen |
| `GET` | `/api/admin/store/people` | Reviewer | Personen |
| `PUT` | `/api/admin/store/people/:username` | Reviewer | Person speichern |
| `DELETE` | `/api/admin/store/people/:username` | Admin | Person löschen |
| `GET` | `/api/admin/store/orgs` | Reviewer | Organisationen |
| `POST` | `/api/admin/store/orgs` | Reviewer | Organisation anlegen |
| `PUT` | `/api/admin/store/orgs/:id` | Reviewer | Organisation ändern |
| `DELETE` | `/api/admin/store/orgs/:id` | Admin | Organisation löschen |
| `GET` | `/api/admin/store/projects/:name` | Reviewer | Angaben eines Moduls |
| `GET` | `/api/admin/store/projects/:name/supporter-suggestions` | Reviewer | Unterstützer vorschlagen |
| `PUT` | `/api/admin/store/projects/:name` | Reviewer | Angaben eines Moduls speichern |
| `GET` | `/api/admin/store/coverage` | Reviewer | Lücken |
| `GET` | `/api/admin/store/scrape-status` | Reviewer | Stand der Suche nach Projektverantwortlichen |
| `GET` | `/api/admin/store/scrape` | Reviewer | Stand und Einstellungen der Läufe |
| `PUT` | `/api/admin/store/scrape-control` | Admin | Reihenfolge der Läufe und wie viele gleichzeitig |
| `PUT` | `/api/admin/store/scrape/:kind/settings` | Admin | Lauf einstellen |
| `POST` | `/api/admin/store/scrape/:kind/start` | Admin | Lauf starten |
| `POST` | `/api/admin/store/scrape/:kind/stop` | Admin | Lauf anhalten |
| `POST` | `/api/admin/store/scrape/organizations/restart` | Admin | Organisationen von vorn lesen |
| `GET` | `/api/admin/store/progress` | Reviewer | Fortschritt aller Läufe |
| `GET` | `/api/admin/store/report` | Reviewer | Tagesbericht |
| `PUT` | `/api/admin/store/report/settings` | Admin | Bericht einstellen |
| `POST` | `/api/admin/store/report/subscribe` | Admin | Gerät für Nachrichten anmelden |
| `POST` | `/api/admin/store/report/unsubscribe` | Admin | Gerät abmelden |
| `POST` | `/api/admin/store/report/test` | Admin | Testnachricht |
| `POST` | `/api/admin/store/scrape-maintainers` | Admin | Lauf für Projektverantwortliche von Hand |
| `POST` | `/api/admin/store/scrape-stop` | Admin | Lauf für Projektverantwortliche anhalten |

## Bewertungen

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `POST` | `/api/store/ratings` | offen | Bewertung abgeben |
| `GET` | `/api/admin/store/ratings` | Reviewer | Bewertungen ansehen |
| `POST` | `/api/admin/store/ratings/hide` | Reviewer | Stimme ausblenden |
| `POST` | `/api/admin/store/ratings/hide-site` | Reviewer | Alle Stimmen einer Website ausblenden |

## Abgleich

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/debug/sync/inspect/:machine_name` | Schlüssel | Fehlersuche: Bestand mit drupal.org vergleichen |
| `POST` | `/api/debug/sync/force/:machine_name` | Schlüssel | Fehlersuche: Modul erzwungen abgleichen |
| `POST` | `/api/debug/sync/quick` | Schlüssel | Fehlersuche: Schnell-Abgleich mit Protokoll |
| `POST` | `/api/sync/project/:machine_name` | Reviewer | Ein Modul abgleichen |
| `GET` | `/api/sync/status` | offen | Stand des Abgleichs |
| `POST` | `/api/sync/start` | Admin | Voll-Abgleich starten |
| `POST` | `/api/sync/stop` | Admin | Abgleich anhalten |
| `POST` | `/api/sync/translations` | Admin | Übersetzungsdateien einlesen |
| `POST` | `/api/sync/quick` | Admin | Schnell-Abgleich starten |
| `POST` | `/api/sync/priority` | Admin | Prioritätsliste einlesen |

## Zeitplan

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/sync/schedule` | Konto | Zeitplan lesen |
| `PUT` | `/api/sync/schedule` | Admin | Zeitplan speichern |

## Übersetzungen

| Art | Adresse | Zugang | Zweck |
|---|---|---|---|
| `GET` | `/api/translations/:langcode/:machine_name` | Konto | Übersetzung lesen |
| `POST` | `/api/translations/:langcode/:machine_name` | Konto | Speichern; Freigeben nur für Reviewer und Admins |
| `PATCH` | `/api/translations/:langcode/:machine_name/unreview` | Reviewer | Freigabe zurückziehen |
| `POST` | `/api/translations/unreview-all` | Admin | Alle Freigaben einer Sprache zurückziehen |
| `GET` | `/api/suggestions/:langcode/:machine_name` | Konto | Frühere Fassungen und Vorschläge |
| `POST` | `/api/suggestions/:langcode/:machine_name` | Konto | Vorschlag speichern |
| `DELETE` | `/api/suggestions/:id` | Konto | Vorschlag löschen |
| `POST` | `/api/import-local` | Admin | Module aus lokalem Cache einlesen |
| `GET` | `/api/debug/:langcode/:filename` | Schlüssel | Fehlersuche: auch ungeprüfte Übersetzung |
| `GET` | `/api/:langcode/:filename` | offen | Übersetzungsdatei (ohne Anmeldung nur freigegebene) |
