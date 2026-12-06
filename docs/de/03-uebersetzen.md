# 3. Übersetzen

[Zurück zur Übersicht](README.md)

## Für Übersetzer: der Ablauf in fünf Schritten

1. **Konto anlegen** (Sprachen angeben) und auf die Freischaltung warten.
2. **Modul wählen.** Auf der Startseite nach Sprache und Drupal-Version filtern: *Fehlend*, *Review*, *Veraltet*.
3. **Text holen.** Meist liegt schon eine Vorübersetzung vor. Sonst "KI-Übersetzung" (eigener Gemini-Schlüssel), "DeepL" (eigener DeepL-Schlüssel) oder selbst schreiben. **Ein Schlüssel ist zum Prüfen und Schreiben nicht nötig.**
4. **Prüfen und verbessern.** Links steht das Original, rechts der Text zum Bearbeiten.
5. **Speichern** (geht ins Review) oder, als Reviewer, **Freigeben**. Nach der Freigabe öffnet sich das nächste Modul.

**Wer darf was:** Gespeichert wird nur in den Sprachen des eigenen Kontos. Eine freigegebene, aktuelle Übersetzung ändern nur Reviewer und Admins; fehlende und veraltete Texte bearbeiten alle der Sprache.

![Startseite: Modulliste mit Filtern und dem Stand je Drupal-Version.](../images/01-modulliste.png)

*Startseite: Modulliste mit Filtern und dem Stand je Drupal-Version.*

![Der Editor: links das englische Original, rechts die Übersetzung.](../images/02-editor.png)

*Der Editor: links das Original, rechts die Übersetzung; oben Glossar-Begriffe und Hinweise zur Rechtschreibung, unten die Aktionen.*

### Was der Editor abnimmt

