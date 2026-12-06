# Plan: Änderungen von drupal.org erkennen, ohne es zu belasten

Stand: 2026-12-06. Der erste große Scan ist abgeschlossen. Ab jetzt soll der Hub nur noch das nachziehen, was sich auf
drupal.org tatsächlich ändert: Beschreibungen (also neu zu übersetzende Module und Themes), Projektverantwortliche
und Projektdaten.

## 1. Ausgangslage (was heute schon läuft)

| Was | Wie | Wo |
| --- | --- | --- |
| Projektliste und Beschreibungen (Module) | täglicher Delta-Abgleich mit `filter[changed]` auf der JSON:API, sortiert nach `-changed`, 1 h Überlappung | `server/index.js` (`QUICK_SYNC_*`) |
| Themes | tägliche Liste mit Titeln und Texten, wöchentlich Nutzungszahlen | `server/lib/themes.js`, `runners.js` |
| Veraltete Übersetzung | `projects.src_hash` (MD5 aus Titel, Kurztext, Text) gegen `translations.source_hash` | Migration 010, `routes/projects.js` |
| Neue Releases und Abhängigkeiten | stündlich `packages.drupal.org/8/metadata/changes.json`, danach nur die geänderten `p2`-Dateien | `dependencyScraper.js` (`runChangeFeed`), `runners.js` |
| Projektverantwortliche | Seite je Projekt, neu gelesen wenn `changed` abweicht, nach 90 Tagen, nach Fehlversuch 1 Tag, bei „leer“ 7 Tage | `maintainerScraper.js` (`CANDIDATE_SELECT`) |

Befund vom 2026-12-06 am Live-Hub: Von 62.842 gelesenen Projekten haben 7.593 einen geänderten `changed`-Wert. Das sind
rund 28 Stunden Neu-Lesen, mit Abruf pro Projekt. Der Änderungs-Feed von packages.drupal.org liefert dagegen etwa 54 Änderungen
in 6 Stunden und 554 in 18 Stunden (ca. 300 Pakete). Seine Historie ist kurz: Für 24 Stunden zurück antwortet er schon mit
`resync`.

Der Hauptbefund: Beschreibungen sind schon gut abgedeckt (täglicher Delta-Abgleich, Themes täglich). Die 28 Stunden bei den
Projektverantwortlichen sind ein Ausschlag vom 2026-12-01 (siehe Messung unten), kein Dauerzustand.

### Messung vom 2026-12-06 (nur lesend am Live-Hub)

Von den 7.594 Projekten mit geändertem `changed`-Wert (seit dem Lesen) wurden **6.561 an einem einzigen Tag geändert, am
2026-12-01**. An den übrigen Tagen sind es 3 bis 126, in den letzten fünf Tagen 30 bis 54 pro Tag. Die 28 Stunden sind also
ein einmaliger Ausschlag, kein Dauerzustand. Im Normalbetrieb kommen rund 50 Projekte am Tag dazu, das sind etwa 10 Minuten
Lesezeit.

Offen bleibt, was am 1. Dezember passiert ist (Massenänderung auf drupal.org oder ein Effekt des eigenen Abgleichs). Die Daten
reichen dafür nicht: `projects.data` hält nur den neuesten Stand. Nicht aussagekräftig ist außerdem der Vergleich mit den
Release-Zeiten: `store_dependency_state.released_at` ist bei den jüngsten Einträgen leer (kein Release in den letzten 20 Tagen
eingetragen). Das ist ein eigener Befund und sollte geprüft werden (Feld wird beim Lesen der Paketdatei gesetzt, siehe
`parsePackage`).

Folge für den Plan: Die Regel „neu lesen, wenn `changed` abweicht“ ist im Normalbetrieb billig und bleibt. Gestrichen wird sie
nicht (3.1 geändert).

## 2. Ziel

1. Eine geänderte oder neue Beschreibung ist innerhalb eines Tages im Hub und als „Übersetzung veraltet“ sichtbar, ohne
   dass der Hub dafür ganze Listen abfragt.
2. Projektverantwortliche und Projektdaten werden nur dann neu gelesen, wenn es einen Grund gibt, nicht bei jeder
   Änderung am Projektknoten.
3. Die Last auf www.drupal.org bleibt im Rahmen: Der Feed und die p2-Dateien liegen hinter Fastly und kosten kaum etwas,
   Seitenabrufe bei www.drupal.org zählen und müssen sparsam bleiben.

