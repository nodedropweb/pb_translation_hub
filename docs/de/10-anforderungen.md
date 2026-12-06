# 10. Systemanforderungen und Wachstum

[Zurück zur Übersicht](README.md) · Stand: 25.11.2026

**Kennzeichnung:** *gemessen* = am laufenden Hub oder an einer lokalen Kopie ermittelt. *Hochrechnung* = aus den Messungen abgeleitet, nicht erprobt.

## Heute (gemessen)

### Der Server

| Merkmal | Wert |
|---|---|
| Art | virtuelle Maschine (KVM) |
| Prozessor | 6 virtuelle Kerne (AMD Ryzen 7 3700X) |
| Arbeitsspeicher | 14 GB |
| Platte | 293 GB, davon 172 GB frei |
| System | Ubuntu 26.04, Docker 29, Docker Compose 5 |
| Nebenbei auf demselben Rechner | ein Mailserver und weitere Dienste (zusammen rund 18 Container) |
| Durchschnittliche Last | 0,07 (fast nichts) |

### Verbrauch des Hubs

| Teil | Arbeitsspeicher | Rechenzeit im Leerlauf |
|---|---|---|
| Datenbank (Puffer auf 1 GB eingestellt) | 1,2 bis 1,6 GB | unter 1 % |
| LanguageTool (Java, höchstens 1,5 GB Heap) | 1,7 GB | unter 5 % |
| Anwendungsserver | 80 bis 130 MB, Spitze in 14 Tagen 905 MB | unter 2 % |
| Webserver der Oberfläche | unter 10 MB | etwa 0 % |
| **Zusammen** | **rund 3 bis 3,5 GB** | |

| Plattenplatz | Größe |
|---|---|
| Datenbank | 2,0 GB |
| Dateien (Rohdaten, Anwendungsfälle, Übersetzungen) | rund 0,9 GB |
| Container-Abbilder | rund 2,2 GB |
| Tägliche Sicherung, 14 Stände zu je 145 MB | rund 2 GB |
| **Zusammen** | **rund 7 bis 8 GB**, dazu Sicherungen vor dem Ausrollen (je rund 0,3 GB) |

## Mindest- und empfohlene Ausstattung (Hochrechnung)

| Einsatz | Kerne | Arbeitsspeicher | Platte |
|---|---|---|---|
| Ausprobieren, eine Sprache, ohne LanguageTool | 2 | 4 GB | 20 GB |
| **Eine Sprache im Betrieb** | **2 bis 4** | **6 GB** | **20 GB** |
| Bis etwa 5 Sprachen, einige hundert Websites | 4 | 8 GB | 40 GB |
| Heutiger Server | 6 | 14 GB (geteilt) | 293 GB |

Außerdem nötig: Docker mit Compose, ein Webserver mit TLS davor, ausgehende Verbindungen zu drupal.org (und je nach Nutzung Gemini, DeepL, GitHub, Unsplash).

## Mehr Sprachen

### Was eine vollständig gepflegte Sprache belegt (gemessen an Deutsch, 21.163 Module)

| Bestandteil | Größe |
|---|---|
| Übersetzungen | 73 MB |
| Verlauf (frühere Fassungen) | 64 MB |
| Suchindex samt Volltextindex | rund 290 MB |
| Anwendungsfälle | 29 MB |
| Ausgelieferte Dateien | 101 MB |
| **Zusammen** | **rund 0,55 GB** |

Beschränkt man eine Sprache auf die rund 12.000 Module im Store (Drupal 11), sind es etwa **0,35 GB**.

### Hochrechnung

| Vollständige Sprachen | Datenbank | Platte gesamt, mit 14 Sicherungen | Datenbankpuffer | Arbeitsspeicher empfohlen | Täglicher Neubau des Suchindex |
|---|---|---|---|---|---|
| 1 (heute) | 1,7 GB | 8 GB | 1 GB | 6 GB | unter 1 min (gemessen: 40 bis 53 s) |
| 5 | 3,5 GB | 15 GB | 2 GB | 8 GB | etwa 2 min |
| 10 | 6 GB | 22 GB | 3 GB | 12 GB | etwa 3 min |
| 25 | 13 GB | 45 GB | 6 GB | 16 GB | etwa 6 min |
| 50 | 24 GB | 80 GB | 10 GB | 32 GB | etwa 12 min |
| 87 (alle Codes) | 41 GB | 130 GB | 16 GB | 48 GB oder eigener Datenbankserver | etwa 20 min |

