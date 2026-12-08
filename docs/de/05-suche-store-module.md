# 5. Suche, Store-Daten und Module

[Zurück zur Übersicht](README.md)

## Suche (`lib/storeSearch.js`)

![Suchindex, Probesuche und Synonyme.](../images/09-store-suche.png)

*Store-Daten, Reiter "Suche": Stand des Index, Probesuche, Synonyme.*

### Index

| Tabelle | Inhalt |
|---|---|
| `store_search_text` | je Modul und Sprache: Titel, Kurzname als Wörter, Zusammenfassung, Klartext (bis 4.000 Zeichen) plus Anwendungsfälle und Stichwörter; vier FULLTEXT-Indizes |
| `store_search_meta` | Installationen, kompatible Drupal-Versionen, Sicherheitsabdeckung, gepflegt, in Entwicklung, Anlagedatum |
| `store_search_categories` | Zuordnung zu Kategorien |

Aufgenommen werden veröffentlichte Module mit mindestens einem Release. Übersetzte Texte kommen für Sprachen mit mindestens 100 Übersetzungen hinzu. Module mit entzogener Sicherheitsabdeckung erscheinen nie.

### Ablauf einer Suche

1. Bis zu 6 Wörter aus Buchstaben und Ziffern.
2. Grober Wortstamm, damit "Formulare" auch "Formular" findet (kein echter Stemmer).
3. Synonyme der Sprache dazunehmen (höchstens 12 Wörter).
4. Zuerst müssen **alle** Wörter vorkommen; gibt es nichts, genügt eines.
5. Wörter ab 5 Zeichen werden auch mitten im Titel und in der Zusammenfassung gefunden ("formular" in "Kontaktformular").

### Rangfolge

| Merkmal | Gewicht |
|---|---|
| Treffer in Titel und Kurzname | × 6 |
| Treffer in Zusammenfassung | × 2 |
| Treffer im Text | × 1 |
| Synonym in Titel / Zusammenfassung | × 4 / × 1,5 |
| Modul heißt genau wie ein Synonym | + 45 |
| Kurzname genau / beginnt so | + 60 / + 12 |
| Titel genau / beginnt so | + 40 / + 8 |
| Treffer in der gewählten Sprache | + 1,5 |
| Beliebtheit | + 4 × log10(Installationen + 1) |

Die Gewichte sind von Hand gewählt. `scripts/search-eval.js` hilft, Änderungen zu bewerten.

**Filter:** Drupal-Version, Kategorie, von der Sicherheitsabdeckung erfasst, gepflegt, in aktiver Entwicklung. "Gepflegt" und "aktiv" verwenden die Statuslisten von drupal.org für den Project Browser. Ohne Suchwort liefert dieselbe Adresse Listen nach Beliebtheit, Datum oder Titel.

## Suchvorschläge beim Tippen (Project Store)

Ab dem zweiten Zeichen, 200 ms nach der letzten Eingabe:

| Gruppe | Inhalt |
|---|---|
| Module | bis zu 5, beliebteste zuerst, mit den gewählten Filtern |
| Anwendungsfälle | bis zu 3 aus genau diesen Modulen, je Modul der passendste; gekennzeichnet "Automatisch erzeugt" |
| Kategorien | bis zu 2, deren Name den Suchtext enthält |
| Alle Ergebnisse anzeigen | startet die vollständige Suche |

Module erscheinen zuerst, Anwendungsfälle folgen. Veraltete Antworten werden verworfen. Pfeiltasten, Eingabe und Esc funktionieren; die Liste ist als Combobox für Screenreader ausgezeichnet.

![Suchvorschläge zum Wort "weiterleitung".](../images/13-store-suchvorschlaege.png)

*Suchvorschläge zu "weiterleitung": Module und passende Anwendungsfälle.*

## Store-Daten

![Store-Daten, Reiter "Lücken".](../images/07-store-luecken.png)

*Reiter "Lücken" mit laufendem Abruf der Projektverantwortlichen.*

