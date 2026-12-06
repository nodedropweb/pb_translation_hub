# Store-Daten im Hub: Bestandsaufnahme, Datenmodell, Oberfläche

Stand 2026-11-17. Ziel: Alles, was das Modul `pb_store` anzeigt und was drupal.org nicht (oder nicht
verlässlich) liefert, kommt aus dem Hub. Was sich nicht automatisch beschaffen lässt, wird im Hub von Hand
gepflegt. Metadaten (Namen, Links, Bilder, Zahlen) gelten **sprachunabhängig**, nur beschreibende Texte
gibt es je Sprache.

## 1. Grundregeln

1. **Sprachunabhängig sind:** Personen (Dave Reid heißt überall Dave Reid), Organisationen, Projektnamen,
   Maschinennamen, Links, Bild-URLs, Lizenz, Zahlen, Reihenfolgen, Statuswerte. Sie werden **einmal**
   gespeichert und nie übersetzt.
2. **Sprachabhängig sind nur Texte:** Empfehlungs-Überschrift und -Text, Kategorie-Beschreibung, Kurzbeschreibung
   eines Projekts, wo drupal.org keine hat, und Projekttitel/Beschreibung (das macht die bestehende
   Übersetzungs-Tabelle). Fehlt ein Text in einer Sprache, gilt Englisch.
3. **Herkunft und Vorrang:** Jeder Wert hat eine Herkunft (`scraped` = automatisch geholt, `manual` = von Hand).
   Von Hand gepflegte Werte werden vom Automatismus **nie überschrieben**.
4. **Nur Verweise bei Personen:** Der Hub speichert Anzeigename, Profil-URL und Bild-URL, keine Bild-Kopien
   (Entscheidung 2026-11-17).
5. **Lücken sichtbar machen:** Ein Bericht zeigt, bei wie vielen (beliebten) Projekten welche Daten fehlen.
   So wissen wir, was noch von Hand nachgepflegt werden muss.

## 2. Bestandsaufnahme: jedes Feld im Store

| Feld | Sprache | Quelle | Beschaffbar | Im Hub heute |
|---|---|---|---|---|
| Titel, Beschreibung, Kurzbeschreibung (Projekt) | je Sprache | drupal.org JSON:API + Hub-Übersetzung | ja | ja (translations) |
| Logo, Screenshots | – | JSON:API (`field_logo_url`, `field_project_images`) | ja, nicht bei allen | nein |
| Kategorien (Namen) | je Sprache | JSON:API + Hub | ja | ja |
| Installs, Kern-Kompatibilität, Sicherheitsabdeckung, Status | – | JSON:API | ja | – (Modul liest direkt) |
| Releases (Version, Datum, Typ) | – | `updates.drupal.org` XML | ja | – (Modul liest direkt) |
| Release-Notizen | Englisch | `api-d7` Release-Knoten | ja | nein |
| Lizenz, Dokumentation, Homepage, Demo, Issue-Queue | – | `api-d7` Projektknoten | ja, teils leer | nein |
| Spenden-Link, Quellcode-Link | – | nirgends | **nur von Hand** | nein |
| **Maintainer** (Name, Profil, Bild) | – | `/drupalorg-api/project-maintainers?nid=…` (JSON; Projekt `drupalorg` auf git.drupalcode.org), Profil per `api-d7/user.json` | ja | nein |
| **Unterstützer** (Organisationen, Logo) | – | `api-d7`: Projektliste `node.json?type=project_…` (50 je Abruf, mit Verweisen auf `field_supporting_organizations`), dann `field_collection_item/<id>.json`, `node/<nid>.json` (Name, Adresse, Logo-Datei) und `file/<fid>.json` (Logo-Adresse); der Index-Endpunkt liefert sie nicht | ja (`lib/orgScraper.js`, zweiter Lauf) | nein |
| Install-Trend | – | Hub-Messung (wöchentlich) oder Nutzungsseite `/project/usage/<name>` | ja | ja (Messung), Verlauf offen |
| Nutzung je Versionszweig | – | Nutzungsseite | ja, 500 KB je Projekt | nein |
| **Empfehlungen** (Slider): Auswahl, Reihenfolge, Banner | – | nirgends | **nur von Hand** | ja (API, keine Oberfläche) |
| Empfehlungs-Überschrift/-Text | je Sprache | nirgends | **nur von Hand** | ja (API, keine Oberfläche) |
| Kategorie-Beschreibungen | je Sprache | nirgends | **nur von Hand** | ja (API, keine Oberfläche) |
| Kurzbeschreibung, wo drupal.org keine hat | je Sprache | nirgends | **nur von Hand** | nein |
| Logo/Banner, wo drupal.org keins hat | – | nirgends | **nur von Hand** (URL) | nein |

