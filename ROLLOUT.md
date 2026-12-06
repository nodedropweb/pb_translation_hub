# Rollout: neuer Client + Server-Fixes auf den Live-Server

Stand der Vorbereitung: 2026-11-08. **Nichts davon wurde auf dem Live-Server ausgeführt.**
Alle Schritte laufen über `scripts/rollout.sh` und sind einzeln aufrufbar (`REMOTE_HOST=sithis`
verwendet den SSH-Alias aus `~/.ssh/config`; `drupaltutorials.de` direkt scheitert an der Host-Key-Prüfung).

## Was ausgerollt wird

| Teil | Änderung | Risiko |
|---|---|---|
| Server | Sync-Fixes (hängender Sync, doppelt übersprungene Module, Delta-Sync mit Überlappung, Backoff), schnellere Listenabfragen, Gemini-Modell/Preise konfigurierbar, Alt-Texte per KI, Glossar-Begriffe im Gemini-Prompt (DeepL bewusst nicht), Audit `/api/audit/*` (Bericht lesend; einziger schreibender Teil: Titel auf den englischen Originaltitel zurücksetzen, nur Reviewer/Admin, nur auf Klick) | gering – API-Antworten für pb_localizer unverändert (Vertragstest, s. u.) |
| Datenbank | Migration `010` (erzeugte Spalte `src_hash` + 2 Indizes); InnoDB-Pufferpool 1 GB | Tabellenumbau ~1–2 Min.; additiv, alter Code läuft damit weiter |
| Client | Flutter → SvelteKit-PWA (`web_client/`), gleicher nginx-Proxy inkl. `/<lang>/<modul>.json` | Nutzer müssen sich einmal neu anmelden (anderer Token-Speicher) |
| Alter Client | `flutter_client/` bleibt auf dem Server als Rückfall liegen | – |

Nicht angefasst werden: `server/.env`, `server/data` (Übersetzungen, Kategorien), `server/uploads`,
`docker-compose.yml` (wird nur gezielt per Skript angepasst, mit Sicherung).

## Was das Drupal-Modul pb_localizer vom Hub braucht

Aus dem Quellcode von `pb_localizer` (ProxyManager) – genau diese Endpunkte müssen unverändert bleiben:

1. `HEAD /api/health` – Status < 500 heißt „Hub erreichbar“ (sonst Notbremse für 60 s)
2. `GET /api/{lang}/{modul}.json` – 200 mit `is_reviewed`, `title`, `summary`, `body`; 404 = keine Übersetzung
3. `GET /api/categories/names?langcode={lang}` – UUID → Kategoriename (inkl. `__label_*`-Schlüssel)

Kategorien liegen **nur als Dateien** vor (`server/data/translations/<lang>/_categories.json`), nicht in der DB.
Sie sind in `backup.sh` und im Server-Backup enthalten und werden vom Rollout nicht berührt.

## Ablauf

```bash
export REMOTE_HOST=sithis        # SSH-Alias

./scripts/rollout.sh preflight   # 1. nur lesend: Platz, RAM, Container, Typecheck, rsync-Vorschau, Vertragstest
./scripts/rollout.sh backup      # 2. Snapshot + lokales Archiv + Server-Sicherung + Rückfall-Images
# 3. Drupal-Referenz festhalten (siehe unten) – optional, aber empfohlen
./scripts/rollout.sh deploy --yes
./scripts/rollout.sh verify
```

Empfohlenes Zeitfenster: nachts (MEZ). Während `deploy` ist die API ca. 1–3 Minuten nicht erreichbar
(DB-Neustart ~15–30 s, Server-Neustart + Migration 1–2 Min.). Drupal-Seiten merken davon kaum etwas:
pb_localizer fällt bei Hub-Ausfall auf seine lokalen Dateien zurück und probiert es nach 60 s wieder.

