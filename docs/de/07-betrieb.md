# 7. Betrieb und Entwicklung

[Zurück zur Übersicht](README.md)

## Aufbau auf dem Server

Ein einzelner Server, Docker Compose mit vier Diensten (`db`, `server`, `languagetool`, `client`), davor ein Webserver mit TLS, der auf den Container `client` (Port 5173) weiterleitet. Der Port ist auf dem Server **nur lokal** gebunden; Anwendungsserver und Oberflächen-Webserver laufen ohne Root-Rechte.

| Datenträger | Inhalt |
|---|---|
| `db_data` (Volume) | Datenbank |
| `server/data` | Übersetzungsdateien, Rohdaten, Audit-Sicherungen |
| `server/uploads` | Profilbilder |

## Lokal starten

Voraussetzung: Docker mit Compose.

1. `server/.env.example` nach `server/.env` kopieren und mindestens `JWT_SECRET`, `DB_PASSWORD` und die übrigen Datenbankwerte setzen. Passwörter in `docker-compose.yml` anpassen.
2. Starten:

```bash
docker compose up -d --build
```

3. Oberfläche: `http://localhost:5173`, Server direkt (nur durch `docker-compose.override.yml`): Port 9901.
4. Registrieren. Den **ersten Admin** legt die Oberfläche nicht an; dafür muss in der Tabelle `users` `role = 'admin'` und `is_active = 1` gesetzt werden.
5. Auf der Seite "Sync" einen Abgleich starten. **Bitte rücksichtsvoll:** Ein Voll-Abgleich sind rund 1.300 Anfragen an drupal.org. Zum Ausprobieren genügt "Einzelnes Modul".
6. `SYNC_CONTACT` setzen, damit drupal.org erfährt, wer fragt.

Die mitgelieferte Compose-Datei ist für den lokalen Gebrauch: Sie bindet beim ersten Start einen Datenbankabzug ein (`server/data/db_export.sql.gz`; fehlt er, die Zeile entfernen) und veröffentlicht Port 5173 auf allen Adressen. **Auf einem Server** den Port als `127.0.0.1:5173:80` und `[::1]:5173:80` binden. Die Ordner `server/data` und `server/uploads` müssen dem Benutzer 1000 gehören.

Oberfläche entwickeln: im Ordner `web_client` `npm install`, dann `npm run dev`; Typprüfung `npm run check`.

## Einstellungen (`server/.env`)