| Reiter | Funktion |
|---|---|
| Lücken | fehlende Angaben bei beliebten Modulen |
| Projekte | Projektverantwortliche, Unterstützer, Links, Bilder, Lizenz, Kurztext je Sprache, ausblenden |
| Personen, Organisationen | Profile pflegen, schützen |
| Empfehlungen | Kacheln der Startseite |
| Kategorien | Beschreibungstexte |
| Bewertungen | ansehen, Missbrauch ausblenden |
| Suche | Stand, Synonyme, Neuaufbau |
| Anwendungsfälle | übersetzen, Kosten schätzen |
| Läufe | automatische Abrufe steuern, Tagesbericht |

**Vorrang:** Von Hand gesetzte Werte schlagen drupal.org; automatisch gesammelte füllen nur Lücken.

**Projektverantwortliche und Unterstützer:** Beide liest der Hub selbst von drupal.org.

| | Wann der Hub eine Änderung bemerkt |
|---|---|
| Projektverantwortliche | neue und auf drupal.org geänderte Projekte meist innerhalb eines Tages, unveränderte nach etwa 90 bis 110 Tagen |
| Unterstützer (am Projekt eingetragen) | mit dem wöchentlichen Durchlauf über alle Projekte, also meist innerhalb gut einer Woche |

Wird eine dieser Listen unter *Projekte* geändert und gespeichert, gilt sie für dieses Projekt als „von Hand“: Der Hub gleicht sie nicht mehr ab, auch wenn auf drupal.org jemand dazukommt. Zurück zum Abgleich geht es, indem die Liste leer gespeichert wird; Unterstützer erscheinen dann mit dem nächsten Durchlauf wieder, Projektverantwortliche erst, wenn das Projekt wieder an der Reihe ist. Organisationen aus dem persönlichen Profil einer Person liest der Hub nicht.

### Empfehlungen

![Automatische Empfehlungen.](../images/08-store-empfehlungen.png)

Von Hand gesetzte stehen vorn. Den Rest füllt eine **tägliche Zufallsauswahl**: nur Module für Drupal 11 oder 12, mit Zusammenfassung, nicht entzogener Abdeckung, nicht versteckt, mit Mindestzahl an Installationen (einstellbar, Standard 300), höchstens zwei je Kategorie. Der Zufall hängt am Datum: gleiche Auswahl den ganzen Tag, auch nach Neustart. Es ist keine Bewertung der Qualität.

### Trends

Aus den Messungen der Installationszahlen: Zuwachs in Prozent gegenüber einer mindestens *n* Tage alten Messung. Mindestens 50 Installationen und 5 neue; kleine Ausgangswerte werden auf 20 angehoben, damit 3 → 30 nicht alles anführt; Neulinge mit über 1.000 Installationen zählen nicht (vermutlich Messlücke).

### Bewertungen

