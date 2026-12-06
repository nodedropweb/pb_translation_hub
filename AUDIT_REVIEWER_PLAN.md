# Plan: Audit-Seite zum Arbeitswerkzeug für Reviewer

Stand: 2026-11-18. **Stufe 1 gebaut** (lokal, nicht live): Spuren, Fall-Ansicht, Sammel-Vorschau, Rückgängig, Code-Tag- und HTML-Struktur-Prüfung. Stufe 2 bis 4 offen.

## Ziel

Reviewer sollen die Fehler der Audit-Prüfungen **einen nach dem anderen** abarbeiten, mit möglichst wenig Denken und Klicken.
Heute ist die Seite ein Bericht mit Filtern und Listen; jeder Fall braucht mehrere Schritte (Liste → Editor → zurück → neu prüfen).

## Grundidee: Fall für Fall statt Liste durchsuchen

1. **Startseite „Was ist zu tun?"** (statt Tabellen): drei Spuren, nach Aufwand sortiert.
   - **Automatisch (1 Klick):** Fälle, bei denen der Server die Korrektur kennt (Titel zurücksetzen, Code-Tags, Original-Code-Block zurückholen, roher PHP-Code in `<pre>`).
   - **Entscheiden (ein Blick):** Fälle mit klarer Wahl (falsche Zuordnung entfernen oder nur Titel, Übersetzung neu einreihen, Glossar-Begriff übernehmen).
   - **Von Hand:** Fälle, die ein Mensch im Editor lösen muss (fehlender Code-Ausdruck, fehlende Links, Modulname verändert).
   Jede Spur zeigt die Zahl der offenen Fälle und einen großen Knopf „Loslegen".
