# PB Translation Hub: technische Dokumentation

Stand: 25.11.2026 · [English version](../en/README.md)

Der Hub ist ein Server, der öffentliche Angaben zu Drupal-Modulen von drupal.org liest, sie **übersetzen und von Menschen prüfen** lässt und um Daten **ergänzt** (Suche in mehreren Sprachen, Anwendungsfälle, Bewertungen, Trends, Angaben zu Projektverantwortlichen und Unterstützern). Zwei Drupal-Module nutzen ihn: **PB Localizer** (Erweiterung des Project Browsers) und **Project Store** (eigene Oberfläche).

## An das Project-Browser-Team

Diese Dokumentation legt offen, wie der Hub arbeitet, auch dort, wo er noch nicht gut genug ist:

- **jeden Zugriff auf drupal.org**, mit Takt, Kennung und den Stellen, an denen wir von den [API-Regeln](https://www.drupal.org/drupalorg/api) abweichen ([Kapitel 2](02-drupal-org.md)),
- **die Abläufe im Code**: wann der Hub was warum tut ([Kapitel 1](01-architektur.md)),
- **die Übersetzung** samt KI-Anweisung, Prüfungen und Grenzen ([Kapitel 3](03-uebersetzen.md), [Kapitel 4](04-sprachen.md)),
- **die gefundenen Sicherheitslücken, ihre Behebung und was offen ist** ([Kapitel 8](08-sicherheit.md)),
- **was der Betrieb braucht** und wie das mit Sprachen und Websites wächst ([Kapitel 10](10-anforderungen.md)).

Der Hub ersetzt den Project Browser nicht und ist nicht mit dem Project-Browser-Team abgestimmt. Er ist aus einem praktischen Bedarf entstanden: Modulbeschreibungen auf Deutsch. Was davon der Drupal-Gemeinschaft nützt und wo es am besten aufgehoben ist, möchten wir gemeinsam klären. Unsere Fragen stehen in [Kapitel 9](09-zusammenarbeit.md).

## Inhalt

| Kapitel | Für wen | Inhalt |
|---|---|---|
| [1. Architektur und Abläufe](01-architektur.md) | alle, ab "Abläufe" Entwickler | Entstehung, Bausteine, Zeitpläne, Zustände, Karte des Codes |
| [2. Umgang mit drupal.org](02-drupal-org.md) | Entwickler, Infrastruktur | jede Adresse, Auslöser, Takt, Fehlerverhalten, Abweichungen |
| [3. Übersetzen](03-uebersetzen.md) | Übersetzer und Entwickler | einfacher Arbeitsablauf, Glossar, KI-Vorübersetzung, Prüfungen |
| [4. Sprachen](04-sprachen.md) | alle | was heute geht, was eine neue Sprache kostet, Grenzen |
| [5. Suche, Store-Daten und Module](05-suche-store-module.md) | Entwickler | Rangfolge der Suche, Trends, Empfehlungen, Verhalten der Drupal-Module |
| [6. Daten und Schnittstellen](06-daten-und-api.md) | Entwickler | Datenmodell, öffentliche API mit Beispielen |
| [Alle API-Adressen](api-referenz.md) | Entwickler | vollständige Liste |
| [7. Betrieb und Entwicklung](07-betrieb.md) | Betreiber | Container, Einstellungen, Tests, Ausrollen, Sicherung |
| [8. Sicherheit](08-sicherheit.md) | Betreiber, Entwickler | gefundene Lücken, Behebung, offene Punkte |
| [9. Zusammenarbeit](09-zusammenarbeit.md) | Project-Browser-Team | Anknüpfungspunkte, Grenzen, offene Fragen |
| [10. Systemanforderungen und Wachstum](10-anforderungen.md) | Betreiber | heutiger Verbrauch, mehr Sprachen, mehr Websites |
| [11. Der Hub auf Cloudron](11-cloudron.md) | Betreiber | Ein-Container-Paket, MySQL statt MariaDB, Daten übernehmen |

## Kurz in Zahlen (25.11.2026)

| Kennzahl | Wert |
|---|---|
| Module im Katalog des Hubs | 63.156, davon 12.206 mit Drupal 11 oder neuer |
| Deutsche Übersetzungen (alle freigegeben) | 21.163 |
| Weitere Sprachen | nur Erprobung (zum Beispiel Französisch 9, davon 7 freigegeben) |
| Sprachcodes, die der Hub anbietet | 87 |
| Module im Store (Drupal 11) mit Übersetzung, laut Audit | 11.785 von 11.861 |
| Module mit Anwendungsfällen | 8.791, davon 8.774 auf Deutsch |
| Projektverantwortliche / Organisationen | rund 5.240 / 2.546 |
| Datenbank | rund 1 GB |
| Konten | 1 |
| Websites, die ihre Adresse gemeldet haben (30 Tage) | 3 |
| Automatisierte Tests des Servers | 144, alle bestanden (`node --test`) |

Die letzten drei Zeilen sagen ehrlich, wo das Projekt steht: **ein früher Stand mit wenig Nutzung, von einer Person betrieben.**

## Kleines Wörterbuch

| Begriff | Bedeutung |
|---|---|
| **Abgleich (Sync)** | Daten von drupal.org holen |
| **API, Schnittstelle** | feste Adresse, über die Programme Daten austauschen |
| **Container (Docker)** | abgeschlossenes Paket, in dem ein Teil des Servers läuft |
| **Freigabe, Review** | ein Mensch bestätigt eine Übersetzung |
| **Projektverantwortliche** | Personen, die für ein Modul verantwortlich sind |
| **Maschinenname** | technischer Kurzname eines Moduls, etwa `pathauto` |
| **Migration** | kontrollierter Umbau der Datenbank |
| **Token (KI)** | Recheneinheit, nach der KI-Dienste abrechnen |
| **Veraltet** | der englische Text hat sich seit der Übersetzung geändert |

## Dank

- **Tim Sharp** für den Vorschlag an die Drupal-Community, einen Project Browser im Stil von [flathub.org](https://flathub.org) anzubieten. Daraus entstand Project Store.
- **Marcus Johansson** für [agent-module-documentation](https://github.com/Drupal-AI/agent-module-documentation) (MIT), Quelle der Anwendungsfälle und Stichwörter, und für die [ausdrückliche Zustimmung](01-architektur.md#die-anwendungsfälle-herkunft-und-erlaubnis) zur Nutzung.
- **drupal.org** und die Menschen, die dessen Schnittstellen betreiben. Ohne sie gäbe es den Hub nicht.

## Über diese Dokumentation

Alle Angaben stammen aus dem Quellcode und der laufenden Installation. Wo etwas nicht gemessen oder nicht getestet wurde, steht es dabei. Zahlen sind Momentaufnahmen. Bildschirmfotos zeigen die deutsche Oberfläche; die [englische Fassung](../en/README.md) zeigt die englische.