### Was `backup` sichert
1. Snapshot der Live-Antworten (Prüfsummen von Health, Kategorien, 60 Modulen je Sprache) → Grundlage für „vorher/nachher“
2. Lokales Archiv `backups/pb_hub_backup_*.tar.gz` (komplette DB + alle Übersetzungen inkl. `_categories.json`), mit Integritätsprüfung
3. Auf dem Server `~/backups/rollout_<stamp>/`: `docker-compose.yml`, `server.env` (600), Quellcode, DB-Dump, Übersetzungs-Archiv, Zeilenzahlen
4. Docker-Images getaggt als `…:rollback-<stamp>` → Code lässt sich **ohne Neubau** zurückrollen

### Was `deploy` tut
1. Prüft, dass das Backup jünger als 24 h ist
2. Passt die Live-`docker-compose.yml` an (Client-Kontext `./web_client`, Pufferpool 1 GB) – Sicherung liegt im Backup-Ordner
3. Startet den DB-Container mit dem neuen Pufferpool neu und wartet auf „healthy“
4. Ruft `deploy.sh` auf: rsync (löscht nichts, fasst Compose/.env nicht an), Server bauen und starten (Migration 010), Client bauen und starten

Direkt nach dem Start holt der Server per Schnell-Sync nach, was seit dem letzten Sync neu ist
(drupal.org-Abfragen nacheinander, mit Pause). Das ist erwartet.

### Was `verify` prüft
Container + Migrationslog · Hub-Antworten gegen den Snapshot von vorher · Zeilenzahlen vorher/nachher ·
neuer Client erreichbar (Startseite, `/categories`, Health, Manifest) · Flutter-Aufräum-Skript wird ausgeliefert.

## Drupal-Test (lokale Drupal-CMS-Instanz mit pb_localizer)

Liegt in `tools/drupal-test/` (Docker, SQLite; läuft aktuell unter `~/drupal-test`, Drupal auf `http://localhost:8088`,
Anmeldung per `drush uli`). Drupal CMS + `pb_localizer 3.0.10` + Project Browser, Sprache Deutsch.

* `tls`-Container spielt `https://pb.drupaltutorials.de` nach (selbstsigniertes Zertifikat) und leitet an den **lokalen Hub**.
  Ohne den Alias (`hub-live.sh`) spricht dieselbe Drupal-Instanz mit dem **echten Live-Hub** (nur lesende Anfragen).
* `check.sh <datei> de pathauto token webform admin_toolbar metatag` lässt pb_localizer Kategorien synchronisieren und Module
  übersetzen und schreibt das Ergebnis in eine Datei.

**Ergebnis 2026-11-08 (vor dem Rollout):** Ausgabe mit lokalem neuen Hub und mit dem echten Live-Hub sind **identisch**
(`tools/drupal-test/baseline_live_hub_2026-11-08.txt`). Im Project Browser erscheinen deutsche Modultexte und Kategorien.

Nach dem Rollout wiederholen:
```bash
~/drupal-test/hub-live.sh
~/drupal-test/check.sh ~/drupal-test/result_nach.txt de pathauto token webform admin_toolbar metatag
diff ~/pb_translation_hub/tools/drupal-test/baseline_live_hub_2026-11-08.txt ~/drupal-test/result_nach.txt   # muss leer sein
~/drupal-test/hub-local.sh      # zurück auf lokalen Hub
```
Zusätzlich `node scripts/hub-contract-test.mjs https://pb.drupaltutorials.de http://localhost:5173` (vorher/nachher) – aktuell **0 Vertragsbrüche**.

## Wenn etwas schiefgeht

| Problem | Maßnahme |
|---|---|
| Neuer Client kaputt / Server startet nicht | `./scripts/rollout.sh rollback-code --yes` → alte Images + Compose zurück, **ohne Neubau**, Daten unberührt. Migration 010 bleibt (additiv, alter Code läuft damit) |
| Daten beschädigt / falsch | `./scripts/rollout.sh rollback-data backups/pb_hub_backup_<stamp>.tar.gz --yes` (DB + Übersetzungen + Kategorien) |
| Nur Kategorien fehlen | `tar xzf ~/backups/rollout_<stamp>/translations.tar.gz -C server/data translations/*/_categories.json` |
| Einzelne Drupal-Seiten zeigen Englisch | Hub-Health prüfen (`curl -I https://pb.drupaltutorials.de/api/health`); Drupal erholt sich nach ≤ 60 s selbst |

