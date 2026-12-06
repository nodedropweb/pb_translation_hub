# 1. Architektur und Abläufe

[Zurück zur Übersicht](README.md)

## Wie es dazu kam

1. **Anlass: deutsche Projektbeschreibungen.** Die Modulbeschreibungen auf drupal.org sind englisch. Gewünscht waren deutsche Texte direkt im Project Browser. Der Hub ist für den **Drupal e. V.** entstanden, damit der Einstieg in Drupal zugänglicher wird. Leitgedanke: *"Can't read, won't buy."*
2. **PB Localizer** (`pb_localizer`) kam als erstes Modul: eine Quelle für den Project Browser, die die Daten von drupal.org mit Übersetzungen überlagert. Dafür brauchte es eine zentrale Stelle, an der Übersetzungen entstehen und geprüft werden. Seit Version 2.0 übersetzt das Modul nicht mehr selbst auf der Website, sondern holt fertige Texte.
3. **Project Store** (`project_store`) folgte, nachdem **Tim Sharp** eine Oberfläche im Stil von flathub.org vorgeschlagen hatte. Der Hub wurde um die Daten erweitert, die dafür nötig sind. Das Modul läuft auch ohne Project Browser.

## Tim Sharps Ausgangsfrage

Am 2. Oktober 2026 um 19:59 Uhr stellte Tim Sharp im Drupal-Slack, in einem Thread im Kanal `#drupalorg`, eine Idee für eine **Community Initiative** zur Diskussion; der Beitrag ist auch im Kanal `#project-browser` zu finden. Der Ausgangspunkt: Passende Module sind schwer zu finden.

- Die Bibliothek der Module auf drupal.org ist groß, die Suche verzeiht wenig.
- Gerade Neulinge finden deshalb womöglich nicht, was sie suchen.
- Das Ökosystem der Module ist stark, aber man muss viel graben, um zu erkennen, ob ein Modul noch gepflegt wird und passt.
- Filter gibt es; sie lösen das Problem aus Tims Sicht noch nicht vollständig.

Woran Project Store dabei arbeitet. Ob und wie gut das gelingt, sollten andere beurteilen:

| Punkt aus Tims Beitrag | Ansatz heute |
|---|---|
| Suche verzeiht wenig | eigener Index mit Wortstämmen, Synonymen, Suche in der eigenen Sprache und Vorschlägen beim Tippen |
| Neulinge finden nichts | Beschreibungen übersetzt, Anwendungsfälle ("Wofür kann ich das nutzen?"), Kategorien, Empfehlungen |
| Wird das Modul gepflegt? | Filter und Angaben zu Pflege, Entwicklung und Sicherheitsabdeckung, Projektverantwortliche, letzte Releases |

## Die Anwendungsfälle: Herkunft und Erlaubnis