## 3. Maßnahmen

### 3.1 Projektverantwortliche: Ausschläge abfedern, `changed` behalten

Nach der Messung bleibt `changed` als Auslöser. Geändert wird nur, wie der Lauf mit Ausschlägen wie dem vom 1. Dezember umgeht:

- **Rotation entzerren:** Beim Schreiben von `scraped_at` einen Versatz von zufälligen 0–20 Tagen zur 90-Tage-Frist
  aufschlagen (oder nach `crc32(machine_name)` staffeln). Sonst werden nach dem ersten Durchlauf alle Projekte am selben
  Tag wieder fällig (ab Mitte November 2026 ist das der Fall: ältester Eintrag 2026-11-17, Frist 90 Tage → 2027-02-15).
- **Obergrenze pro Tag:** Ein Lauf liest höchstens etwa 1.500 Projekte am Tag (Einstellung, Standard 1.500). Bei einem
  Ausschlag arbeitet der Hub ihn über mehrere Tage ab, beliebte Projekte zuerst, statt 28 Stunden am Stück die Seite zu belasten.
- **Anzeige:** „Restzeit“ im Fortschrittsfenster getrennt nach „laufender Betrieb“ und „Rückstand durch Ausschlag“.

Der Merker aus dem Feed (3.2) kommt dazu, ersetzt `changed` aber nicht. Das Risiko „Verantwortliche wechseln ohne Änderung des
Projektknotens“ besteht weiter und wird mit der 90-Tage-Rotation aufgefangen.

### 3.2 Der Feed als zentraler Auslöser

`runChangeFeed` ([dependencyScraper.js](../../server/lib/dependencyScraper.js)) kennt schon jedes Paket, das sich geändert hat.
Er bekommt eine zweite Aufgabe: Für jedes geänderte Projekt wird ein Merker gesetzt (`store_scan_state` oder eine kleine neue
Tabelle `store_change_queue (machine_name, source, queued_at)`), und die anderen Läufe lesen daraus:

| Lauf | Was der Merker auslöst |
| --- | --- |
| Projektverantwortliche | das Projekt kommt in der nächsten Runde vorrangig dran |
| Projektdaten und Beschreibung | das Projekt wird gezielt über die JSON:API nachgeladen (siehe 3.3), statt auf den täglichen Abgleich zu warten |
| Releases und Abhängigkeiten | wie heute |
| Themes | wie heute (`otherChanged`) |

Der Feed steuert nur die Reihenfolge und die Dringlichkeit, nie die Menge. Der tägliche Delta-Abgleich bleibt als
Sicherheitsnetz erhalten.

Wichtig für die Robustheit:

- Der Feed hält nur wenige Stunden. Die Abfrage läuft stündlich (heute schon). Fällt der Server länger aus, antwortet der
  Feed mit `resync`. Dann gilt: Der Hub macht keinen Vollabgleich, sondern lässt den täglichen Delta-Abgleich und den Lauf
  „älteste zuerst“ das aufholen. Das ist bereits so umgesetzt (`stopped: 'resync'`).
- Der gemerkte Stand rückt erst weiter, wenn alle Pakete gelesen sind (heute schon so, bleibt).
- Pakete mit `~dev` im Namen und Untermodule werden auf ihr Projekt abgebildet (`projectOf`). Erledigt.

### 3.3 Beschreibungen: gezielt nachladen, wenn der Feed ein Release meldet

Heute kommt eine neue Beschreibung spätestens mit dem täglichen Delta-Abgleich. Das reicht für die meisten Fälle. Als
Verbesserung für Projekte mit neuem Release:

1. Feed meldet `update` für ein Projekt → Merker `description`.
2. Ein kleiner Lauf holt je Merker `jsonapi/node/project_module?filter[machine_name]=<name>` (eine Anfrage pro Projekt, mit
   der bisherigen Pause und ihrem Zeitfenster) und schreibt `projects.data`.
3. `src_hash` (stored generated column) ändert sich automatisch. Ist er verschieden von `translations.source_hash`, steht das
   Projekt als „veraltet“ in der Übersetzungsliste. Eine eigene Prüfung ist nicht nötig.
4. Für Themes dasselbe über `themes.js` (`syncThemes` liest die Liste ohnehin täglich; zusätzlich gezielt für Merker).

