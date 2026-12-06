# Verzeichnis der Verarbeitungstätigkeiten (Art. 30 DSGVO): PB Translation Hub

**Entwurf vom 29.11.2026.** Aus Code und Betriebsdokumentation zusammengestellt,
keine Rechtsberatung. Stellen in [eckigen Klammern] bitte ausfüllen.

## Verantwortlicher

[Name], [Anschrift], [E-Mail]. Kein Datenschutzbeauftragter benannt
[prüfen].

## Wo die Daten liegen

| Wo | Was | Rolle |
|---|---|---|
| Server im Rechenzentrum der Hetzner Online GmbH in Deutschland | Hub, Datenbank, Protokolle, tägliche Sicherung | Auftragsverarbeiter (Art. 28). Vertrag zur Auftragsverarbeitung: [abgeschlossen am …] |
| Eigener Rechner des Verantwortlichen | zweite Kopie der Sicherung | beim Verantwortlichen |

## Verarbeitungen

| Nr. | Verarbeitung und Zweck | Betroffene | Daten | Rechtsgrundlage | Löschung |
|---|---|---|---|---|---|
| 1 | Protokolle des Webservers: Angriffe abwehren, Fehler finden | alle, die den Hub aufrufen; Betreiber anfragender Websites | Adresse (IP), Zeit, Pfad, Status, Größe, Programmkennung; im Fehlerprotokoll auch Suchbegriffe | Art. 6 Abs. 1 f | 7 Tage (Einträge von vor dem 29.11.2026: bis zu 14 Tage in den allgemeinen Protokollen) |
| 2 | Anfragen begrenzen: Überlastung und Missbrauch verhindern | wie Nr. 1 | Adresse, nur im Arbeitsspeicher | Art. 6 Abs. 1 f | mit Ablauf des Zeitfensters, beim Zählschutz der Nutzungszählung mit dem Tageswechsel; spätestens beim Neustart |
| 3 | Konten der Redaktion: Anmelden, Übersetzen, Prüfen | angemeldete Personen | Benutzername, Name, E-Mail, Passwort-Hash, Rolle, Sprachen, Profilbild, verschlüsselter KI-Schlüssel, Bearbeitungsangaben (wer was geprüft oder übersetzt hat) | Art. 6 Abs. 1 b [oder f] | [Frist nach Ende des Kontos festlegen] |
| 4 | Benachrichtigungen an die Redaktion | angemeldete Personen, die sie einschalten | Push-Adresse und Schlüssel des Geräts, Bezeichnung | Art. 6 Abs. 1 a | bei Abmeldung oder wenn die Adresse ungültig wird |
| 5 | Bewertungen: eine Stimme je Website und Modul | Betreiber bewertender Websites | Fingerabdruck einer Zufallskennung, Modul, Sterne | Art. 6 Abs. 1 f | [Frist festlegen; derzeit keine] |
| 6 | Nutzungszählung PB Localizer | Betreiber anfragender Websites | Adresse der Website, falls das Modul sie sendet; Anzahl und Sprachen | Art. 6 Abs. 1 f [Einwilligung prüfen, solange das Modul sie voreingestellt sendet] | 90 Tage |
| 7 | Maintainer und Organisationen anzeigen | Maintainer von Projekten auf drupal.org (nicht bei ihnen selbst erhoben, Art. 14) | Name, Benutzername, Bild-Adresse, Profil-Adresse | Art. 6 Abs. 1 f | [Weg für Widerspruch und Löschung festlegen; derzeit keiner] |
| 8 | Sicherung: Wiederherstellung nach Ausfällen | wie Nr. 3 bis 7 | Datenbank, Übersetzungsdateien, Profilbilder | Art. 6 Abs. 1 f | Server: 14 Stände; eigener Rechner: 60 Stände |

## Empfänger außer dem Verantwortlichen und Hetzner

| Empfänger | Was ankommt | Drittland |
|---|---|---|
| Unsplash bzw. Picsum (Hintergrundbilder), nur wenn jemand „Foto“ wählt | Der Browser lädt das Bild selbst: Adresse (IP) und Browserangaben. Grundlage: eigene Wahl (Art. 6 Abs. 1 a) mit Hinweis in den Einstellungen | ja, möglich |
| Push-Dienste der Browserhersteller (nur Nr. 4) | Push-Adresse des Geräts, verschlüsselte Nachricht | ja, möglich |
| Google (Gemini), DeepL | Texte der Module zum Übersetzen; vorgesehen sind keine Angaben über Personen, Beschreibungen können Namen enthalten | je nach Dienst |

drupal.org und GitHub liefern dem Hub Daten; Angaben über Besucher oder Konten
sendet er ihnen nicht.

## Technische und organisatorische Maßnahmen

Verschlüsselte Verbindung (TLS); Passwörter nur als Hash; KI-Schlüssel
verschlüsselt; Dienste ohne Root-Rechte; Anwendung nur über den Webserver davor
erreichbar; Anfragebegrenzung; Protokolle des Hubs in eigenen Dateien mit
automatischer Löschung; tägliche Sicherung mit Prüfung;
Zugriff auf Server und Sicherungen nur durch [Personen]. Verschlüsselung der
Sicherung auf dem eigenen Rechner: [ja/nein].