2. **Fall-Ansicht** (ein Fall pro Bildschirm, danach automatisch der nächste):
   - Links Original, rechts Übersetzung, die betroffene Stelle farbig markiert (der Review-Editor hat schon `auditMarks`, das wird wiederverwendet).
   - Darunter der **Vorschlag als Vorher/Nachher** („So würde es danach aussehen").
   - Knöpfe: **Übernehmen & weiter**, **Überspringen**, **Ist kein Fehler** (mit kurzem Grund), **Im Editor öffnen**.
   - Tastatur: Enter = übernehmen, S = überspringen, I = ignorieren, E = Editor, ← zurück.
   - Oben ein Fortschrittsbalken („12 von 214 erledigt") und die geschätzte Restzeit.
3. **Sammel-Vorschau statt blindem Sammelknopf:** Liste mit Häkchen, je Modul ein ausklappbares Vorher/Nachher, „Ausgewählte übernehmen". Fälle mit vielen Änderungen (ab 8) sind standardmäßig **nicht** angehakt und gelb markiert.
4. **Rückgängig:** Jede Aktion legt (wie jetzt) eine Sicherung an. Neu: Eine Liste „Zuletzt gemacht" mit „Rückgängig" je Eintrag, aus der Sicherung wiederhergestellt.
5. **„Ist kein Fehler" merken:** Ignorierte Treffer werden gespeichert (Modul, Sprache, Prüfung, Grund, wer) und tauchen nicht wieder auf. Das nimmt die Fehlalarme dauerhaft aus der Liste.

## Was sich je Prüfung ändert

| Prüfung | Spur | Aktion in der Fall-Ansicht |
|---|---|---|
| Titel (leer, Schreibweise, eingedeutscht) | Automatisch | Titel zurücksetzen |
| Titel (anderes Modul) | Entscheiden | „Nur Titel" oder „Übersetzung entfernen" mit Gegenüberstellung (gibt es schon) |
| Code-Tags (ohne `<code>`, Block abweichend, roher PHP-Code) | Automatisch | Vorschlag als Vorher/Nachher, übernehmen |
| Code-Tags (Ausdruck fehlt ganz) | Von Hand | Editor mit markierter Stelle; später optional KI-Vorschlag (Phase 4) |
| Unvollständig | Entscheiden | „Entfernen und neu einreihen" einzeln, mit Vorschau der Längen |
| Links | Von Hand | Editor, fehlende Links in einer Liste zum Einfügen |
| Modulnamen | Von Hand | Editor, Namen werden gelb markiert |
| Glossar | Entscheiden | Vorschlag „Begriff ersetzen" (nur bei eindeutigem Treffer), sonst Editor |

## Technischer Bauplan

**Server**
- Neues Feld je Treffer: `effort` (`auto` | `decide` | `manual`) und, wo möglich, `proposal` (neuer Text) für die Vorher/Nachher-Ansicht.
- `GET /api/audit/queue?lane=auto|decide|manual&after=<id>`: liefert den nächsten Fall samt Original, Übersetzung, Vorschlag und Fortschritt.
- `POST /api/audit/apply` `{ id, action }` (apply | skip | ignore | requeue) – ersetzt die Einzelrouten `fix-title`, `fix-markup` usw. für die Oberfläche (die alten Routen bleiben).
- `POST /api/audit/apply-batch` `{ ids[] }` mit gemeinsamer Sicherung, nur für die Spur „Automatisch".
- Tabelle `audit_ignores` (Migration), Tabelle/Liste `audit_actions` für „Zuletzt gemacht" und Rückgängig.
- Einzelnes Neuprüfen eines Moduls nach jeder Aktion (gibt es schon: `recheck`), damit Zähler stimmen.
- Der Lauf bleibt wie er ist (Hintergrund, mehrere Minuten); neu: **inkrementell** (nur Module prüfen, die sich seit dem letzten Lauf geändert haben) und optional nachts.

**Oberfläche (SvelteKit)**
- `/audit` wird die Startseite mit den drei Spuren und den Zahlen.
- `/audit/fall` (oder Modal) als Fall-Ansicht; Wiederverwendung von `auditMarks`, `auditRules` und der Gegenüberstellung aus der Titel-Prüfung.
- Die heutige Liste bleibt als „Alle Treffer" (Suche, Filter) für Sonderfälle.
- Barrierefreiheit: alle Knöpfe per Tastatur, Fokus springt nach „Übernehmen" automatisch zum nächsten Fall, Ergebnis wird angesagt.

## Reihenfolge (jede Stufe ist einzeln brauchbar)

1. **Stufe 1 – Automatisch-Spur** (größter Nutzen, ~687 Fälle bei „Code-Tags" plus Titel): Startseite, Fall-Ansicht mit Vorher/Nachher, Weiter-Automatik, Sammel-Vorschau, Rückgängig.
2. **Stufe 2 – „Ist kein Fehler" und „Zuletzt gemacht"**: `audit_ignores`, Statistik („heute 40 erledigt").
3. **Stufe 3 – Entscheiden- und Von-Hand-Spur:** alle übrigen Prüfungen in dieselbe Fall-Ansicht, Editor-Sprung mit Rückkehr an dieselbe Stelle.
4. **Stufe 4 – Optional KI:** Für fehlende Code-Blöcke schlägt die KI die Einfügestelle vor; der Reviewer bestätigt. Nutzt den Gemini-Schlüssel des Benutzers wie die vorhandene KI-Prüfung.

## Tests und Absicherung

- Reine Logik (Vorschlag erzeugen, Triage in Spuren) mit `node --test`, wie die bisherigen Prüfungen.
- Probelauf gegen alle Daten (wie beim Code-Tag-Test): keine Textänderung außerhalb der Korrektur, kein kaputtes HTML, Wiederholbarkeit.
- Ende-zu-Ende über die Schnittstelle (Lauf → Fall holen → übernehmen → Zähler sinkt → Rückgängig stellt den alten Zustand her).
- Vor jedem Live-Rollout wie gewohnt Backup; Änderungen an Daten nur auf Klick des Reviewers.

## Entscheidungen, mit denen ich ohne Rückfrage anfangen würde

- Spuren statt Filter-Chips als Startpunkt; die alte Liste bleibt erreichbar.
- Vorschlag immer als Vorher/Nachher; kein stilles Ändern.
- Fälle ab 8 Änderungen im Sammelmodus nie vorausgewählt.
- Ignorieren gilt je Modul **und** Sprache.
- Nur Deutsch zuerst (die anderen Sprachen sind fast leer).

## Offen / Risiken

- Der Lauf braucht heute einige Minuten für alle Module; das inkrementelle Prüfen löst das, ist aber der größte Umbau im Server.
- Automatische Korrekturen am Text sind bei mehrfach vorkommenden Ausdrücken (z. B. `_config` 26-mal) richtig, aber auffällig: deshalb die Vorschau.
- Fehlende Code-Ausdrücke bleiben ohne KI immer Handarbeit (414 Fälle in der lokalen Kopie).