Von Hand zu pflegen bleibt also: Empfehlungen, Kategorie-Texte, fehlende Kurzbeschreibungen, fehlende Bilder,
Spenden- und Quellcode-Links und alles, was die Automatik nicht findet oder falsch hat (Maintainer, Unterstützer).

## 3. Datenmodell (neu, sprachunabhängig, alles additiv)

```
store_people            username PK · display_name · profile_url · picture_url · source · locked · updated_at
store_project_people    machine_name · username · position · role('maintainer') · source        PK(machine_name, username)
store_organizations     id PK · name · url · logo_url · source · locked
store_project_orgs      machine_name · org_id · position · source
store_project_meta      machine_name PK · banner_url · logo_url · license · homepage_url · docs_url · issues_url ·
                        source_url · donate_url · demo_url · hidden · source/locked je Feld in JSON (field_sources)
store_project_texts     machine_name · langcode · tagline            PK(machine_name, langcode)   <- einziger neuer Text
(vorhanden)             store_picks · store_pick_texts · store_category_texts · project_install_snapshots
```

Personen sind **eigene Datensätze**, auf die Projekte verweisen: Dave Reid wird einmal gepflegt und erscheint
bei allen seinen Projekten, in jeder Sprache gleich.

## 4. Schnittstellen

Öffentlich (für `pb_store`, zwischenspeicherbar):
* `GET /api/store/projects?names=a,b,c&langcode=de` → je Projekt: Maintainer, Unterstützer, Links, Lizenz,
  Banner/Logo, Kurzbeschreibung (Sprache mit Englisch als Rückfall), Herkunft je Feld.
* schon da: `/api/store/picks`, `/api/store/category-texts`, `/api/store/trending`.
* `GET /api/store/extensions?module=search_api&core=11004000&cards=1` → Module, die das Modul benötigen (Erweiterungen), meistgenutzte zuerst. Daten: Composer-Angaben von packages.drupal.org (`lib/dependencyScraper.js`, Migration 034), alle 14 Tage neu.

Nur Admin/Reviewer (für die Oberfläche): Lesen und Schreiben von Personen, Organisationen, Projekt-Metadaten,
Kurzbeschreibungen, Empfehlungen, Kategorie-Texten sowie `GET /api/admin/store/coverage` (Lückenbericht).

## 5. Oberfläche im Hub (neuer Bereich „Store“ im SvelteKit-Client)

Gleiche Bedienung wie Glossar und Kategorien (Tabellen, Suche, Speichern je Zeile).

1. **Empfehlungen:** Liste, Reihenfolge per Hoch/Runter, Modul suchen und hinzufügen, Banner-URL, Überschrift/Text je Sprache
   (Englisch zuerst, andere Sprachen optional, Vorschau).
2. **Kategorien:** je Kategorie eine Beschreibung je Sprache.
3. **Projekte:** Suche nach Modul → Formular für Links, Lizenz, Bilder, Kurzbeschreibung je Sprache, Maintainer (aus der
   Personenliste wählen oder neu anlegen), Unterstützer. Felder zeigen ihre Herkunft („automatisch“ / „von Hand“),
   ein Haken „von Hand gesetzt“ sperrt sie gegen Überschreiben.
4. **Personen:** Liste aller Maintainer mit Name, Profil-URL, Bild-URL; Zusammenführen von Doppelten.
5. **Lücken:** Arbeitsliste „beliebteste Projekte ohne Maintainer / Bild / Kurzbeschreibung“, absteigend nach Installs,
   mit Direktlink zum Projekt-Formular. Dazu Status der Install-Messung.

Rechte: Lesen der öffentlichen Daten ohne Anmeldung, Bearbeiten für Reviewer und Admins (wie Glossar), Löschen nur Admin.

## 6. Reihenfolge der Umsetzung

