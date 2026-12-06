# 4. Sprachen

[Zurück zur Übersicht](README.md)

## Kurz

- **Gepflegt ist heute eine Sprache: Deutsch** (21.163 freigegebene Übersetzungen).
- **Anbieten** lässt der Hub **87 Sprachcodes** (`server/languages.json`). Speichern und ausliefern kann er jede davon.
- **Wie gut** eine Sprache funktioniert, hängt von den einzelnen Bausteinen ab (Tabelle unten) und vor allem von Menschen, die prüfen.

## Stand je Sprache

| Sprache | Übersetzungen | davon freigegeben |
|---|---|---|
| Deutsch | 21.163 | 21.163 |
| Niederländisch | 32 | 0 |
| Französisch | 9 | 7 |
| Katalanisch, Spanisch, Türkisch, Ukrainisch | je 1 | 0 |

## Was je Baustein unterstützt wird

| Baustein | Sprachen | Bemerkung |
|---|---|---|
| Speichern, Review, Auslieferung | alle 87 | sprachunabhängig |
| Gemini-Vorübersetzung | was das Modell beherrscht | Nur **25** Codes werden in der Anweisung mit englischem Sprachnamen genannt; die übrigen 62 als Code ("to ar"). Leicht zu beheben: den Namen automatisch bestimmen, wie es der Anwendungsfall-Auftrag schon tut. |
| DeepL | was DeepL anbietet | 25 Codes fest zugeordnet, andere werden großgeschrieben weitergereicht |
| Rechtschreibung (LanguageTool) | **30** der 87 Codes | laut Abfrage unseres Dienstes, darunter de, en, fr, es, nl, pt, it, pl, uk, ru, ca, sv, da, el, ar, fa, ja, zh |
| Suche | Index ab 100 Übersetzungen je Sprache; sonst englisch | siehe Grenzen |
| Synonyme der Suche | nur Deutsch (138 Startwerte) | je Sprache pflegbar |
| Glossar | alle | Inhalt bisher nur Deutsch |
| Oberfläche des Hubs | Deutsch, Englisch | |
| Oberfläche Project Store | Englisch, Deutsch, Französisch mitgeliefert | weitere über localize.drupal.org vorgesehen; zurzeit lädt das Modul nur die mitgelieferten Dateien |

## Was eine Sprache an Arbeit bedeutet

Gemessen am 25.11.2026: Beschreibungstexte (ohne HTML) der Module im Store für Drupal 11. Wörter geschätzt mit 6 Zeichen je Wort, Codebeispiele sind mitgezählt.

| Umfang (nach Installationen) | Zeichen | Wörter, rund |
|---|---|---|
| Top 100 | 258.000 | 43.000 |
| Top 500 | 1,15 Mio. | 190.000 |
| Top 1.000 | 2,06 Mio. | 340.000 |
| Top 3.000 | 5,40 Mio. | 900.000 |
| Alle 12.182 | 20,95 Mio. | 3,5 Mio. |

### Maschinenkosten

Mit der Preisliste im Code (Gemini 3.1 Flash-Lite, gelesen am 07.11.2026) und der Schätzformel des Hubs ergeben sich für **alle** Module einer Sprache grob **15 bis 20 US-Dollar**, für die **Top 1.000 unter 2 US-Dollar**. Das ist eine **Rechnung, keine Abrechnung**: Wiederholungen, längere Zielsprachen und Preisänderungen sind nicht enthalten. DeepL rechnet nach Zeichen ab (mit HTML rund 27 Mio. Zeichen für alles).

### Menschenzeit

Die Maschine ist nicht der Engpass. **Annahme** (nicht gemessen): Prüfen schafft etwa 1.000 Wörter je Stunde.