Nur die Zeile "heute" ist gemessen. Die übrigen rechnen linear weiter; in Wirklichkeit braucht nicht jede Sprache gleich viel Puffer, dafür können Volltextindizes bei vielen Sprachen überproportional langsam werden. **Ab etwa 25 aktiven Sprachen** sollte man messen, ob eine eigene Suchmaschine sinnvoll ist. Für Sprachen ohne Wortzwischenräume ist sie vermutlich schon vorher nötig ([Grenzen](04-sprachen.md#bekannte-grenzen-für-andere-sprachen)).

### Was sonst mit den Sprachen wächst

| Punkt | Heute | Wirkung |
|---|---|---|
| Vorübersetzung mit KI | **gemessen:** rund 2,5 s je Modul bei zwei gleichzeitigen Anfragen | ein Store-Umfang (12.000 Module) dauert etwa **8 bis 9 Stunden**; Aufträge laufen nacheinander, 10 Sprachen also rund 4 Tage am Stück |
| LanguageTool | lädt jede Sprache erst bei Bedarf | bei vielen gleichzeitig genutzten Sprachen den Heap auf 2 bis 3 GB erhöhen |
| Sicherung | 145 MB je Stand | je Sprache grob 40 MB mehr (Hochrechnung) |
| Wiederherstellung | **gemessen:** rund 5 Minuten für den heutigen Stand | wächst etwa mit der Datenbank |
| Menschen | | der eigentliche Engpass, siehe [Aufwand je Sprache](04-sprachen.md#was-eine-sprache-an-arbeit-bedeutet) |

## Mehr Websites

### Werden die Zugriffe protokolliert?

**Ja, an drei Stellen**, aber nirgends als fertige Auswertung der Last:

| Quelle | Erfasst | Nicht erfasst | Aufbewahrung |
|---|---|---|---|
| Protokoll des Webservers davor | **jede Anfrage** mit Zeit, Adresse (IP), Pfad ohne Teil ab "?", Status, Größe, Programmkennung | Antwortzeiten, Suchbegriffe | 7 Tage |
| Seite "Installationen" | nur PB Localizer (Übersetzungen, Kategorienamen), je gemeldeter Website und Tag | **alle Anfragen von Project Store** | 90 Tage |
| Reiter "Läufe" | Arbeitsspeicher, Rechenzeit, Datenbankgröße, Plattenplatz alle 5 Minuten | Anfragen | 14 Tage |

Der Webserver davor protokolliert den Hub in eigenen Dateien, ohne Suchbegriffe im Zugriffsprotokoll, und löscht nach sieben Tagen (siehe [Sicherheit](08-sicherheit.md)). Das Protokoll enthält volle IP-Adressen; das gehört in die Datenschutzerklärung. Der Webserver der Oberfläche (Container `client`) führt kein Zugriffsprotokoll. Für eine echte Lastübersicht fehlen Antwortzeiten und eine Auswertung je Adresse und Sprache.

### Tatsächliche Last (gemessen, 11. bis 25.11.2026)

| Kennzahl | Wert |
|---|---|
| Anfragen der Module in 14 Tagen | rund 31.000, **darin viele eigene Tests** |
| Verschiedene Absender je Tag | höchstens 10 |
| Spitze | 103 je Sekunde, 1.513 je Minute (überwiegend eigene Prüfläufe) |
| Anteile | drei Viertel Übersetzungsdateien (je rund 3 KB), danach Projektangaben, Suche (je rund 18 KB), Anwendungsfälle |

### Belastbarkeit (gemessen an einer lokalen Kopie mit fast vollem Datenbestand)

Testrechner: 32 Threads, 62 GB, **deutlich stärker als der Live-Server**. Je Abfrageart einzeln, 10 und 40 gleichzeitige Anfragen, keine Fehler.

| Abfrage | Anfragen je Sekunde | Antwortzeit (95 %) bei 40 gleichzeitig | Grob geschätzt auf dem Live-Server |
|---|---|---|---|
| Übersetzungsdatei | rund 1.200 | 41 ms | 250 bis 400 |
| Projektangaben (12 Module) | 700 bis 790 | 73 ms | 150 bis 250 |
| Anwendungsfälle (12 Module) | rund 850 | 60 ms | 170 bis 280 |
| Anzahl je Kategorie | 150 bis 260 | 235 ms | 40 bis 80 |
| **Suche** | **53 bis 87** | **675 ms** | **15 bis 30** |

Die Spalte "Live" ist eine Schätzung (ein Viertel bis ein Drittel); am Live-Server wurde bewusst kein Lasttest gefahren.

Beim Test fiel ein alter Fehler auf und ist behoben: Der Webserver der Oberfläche öffnete für jede Anfrage eine neue Verbindung und antwortete ab einigen hundert Anfragen je Sekunde mit Fehlern.

### Hochrechnung

**Annahme** (nicht gemessen): Eine aktiv genutzte Website erzeugt an einem Arbeitstag rund 1.000 Anfragen an den Hub, die Spitze liegt beim Zehnfachen des Durchschnitts. Die Module speichern Antworten selbst zwischen (Project Store 1 bis 24 Stunden).

| Aktive Websites | Anfragen je Tag | im Mittel je Sekunde | Spitze | Einschätzung |
|---|---|---|---|---|
| 4 | 4.000 | 0,05 | 1 | unmerklich |
| 60 | 60.000 | 0,7 | 7 | problemlos |
| 1.000 | 1 Mio. | 12 | 120 | mit dem heutigen Server plausibel; Suche beobachten |
| 10.000 | 10 Mio. | 120 | 1.200 | **nicht mehr mit diesem Aufbau:** Zwischenspeicher oder CDN für Übersetzungen, mehr Kerne, Suche auslagern |

Mehr Websites kosten vor allem **Rechenzeit**, mehr Sprachen vor allem **Speicher und Platte**.

### Eingebaute Begrenzung

Ohne Anmeldung je Adresse: 2.400 Anfragen je Minute, davon 300 Suchen und 240 Listenabfragen. Das liegt über allem, was bisher gemessen wurde, und ist einstellbar (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_SEARCH_PER_MINUTE`, `RATE_LIMIT_LISTS_PER_MINUTE`). Hosting-Anbieter, bei denen viele Websites dieselbe Adresse haben, könnten höhere Werte brauchen.

## Empfohlene nächste Schritte für Wachstum

1. Antwortzeiten im Webserver mitprotokollieren und wöchentlich auswerten.
2. Project Store in die Nutzungszählung aufnehmen (oder aus dem Protokoll zählen, ohne Adressen zu speichern).
3. Übersetzungsdateien mit `Cache-Control` ausliefern, damit ein CDN sie halten kann.
4. Sammelabruf für Übersetzungen anbieten (weniger Anfragen je Seite).
5. KI-Aufträge je Sprache parallel laufen lassen.
6. Vor der fünften aktiven Sprache und vor einigen hundert Websites erneut messen.