**Stand 2026-11-17:** Schritt 1 ist gebaut und lokal getestet (nicht auf dem Live-Server): Migration 015, Schnittstellen,
Lückenbericht, Rechte (Reviewer und Admins pflegen, nur Admins löschen). Schritt 2 (Oberfläche, Route `/store` im Hub-Client mit
den Reitern Lücken, Projekte, Personen, Empfehlungen, Kategorien) ist gebaut und typgeprüft; lokal gebaut, noch nicht auf dem
Live-Server. Schritt 4 (pb_store liest das Bündel) ist gebaut. Schritt 3a (Maintainer-Automatik) ist gebaut und lokal mit drei echten Projekten
getestet (3 von 3 ok, Namen aus den Profilen, Bilder als Verweise, Hand-Daten unangetastet). Sie läuft von selbst für **alle** Projekte (aus nur mit
`STORE_MAINTAINER_SCRAPE=0`), neue zuerst, mit Pause nach einer Sperre durch drupal.org. Seit der Umstellung kommt die Liste von der
Schnittstelle von drupal.org (alle Maintainer samt Rechten, bei Metatag zwei); der frühere Seiten-Parser wird nicht mehr benutzt. Hand-Werte gewinnen weiterhin. Offen: Schritt 3b
(Nutzungsverlauf von `/project/usage/<name>`).


1. Datenmodell + Schnittstellen + Lückenbericht (Hub). Tests.
2. Oberfläche: Empfehlungen, Kategorien, Projekte, Personen, Lücken.
3. Automatik füllt dieselben Tabellen mit `source=scraped`: Maintainer über die Schnittstelle von drupal.org (nur bei Änderung, nacheinander,
   beliebteste zuerst), danach Nutzungsverlauf (Wochenwerte) und ggf. Unterstützer.
4. `pb_store`: `HubClientInterface::enrichment()` liest das Bündel; Hub-Werte füllen Lücken und überschreiben Automatik-Werte
   aus drupal.org (Herkunft `hub`). Die gelben Lücken-Hinweise schrumpfen entsprechend.
5. Vor dem ersten Produktiv-Einsatz: Drupal Association über die Abfragen der Maintainer-Schnittstelle informieren.

## 6b. Bewertungen (gebaut 2026-11-17, lokal)

Eine Stimme (1 bis 5 Sterne) je Seite und Modul. Das Modul erzeugt eine zufällige Kennung (UUID v4, im State der Seite), der Hub speichert nur
deren Hash. Öffentlich wird der Durchschnitt erst ab 5 sichtbaren Stimmen. Reviewer blenden Stimmen aus (Store → Bewertungen). Schutz: Begrenzung
je Kennung und insgesamt, Ausblenden, kein Freitext, keine IP. Grenze: Wer viele Kennungen erfindet, wird nur gebremst, nicht verhindert.

## 7. Offene Punkte

* Unterstützer: Lauf läuft automatisch (`lib/orgScraper.js`; an/aus, Zeitfenster und Pause im Store-Bereich unter „Läufe“), kommt vor den Maintainern dran, Durchlauf alle 7 Tage; Fortschritt unter `/admin/store/scrape-status` (`organizations`).
* Bilder: nur URLs, Besucher laden direkt von drupal.org. Bei eigenen Bildern (Banner) wäre ein Upload im Hub nötig.
* Verhalten bei gelöschten/umbenannten Projekten auf drupal.org (Datensatz bleibt, wird als verwaist markiert).


## Use cases and keywords (agent-module-documentation)

Source: https://github.com/Drupal-AI/agent-module-documentation (MIT, Marcus Johansson, Drupal-AI). Per module the newest version line, as `modules/<xx>/<name>/<version>/usage.md` (short summary, long summary and 15 to 30 use cases, separated by `---`) and `data.json` (keywords). AI generated, not reviewed.

- Tables: `store_module_docs` (English source, use cases and keywords as JSON lists, commit) and `store_module_docs_i18n` (translated keywords, use cases on demand).
- Import: `node scripts/import-agent-docs.js --sync --yes` (sparse checkout in `server/data/agent-docs`, needs `git`), then rebuild the search index.
- Search: `lib/storeSearch.js` appends the English use cases and keywords (and translated keywords of the language) to `body_text`.
- API: `GET /api/store/docs?names=…&langcode=…`.
- Coverage on 2026-11-22: 8,791 modules, 176,359 use cases; 73 % of the 11,843 Drupal 11 modules of the store (the 50 most popular all, the rest mostly rarely used modules).
