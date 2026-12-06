# 9. Zusammenarbeit mit dem Project Browser

[Zurück zur Übersicht](README.md)

Dieses Kapitel ist eine **Gesprächsgrundlage**. Nichts davon ist abgestimmt.

## Unser Ausgangspunkt

- Der Anstoß zur Oberfläche war [Tim Sharps Beobachtung](01-architektur.md#tim-sharps-ausgangsfrage), dass passende Module schwer zu finden sind.
- Der Project Browser ist der Weg, auf dem Drupal-Websites Module finden. Wir bauen **darauf** auf: PB Localizer ist eine Quelle für ihn und nutzt dessen Basisklasse für drupal.org.
- Project Store ist ein **Versuchsfeld für Oberfläche und Funktionen**. Er überschneidet sich mit dem Project Browser; das sagen wir offen.
- Einige Dinge, die uns wichtig sind, brauchen Daten, die **zentral** entstehen: geprüfte Übersetzungen, Suche in mehreren Sprachen, Bewertungen, Trends. Wo diese Zentrale liegt und wer sie betreibt, ist offen.

## Anknüpfungspunkte

| Baustein | Wie nutzbar heute | Was vorher nötig wäre |
|---|---|---|
| Übersetzte Modultexte | JSON je Modul und Sprache | Sammelabruf, stabile Version, Qualitätsregeln je Sprache, Kennzeichnung maschineller Texte |
| Übersetzte Kategorienamen | `GET /categories/names` | stabile Version |
| Suche und Filter | als Quelle bzw. Suchdienst | Lasttests, Datenschutz, bessere Sprachunterstützung |
| Anwendungsfälle | `GET /store/docs` | Prüfung durch Menschen oder klare Kennzeichnung |
| Projektverantwortliche, Unterstützer | `GET /store/projects` | besser direkt aus drupal.org-Schnittstellen |
| Trends | `GET /store/trending` | wäre bei drupal.org selbst am besten aufgehoben |
| Bewertungen | `POST /store/ratings` | Grundsatzentscheidung, Missbrauchsschutz, Moderation |
| Ideen der Oberfläche | Suchvorschläge, Anwendungsfälle in Treffern, Empfehlungen | gemeinsame Gestaltung |

## Mögliche Wege

| Weg | Vorteil | Preis |
|---|---|---|
| **A. Funktionen in den Project Browser tragen**, Hub nur als Datenquelle | eine Oberfläche | Abstimmung, Umbau |
| **B. Daten zu drupal.org bringen** (Projektverantwortliche, Trends, Anwendungsfälle) | weniger Abrufe, eine Quelle | Aufwand beim Infrastruktur-Team |
| **C. Hub als Gemeinschaftsdienst** (zum Beispiel bei der Drupal Association) | geklärte Verantwortung | Lizenz, Betrieb, Kosten, Härtung |
| **D. PB Localizer allein** als schlanke Ergänzung | sofort möglich | deckt nur Übersetzungen ab |

Die Wege schließen sich nicht aus.

## Was vorher unsere Hausaufgabe ist

1. Die [offenen Sicherheitspunkte](08-sicherheit.md#noch-offen) abschließen und den Hub unabhängig prüfen lassen.
2. Lizenz klären, Code in ein öffentliches Repository bringen.
3. Zugriffe auf drupal.org vereinheitlichen ([Abweichungen](02-drupal-org.md#abweichungen-und-was-wir-ändern-sollten)).
4. Code und Meldungen schrittweise auf Englisch umstellen.
5. Last auf dem laufenden Server beobachten ([Anforderungen](10-anforderungen.md)), zweite Person im Betrieb.
6. Voreinstellungen überdenken: `replace_project_browser` und das Senden der Website-Adresse.

## Fragen an das Project-Browser-Team

1. Welche dieser Funktionen fehlen euch oder euren Nutzern wirklich, und welche nicht?
2. Soll Mehrsprachigkeit im Project Browser selbst, in einer Quelle oder in drupal.org gelöst werden?
3. Welche Qualität muss eine Übersetzung haben, und darf sie maschinell vorübersetzt sein?
4. Wären Zusatzdaten über eine weitere Quelle (Plug-in) der richtige Anschluss? Was fehlt dafür in der Plug-in-Schnittstelle?
5. Wie steht ihr zu Bewertungen?
6. Wer sollte einen solchen Dienst betreiben?
7. Welche Überschneidung zwischen Project Store und Project Browser sollten wir abbauen?

## Fragen an das drupal.org-Infrastruktur-Team

1. Welcher Takt ist für JSON:API und `api-d7` gewünscht?
2. Gilt die robots.txt auch für diese Schnittstellen?
3. Sind Projektverantwortliche, Unterstützer, Profilbilder und Nutzungsverläufe als Felder denkbar?
4. Dürfen die `drupalorg-api`-Adressen von Dritten genutzt werden?