| Hilfe | Wirkung |
|---|---|
| Original daneben | nichts muss in einem zweiten Fenster gesucht werden |
| Visuell oder HTML | schreiben ohne HTML-Kenntnisse, Feinheiten im Quelltext |
| Titel gesperrt | Modulnamen bleiben englisch; entsperren geht bewusst |
| Glossar-Markierung | vereinbarte Fachbegriffe sind im Original hervorgehoben |
| Rechtschreibung, Grammatik | LanguageTool auf dem eigenen Server |
| Alt-Texte | Beschreibungen der Bildschirmfotos für Screenreader |
| Strg+S | speichern |
| Strg+Alt+S | speichern und weiter zum nächsten Modul |
| Warnung beim Verlassen | ungespeicherte Änderungen gehen nicht unbemerkt verloren |
| Frühere Versionen | vergleichen und übernehmen ([unten](#frühere-versionen-und-vorschläge)) |

Die Oberfläche gibt es auf Deutsch und Englisch, mit einer Einführungstour.

## Glossar für Fachbegriffe

Drupal hat viele Begriffe, die überall gleich übersetzt werden sollten (*Node*, *Entity*, *View*, *Block*). Das Glossar legt das **je Sprache** fest. Reviewer pflegen es.

| Feld | Bedeutung |
|---|---|
| Quellwort | Begriff, wie er vorkommt |
| Wortformen | weitere Formen (Plural, Genitiv …), mit Komma getrennt |
| Bevorzugte Übersetzung | so soll er heißen (auch "unverändert lassen" ist möglich, indem man das englische Wort einträgt) |
| Erklärung | Begründung für Menschen und Hinweis für die KI |

**Wo das Glossar wirkt:**

1. **Gemini-Vorübersetzung:** Nur die Begriffe, die im jeweiligen Text vorkommen (ganzes Wort, höchstens 40), werden als verbindlicher Block in die Anweisung geschrieben. Das hält die Anweisung kurz und billig.
2. **Anwendungsfälle:** ebenfalls (Quellwort und Übersetzung).
3. **Editor:** Hervorhebung.
4. **Audit:** meldet freigegebene Texte, in denen die bevorzugte Übersetzung fehlt (Wortstamm-Vergleich; Hinweis, kein Urteil).

**DeepL erhält das Glossar nicht** (die Glossar-Schnittstelle von DeepL wird nicht genutzt).

Stand: 10 deutsche Einträge. Das ist wenig; hier liegt viel ungenutzte Qualität.

## Warum KI zur Vorübersetzung

**Die Menge.** Allein die 12.182 Module, die zu Drupal 11 passen, umfassen rund **21 Millionen Zeichen** Beschreibungstext, grob **3,5 Millionen Wörter** je Sprache ([Rechnung](04-sprachen.md#was-eine-sprache-an-arbeit-bedeutet)). Das übersetzt keine Freiwilligengruppe von Grund auf, und die Texte ändern sich laufend.

**Die Aufgabenteilung.** Die Maschine liefert einen Entwurf, **ein Mensch entscheidet**:

- Kein KI-Text wird automatisch veröffentlicht. Jede KI- oder DeepL-Übersetzung landet im Review und wird erst nach Freigabe ausgeliefert.
- Prüfen verlangt weniger Zeit als Neuschreiben und senkt die Einstiegshürde: Wer die Sprache gut beherrscht, kann mitmachen.
- Struktur, Links und Code werden maschinell kontrolliert, damit Menschen sich auf Sprache und Sinn konzentrieren.

**Ehrlich dazu:** KI-Texte enthalten Fehler, die man nur beim Lesen findet. Der deutsche Bestand (21.163 freigegebene Übersetzungen, ein Konto) kann **nicht** bedeuten, dass jeder Text gründlich von Menschen gelesen wurde. Wie gründlich geprüft sein muss, bevor "freigegeben" gelten darf, sollte eine Gemeinschaft je Sprache festlegen. Eine Kennzeichnung "maschinell übersetzt" in den ausgelieferten Daten gibt es für Beschreibungen noch nicht; wir halten sie für sinnvoll.

## Jede Person bringt ihren eigenen Schlüssel mit

Es gibt **keinen gemeinsamen KI-Schlüssel** des Servers:

- Wer mit Gemini oder DeepL übersetzt, hinterlegt im Profil den **eigenen** Schlüssel und trägt die Kosten bzw. das Kontingent selbst.
- Das gilt für Einzelübersetzung, Warteschlange, Anwendungsfälle und die KI-Prüfung im Audit.
- Die Schlüssel liegen verschlüsselt in der Datenbank (AES-256-GCM) und werden nicht an den Browser zurückgesendet ([Sicherheit](08-sicherheit.md#s7-bis-s9-anmeldung-und-schlüssel)).
- Ohne Schlüssel kann man prüfen, schreiben und freigeben.

Eine eigene KI-Anweisung (Prompt) ist je Person möglich.

## KI-Vorübersetzung technisch (`routes/ai.js`)

**Modell:** standardmäßig `gemini-3.1-flash-lite`, per `GEMINI_MODEL` änderbar. Der Schlüssel wird im Kopf `x-goog-api-key` gesendet, nicht in der Adresse.

```mermaid
flowchart TD
  A["Quelltext aus projects.data"] --> B["passende Glossar-Begriffe suchen"]
  B --> C["PHP-Code ohne pre einpacken,<br/>alle Code-Blöcke durch Platzhalter ersetzen"]
  C --> D["Anweisung bauen: Regeln, Glossar,<br/>Hinweis zur Vollständigkeit, Überschriften"]
  D --> E["Gemini"]
  E --> F["Antwort teilen, Markdown und Etiketten bereinigen,<br/>Code-Blöcke einsetzen"]
  F --> G{"vollständig und<br/>Links erhalten?"}
  G -- "nein, höchstens 3 Versuche" --> D
  G -- "ja" --> H["Alt-Texte übersetzen"]
  H --> I["alte Fassung sichern, speichern als 'Im Review'"]
  G -- "auch nach 3 Versuchen unvollständig" --> J["nichts speichern, Fehler melden"]
```

**Die Standard-Anweisung** verlangt: nur die Übersetzung ausgeben; gültiges HTML statt Markdown; nur erlaubte Elemente; keine Feldnamen ausgeben; Adressen, Modul- und Paketnamen unverändert; Kurzbeschreibung und Beschreibung durch `---` getrennt; Glossar in jeder gebeugten Form einhalten. Sie steht als `DEFAULT_PROMPT` im Code. Ein Zusatz zur Vollständigkeit wird **immer** angehängt, auch an eigene Anweisungen.

**Schutz und Prüfungen** (`lib/completeness.js`):

| Prüfung | Schwelle |
|---|---|
| Code-Blöcke | alle Platzhalter müssen zurückkommen |
| Textlänge | ab 600 Zeichen: mindestens 60 % des Originals |
| Listenpunkte, Überschriften, Tabellen, Bilder, Absätze | mindestens 70 % (ab 5, 4, 1, 1 bzw. 8 im Original) |
| Links | fehlende Ziele führen zu einem neuen Versuch (beim dritten wird gespeichert, das Audit meldet sie). **Fremde Ziele**, die das Original nicht nennt, führen ebenso zu einem neuen Versuch und werden notfalls entfernt |

Zuletzt läuft jeder Text durch den [HTML-Filter](08-sicherheit.md#s14-html). Gegen Quelltexte, die die KI inhaltlich umsteuern wollen (Prompt Injection), schützt das nicht vollständig; deshalb bleibt die Prüfung durch Menschen nötig.

### Warteschlange

- bis zu 2.000 Module je Auftrag, nur *Fehlend* oder *Veraltet*
- 2 gleichzeitige Anfragen, 300 ms Pause
- läuft ohne Browser, übersteht Neustarts
- pausiert bei Mengenlimit (429) oder ungültigem Schlüssel, ohne etwas zu verlieren
- Module, die schon in einem offenen Auftrag derselben Sprache stehen, werden nicht doppelt eingereiht
- pausieren, fortsetzen, abbrechen, Fehlgeschlagene wiederholen

### Kosten

Vor Mengenaufträgen schätzt der Hub die Kosten: Er lässt Gemini die Token zählen (bei großen Mengen an 30 Stichproben), rechnet mit den Preisen aus `lib/aiModels.js` und schlägt 25 % auf. Unbekannte Preise werden als "unbekannt" angezeigt, nicht geraten.

### DeepL

Ein Modul je Klick, Titel unverändert, HTML-Modus, Anzeige des Verbrauchs. Kein Glossar, keine Vollständigkeitsprüfung; fremde Adressen werden entfernt, die alte Fassung wandert in den Verlauf.

## Frühere Versionen und Vorschläge

Unter dem Editor liegt der Verlauf je Modul und Sprache (`translation_suggestions`).

| Anlass | Eintrag |
|---|---|
| Speichern ohne Freigabe | die bisherige Fassung (falls noch nicht vorhanden), dann der gespeicherte Text als `manual` |
| Gemini | die bisherige Fassung als `manual` (falls noch nicht vorhanden), dann der neue Text als `ai` |
| DeepL | die bisherige Fassung (falls noch nicht vorhanden), dann der neue Text als `deepl` |
| Freigeben | die bisherige Fassung (falls noch nicht vorhanden); der freigegebene Text selbst wird gesichert, sobald ihn etwas überschreibt |
| Schnittstelle | ein Programm kann einen Eintrag hinzufügen, ohne die Übersetzung zu ändern (die Oberfläche bietet das nicht) |

![Zwei Einträge und der geöffnete Vergleich.](../images/12-vorschlaege.png)

*Rot und durchgestrichen steht nur im Vorschlag, Grün nur im Editor.*

- **Vergleichen** zeigt die Unterschiede zum Text im Editor (Kurzbeschreibung und Beschreibung).
- **Übernehmen** kopiert Kurzbeschreibung und Beschreibung in den Editor, den Titel nur, wenn er entsperrt ist. **Gespeichert wird nichts**, bis man speichert oder freigibt.
- Name und Art nennen den **Auslöser**: Eine gesicherte ältere Fassung erscheint als `manual` unter dem Namen dessen, der sie überschrieben hat.
- **Vor jedem Überschreiben** wird die bisherige Fassung gesichert (seit 25.11.2026).
- Alt-Texte werden nicht gespeichert. Löschen geht nur über die Schnittstelle.

Verlauf heute: 18.791 Einträge `ai`, 3.063 `manual`, 77 `deepl`.

## Qualitätskontrolle: Audit

![Audit-Dashboard.](../images/04-audit.png)

*Audit-Dashboard: Abdeckung der Module im Store, Lücken nach Beliebtheit und Kategorie.*

Regelbasiert, für Module ab Drupal 10. Treffer sind Hinweise für Menschen.

| Prüfung | Was sie erkennt |
|---|---|
| `title` | Titel leer, abweichend geschrieben, übersetzt oder von einem anderen Modul; Letzteres wird anhand von Link-Zielen und Fachwörtern zugeordnet, auf Wunsch mit KI |
| `modules` | Modulnamen aus dem Original fehlen |
| `links` | Link-Ziele fehlen oder wurden verändert; **neue fremde Adressen** |
| `glossary` | bevorzugte Übersetzung fehlt |
| `complete` | Text gekürzt, Code-Blöcke fehlen (auch für Texte im Review) |
| `markup` | Befehle oder Code nicht als Code ausgezeichnet |
| `structure` | HTML-Elemente nicht richtig geschlossen |

Korrekturen werden nach Aufwand sortiert (automatisch, zu entscheiden, von Hand), laufen nur auf Klick und schreiben vorher eine **Sicherung** mit Rückgängig-Funktion. Sie ändern Datenbank und ausgelieferte Datei gemeinsam.

## Anwendungsfälle und Kategorien

**Anwendungsfälle** ("Wofür kann ich das nutzen?") kommen auf Englisch und KI-erzeugt aus [agent-module-documentation](https://github.com/Drupal-AI/agent-module-documentation) und sind dort **nicht gegengelesen**. Der Hub übersetzt sie als ein serverweiter Auftrag, prüft Anzahl und Reihenfolge (nichts Halbes wird gespeichert) und markiert sie als `ai`. Als `human` gespeicherte Übersetzungen überschreibt die KI nie; eine Eingabemaske dafür fehlt noch (nur Schnittstelle).

**Kategorienamen** übersetzen Reviewer auf der Seite "Kategorien".

![Kategorienamen je Sprache.](../images/05-kategorien.png)

*Kategorienamen je Sprache.*