- 1 bis 5 Sterne, **eine Stimme je Website und Modul**.
- Gesendet wird eine zufällige Kennung der Website, gespeichert nur deren SHA-256. Keine Adresse, kein Name.
- Durchschnitt erst ab **5** Stimmen.
- Begrenzung je Stunde: 60 Stimmen je Kennung, 120 je Adresse, 5.000 insgesamt.
- Missbrauch lässt sich erschweren, nicht verhindern: Kennungen kann man erfinden ([S15](08-sicherheit.md#s15)).

### Themes

Themes haben eigene Tabellen, die Suche und die Listen des Stores für Module antworten also wie bisher. In der Redaktion stehen sie wie Module in `projects` und lassen sich so übersetzen. Der Umschalter **Alle / Module / Themes** der Projektliste (Parameter `type=module|theme` bei `/api/projects`, `/api/projects/names`, `/api/projects/filter-counts`, `/api/projects/:machine_name` und `/api/ai/queue`) wählt aus; ohne ihn zählt alles. Die Drupal-Versionen der Themes werden aus den Paketdaten in `projects` nachgetragen, damit der Versionsfilter auch für sie gilt. Nur Themes werden nach der Zahl der Websites sortiert, die KI-Warteschlange übersetzt also die meistgenutzten zuerst. `lib/themes.js` führt sie aus drei Quellen zusammen:

- **Projektliste** von drupal.org (die JSON:API-Liste, die der Project Browser nutzt, auf Themes gefiltert), einmal am Tag, rund 70 Abrufe: Titel, Beschreibung, Logo, Bilder, Sicherheitsabdeckung und Status. Der Lauf wartet, solange der Abgleich der Module läuft, und aktualisiert auch `projects`, damit sich die Beschreibungen übersetzen lassen. Themes, die ein vollständiger Lauf nicht mehr sieht, verlassen den Store, außer es wäre mehr als ein Zehntel. `THEME_SYNC=off` schaltet ihn aus.
- **Zahl der Websites**: `project_usage` in den api-d7-Listen der Themes (rund 70 Abrufe, Pause mindestens 10 s, also etwa 12 Minuten). Der Theme-Lauf liest sie wöchentlich selbst, damit sie nicht hinter den Listen der Module warten. Er teilt sich den Stand mit dem Organisations-Lauf: Was einer gelesen hat, holt der andere nicht noch einmal, und ein abgebrochener Durchlauf wird fortgesetzt.
- **Releases** von packages.drupal.org: neueste Version, ihr Datum und die Drupal-Versionen, die mindestens ein Release unterstützt. Gelesen im selben Lauf wie die Abhängigkeiten der Module (also nie zwei Ströme), jedes Theme nach 14 Tagen erneut oder wenn der Änderungsdienst es nennt.

`GET /api/store/themes` listet Themes (`sort=popular|new|az|updated`) oder durchsucht sie (`q`, auch in den Übersetzungen von `lang`), mit `core`, `covered`, `maintained`, `active`, `org` (nur die Themes einer Unterstützer-Organisation), `limit`, `offset` und `cards=1` (Kartendaten mit bis zu vier Bildern; Themes führen sie in der Beschreibung, von dort werden sie übernommen, nur von drupal.org). Mit `core` fehlen Themes, deren Releases noch nicht gelesen sind. Themes mit entzogener Sicherheitsabdeckung erscheinen nie.

### Erweiterungen eines Moduls

`lib/dependencyScraper.js` liest je Modul die Composer-Angaben von packages.drupal.org (neuestes stabiles Release) und merkt sich, welche Projekte es benötigt; Untermodule werden ihrem Projekt zugeordnet. Gelesen wird nacheinander mit 300 ms Pause (`RELEASE_DELAY_MS`, mindestens 100), jedes Modul alle 14 Tage neu; bei 429 oder 403 endet der Lauf. Namen, die kein Composer-Paket sein können (Sandbox-Projekte heißen nach ihrer Knotennummer; dazu einige mit Leerzeichen, Großbuchstaben oder Unterstrich am Anfang), gibt es bei packages.drupal.org nicht: der Lauf überspringt sie, und die Fortschrittsanzeige zählt sie nicht mit. Der Lauf startet fünf Minuten nach dem Serverstart; `DEPENDENCY_SCAN=off` schaltet ihn aus. `GET /api/store/extensions` listet die Module, die ein Modul benötigen, meistgenutzte zuerst.

### Module einer Organisation

`lib/storeOrgs.js` nutzt die Zuordnungen der unterstützenden Organisationen (von drupal.org gelesen, dazu die der Redaktion). Es zählen nur Module im Suchindex, ohne entzogene Sicherheitsabdeckung und – mit `core` – nur passende. `GET /api/store/orgs` schlägt Organisationen vor (mindestens zwei Zeichen, höchstens 20), `GET /api/store/orgs/:id` liefert eine davon, `GET /api/store/search?org=…` listet ihre Module mit den gewohnten Filtern und Sortierungen. Die Projektverantwortlichen nennen die Organisationen selbst, eine Liste kann deshalb unvollständig sein.

### Neuestes Release und Stichwörter

Der Abhängigkeiten-Lauf merkt sich, wann das neueste Release jedes Moduls kam (`extra.drupal.datestamp`). Stündlich fragt der Hub den Änderungsdienst von packages.drupal.org, welche Pakete sich geändert haben, und liest diese neu; nach längerer Pause antwortet der Dienst mit „resync“, dann holt der reguläre Lauf alles nach. `GET /api/store/search?sort=updated` sortiert nach diesem Datum.

Die Stichwörter der Anwendungsfälle stehen einzeln in `store_module_keywords` (der Import füllt sie). `lib/storeTopics.js` schlägt Stichwörter vor, die mindestens drei passende Module teilen, `?topic=…` beschränkt Suche und Listen darauf. Die Stichwörter sind englisch und automatisch erzeugt.

Dieselbe Liste enthält auch die Module, deren Projektverantwortliche sie im Feld „Ecosystem“ auf drupal.org mit dem Modul verknüpfen. Das Feld liest der Organisations-Lauf (`lib/orgScraper.js`) aus den api-d7-Projektlisten mit, die er ohnehin lädt; der Stand ist also der des letzten Durchlaufs (wöchentlich). Jeder Treffer sagt `requires` und `ecosystem`; `counts` nennt die Zahl je Art, `?kind=requires` oder `?kind=ecosystem` listet nur eine.

### Anwendungsfälle

![Anwendungsfälle übersetzen.](../images/10-store-anwendungsfaelle.png)

![Anwendungsfälle auf einer Modulseite in Project Store (englische Oberfläche).](../images/en/14-store-use-cases.png)

Herkunft und Zustimmung des Autors: [Kapitel 1](01-architektur.md#die-anwendungsfälle-herkunft-und-erlaubnis).

Der Import holt sparsam nur `usage.md` und `data.json` aus dem Repository, nimmt je Modul die neueste Versionslinie, höchstens 40 Anwendungsfälle und 30 Stichwörter, und merkt sich den Commit. Die Schnittstelle liefert Quelle, Autor, Lizenz und `ai_generated: true` mit.

### Vorschläge für Unterstützer

drupal.org liefert in den Listen keine Namen von Sponsoren, viele Beschreibungen nennen sie. Öffnet ein Redakteur ein Projekt, sucht der Hub Listen hinter "sponsored by", "supporters" u. ä. und bietet bis zu 15 Namen an (frühere markiert). Nichts wird abgerufen. Ein Klick verwendet die vorhandene Organisation oder **legt sie sofort an**; zugeordnet ist sie erst nach dem Speichern.

### Läufe und Bericht

Vier Läufe holen Daten von außen: **Themes** (Themeliste und Zahl der Websites), **Organisationen** (mit Ecosystem-Verknüpfungen), **Projektverantwortliche** (davor die Profile) und **Release-Daten** (Releases und Abhängigkeiten, dazu der stündliche Änderungsdienst). Im Reiter „Läufe“ legt ein Admin fest:

- **die Reihenfolge**: Der oberste Lauf mit Arbeit kommt dran. Bekommt ein höherer wieder Arbeit, hört der niedrigere nach dem aktuellen Abruf auf („Platz gemacht“) und macht später weiter. Der Theme-Lauf ist kurz und wird zu Ende gelesen.
- **gleichzeitig oder nacheinander**: zwei Läufe, aber nie zwei gegen denselben Server, oder alles nacheinander. Die drei Läufe bei drupal.org laufen also nie nebeneinander. Bei „nacheinander“ wartet auch der stündliche Änderungsdienst, bis er an der Reihe ist.
- **je Lauf** an oder aus und Zeitfenster, bei Organisationen und Projektverantwortlichen auch die Pause zwischen zwei Abrufen.

Ein von Hand gestarteter Lauf weicht nicht und gilt auch, wenn er ausgeschaltet ist; gegen denselben Server läuft dann nichts anderes. Nach „Stoppen“ ruht ein Lauf 30 Minuten, nach Fehlern eine Stunde, nach einer Sperre 6 Stunden. Die Steuerung steht in `lib/runControl.js`, die Arbeit der Läufe in `lib/runners.js`. Der tägliche Abgleich der Module, die Messung der Installationen und der Neuaufbau des Suchindex haben eigene Zeitpläne.


![Reiter "Läufe".](../images/11-store-laeufe.png)

*Reiter "Läufe": Zeitfenster, Tagesbericht, Verbrauch.*

## Auswertungen und Installationen

![Analytics.](../images/06-analytics.png)

*Analytics: Stand je Drupal-Version und je Woche.*

Die Seite "Installationen" (nur Admin) zählt Anfragen von PB Localizer, gruppiert nach der Adresse, die das Modul mitschickt. Die Angabe ist selbst gemeldet und fälschbar. IP-Adressen speichert der Anwendungsserver dafür nicht. Nach 90 Tagen wird gelöscht.

## PB Localizer (Modul)

Eine Quelle für den Project Browser (`ProxyDrupalDotOrgJsonApi`, auf Basis der drupal.org-Quelle des Project Browsers).

1. Fragt drupal.org wie gewohnt.
2. Holt je Modul `GET /api/<sprache>/<modul>.json` beim Hub.
3. Übernimmt Titel, Zusammenfassung und Beschreibung **nur, wenn freigegeben**; Beschreibungen laufen durch Drupals `Xss::filterAdmin`.
4. Kennzeichnet übersetzte Titel mit `[HUB:<sprache>]`.

| Verhalten | Wert |
|---|---|
| Erreichbarkeit | Kurzprüfung (2 s); bei Ausfall 60 s keine Anfragen |
| Rückfall | lokale Dateien (`public://pb_localizer/…` oder mitgeliefert) |
| Eigener Hub | Adresse einstellbar; nur HTTPS und öffentliche Adressen |
| **Adresse der Website** | wird als `X-PB-Site-Url` mitgeschickt, **standardmäßig eingeschaltet**, abschaltbar |

**Verbesserungsbedarf:** Die Übersetzungen werden Modul für Modul nacheinander geholt und vom Modul selbst nicht zwischengespeichert. Ein Sammelabruf wäre deutlich schneller. Das Senden der Adresse sollte nach unserer Ansicht erst nach Zustimmung erfolgen.

## Project Store (Modul)

Eigene Seite unter "Erweitern" (`/admin/modules/store`), Berechtigung `administer modules`, Drupal 11.1+ und 12, PHP 8.3, Status *experimentell*.

![Startseite von Project Store (englische Oberfläche).](../images/en/00-store-start.png)

*Startseite von Project Store, hier in der englischen Oberfläche.*

| Einstellung | Standard | Wirkung |
|---|---|---|
| `use_hub_translations` | an | Übersetzungen und Zusatzdaten vom Hub |
| `use_hub_search` | an | Suche und Listen vom Hub, Rückfall drupal.org |
| `ratings_enabled` | an | Bewertungen |
| `hub_url` | Hub der Community | eigener Hub möglich (HTTPS; HTTP nur lokal) |
| `replace_project_browser` | an | blendet auf der Seite "Erweitern" den Reiter des Project Browsers für drupal.org-Module aus; der Reiter des Stores tritt an seine Stelle |
| `scrape_maintainers` | aus | Projektverantwortliche von der Projektseite lesen |
| `allow_ui_install` | aus | Installieren aus der Oberfläche über Package Manager |

Zwischenspeicher für Hub-Daten: Suche 5 min, Empfehlungen 1 min, Trends 30 min, Anwendungsfälle 1 h, Sprachen 24 h, "gibt es nicht" 1 h, Fehler 60 s. Beschreibungen laufen durch einen eigenen HTML-Filter. Schreibende Aktionen sind nur per POST mit CSRF-Schutz möglich.

**Was der Hub dabei erfährt:** angefragte Modulnamen, Sprache, Suchwörter, Drupal-Version; bei Bewertungen die Zufallskennung. **Ohne Hub** zeigt das Modul die englischen Daten von drupal.org; Hub-Funktionen entfallen.

**Zum Verhältnis zum Project Browser:** `replace_project_browser` ist standardmäßig an. Der Project Browser bleibt installiert, seine Reiter für Rezepte und Core-Module bleiben sichtbar, aber sein Reiter für drupal.org-Module verschwindet. Das ist für zwei Projekte, die nebeneinander bestehen sollen, keine gute Voreinstellung, und wir stellen sie zur Diskussion ([Kapitel 9](09-zusammenarbeit.md)).
