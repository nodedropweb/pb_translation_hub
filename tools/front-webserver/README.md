# Webserver-Protokolle des Hubs

Stand 29.11.2026: **auf dem Server eingerichtet und geprüft**, der Container-Teil ist ausgerollt.

Entscheidung: Adressen werden **sieben Tage** gespeichert, um Angriffe
abzuwehren und Fehler zu finden (berechtigtes Interesse, Art. 6 Abs. 1
Buchst. f DSGVO). Suchbegriffe kommen nicht ins Zugriffsprotokoll.

## Was sich ändert

| Stelle | Vorher | Nachher |
|---|---|---|
| nginx im Container `client` | Zugriffsprotokoll mit weitergereichter Adresse und ganzem Pfad, ohne eingestellte Begrenzung | kein Zugriffsprotokoll |
| Webserver davor, Zugriffsprotokoll | Adresse, ganzer Pfad samt Suchbegriffen, 14 Tage | Adresse, Pfad ohne Teil ab `?`, eigene Datei, 7 Tage |
| Webserver davor, Fehlerprotokoll | im allgemeinen Protokoll, 14 Tage | eigene Datei für den Hub, 7 Tage |
| Anwendungsserver | Adresse nur im Arbeitsspeicher (Anfragebegrenzung) | unverändert |

## Einrichten

**1. Container** (aus dem Projektordner auf dem Entwicklungsrechner, vorher mit `--dry-run` ansehen):
`./deploy.sh --client-only`

**2. Webserver davor** mit dem Skript `einrichten.py`.

Den Ordner auf den Server kopieren (`deploy.sh` überträgt `tools/` nicht), vom
Projektordner aus:

```bash
scp -r tools/front-webserver BENUTZER@SERVER:pb-hub-protokolle
```

Dann auf dem Server, zuerst nur ansehen:

```bash
cd ~/pb-hub-protokolle && python3 einrichten.py
```

Passt die Anzeige, einrichten:

```bash
sudo python3 einrichten.py --anwenden
```

Zurücknehmen:

```bash
sudo python3 einrichten.py --zurueck
```

Was das Skript tut:

1. Es sucht die `server`-Blöcke des Hubs: die, die an Port 5173 weiterleiten,
   und alle mit demselben Namen, auch die Umleitung von Port 80. Findet es
   keinen, gibt man die Datei mit `--site DATEI` an.
2. Ohne `--anwenden` zeigt es nur die Änderungen.
3. Es sichert jede betroffene Datei nach `/var/backups/pb-hub-nginx/`.
4. Es legt `/var/log/nginx/pb-hub/` an, kopiert `hub-log.conf` nach
   `/etc/nginx/conf.d/` und `logrotate-pb-hub` nach `/etc/logrotate.d/pb-hub`,
   trägt in jeden Block die zwei Zeilen ein und kommentiert die bisherigen
   Protokoll-Zeilen dort aus.
5. Es prüft mit `nginx -t` und `logrotate -d`, lädt nginx neu und macht einen
   Probeaufruf. Schlägt etwas fehl, stellt es den alten Stand wieder her.

Nach acht Tagen nachsehen: Im Ordner liegt nichts, was älter als sieben Tage ist.

## Zu beachten

- **Fehlerprotokoll:** Es lässt sich nicht umformatieren. Schlägt eine Suche
  fehl, steht der Suchbegriff dort neben der Adresse, höchstens sieben Tage.
- **Alte Protokolle** des Hubs liegen weiter bei den allgemeinen Protokollen,
  bis deren Regel sie nach 14 Tagen entfernt.
- **fail2ban** oder Ähnliches muss auf die neuen Dateien zeigen, sonst sieht
  es vom Hub nichts mehr.
- **Sicherungen** des Servers, die `/var/log` enthalten, verlängern die
  Speicherung. Diesen Ordner ausnehmen oder die Frist dort mitbedenken.
- **Container:** Sein Fehlerprotokoll (`docker compose logs client`) kennt die
  Adresse des Aufrufers nicht, kann bei Fehlern aber Suchbegriffe enthalten. Es
  verschwindet, wenn der Container beim Deployment neu angelegt wird.
- **Papierarbeit:** Zweck, Rechtsgrundlage, Interesse, Frist und
  Widerspruchsrecht gehören in die Datenschutzerklärung, die Verarbeitung ins
  Verzeichnis, und die Abwägung sollte kurz aufgeschrieben sein.

## Zurücknehmen

Auf dem Server `sudo python3 einrichten.py --zurueck`; die schon geschriebenen
Protokolle bleiben liegen. Für den Container: `access_log off;` in
`web_client/nginx.conf` entfernen und neu ausrollen.