Die Anwendungsfälle ("Wofür kann ich das nutzen?") und Stichwörter stammen aus [agent-module-documentation](https://github.com/Drupal-AI/agent-module-documentation) von **Marcus Johansson** (MIT-Lizenz). Sie sind dort **von einer KI erzeugt und nicht gegengelesen**; so kennzeichnen wir sie auch.

Am 22.11.2026 haben wir Marcus Johansson gefragt, ob wir seine Daten verwenden dürfen. Am 23.11.2026 hat er Ja gesagt und die neue Adresse des Projekts genannt; der Import des Hubs und die Angaben im Modul verweisen darauf. Wie die Daten verarbeitet und übersetzt werden, steht in [Übersetzen](03-uebersetzen.md#anwendungsfälle-und-kategorien).

## Warum ein Server

| Aufgabe | Warum zentral |
|---|---|
| Übersetzen und prüfen | Eine Übersetzung entsteht einmal, wird einmal geprüft und steht allen Websites bereit. |
| Gemeinsame Redaktion | Konten, Rollen, Warteschlange, Glossar. |
| Suche in mehreren Sprachen | Ein Index über Originale, Übersetzungen, Anwendungsfälle und Synonyme. |
| Bewertungen, Trends | Entstehen erst aus vielen Websites bzw. aus Werten über die Zeit. |
| Projektverantwortliche, Organisationen | Werden **einmal** langsam gelesen statt von jeder Website. |
| Redaktionelle Pflege | Empfehlungen, Texte, Korrekturen an einer Stelle. |

## Bausteine

```mermaid
flowchart LR
  subgraph Sites["Drupal-Websites"]
    L["PB Localizer<br/>Quelle im Project Browser"]
    S["Project Store"]
  end
  subgraph Host["Ein Server"]
    RP["Webserver mit TLS"]
    subgraph Docker["Docker Compose"]
      C["client: nginx<br/>SvelteKit-App, Proxy"]
      A["server: Node.js / Express"]
      D[("db: MariaDB 11.8")]
      T["languagetool"]
    end
    F["Dateien: server/data"]
  end
  O["drupal.org<br/>JSON:API, api-d7, Seiten"]
  X["Gemini, DeepL, GitHub,<br/>Unsplash, Push-Dienste"]
  L --> RP
  S --> RP
  L -- "Grunddaten" --> O
  S -- "Grunddaten" --> O
  RP --> C --> A
  A --> D
  A --> F
  A --> T
  A --> O
  A --> X
```

| Baustein | Technik | Aufgabe |
|---|---|---|
| `client` | nginx, SvelteKit (statische App, installierbar) | Redaktionsoberfläche; leitet `/api/`, `/uploads/` und die Übersetzungsdateien an den Server weiter |
| `server` | Node.js 22, Express, ein Prozess unter PM2 | Regeln, Schnittstellen, alle Zeitpläne |
| `db` | MariaDB 11.8 | Katalog, Übersetzungen, Konten, Zusatzdaten, Suchindex (FULLTEXT) |
| `languagetool` | LanguageTool, nur intern erreichbar | Rechtschreibung und Grammatik; Texte verlassen den Server nicht |
| `server/data` | Dateien | ausgelieferte Übersetzungen (JSON), Kategorienamen, Rohdaten, Audit-Sicherungen |

Der Server läuft **bewusst als einzelner Prozess**: Zustände wie "Abgleich läuft" liegen im Arbeitsspeicher. Mehrere Instanzen würden Läufe doppelt starten.

## Rollen

| Wer | Darf laut Oberfläche |
|---|---|
| Website mit Modul (ohne Anmeldung) | freigegebene Übersetzungen, Kategorienamen, Suche, Store-Daten lesen; bewerten |
| Übersetzer | übersetzen und speichern (geht ins Review), KI/DeepL mit eigenem Schlüssel, Glossar lesen, Rechtschreibung |
| Reviewer | zusätzlich freigeben, Glossar und Kategorien pflegen, Audit, Store-Bereich |
| Admin | zusätzlich Benutzer, Einstellungen, Läufe, Zeitpläne, Installationen |

Der Server setzt diese Trennung durch ([Rechte](08-sicherheit.md#s6-rechte)); speichern und übersetzen kann man nur in den Sprachen des eigenen Kontos (Admins: alle). Neue Konten sind gesperrt, bis ein Admin sie freischaltet; freigeschaltet wird zunächst als Übersetzer, auch wenn "Reviewer" gewünscht war. Die Registrierung lässt sich abschalten.

## Abläufe: wann der Hub was warum tut

### Beim Start (`index.js`)

1. Ohne `JWT_SECRET` startet der Server nicht.
2. **Migrationen** (`db_migrate.js`, `migrations/001` bis `032`). Schlägt eine fehl, beendet sich der Server, damit er nie mit falschem Schema läuft.
3. Liegt **keine einzige Übersetzungsdatei** vor (neuer Datenträger), werden alle aus der Datenbank neu erzeugt. Alte Dateien ohne das Feld `is_reviewed` werden ergänzt.
4. Die Zeitpläne starten (Tabelle unten).
5. Lag der letzte Abgleich länger als zwei Intervalle zurück, folgt nach 60 Sekunden ein Delta-Abgleich.
6. Offene KI-Aufträge werden nach 20 Sekunden fortgesetzt; halb bearbeitete Einträge gelten wieder als offen.

### Zeitpläne

| Takt | Aufgabe | Warum | Code |
|---|---|---|---|
| jede Minute geprüft, standardmäßig 04:00 Uhr (Europe/Berlin) | **Delta-Abgleich**, wahlweise an einem Wochentag Voll-Abgleich. Höchstens einmal je Tag; verpasste Termine bis 3 Stunden danach | neue und geänderte Module, veraltete Übersetzungen erkennen | `routes/syncSchedule.js` |
| alle 10 Minuten | Suchindex um Änderungen ergänzen | neue Übersetzungen schnell findbar | `lib/storeSearch.js` |
| täglich (24 h nach Start, dann fortlaufend) | Suchindex neu bauen; auch 60 s nach dem Start, falls leer | Entferntes verschwindet, Status-Listen werden aktuell | `lib/storeSearch.js` |
| 3 min nach Start, dann alle 6 h geprüft | **Installationszahlen** messen, wenn die letzte Messung mindestens 7 Tage alt ist; 120 Tage aufbewahrt | Trends; drupal.org veröffentlicht Wochenwerte | `lib/installSnapshots.js` |
| 2 min nach Start, dann jede Minute und nach jedem Ende | **Läufe** (Themes, Organisationen, Projektverantwortliche, Release-Daten) in der eingestellten Reihenfolge und in den erlaubten Zeitfenstern | Angaben, die in den Listen-Schnittstellen fehlen | `lib/runControl.js`, `lib/runners.js` |
| laufend, solange ein Auftrag offen ist | KI-Warteschlange (2 Module gleichzeitig, 300 ms Pause) | Massenübersetzung ohne offenen Browser | `routes/aiQueue.js` |
| um Mitternacht (aus dem Datum berechnet) | automatische Empfehlungen wechseln | abwechslungsreiche Startseite | `lib/autoPicks.js` |
| jede Minute | Ressourcen messen (alle 5 min, 14 Tage), Tagesbericht als Push senden | Betrieb überwachen | `lib/reportScheduler.js` |
| alle 30 s / 6 h | Nutzungszahlen speichern / älter als 90 Tage löschen | Seite "Installationen" | `routes/siteUsage.js` |

**Nur auf Anforderung** laufen: Voll-Abgleich per Klick, einzelnes Modul, Einlesen der Anwendungsfälle (`scripts/import-agent-docs.js`, ohne `--yes` nur Testlauf), Übersetzen der Anwendungsfälle, Nutzungsverlauf (`scripts/run-usage-history.js`), Audit, gezielter Import von Organisationen.

### Was gleichzeitig laufen darf

- Es läuft höchstens **ein** Abgleich, **ein** Messlauf, **ein** Suchindex-Neubau, **ein** Anwendungsfall-Auftrag.
- Themes, Organisationen und Projektverantwortliche teilen sich **einen** Strom von Anfragen (nie zwei zugleich); die Release-Daten (packages.drupal.org) laufen wahlweise daneben.
- Abgleich, Messlauf und der Lauf für Projektverantwortliche **können sich überschneiden** ([Bedeutung für drupal.org](02-drupal-org.md#abweichungen-und-was-wir-ändern-sollten)).
- KI-Aufträge mehrerer Personen werden **nacheinander** abgearbeitet (ältester zuerst).

### Zustand nach Neustart

| Aufgabe | Gespeicherter Stand |
|---|---|
| Voll-Abgleich | letzter Maschinenname (`data/status.json` bzw. Rohdateien) |
| Delta-Abgleich | Zeitpunkt des letzten erfolgreichen Laufs, mit 1 Stunde Überlappung |
| Organisationen | Seite je Projekttyp (`store_org_state`) |
| Projektverantwortliche | Vermerk je Projekt (`store_scrape_log`) |
| KI-Aufträge | Status je Modul (`ai_queue_items`) |
| Anwendungsfälle | Fertiges wird beim nächsten Start übersprungen |

### Lebensweg einer Übersetzung

```mermaid
stateDiagram-v2
  [*] --> Fehlend: Abgleich findet Modul
  Fehlend --> ImReview: KI, DeepL oder Hand (speichern)
  ImReview --> Freigegeben: Reviewer gibt frei
  Freigegeben --> ImReview: speichern, zurückziehen oder neu übersetzen
  Freigegeben --> Veraltet: englischer Text ändert sich
  ImReview --> Veraltet: englischer Text ändert sich
  Veraltet --> ImReview: aktualisieren
```

**Wie "veraltet" erkannt wird:** Beim Speichern merkt sich der Hub die MD5-Prüfsumme aus englischem Titel, Kurzbeschreibung und Beschreibung (`translations.source_hash`). Die Datenbank berechnet dieselbe Prüfsumme für jedes Projekt als gespeicherte Spalte (`projects.src_hash`). Weichen beide ab, ist die Übersetzung veraltet. Es zählt also nur eine Textänderung, nicht jedes neue Release.

**Auslieferung:** Beim Speichern schreibt der Server zuerst in die Datenbank, antwortet und schreibt dann die Datei `data/translations/<sprache>/<modul>.json`. Die öffentliche Adresse liefert diese Datei nur, wenn sie als freigegeben markiert ist. Kategorienamen existieren **nur** als Datei (`_categories.json`).

**Veraltete Übersetzungen werden weiter ausgeliefert**, solange sie freigegeben sind: Ein etwas älterer Text in der eigenen Sprache ist meist nützlicher als gar keiner. Darüber lässt sich streiten.

## Karte des Codes

```text
server/
  index.js              Start, Abgleich mit drupal.org, Migrationen, Router
  routes/
    auth, admin         Konten, Rollen, Einstellungen
    sync, syncSchedule  Abgleich steuern, Zeitplan
    projects            Modulliste, Modulansicht
    translations        Speichern, Verlauf, öffentliche JSON-Auslieferung
    ai, aiQueue         Gemini, DeepL, Warteschlange
    glossary, languagetool, categories, audit, dashboard
    store, storeData, storeRatings   Daten für Project Store
    siteUsage           Nutzung durch Websites
  lib/
    drupalApi           höflicher Zugriff auf die JSON:API
    maintainerScraper, maintainerParser, orgScraper, installSnapshots, usageHistory
    runControl, runners, scrapeSettings
    themes, dependencyScraper
    storeSearch, trending, autoPicks, storeRatings
    completeness, codeMarkup, htmlStructure, audit, auditCase
    agentDocs, agentDocsTranslate, agentDocsJob
    security, session, limits, sanitizeContent, history   Schutzfunktionen
    aiModels, secretCrypto, push, dailyReport, resourceSampler
  migrations/           Datenbankschema
  scripts/              Einzelaufgaben für die Kommandozeile
  tests/                node --test
web_client/src/routes/  eine Mappe je Seite der Oberfläche
```

Kommentare, Protokolle und Fehlermeldungen im Server sind überwiegend **deutsch**. Für Mitarbeit von außen müsste das schrittweise auf Englisch umgestellt werden.