| Name | Pflicht | Zweck |
|---|---|---|
| `JWT_SECRET` | ja | signiert Anmeldungen |
| `ENCRYPTION_KEY` | empfohlen | verschlüsselt die KI-Schlüssel; ohne ihn dient `JWT_SECRET` dafür, ein Wechsel macht alle Schlüssel unlesbar |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT` | ja (Limit nein) | Datenbank |
| `CORS_ALLOWED_ORIGINS` | empfohlen | ohne Angabe ist jede Herkunft erlaubt |
| `SYNC_CONTACT` | empfohlen | Kontaktadresse in der Kennung |
| `SYNC_DELAY_MS` | nein (300, mindestens 100) | Pause beim Abgleich |
| `STORE_SCRAPE_DELAY_MS` | nein (mindestens 10.000) | Pause beim Lesen der Projektverantwortlichen |
| `AUTO_SYNC_INTERVAL_HOURS` | nein (24) | Nachholregel nach dem Start |
| `GEMINI_MODEL`, `GEMINI_MODEL_LABEL`, `GEMINI_PRICE_INPUT_PER_M`, `GEMINI_PRICE_OUTPUT_PER_M` | nein | Modell und Preise |
| `LANGUAGETOOL_URL` | nein | Rechtschreibdienst |
| `UNSPLASH_ACCESS_KEY` | nein | Hintergrundfotos |
| `HELP_VIDEO_DE`, `HELP_VIDEO_EN` | nein | Videos in der Hilfe |
| `PB_DEBUG_KEY` | nein, im Betrieb weglassen | Fehlersuche |
| `TRUST_PROXY` | nein (2) | Zahl der Webserver davor; falsch gesetzt greifen die Begrenzungen nicht richtig |
| `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_SEARCH_PER_MINUTE`, `RATE_LIMIT_LISTS_PER_MINUTE`, `RATE_LIMIT_UNSPLASH_PER_HOUR` | nein (2400, 300, 240, 60) | Begrenzung je Adresse ohne Anmeldung |

KI-Schlüssel stehen **nicht** hier: Jede Person hinterlegt ihren eigenen.

## Unsplash

Die Oberfläche zeigt wahlweise Fotos von Unsplash als Hintergrund (sonst einen Farbverlauf).

| Punkt | Umsetzung (`unsplash.js`) |
|---|---|
| Schlüssel | ein Schlüssel des Betreibers (`UNSPLASH_ACCESS_KEY`), anders als bei den KI-Diensten |
| Abruf | Server fragt ein Zufallsfoto zu Stichwörtern der gewählten Farbwelt ab |
| Nennung | Name und Profil der Fotografin bzw. des Fotografen sowie Unsplash sind verlinkt, mit Herkunftsparametern |
| Nutzungsmeldung | der Server meldet die Verwendung an Unsplash, wie dessen Richtlinien es verlangen |
| Ausfall oder kein Schlüssel | Ersatzfoto von picsum.photos |
| Datenschutz | der **Browser** lädt das Bild direkt beim Bilddienst; dieser sieht die IP-Adresse. Das geschieht nur, wenn jemand "Foto" selbst wählt |

Voreingestellt ist der Farbverlauf. Die Drupal-Module nutzen Unsplash nicht.

## Weitere externe Dienste

| Dienst | Wofür | Ohne ihn |
|---|---|---|
| drupal.org | [Kapitel 2](02-drupal-org.md) | Bestand bleibt, wird alt |
| Google Gemini, DeepL | Übersetzen, mit Schlüssel der Person | von Hand |
| GitHub | Anwendungsfälle | Bestand bleibt |
| Push-Dienste der Browser | Tagesbericht aufs Handy | kein Bericht dort |

## Tests

```bash
node --test tests/*.test.js
```

Im Ordner `server`, nach `npm ci`. 144 Tests, am 25.11.2026 alle bestanden. Geprüft werden vor allem reine Funktionen (Parser, Prüfungen, Zeitfenster, Rangfolge). Für die Schnittstellen und die Oberfläche gibt es **keine umfassenden automatischen Tests** und keine Pipeline.

## Ausrollen

`scripts/rollout.sh` mit den Schritten `preflight`, `backup`, `deploy`, `verify`; zurück mit `rollback-code` und `rollback-data`. Anleitung: `ROLLOUT.md`. `deploy.sh` gibt die Datenordner vor dem Neustart dem Dienstbenutzer. Der Code liegt im Git-Repository `nodedropweb/pb_translation_hub` auf GitHub (seit 6.12.2026, vorerst privat). Live-Daten, `.env`-Dateien und Sicherungen gehören nicht dazu.

Vor dem Ausrollen prüfen, ob eine Massenübersetzung läuft. Die KI-Warteschlange setzt nach einem Neustart fort, der Auftrag für Anwendungsfälle muss neu gestartet werden.

## Impressum und Datenschutzerklärung

Ein Administrator pflegt beide unter **Verwaltung**, je auf Deutsch und Englisch. Der Text ist HTML oder einfacher Text. Erst eine veröffentlichte Seite erscheint in der Fußzeile, auf der Anmeldeseite und bei der Registrierung. Fehlt eine Sprache, sehen Besucher die englische oder die vorhandene Fassung.

"Vorlage einfügen" liefert einen Entwurf, der beschreibt, was der Hub verarbeitet. Er ist keine Rechtsberatung. Angaben in `[[doppelten Klammern]]` müssen ausgefüllt sein, sonst lässt sich die Seite nicht veröffentlichen. Ändert sich die Verarbeitung, gehören Vorlage (`web_client/src/lib/legalTemplates.ts`) und veröffentlichter Text mit angepasst.

## Sicherung

- **Täglich auf dem Server:** `scripts/server-backup.sh` per cron (03:45 Uhr Serverzeit): Datenbank, Übersetzungsdateien, Profilbilder; der Abzug wird geprüft, 14 Stände bleiben in `~/backups/daily`.
- **Vor dem Ausrollen:** `rollout.sh backup` (auch mit Kopie auf den eigenen Rechner). Wiederherstellen mit `restore.sh`.
- **Zweite Kopie:** `scripts/pull-backup.sh` läuft auf einem anderen Rechner (hier Windows mit WSL, Aufgabe über `scripts/windows-pull-task.ps1`, täglich 12 Uhr und nach der Anmeldung). Er holt neue Stände per SSH, prüft sie, behält 60 und meldet Probleme in `WARNUNG.txt` und einem Hinweisfenster. Nicht enthalten sind die `.env`-Dateien: Bewahren Sie `server/.env` und `.env` getrennt sicher auf, sonst müssen nach einer Wiederherstellung neue Passwörter gesetzt und die KI-Schlüssel neu eingetragen werden.

### Was eine Sicherung enthält, und Wiederherstellung auf einem neuen Rechner

| Daten | Im Archiv von `backup.sh` | Sonst |
|---|---|---|
| Datenbank (Übersetzungen, Nutzer, Bewertungen, Store-Daten, gescrapter Katalog) | ja | |
| `server/data/translations` (Übersetzungsdateien, Kategorienamen) | ja | |
| `server/data/metadata` (rund 500 MB, Rohdaten von drupal.org) | **nein** | kommt mit einem Sync zurück oder per `rsync` vom Server kopieren |
| `server/data/agent-docs` (rund 200 MB, Quellen der Anwendungsfälle) | **nein** | kommt mit dem Import der Anwendungsfälle zurück oder per `rsync` |
| `server/.env`, `.env` | **nein** | getrennt sicher aufbewahren |

Wiederherstellen:

1. `git clone https://github.com/nodedropweb/pb_translation_hub.git`, `server/.env` und `.env` an ihren Platz legen.
2. `docker compose up -d --build`.
3. Mit `./backup.sh` einen Stand vom Live-Server holen oder einen vorhandenen nehmen, dann `./restore.sh backups/<Archiv> --target local`. Das **überschreibt** die vorhandenen Daten.
4. Optional: `metadata` und `agent-docs` vom alten Rechner kopieren, damit nichts erneut von drupal.org geholt werden muss.

Es genügt der neueste Stand. Der Ordner `backups/` steht nicht unter Git.

## Geheimnisse erneuern

`bash scripts/rotate-secrets.sh --yes` (auf dem Server) setzt neue Datenbank-Passwörter und einen eigenen `ENCRYPTION_KEY`, verschlüsselt gespeicherte KI-Schlüssel neu und sichert vorher.

## Überwachung

Der Reiter "Läufe" zeigt Verbrauch (Arbeitsspeicher, CPU, Datenbankgröße, Plattenplatz) und schickt auf Wunsch einen Tagesbericht als Push-Nachricht. Alarme bei Ausfall gibt es nicht.

## Offene Punkte rund um das Projekt

- **Lizenz ungeklärt:** keine Lizenzdatei; `package.json` nennt GPL-2.0-or-later, `server/package.json` ISC.
- Ältere Unterlagen (`docs/alt`, `DATABASE.md`, `DATA_STRUCTURE.md`) beschreiben teils den früheren Stand. Diese Dokumentation hat Vorrang.
- Ein Betreiber, ein Konto, keine Ausfallsicherung, Last nicht gemessen.

## Ressourcenmonitor

Unter *Store-Daten → Ressourcen* (nur Admins) zeigt der Hub, was er über Monate braucht: Arbeitsspeicher, CPU, Netzverkehr und belegten Platz, live und für 24 Stunden bis 90 Tage, mit CSV-Export und Druckansicht für einen Bericht. Gespeichert werden alle 5 Minuten Durchschnitt und Spitze, 400 Tage lang (`lib/resourceMonitor.js`).

Gemessen wird der Container der Hub-App selbst; das funktioniert auch in der Cloudron-App. Datenbank, LanguageTool und Webserver erscheinen nur, wenn auf dem Host `scripts/container-stats.sh` einmal je Minute läuft:

```
* * * * * /pfad/zu/pb_translation_hub/scripts/container-stats.sh
```

Der Hub selbst bekommt dafür keinen Zugriff auf Docker.
