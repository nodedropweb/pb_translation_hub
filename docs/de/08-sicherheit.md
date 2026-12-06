# 8. Sicherheit: gefundene Lücken und ihre Behebung

[Zurück zur Übersicht](README.md) · Stand: 25.11.2026, nach dem Ausrollen der Korrekturen

## Stand

Am 25.11.2026 wurde der Hub durchgesehen, die gefundenen Lücken wurden behoben und auf dem laufenden Server ausgerollt. **Ein Punkt ist noch offen** ([unten](#noch-offen)).

| Nr. | Lücke | Schwere | Stand |
|---|---|---|---|
| S1 | Bild-Proxy lieferte fremde Seiten unter der Hub-Adresse | kritisch | **behoben** |
| S2 | Profilbild-Upload nahm beliebige Dateiendungen an | kritisch | **behoben** |
| S3 | Anonyme Anfragen konnten den Server überlasten | hoch | **behoben** |
| S4 | Bild-Proxy erreichte interne Adressen | hoch | **behoben** |
| S5 | Unverschlüsselter Zugang über Port 5173 | hoch | **behoben** |
| S6 | Rechte wurden nicht überall geprüft | hoch | **behoben** |
| S7 | Anmeldebegrenzung traf alle gemeinsam | mittel | **behoben** |
| S8 | Anmeldungen ließen sich nicht entziehen | mittel | **behoben** |
| S9 | KI-Schlüssel gingen im Klartext an den Browser | mittel | **behoben** |
| S10 | Verlauf mit Benutzernamen war öffentlich | mittel | **behoben** |
| S11 | Anonyme Anfragen lösten Abrufe bei Dritten aus | mittel | **behoben** |
| S12 | Konfiguration des Servers | mittel | **behoben** |
| S13 | Keine regelmäßige Sicherung | hoch (Betrieb) | **behoben**, mit zweiter Kopie auf einem anderen Rechner |
| S14 | Ausgelieferter Text wurde nicht serverseitig gefiltert | mittel | **behoben** |
| S15 | Bewertungen und Nutzungszahlen fälschbar | niedrig | **erschwert**, nicht verhinderbar |
| S16 | Weitere Härtung | niedrig | **behoben** |
| S17 | Sprachcode und Modulname wurden ungeprüft zu Dateipfaden | hoch | **behoben** (beim Beheben gefunden) |

## Wie geprüft wurde

| Prüfung | Ergebnis |
|---|---|
| Automatisierte Tests des Servers (`node --test`) | alle bestanden |
| Prüflauf gegen eine eigene, leere Testumgebung (101 Prüfungen: Rechte, Anmeldung, Schlüssel, Pfade, Uploads, Filter, Begrenzungen) | alle bestanden |
| Prüfung des laufenden Hubs von außen (38 Prüfungen, ohne Anmeldung, ohne Angriffe) | alle bestanden |
| Vergleich von 73 Antworten für die Drupal-Module vor und nach dem Ausrollen | unverändert |
| Probe-Wiederherstellung einer Sicherung | Zeilenzahlen gleich |
| `npm audit` für Server und Oberfläche | keine bekannten Lücken (vorher 9 im Server, eine davon kritisch) |

**Grenzen:** Das ist keine unabhängige Sicherheitsprüfung. Nicht untersucht wurden Betriebssystem, Firewall und die übrigen Dienste auf dem Rechner. Eine Prüfung durch Dritte ist vor einer breiten Nutzung sinnvoll.

---

## Was jeweils behoben wurde

### S1 und S4: Bild-Proxy

Die Adresse `/api/image-proxy` rief beliebige URLs ab und gab sie mit deren Inhaltstyp zurück, auch als HTML. Ein präparierter Link hätte Skripte im Namen des Hubs ausführen können; außerdem ließen sich interne Dienste abfragen. **Behebung:** Die Adresse ist entfernt. Die Oberfläche lädt Bildschirmfotos direkt, ohne Herkunftsangabe.

### S2: Profilbilder

Geprüft wird jetzt der **Inhalt** der Datei (PNG, JPEG, WebP, GIF; kein SVG). Name und Endung vergibt der Server. `/uploads/` liefert nur Bilder aus, mit `nosniff` und einer Richtlinie, die jede Ausführung verbietet.

### S3: Überlastung

Die Modulansicht lädt nicht mehr die ganze Liste, um das "nächste Modul" zu finden. Ohne Anmeldung gibt es höchstens 100 Module je Anfrage und kein "nächstes Modul". Anfragen ohne Anmeldung sind je Adresse begrenzt ([Werte](10-anforderungen.md#eingebaute-begrenzung)). Zusätzlich behoben: Der Webserver der Oberfläche verwendet Verbindungen wieder und bricht unter Last nicht mehr ein.

### S5: Port 5173

Der Container ist nur noch auf dem Rechner selbst erreichbar (`127.0.0.1` und `::1`). Von außen ist der Port geschlossen.

### S6: Rechte

| Aktion | Jetzt erlaubt für |
|---|---|
| alle Freigaben zurücksetzen, Abgleich steuern, Dateien einlesen, alle ignorierten Module zurückholen | Admin |
| Freigabe zurückziehen, Module ignorieren, einzelnes Modul nachladen | Reviewer und Admins |
| eine freigegebene, aktuelle Übersetzung überschreiben (auch per KI oder DeepL) | Reviewer und Admins |
| veraltete oder fehlende Texte übersetzen | alle, die der Sprache zugeordnet sind |
| in einer Sprache speichern, übersetzen, prüfen | nur mit dieser Sprache im Konto (Admins: alle) |

Auch laufende KI-Aufträge halten an, wenn ein Konto gesperrt wird oder die Sprache verliert.

### S7 bis S9: Anmeldung und Schlüssel

- Der Server erkennt hinter den beiden Webservern die echte Adresse; vorangestellte, erfundene Angaben nützen nichts. Begrenzt wird je Adresse **und** je Benutzername.
- Bei **jeder** Anfrage werden Status und Rolle aus der Datenbank gelesen. Sperren, Herabstufen und ein neues Passwort wirken sofort.
- Passwörter brauchen mindestens 8 Zeichen.
- Alle gespeicherten KI-Schlüssel sind mit einem eigenen Schlüssel verschlüsselt, auch die früher im Klartext abgelegten. Ältere Sicherungen können sie noch unverschlüsselt enthalten.
- KI-Schlüssel werden nicht mehr an den Browser gesendet. Die Oberfläche zeigt nur "hinterlegt" und die letzten vier Zeichen.

### S10 und S11

Verlauf und Namensvorschläge verlangen eine Anmeldung. Kategorien von drupal.org werden eine Stunde zwischengespeichert; unbekannte Module holt der Hub nur noch für Angemeldete. Alle Abrufe bei drupal.org nutzen die Kennung des Hubs. Unsplash ist begrenzt, ohne Anmeldung zwischengespeichert, und die Nutzungsmeldung nimmt nur die vorgesehene Adresse an.

### S12 und S13: Server

Fehlersuch-Schlüssel entfernt; strenge Richtlinie (Content-Security-Policy) für Oberfläche und Schnittstelle; alter Datenbankabzug wird nicht mehr automatisch eingespielt; Rechte an `.env` und Sicherungen eingeschränkt; neue, zufällige Datenbank-Passwörter, die nicht mehr in der Compose-Datei stehen, und ein eigener `ENCRYPTION_KEY` (`scripts/rotate-secrets.sh`). **Tägliche Sicherung** um 03:45 Uhr Serverzeit (UTC) mit Prüfung des Abzugs, 14 Stände. Ein zweiter Rechner an einem anderen Ort holt die Stände täglich ab, prüft sie und behält 60 (`scripts/pull-backup.sh`). Er muss dafür eingeschaltet sein; die Kopien sind dort nicht zusätzlich verschlüsselt, und die `.env`-Dateien sind bewusst nicht dabei.

### S14: HTML

Jede neu gespeicherte Beschreibung (von Hand, von der KI, von DeepL oder eingelesen) läuft durch eine Positivliste (`lib/sanitizeContent.js`). Nicht erlaubte Elemente bleiben als **lesbarer Text** stehen, eingebettete Rahmen werden zu Verweisen. Der Filter wurde vorab auf alle gut 21.000 vorhandenen Übersetzungen angewandt (nur als Probe): Nur in einer, im Original kaputten, wären Wörter verschwunden. Vorhandene Daten wurden **nicht** verändert; ältere Texte mit gefährlichen Bestandteilen (106 Felder, meist Codebeispiele) werden beim Ausliefern gefiltert. Verweise auf Rechner, die das Original nicht nennt, führen bei der KI zu einem neuen Versuch und werden notfalls entfernt; das Audit meldet sie.

### S15

Zusätzlich zur Grenze je Kennung gilt jetzt eine je Adresse, und eine Adresse kann nur wenige verschiedene Website-Namen melden. Erfundene Angaben bleiben möglich; die Zahlen sind Hinweise.

### S16

Server und Webserver laufen ohne Root-Rechte, der Programmcode ist nur lesbar; Abbilder und Pakete sind festgeschrieben; allgemeine Fehlermeldungen; die Wiederherstellung über die Schnittstelle ist entfernt (`restore.sh` bleibt); Abhängigkeiten aktualisiert.

### S17: Pfade

Sprachcode und Modulname aus Anfragen wurden teils ungeprüft zu Dateinamen. Angemeldete hätten damit Dateien außerhalb des Übersetzungsordners schreiben können, und über die Kategorienamen ließ sich auch ohne Anmeldung in anderen Ordnern lesen. **Behebung:** zentrale Prüfung aller Sprachcodes und Namen.

---

## Noch offen

| Punkt | Was zu tun ist |
|---|---|
| **PB Localizer** sendet die Adresse der Website standardmäßig | Voreinstellung in einer neuen Modulversion auf "aus" stellen |

## Datenschutz

**Gespeichert werden:** je Konto Benutzername, Name, E-Mail, Passwort (nur als Hash), Sprachen, Profilbild, verschlüsselte KI-Schlüssel; von Websites bei Bewertungen der Fingerabdruck einer Zufallskennung und, falls PB Localizer sie sendet, die Adresse (höchstens 90 Tage). Der Anwendungsserver speichert keine IP-Adressen in der Datenbank.

**Webserver-Protokolle:** Zur Abwehr von Angriffen und zur Fehlersuche speichert der Webserver vor dem Hub Adressen **sieben Tage** (berechtigtes Interesse, Art. 6 Abs. 1 Buchst. f DSGVO) in eigenen Dateien; das Zugriffsprotokoll hält vom Pfad nichts ab "?" fest, also keine Suchbegriffe. Das Fehlerprotokoll kann bei einer fehlgeschlagenen Suche den Suchbegriff enthalten. Der Webserver der Oberfläche (Container `client`) führt kein Zugriffsprotokoll; sein Fehlerprotokoll kennt die Adresse des Aufrufers nicht. Der Anwendungsserver hält Adressen weiter nur im Arbeitsspeicher, um Anfragen zu begrenzen. Vorlage, Löschregel und Anleitung liegen in `tools/front-webserver/`.

**Offen:** Zugriffe auf den Hub, die vor der Umstellung am 29.11.2026 protokolliert wurden, bleiben bis zu 14 Tage in den allgemeinen Protokollen; Namen und Bild-Adressen von Projektverantwortlichen sind personenbezogene Daten ohne eigenen Löschweg für Betroffene; eine Datenschutzerklärung sollte vor breiterer Nutzung geprüft werden.

## Lücken melden

Ein eigener Meldeweg ist noch einzurichten. Bis dahin bitte **nicht** in öffentlichen Tickets, sondern direkt an die Betreiber.
