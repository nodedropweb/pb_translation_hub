# 2. Umgang mit drupal.org

[Zurück zur Übersicht](README.md)

Der Hub lebt von Daten, die die Drupal-Gemeinschaft bereitstellt. Dieses Kapitel listet **jeden Zugriff** auf, auch die, die nicht gut gelöst sind.

## Die Regeln, an denen wir uns messen

Die Seite [Drupal.org APIs](https://www.drupal.org/drupalorg/api) bittet (sinngemäß): respektvoll nutzen, eine passende Kennung (User-Agent) senden, **nur aus einem Strang** anfragen, Ergebnisse möglichst zwischenspeichern; Missbrauch wird gesperrt. Die [robots.txt](https://www.drupal.org/robots.txt) nennt für Crawler `Crawl-delay: 10`.

## Kennung

Die Läufe des Hubs senden:

```text
User-Agent: PBTranslationHub/<Version> (+<Kontaktadresse des Betreibers>)
```

Die Kontaktadresse kommt aus `SYNC_CONTACT`; auf unserem Hub ist sie gesetzt. Alle Abrufe des Hubs bei drupal.org senden diese Kennung.

## Alle Zugriffe des Hubs

| Zweck | Adresse | Auslöser | Pause | Code |
|---|---|---|---|---|
| Voll-Abgleich | `GET /jsonapi/index/project_modules` | Klick, Zeitplan (Wochentag) | 300 ms je Seite | `index.js` |
| Delta-Abgleich | `GET /jsonapi/node/project_module` | täglich, Klick | 300 ms je Seite | `index.js` |
| Einzelnes Modul | `GET /jsonapi/node/project_module` | Klick | einzeln | `routes/sync.js` |
| Installationszahlen | `GET /jsonapi/index/project_modules` (zwei Felder) | etwa wöchentlich | 300 ms je Seite | `lib/installSnapshots.js` |
| "Gepflegt" / "aktiv" | `GET /drupalorg-api/project-browser-filters` | Neubau und Ergänzen des Suchindex | einzeln, höchstens 2 Wiederholungen | `lib/storeSearch.js` |
| Projektverantwortliche | `GET /drupalorg-api/project-maintainers?nid=…` | automatischer Lauf | **mindestens 10 s** | `lib/maintainerScraper.js` |
| Neue Person: Name, Bild | `GET /u/<name>` (HTML-Seite), notfalls `GET /api-d7/user.json` | nur für unbekannte Personen | mindestens 10 s | ebenda |
| Organisationen: Listen | `GET /api-d7/node.json?type=project_…&limit=50` | wöchentlicher Durchlauf | **mindestens 10 s** | `lib/orgScraper.js` |
| Themes: Zahl der Websites | `GET /api-d7/node.json?type=project_theme&limit=50` | wöchentlich, falls der Durchlauf sie nicht schon gelesen hat | **mindestens 10 s** | ebenda |
| Organisationen: Einträge | `GET /api-d7/field_collection_item/<id>.json` | offene Einträge | mindestens 10 s | ebenda |
| Organisationen: Profil, Logo-Adresse | `GET /api-d7/node/<nid>.json`, `/api-d7/file/<fid>.json` | neu oder älter als 30 Tage | mindestens 10 s | ebenda |
| Nutzungsverlauf | `GET /project/usage/<name>` (HTML-Seite) | nur per Skript | mindestens 10 s | `lib/usageHistory.js` |
| Kategorien | `GET /jsonapi/taxonomy_term/module_categories` | Aufruf der Hub-Adresse `/api/categories`, **höchstens einmal je Stunde** | keine | `routes/categories.js` |
| Unbekanntes Modul | `GET /jsonapi/node/project_module` | nur **angemeldet**: Aufruf eines Moduls, das der Hub nicht hat | einzeln | `routes/projects.js` |
| Fehlersuche | `GET /jsonapi/node/project_module` | nur mit Fehlersuch-Schlüssel (am laufenden Hub abgeschaltet) | 1 s | `routes/sync.js` |

Der Browser der Redaktion lädt außerdem Logos (`git.drupalcode.org/…/-/avatar` bzw. drupal.org) und Bilder aus den Beschreibungen direkt. Das gilt auch für die Bildschirmfotos im Editor.

## Abgleich im Detail

![Seite „Synchronisierung“: letzte Läufe, Schnell-Abgleich, Zeitplan und Voll-Abgleich.](../images/03-sync.png)

*Seite „Synchronisierung“: letzte Läufe, Schnell-Abgleich, Zeitplan und Voll-Abgleich.*

### Voll-Abgleich

- Seiten zu 50 Projekten, `filter[status]=1`, `sort=machine_name`.
- Statt wachsender Offsets wird mit dem **letzten Maschinennamen** weitergeblättert (`filter[waterfall] machine_name > …`). Das bleibt auch bei zehntausenden Projekten schnell und lässt sich fortsetzen.
- `include=field_module_categories,field_maintenance_status,field_development_status,uid,field_project_images`, damit je Seite eine Anfrage genügt.
- Bleibt der Zeiger stehen, bricht der Lauf ab statt endlos zu kreisen.
- Größenordnung: rund 1.300 Anfragen.

### Delta-Abgleich

- `filter[changed] > letzter Lauf − 1 Stunde`, `sort=-changed`, Seiten zu 50.
- Die Basis ist der **Start** des letzten erfolgreichen Laufs, damit Änderungen während eines Laufs nicht verloren gehen.

### Was mit jeder Antwort passiert

1. Hat sich `changed` nicht geändert und liegt die Rohdatei vor, wird das Modul **übersprungen** (nichts wird geschrieben).
2. Sonst vergleicht der Hub alten und neuen Text und protokolliert `new_module`, `description_changed` und je Sprache `stale` (`sync_events`, Grundlage der Wochenkurven).
3. Rohdaten werden als JSON-Datei und in `projects.data` gespeichert.
4. Alle Änderungen einer Seite gehen in **einer** Datenbankanweisung hinein.

Module, die auf drupal.org verschwinden, löscht der Abgleich nicht aus dem Katalog. Der Suchindex nimmt nur veröffentlichte Module mit Releases auf.

### Fehlerverhalten (`lib/drupalApi.js`)

| Antwort | Verhalten |
|---|---|
| 429, 502, 503, 504, Zeitüberschreitung, Verbindungsabbruch | bis zu 5 Wiederholungen, 2 s, 4 s, 8 s … höchstens 60 s, plus Zufallsanteil; `Retry-After` hat Vorrang (höchstens 120 s) |
| andere Fehler | Abbruch des Laufs, Meldung in der Oberfläche; der nächste Lauf setzt fort |
| Stopp durch Admin | laufende Anfrage wird sofort abgebrochen |

## Projektverantwortliche und Organisationen

drupal.org liefert in den Projektlisten weder Projektverantwortliche noch Namen von Unterstützern. Der Hub holt sie getrennt und bewusst langsam.

**Reihenfolge beim Lesen der Projektverantwortlichen:** beliebte, noch nie gelesene Projekte (ab 1.000 Installationen), dann neue Projekte der letzten 30 Tage, dann nach Installationen. Erneut gelesen wird nur, wenn sich das Projekt geändert hat oder der Eintrag älter als 90 Tage ist; fehlgeschlagene frühestens nach 1 Tag, leere nach 7 Tagen. Die 90 Tage werden je Projekt um 0 bis 20 Tage verlängert (aus dem Namen abgeleitet), damit nicht alle am selben Tag wieder fällig werden. Erneut gelesen werden höchstens 6.000 Projekte pro Tag (`MAINTAINER_DAILY_CAP`, 0 = ohne Grenze); noch nie gelesene kommen immer zuerst dran und werden von der Grenze nicht gebremst. Ein Ausschlag geänderter Projekte wird so über mehrere Tage abgearbeitet.

**Bei Bremse (429 oder 403):** sofort aufhören zu fragen, 15 Minuten warten, dann doppelt so lang, höchstens 6 Stunden. `Retry-After` gilt als Untergrenze. Das Projekt bleibt in der Warteschlange.

**Einstellbar** in der Oberfläche: an/aus, Zeitfenster, Pause (10 bis 3600 Sekunden, kleiner geht nicht), Zahl je Lauf.

**Gespeichert** werden Verweise: Name, Profil-Adresse, Bild-**Adresse**, Benutzernummer; bei Organisationen Name, Adressen, Logo-Adresse, Sitz und ein Kurztext (höchstens 900 Zeichen). Keine Bild-Kopien. **Von Hand gepflegte Angaben werden nie überschrieben.**

Zeigt drupal.org eine Organisation nicht öffentlich (die Antwort ist eine leere Hülle, etwa bei nicht freigegebenen oder gelöschten Organisationen), ist das kein Fehler des Hubs: Der Lauf zählt sie als „nicht verfügbar“ und fragt erst nach 7 Tagen erneut.

Es handelt sich um **personenbezogene Daten** aus öffentlichen Profilen. Einen Weg, auf dem Betroffene selbst eine Löschung verlangen, gibt es noch nicht; Redakteure können Einträge ändern oder löschen. Ein erneuter Lauf kann gelöschte Personen wieder anlegen.

**Stand:** rund 62.000 Projekte warten noch auf ihre Projektverantwortlichen, bei durchgehendem Lauf etwa 9 Tage (rund 13 Sekunden je Anfrage).

## Wenn sich drupal.org ändert

| Abhängigkeit | Risiko |
|---|---|
| `project/usage` (HTML) | Seitenaufbau ändert sich: der Parser liefert leer, nichts wird überschrieben |
| `/u/<name>` (HTML) | wie oben; Rückfall auf `api-d7/user.json` (ohne Bild) |
| `api-d7` | laut API-Seite kann sich das Präfix ändern |
| `drupalorg-api/…` | Schnittstellen für den Project Browser bzw. das Projekt `drupalorg`, nicht für Dritte zugesichert |

## Abweichungen und was wir ändern sollten

Am 25.11.2026 behoben: Abrufe ohne Kennung und ohne Zwischenspeicher sowie der Bild-Proxy. Offen:

| Abweichung | Heute | Vorschlag |
|---|---|---|
| Takt der JSON:API | Abgleich und Messung pausieren 300 ms, nicht 10 s | mit dem Infrastruktur-Team klären, welcher Takt für die JSON:API gewünscht ist; Wert ist per `SYNC_DELAY_MS` einstellbar |
| "Ein Strang" | Abgleich, Messung und der Lauf für Projektverantwortliche können gleichzeitig laufen | eine gemeinsame Warteschlange für alle Anfragen an drupal.org |
| robots.txt | Die Regeln für Crawler schließen Adressen mit `sort`-Parametern aus; unsere API-Anfragen nutzen `sort` zum Blättern | klären, ob robots.txt für die dokumentierten Schnittstellen gelten soll |
| Seiten statt Schnittstellen | Profilseiten und Nutzungsseiten werden als HTML gelesen | um Felder in den Schnittstellen bitten (Bild einer Person, Wochenverlauf) |

**Wünsche an drupal.org**, die viele dieser Anfragen überflüssig machen würden: Projektverantwortliche und Unterstützer als Beziehungen in `jsonapi/index/project_modules`, die Bild-Adresse in der Schnittstelle für Projektverantwortliche und ein Abruf "Änderungen seit …" für Nutzungszahlen.

## Was die Drupal-Module selbst abrufen

Beide Module holen die **Grunddaten weiterhin direkt bei drupal.org**, der Hub spiegelt sie nicht für sie (Ausnahme: Suche in Project Store).

| Modul | Adressen | Zwischenspeicher | Kennung |
|---|---|---|---|
| PB Localizer | `jsonapi/index/project_modules`, `jsonapi/taxonomy_term/module_categories` | der des Project Browsers; den Seiten-Cache schaltet das Modul für diese Abrufe ab | Standard von Drupal |
| Project Store | `jsonapi/index/project_modules` (Listen, Details), `jsonapi/taxonomy_term/module_categories`, `api-d7/node.json` (Lizenz, Links, Release-Notizen), `updates.drupal.org/release-history/<projekt>/current`; nur wenn eingeschaltet (Standard: aus) die Projektseite für Projektverantwortliche | Listen 1 h, Details 6 h, Kategorien 24 h, Fehler 60 s | `ProjectStore/<Version> (Drupal/<Version>)` |

Project Store stellt die Anfragen für eine Modulseite gleichzeitig, damit sie schnell erscheint. Ohne Hub-Suche fragt es außerdem je Kategorie die Anzahl ab (eine kleine Anfrage je Kategorie, 6 h gespeichert). Mit Hub-Suche kommen Treffer samt Kartendaten vom Hub, was drupal.org entlastet.