## Bekannte Punkte / Nacharbeit

* **Glossar-Tippfehler** („Steuerlement“, „Seotemabschnittstypen“, „Anziegeformat“) sind am 2026-11-08 lokal und live korrigiert (Tabellen-Sicherung: `~/backups/glossary_terms_before_typos_*.sql.gz` auf dem Server).
* **Audit nach dem Rollout:** `/audit` öffnen, Lauf starten, „Titel → Eingedeutscht“ prüfen und zurücksetzen.
  „Andere Zuordnung“ (lokal 1.059 Module) ist bewusst nicht per Sammel-Reset erreichbar – das sind vermutlich falsch zugeordnete Übersetzungen.

* **Alle Nutzer müssen sich einmal neu anmelden** (neuer Client speichert den Token anders; `JWT_SECRET` bleibt, Tokens bleiben gültig).
* Alte Browser mit der Flutter-PWA: `static/flutter_service_worker.js` ersetzt den alten Service Worker, räumt dessen Caches auf und lädt neu.
* Zwei Übersetzungsdateien sind vermutlich beschädigt (`de/commerce_price_updater.json` unlesbar, `de/1363490.json` mit Müll am Ende) – betrifft den Import, nicht den Rollout.
* Neue optionale Variablen in `server/.env` (alle mit Standardwert, nichts nötig): `GEMINI_MODEL`, `GEMINI_MODEL_LABEL`, `GEMINI_PRICE_INPUT_PER_M`, `GEMINI_PRICE_OUTPUT_PER_M`, `SYNC_DELAY_MS`, `SYNC_CONTACT`, `AUTO_SYNC_INTERVAL_HOURS`. `server/.env.example` ist noch nicht ergänzt.
* Der Service Worker des neuen Clients konnte im Test-Browser nicht geprüft werden – Installation/Offline-Start bitte einmal in Chrome ausprobieren.
* Gemini-Standardmodell bleibt `gemini-3.1-flash-lite` (Abschaltung frühestens 2027-05-07); Wechsel per `GEMINI_MODEL`.

## Nachlieferung nach dem Rollout (noch nicht auf dem Live-Server)

Stand 2026-11-08, lokal fertig und getestet, **nicht** deployt:

* Mehrfach-Übersetzung mit Mengenwahl (10/25/50/100/eigene Zahl, bis 500; Stapel zu je ≤ 3 Modulen, abbrechbar) + neuer Endpunkt `GET /api/projects/names`
* Kostenschätzung korrigiert (Prompt-Anteil 300 statt 700 Token pro Modul; große Mengen per Stichprobe)
* Priorität-Tab/-Auswertung aus dem Client entfernt (Server-Endpunkte bleiben, werden aber nicht mehr genutzt)
* Audit: „Andere Zuordnung“ aufgeteilt in *falsch zugeordnet / nur Titel falsch / unklar*, Gegenüberstellung, KI-Prüfung der unklaren Fälle,
  Entfernen mit Sicherung (`server/data/audit_backups/`), Wiederherstellen mit
  `docker compose exec server node scripts/restore-audit-backup.js <datei.json>`

Ausrollen (Compose ist schon angepasst, keine Migration nötig, API ~1 Min. weg):
`REMOTE_HOST=sithis ./scripts/rollout.sh backup && REMOTE_HOST=sithis ./deploy.sh` — danach `verify`.

## Stand 2026-11-08 (abends)

Beide Rollouts (Client/Server-Umbau und Nachlieferung) sind live und geprüft. Die dabei angelegten Sicherungen
(lokale Archive, Server-Ordner `~/backups/rollout_*`, Rückfall-Images, Glossar-Tabellensicherung) wurden auf Wunsch gelöscht.
Damit gibt es für diesen Stand **keinen** `rollback-code`/`rollback-data` mehr. Vor dem nächsten Rollout also wieder zuerst
`REMOTE_HOST=sithis ./scripts/rollout.sh backup` ausführen. Eigene, ältere Server-Backups (`pb_db_backup_*` u. a.) sind unberührt.