| Umfang | Prüfstunden | bei 10 Stunden je Woche (z. B. 5 Personen à 2 Stunden) |
|---|---|---|
| Top 100 | rund 45 | etwa 1 Monat |
| Top 500 | rund 190 | etwa 4 bis 5 Monate |
| Top 1.000 | rund 340 | etwa 8 Monate |
| Alle | rund 3.500 | mehrere Jahre |

Dazu kommen laufende Änderungen an den Originalen.

**Folgerung:** Technisch lassen sich viele Sprachen anlegen. Sinnvoll betreuen lassen sich so viele, wie es **aktive Prüferinnen und Prüfer** gibt. Für den Anfang genügen je Sprache **zwei bis fünf Personen** und der Fokus auf die beliebtesten Module. Eine Gruppe, die nur die Top 100 prüft, nützt schon den meisten Websites.

## Wie viele Sprachen verkraftet der Server?

**Nicht gemessen.** Anhaltspunkte:

- Die Datenbank mit einer vollständigen Sprache ist rund 1 GB groß; darin stecken Katalog, Übersetzungen, Verlauf und Suchindex. Jede weitere vollständige Sprache bringt einige zehn Megabyte Text zuzüglich Verlauf und Index.
- Der Arbeitsspeicher der Datenbank ist auf 1 GB Puffer eingestellt und müsste mitwachsen.
- KI-Aufträge laufen **nacheinander**: Mehrere Sprachteams warten aufeinander. Vor mehreren aktiven Sprachen sollten Aufträge parallel je Sprache laufen.
- Der tägliche Neubau des Suchindex wächst mit jeder Sprache.

Unsere Einschätzung: Ein Dutzend gepflegter Sprachen ist mit überschaubaren Änderungen plausibel, **belegt ist es nicht**. Dafür braucht es Messungen.

## Eine neue Sprache anfangen

1. Prüfen, ob der Code in `languages.json` steht.
2. Mindestens zwei Personen registrieren, eine als Reviewer freischalten.
3. **Zuerst das Glossar** anlegen (20 bis 50 Drupal-Begriffe, abgestimmt mit dem Sprachteam auf localize.drupal.org).
4. Kategorienamen übersetzen.
5. Warteschlange mit den beliebtesten Modulen starten (eigener Schlüssel).
6. Prüfen und freigeben; das Audit regelmäßig laufen lassen.
7. Suchsynonyme ergänzen, wenn die Sprache 100 Übersetzungen hat.
8. Anwendungsfälle übersetzen lassen.
9. Auf der Drupal-Website: Sprache anlegen; die Module holen die Texte dann selbst.

## Bekannte Grenzen für andere Sprachen

Aus dem Code gelesen; mit echten Texten **nicht getestet**, außer für Deutsch.

| Stelle | Grenze | Betroffen |
|---|---|---|
| Vollständigkeitsprüfung | verlangt 60 % der englischen Textlänge; knappe Schriften liegen oft darunter und würden abgelehnt | Chinesisch, Japanisch, Koreanisch, Thai |
| Suche | FULLTEXT trennt an Wortzwischenräumen, Mindestlänge 3 Zeichen | Sprachen ohne Zwischenräume |
| Wortstämme der Suche | außer Englisch gelten deutsche Endungsregeln | alle anderen |
| Schreibrichtung | im Editor des Hubs wurde keine Behandlung von rechts nach links gefunden | Arabisch, Hebräisch, Persisch, Urdu |
| Bereinigung der KI-Antwort | entfernt nur deutsche und englische Feldetiketten und Vorreden | alle anderen |
| Audit | Umlaut-Behandlung und Wortstämme auf Deutsch zugeschnitten; Meldungen nur deutsch | alle anderen |
| Store-Lücken | "Zusammenfassung fehlt" ist fest auf Deutsch geprüft | alle anderen |
| Voreinstellung | viele Schnittstellen nehmen `de` an, wenn keine Sprache genannt wird | alle anderen |
| PB Localizer | Ersatz-Kurzbeschreibung nur für Deutsch | alle anderen |
