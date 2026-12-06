# PB Translation Hub

[English version](README.md) · [Documentation / Dokumentation](docs/README.md)

Ein Server für Drupal-Moduldaten. Er liest öffentliche Angaben zu Drupal-Modulen von drupal.org, lässt die Texte **von Menschen übersetzen und prüfen** und **ergänzt** Daten, die drupal.org nicht liefert: Suche in mehreren Sprachen, Anwendungsfälle, Bewertungen, Trends, Angaben zu Projektverantwortlichen und Unterstützern.

Zwei Drupal-Module nutzen ihn:

- [PB Localizer](https://www.drupal.org/project/pb_localizer): Erweiterung des Project Browsers, die übersetzte Modulbeschreibungen und Kategorien zeigt.
- [Project Store](https://www.drupal.org/project/project_store): eigene Oberfläche im Stil eines Stores, um Module zu finden.

Der Hub ist für den **Drupal e. V.** entstanden, um den Einstieg in Drupal in der eigenen Sprache zu erleichtern.

![Die Startseite des Hubs: Modulliste mit Filtern und Status je Drupal-Version.](docs/images/01-modulliste.png)

## Was er tut

| Bereich | Einzelheiten |
|---|---|
| Sync | liest den Modulkatalog von drupal.org (schnell, täglich und voll) mit Takt und Kontaktangabe in der Kennung |
| Übersetzen | Editor mit englischem Original neben der Übersetzung, Glossar, Rechtschreibprüfung (LanguageTool), KI-Vorübersetzung mit eigenem Schlüssel, Prüfwarteschlange |
| Audit | prüft freigegebene Texte auf Titel, Modulnamen, Links und Glossar-Begriffe |
| Store-Daten | Suchindex mit Synonymen, Anwendungsfälle, Empfehlungen, Projektverantwortliche, Organisationen, Bewertungen, Läufe |
| API | öffentliche Lese-API für die Drupal-Module, siehe [API-Referenz](docs/de/api-referenz.md) |

Weitere Bilder und die vollständige Beschreibung stehen in der [Dokumentation](docs/de/README.md).

## Aufbau

```
Drupal-Sites (PB Localizer, Project Store)
        │  JSON
        ▼
  Webserver mit TLS (Host)
        │  127.0.0.1:5173
        ▼
  client      nginx + SvelteKit-App, leitet /api/ weiter
        │
  server      Node.js 22 / Express, Port 9901
     │   └──  languagetool (Rechtschreibprüfung, intern)
     ▼
  db          MariaDB 11.8
```

| Ordner | Inhalt |
|---|---|
| `web_client` | die Oberfläche (SvelteKit, Svelte 5, TypeScript) |
| `server` | API, Sync, Aufträge, Datenbank-Migrationen (`server/migrations`) |
| `flutter_client` | die frühere Flutter-Oberfläche, nicht mehr im Einsatz |
| `docs` | Dokumentation auf Deutsch und Englisch, Bilder |
| `scripts` | Ausrollen, Sichern, Wiederherstellen, Geheimnisse erneuern |
| `tools` | Hilfen (Datenschutztexte, Testseite, vorgelagerter Webserver) |

## Schnellstart (lokal)

Voraussetzung: Docker mit Compose.

```bash
git clone https://github.com/nodedropweb/pb_translation_hub.git
cd pb_translation_hub
cp server/.env.example server/.env   # JWT_SECRET, ENCRYPTION_KEY und die Datenbankwerte setzen
printf 'DB_ROOT_PASSWORD=aendern\nDB_PASSWORD=aendern\n' > .env   # für docker compose; DB_PASSWORD wie in server/.env
docker compose up -d --build
```

`http://localhost:5173` öffnen. Der erste Administrator wird nicht über die Oberfläche angelegt: registrieren und dann in der Tabelle `users` für das Konto `role = 'admin'` und `is_active = 1` setzen. Danach auf der Seite „Sync“ einen Sync starten. Bitte rücksichtsvoll: ein Voll-Sync sind rund 1.300 Anfragen an drupal.org; zum Ausprobieren reicht „Einzelnes Modul nachladen“. `SYNC_CONTACT` setzen, damit drupal.org weiß, wer fragt.

Einzelheiten: [Betrieb und Entwicklung](docs/de/07-betrieb.md).

## Daten und Geheimnisse

Das Repository enthält nur Code und Dokumentation. **Nicht** enthalten sind:

- `server/.env` und `.env` (Passwörter, Schlüssel, `JWT_SECRET`, `ENCRYPTION_KEY`),
- Live-Daten (`server/data`, `server/uploads`) und Datenbank-Abzüge,
- Sicherungen.

Sichern Sie die Geheimnisse getrennt. Ohne `ENCRYPTION_KEY` lassen sich die gespeicherten KI-Schlüssel nach einem Umzug nicht mehr lesen. Wie Daten gesichert und wiederhergestellt werden, steht in [Betrieb, „Sicherung“](docs/de/07-betrieb.md#sicherung).

## Dokumente

| Dokument | Inhalt |
|---|---|
| [docs/de/README.md](docs/de/README.md) | technische Dokumentation, 10 Kapitel |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Ausrollen auf einen Server mit `deploy.sh` (englisch) |
| [AGENTS.md](AGENTS.md) | Karte für Entwickler und KI-Programmierhelfer (englisch) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Mitarbeit (englisch) |
| [CHANGELOG.md](CHANGELOG.md) | Änderungen (englisch) |
| [docs/alt](docs/alt) | ältere Unterlagen, teils überholt |

## Lizenz

Noch keine Lizenzdatei. `package.json` nennt GPL-2.0-or-later, `server/package.json` ISC. Das ist vor einer Weitergabe des Codes noch zu entscheiden.