Zu klären: Wie viele Beschreibungsänderungen kommen ohne Release? Antwort aus den Daten: Im täglichen Delta-Abgleich
zählen, bei wie vielen Projekten sich `src_hash` ändert und wie viele davon im Feed der letzten 24 Stunden standen. Je
nach Ergebnis reicht der tägliche Abgleich (Standard) oder es braucht den gezielten Lauf.

### 3.4 Was als „neu zu übersetzen“ gilt

Die Regeln sind schon da, aber diese Fälle sollten ausdrücklich geprüft und getestet werden:

- Neues Projekt, nie übersetzt → in der Liste „fehlt“.
- `src_hash` ≠ `source_hash` → „veraltet“. Kleinste Änderung (Leerzeichen, Zeilenumbruch) zählt heute schon. Vorschlag: Beim
  Berechnen des Hashes Leerraum normalisieren (Zeilenenden, mehrfache Leerzeichen), damit reine Formatierung keine
  Neuübersetzung auslöst. Das ändert den Hash aller Projekte einmal: Dafür vorher `translations.source_hash` mit denselben
  Regeln neu berechnen (Migration mit Test).
- Verschiedene Sprachen: „veraltet“ gilt pro Sprache (`translations.langcode`).
- Projekt von drupal.org entfernt oder zurückgezogen → nicht mehr in der Liste anbieten (Feld `revoked` in
  `store_search_meta` gibt es).

### 3.5 Anzeige

Das Fortschrittsfenster (Fix vom 2026-12-06 ist drin) bekommt zwei Zeilen: „Änderungen heute erkannt“ (aus dem Feed) und „Davon
bereits verarbeitet“. Danach sieht man auch bei „100 %“, dass der Hub aktuell ist, und wann der Feed zuletzt geprüft wurde.

## 4. Reihenfolge der Umsetzung

1. Messung: erledigt (siehe oben). Noch offen: Anteil der Beschreibungsänderungen ohne Release (für 3.3), und ob
   `released_at` leer ist, weil das Feld nicht mehr gefüllt wird.
2. Obergrenze pro Tag und versetzte Rotation (3.1): **gebaut am 2026-12-06** (`MAINTAINER_DAILY_CAP`, Standard 1.500; Frist je
   Projekt 90 bis 110 Tage), mit Tests in `tests/maintainerScraper.test.js`. Das macht die 28 Stunden zu mehreren kurzen Tagen.
3. Merker aus dem Feed (3.2), mit Migration für `store_change_queue`, plus Test für `runChangeFeed`.
4. Gezielter Beschreibungslauf (3.3), nur falls die Messung ihn rechtfertigt.
5. Hash-Normalisierung (3.4), mit Migration und Neuberechnung. Zuletzt, weil es alle Projekte betrifft.
6. Anzeige (3.5) und Kapitel „Betrieb“ der Doku (EN/DE) aktualisieren.

Jeder Schritt wird einzeln gebaut, getestet, deployt (`./deploy.sh --db-backup`) und am Live-Hub geprüft.

## 5. Last auf drupal.org (Grenzwerte)

- Feed und `p2`-Dateien (packages.drupal.org, Fastly): 1 Feedabruf pro Stunde plus eine Datei je geändertem Paket, rund
  300 am Tag, Pause mindestens 300 ms. Unkritisch.
- JSON:API und Projektseiten (www.drupal.org): bleiben bei der konfigurierten Pause (`delay_seconds`, Standard
  `MIN_DELAY_SECONDS`), mit Stopp bei 403/429 (gibt es schon). Erwartete Menge nach dem Umbau: etwa 700 Seiten pro Tag für
  die 90-Tage-Rotation plus je geändertem Projekt eine Seite. Heute sind es 7.600 auf einen Schlag.
- Ein Hinweis in den Einstellungen, dass der Benutzer-Agent eine Kontaktadresse nennt (`SYNC_CONTACT`), bleibt Pflicht.

## 6. Offene Entscheidungen

1. Obergrenze pro Tag für Neu-Lesungen (Vorschlag 1.500) und Frist der Rotation (90 Tage, oder kürzer für Projekte mit vielen
   Installationen)?
2. Sollen reine Formatierungsänderungen die Übersetzung als veraltet markieren (heute ja, Vorschlag: nein)?
3. Reicht der tägliche Abgleich für Beschreibungen ohne Release, oder soll der gezielte Lauf (3.3) gebaut werden?
