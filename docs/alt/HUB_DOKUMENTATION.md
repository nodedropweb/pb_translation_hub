# PB Translation Hub: Was der Server macht und warum

Stand: 25.11.2026. Geschrieben für Menschen, die den Hub nicht kennen. Alle Angaben stammen aus dem Quellcode und von der laufenden Installation. Zahlen sind Momentaufnahmen.

**Inhalt:** [Überblick](#1-in-einem-absatz) · [Entstehung](#2-wie-es-dazu-kam) · [Warum ein Server](#3-warum-es-dafür-einen-server-braucht) · [Aufbau](#4-das-große-bild) · [Rollen](#5-wer-darf-was) · [Lebensweg einer Übersetzung](#6-der-lebensweg-einer-übersetzung) · [Funktionen](#7-alle-funktionen-im-einzelnen) · [Automatik](#8-was-von-allein-passiert) · [Schnittstellen](#9-schnittstellen-für-websites) · [Daten](#10-welche-daten-der-hub-hält) · [Externe Dienste](#11-externe-dienste-und-abhängigkeiten) · [Datenschutz](#12-datenschutz-in-kürze) · [Betrieb](#13-betrieb) · [Grenzen](#14-stand-grenzen-und-offene-punkte) · [Project Browser](#15-ansatzpunkte-für-den-project-browser) · [Wörterbuch](#16-kleines-wörterbuch)

---

## 1. In einem Absatz

Der **PB Translation Hub** ist ein Server, der die öffentlichen Angaben zu Drupal-Modulen von drupal.org sammelt, sie **übersetzen und von Menschen prüfen** lässt und um Dinge **ergänzt, die drupal.org nicht liefert** (zum Beispiel eine mehrsprachige Suche, Bewertungen, Anwendungsfälle). Drupal-Websites fragen diese Daten über zwei Module ab: **PB Localizer** (übersetzt den Project Browser) und **Project Store** (eigene Oberfläche im Stil eines App-Stores). Fällt der Hub aus, funktionieren beide Module weiter, nur ohne seine Zusatzdaten.

---

## 2. Wie es dazu kam

1. **Der Anlass: deutsche Projektbeschreibungen.** Die Modulbeschreibungen auf drupal.org sind englisch. Gewünscht waren deutsche Texte direkt im Project Browser.
2. **Das erste Modul: PB Localizer** (`pb_localizer`). Es arbeitet als Erweiterung (Plug-in) des Project Browsers und legt Übersetzungen über die Daten von drupal.org. Dafür brauchte es eine zentrale Stelle, an der die Übersetzungen entstehen und geprüft werden: den Hub. Seit Version 2.0 übersetzt PB Localizer nicht mehr selbst auf der Website, sondern holt die Texte nur noch ab; das Übersetzen ist in den Hub gewandert.
3. **Die Erweiterung: Project Store** (`project_store`). **Tim Sharp** schlug der Drupal-Community vor, einen Project Browser im Stil der Website [flathub.org](https://flathub.org) anzubieten. Statt etwas Neues zu bauen, wurde der vorhandene Hub um die Daten erweitert, die eine solche Oberfläche braucht. Project Store ist ein eigenständiges Modul und braucht den Project Browser nicht.

Der Hub ist für den **Drupal e. V.** entstanden, damit der Einstieg in Drupal deutlich zugänglicher wird. Leitgedanke: *"Can't read, won't buy"* (wer etwas nicht in seiner Sprache versteht, entscheidet sich oft dagegen).

---

## 3. Warum es dafür einen Server braucht

Ein Modul läuft auf einer einzelnen Website. Die folgenden Aufgaben brauchen eine zentrale Stelle, weil sie entweder nur **einmal für alle** erledigt werden sollten oder **Daten über Zeit oder über viele Websites** sammeln.

| Aufgabe | Warum nicht allein im Modul |
|---|---|
| Übersetzen und prüfen | Jede Übersetzung entsteht einmal, wird einmal geprüft und steht dann allen Websites zur Verfügung. Ohne Zentrale müsste jede Website selbst übersetzen, selbst bezahlen und selbst prüfen. |
| Gemeinsame Redaktion | Übersetzer und Prüfer brauchen Konten, Rollen, eine Warteschlange und ein Glossar. |
| Suche in mehreren Sprachen | Der Hub baut einen eigenen Suchindex über alle Module mit Übersetzungen, Synonymen und Gewichtung. Die Volltextsuche von drupal.org kennt nur die englischen Texte. |
| Bewertungen | Eine Durchschnittsnote entsteht erst aus den Stimmen vieler Websites. |
| Trends ("gerade gefragt") | drupal.org nennt nur den aktuellen Installationsstand. Ein Zuwachs entsteht erst, wenn jemand die Werte regelmäßig speichert. |
| Maintainer und Organisationen | Sie müssen langsam und rücksichtsvoll von drupal.org gelesen werden (mindestens 10 Sekunden zwischen zwei Abrufen). Das geht einmal zentral, aber nicht von tausenden Websites aus. |
| Anwendungsfälle | Rund 176.000 Einträge aus einem fremden Projekt werden eingelesen und übersetzt. |
| Pflege von Hand | Empfehlungen, Kategorietexte, Korrekturen und fehlende Angaben werden von Redakteuren an einer Stelle gepflegt. |

---

## 4. Das große Bild

```mermaid
flowchart LR
  subgraph Websites["Drupal-Websites"]
    L["PB Localizer<br/>(im Project Browser)"]
    S["Project Store"]
  end
  subgraph Hub["PB Translation Hub (ein Server, Docker)"]
    N["Webserver<br/>HTTPS"]
    C["Weboberfläche<br/>für das Team"]
    A["Anwendungsserver<br/>(Node.js)"]
    D[("Datenbank<br/>MariaDB")]
    F["Übersetzungsdateien<br/>(JSON)"]
    T["LanguageTool<br/>Rechtschreibung"]
  end
  subgraph Extern["Externe Dienste"]
    O["drupal.org"]
    G["Google Gemini"]
    P["DeepL"]
    H["GitHub:<br/>agent-module-documentation"]
    U["Unsplash (Hintergründe)"]
    W["Push-Dienste"]
  end
  L --> N
  S --> N
  N --> C
  N --> A
  C --> A
  A --> D
  A --> F
  A --> T
  A --> O
  A --> G
  A --> P
  A --> H
  A --> U
  A --> W
  Websites -. "holen die Grunddaten auch direkt" .-> O
```

| Baustein | Aufgabe in einfachen Worten |
|---|---|
| **Webserver** | Nimmt Anfragen aus dem Internet verschlüsselt (HTTPS) entgegen. |
| **Weboberfläche** | Die Seiten, auf denen das Team arbeitet. Sie lässt sich wie eine App installieren. |
| **Anwendungsserver** | Das Herz: beantwortet Anfragen, führt die Regeln aus und startet die automatischen Läufe. |
| **Datenbank** | Speichert Module, Übersetzungen, Konten und alle Zusatzdaten. |
| **Übersetzungsdateien** | Jede Übersetzung liegt zusätzlich als Datei vor und wird so an die Websites ausgeliefert. |
| **LanguageTool** | Prüft Rechtschreibung und Grammatik auf dem eigenen Server; der Text geht an keinen fremden Dienst. |

---

## 5. Wer darf was

| Wer | Anmeldung | Darf |
|---|---|---|
| **Website mit Modul** | nein | Freigegebene Übersetzungen, Kategorienamen, Suche und Store-Daten lesen; Bewertungen abgeben. |
| **Übersetzer** | ja | Module ansehen, übersetzen und speichern (landet im Review), KI- und DeepL-Übersetzung mit eigenem Schlüssel, Glossar lesen, Rechtschreibprüfung. |
| **Reviewer** | ja | Zusätzlich freigeben, Glossar pflegen, Kategorien übersetzen, Audit, Store-Bereich pflegen. |
| **Admin** | ja | Zusätzlich Benutzer verwalten, Einstellungen, Läufe steuern, Zeitplan, Installationen ansehen, Sicherungen einspielen (nur über die Schnittstelle). |

Neue Konten sind **gesperrt**, bis ein Admin sie freischaltet. Die Registrierung lässt sich ganz abschalten. Anmeldeversuche sind begrenzt.

Hinweis: Einige technische Aktionen (zum Beispiel einen Abgleich mit drupal.org starten) sind derzeit für jedes freigeschaltete Konto möglich, auch wenn die Oberfläche das anders nahelegt. Siehe Abschnitt 14.

---

## 6. Der Lebensweg einer Übersetzung

```mermaid
flowchart LR
  A["Abgleich mit drupal.org<br/>holt das Modul"] --> B["Fehlend"]
  B --> C["Übersetzen<br/>KI, DeepL oder von Hand"]
  C --> D["Im Review"]
  D -->|"Reviewer gibt frei"| E["Freigegeben<br/>wird ausgeliefert"]
  D -->|"überarbeiten"| C
  E -->|"englischer Text ändert sich"| G["Veraltet"]
  G --> C
  E -->|"Freigabe zurückziehen"| D
```

Wichtig:

- **Ausgeliefert wird nur, was freigegeben ist.** Websites ohne Anmeldung sehen nichts anderes.
- Jedes Speichern ohne Freigabe setzt die Übersetzung wieder auf **"Im Review"**. Das gilt auch, wenn Gemini oder DeepL ein bereits freigegebenes Modul neu übersetzen: Es wird bis zur neuen Freigabe nicht mehr ausgeliefert. Gemini legt die alte Fassung vorher als frühere Version ab, DeepL derzeit nicht ([Vorschläge](#73-vorschläge-vier-verschiedene-dinge)).
- **"Veraltet"** erkennt der Hub an einem Fingerabdruck (Prüfsumme) des englischen Textes zum Zeitpunkt der Übersetzung.

---

## 7. Alle Funktionen im Einzelnen

### 7.1 Modulkatalog und Abgleich mit drupal.org (Seite "Sync")

![Seite „Synchronisierung“: letzter Abgleich, Schnell-Abgleich, Zeitplan und Voll-Abgleich.](images/03-sync.png)

*Seite „Synchronisierung“: letzter Abgleich, Schnell-Abgleich, Zeitplan und Voll-Abgleich.*

| Funktion | Was passiert |
|---|---|
| **Voll-Abgleich** | Liest alle veröffentlichten Module seitenweise ein. Nach Unterbrechung geht es an der Stelle weiter. |
| **Schnell-Abgleich** | Liest nur Module, die sich seit einem Zeitpunkt geändert haben. |
| **Zeitplan** | Läuft standardmäßig täglich um 04:00 Uhr (deutsche Zeit). Wahlweise an einem Wochentag als Voll-Abgleich. Verpasste Termine werden bis zu 3 Stunden später nachgeholt. |
| **Einzelnes Modul** | Holt ein Modul sofort, etwa ein ganz neues. |
| **Prioritätsliste** | Liest eine feste Liste bevorzugter Module ein. Nur noch über die Schnittstelle; in der Oberfläche nicht mehr vorhanden. |
| **Übersetzungsdateien einlesen** | Überträgt die Dateien in die Datenbank, zum Beispiel nach einer Wiederherstellung. |
| **Änderungsprotokoll** | Merkt sich neue Module, geänderte Beschreibungen und veraltet gewordene Übersetzungen. Daraus entstehen die Wochenkurven unter "Analytics". |

Der Hub fragt drupal.org **nacheinander und mit Pausen** ab, wartet bei Überlastung länger und gibt sich ehrlich zu erkennen.

### 7.2 Übersetzen (Startseite und Editor)

![Startseite: Modulliste mit Filtern und dem Stand je Drupal-Version.](images/01-modulliste.png)

*Startseite: Modulliste mit Filtern und dem Stand je Drupal-Version.*

- **Modulliste** mit Suche und Filtern: Alle, Fehlend, Review, Veraltet, Freigegeben, Übersetzt, dazu nach Drupal-Version. Module lassen sich **ignorieren**, also aus den Listen nehmen (derzeit nur über die Schnittstelle).
- **Editor:** Original und Übersetzung nebeneinander, visuell oder als HTML. Titel (Modulname) ist gesperrt, damit er englisch bleibt. Kurzbeschreibung, Beschreibung und Bildbeschreibungen (Alt-Texte) werden übersetzt. Frühere Versionen lassen sich vergleichen (siehe 7.3).

![Review-Editor](images/02-editor.png)

*Der Editor: links das englische Original, rechts die Übersetzung. Oben die Glossar-Begriffe und Hinweise zur Rechtschreibung, unten KI, DeepL, Speichern und Freigeben.*

- **Glossar:** legt fest, wie Fachbegriffe übersetzt werden. Der Editor zeigt verwendete und fehlende Begriffe; die Gemini-Übersetzung bekommt die passenden Begriffe mitgegeben (DeepL nicht).
- **Rechtschreibung und Grammatik** über LanguageTool.
- **KI-Übersetzung mit Google Gemini:** einzeln, in Mengen mit Kostenschätzung, oder als **Warteschlange** im Hintergrund (zwei Module gleichzeitig, höchstens 2.000 je Auftrag). Sie läuft ohne geöffneten Browser, übersteht Neustarts und pausiert bei Mengenlimit oder ungültigem Schlüssel. Pausieren, fortsetzen, abbrechen, Fehlgeschlagene wiederholen.
- **Schutz gegen verkürzte KI-Texte:** Code-Blöcke werden vor dem Senden herausgenommen und unverändert wieder eingesetzt; danach prüft der Hub Umfang und Aufbau und versucht es notfalls erneut.
- **DeepL:** Übersetzung je Modul, mit Anzeige des Verbrauchs.
- **Eigene Schlüssel:** Jede Person hinterlegt ihren eigenen Gemini- oder DeepL-Schlüssel und trägt die Kosten selbst. Es gibt keinen gemeinsamen Schlüssel. Gespeichert werden sie verschlüsselt. Eine eigene KI-Anweisung (Prompt) ist möglich.

### 7.3 Vorschläge: vier verschiedene Dinge

Das Wort "Vorschlag" meint im System vier Dinge, die nichts miteinander zu tun haben.

| Was | Wo man es sieht | Wer erzeugt es | Ändert es etwas von allein? |
|---|---|---|---|
| **A. Frühere Versionen und Vorschläge** | Editor des Hubs, ganz unten | entsteht beim Speichern und Übersetzen | Nein |
| **B. Suchvorschläge** | Project Store, beim Tippen ins Suchfeld | wird bei jeder Eingabe neu zusammengestellt | Nein |
| **C. Anwendungsfälle** | Modulseite und Suche im Project Store | KI eines fremden Projekts, vom Hub übersetzt | Nein, siehe [7.7](#77-der-store-bereich-seite-store-daten) |
| **D. Vorschläge für Unterstützer** | Store-Daten, Bearbeiten eines Projekts | der Hub liest sie aus dem englischen Beschreibungstext | Nein |

#### A. Frühere Versionen und Vorschläge (Editor)

Es ist in erster Linie ein **Verlauf** der Übersetzung eines Moduls je Sprache. Neue Einträge entstehen so:

| Anlass | Eintrag |
|---|---|
| Speichern ohne Freigabe | der gespeicherte Text, Art `manual` |
| Übersetzen mit Gemini (einzeln, in Mengen, Warteschlange) | zuerst die bisherige Fassung als `manual` (falls sie noch nicht im Verlauf steht), dann der neue Text als `ai` |
| Übersetzen mit DeepL | nur der neue Text, Art `deepl` |
| Freigeben | **kein** Eintrag |
| Über die Schnittstelle | ein Programm kann einen Eintrag hinzufügen, ohne die Übersetzung zu ändern (die Oberfläche bietet das nicht an) |

![Liste der früheren Versionen mit geöffnetem Vergleich.](images/12-vorschlaege.png)

*Zwei Einträge und der geöffnete Vergleich: Rot und durchgestrichen steht nur im Vorschlag, Grün steht nur im Editor.*

So arbeitet man damit:

1. Im Editor ganz unten **"Frühere Versionen & Vorschläge"** öffnen. Der neueste Eintrag steht oben, mit Name, Art und Zeitpunkt.
2. **"Vergleichen"** zeigt die Unterschiede zwischen diesem Eintrag und dem Text, der gerade im Editor steht (Kurzbeschreibung und Beschreibung). "Keine Unterschiede" heißt: Beide sind gleich.
3. **"Übernehmen"** kopiert Kurzbeschreibung und Beschreibung in den Editor, den Titel nur, wenn er entsperrt ist. **Gespeichert wird dabei nichts.** Erst "Speichern" (geht ins Review) oder "Freigeben" macht die Änderung wirksam.

Gut zu wissen:

- **Name und Art nennen den Auslöser, nicht immer den Urheber.** Eine vor der Gemini-Übersetzung gesicherte alte Fassung erscheint als `manual` unter dem Namen der Person, die die Übersetzung gestartet hat, auch wenn der alte Text ursprünglich von einer KI stammte.
- **Der Verlauf ist nicht lückenlos.** Ein Text, der direkt freigegeben wurde, steht nicht darin. Überschreibt DeepL oder ein späteres Speichern eine solche Fassung, ist sie im Editor nicht mehr zu finden. Vor DeepL auf einem freigegebenen Modul hilft es, den Text anderweitig zu sichern.
- Alt-Texte der Bilder werden im Verlauf nicht gespeichert.
- Einträge lassen sich nur über die Schnittstelle löschen (eigene, als Admin alle).

#### B. Suchvorschläge im Project Store

Ab dem zweiten Zeichen erscheint kurz nach der letzten Eingabe eine Liste unter dem Suchfeld:

| Gruppe | Inhalt |
|---|---|
| **Module** | bis zu 5 passende Module, die beliebtesten zuerst, unter Beachtung der gewählten Filter |
| **Anwendungsfälle** | bis zu 3, aus genau diesen Modulen, je Modul der am besten passende; gekennzeichnet als "Automatisch erzeugt" |
| **Kategorien** | bis zu 2, deren Name den Suchtext enthält |
| **Alle Ergebnisse anzeigen** | startet die vollständige Suche |

Die Module erscheinen zuerst, die Anwendungsfälle folgen, sobald sie geladen sind. Pfeiltasten wählen aus, Eingabetaste öffnet, Esc schließt. Ohne Auswahl startet die Eingabetaste die normale Suche. Die Liste ist auch für Screenreader ausgezeichnet.

![Suchvorschläge im Project Store zum Wort "weiterleitung".](images/13-store-suchvorschlaege.png)

*Suchvorschläge zu "weiterleitung": Module und passende Anwendungsfälle.*

#### C. Anwendungsfälle

Kurze Sätze zur Frage "Wofür kann ich dieses Modul nutzen?". Sie erscheinen auf der Modulseite im Project Store, in Suchtreffern und in den Suchvorschlägen. Sie entstehen **nicht** aus dem Verhalten der Nutzer, sondern kommen fertig aus dem Projekt von Marcus Johansson, sind KI-erzeugt und nicht gegengelesen. Herkunft und Pflege beschreibt [7.7](#77-der-store-bereich-seite-store-daten).

#### D. Vorschläge für Unterstützer

drupal.org hat in der Schnittstelle kein Feld dafür, viele Beschreibungen nennen Sponsoren aber im Text. Öffnet ein Redakteur ein Projekt, sucht der Hub nach Listen hinter Stichwörtern wie "sponsored by" oder "supporters" und bietet die Namen als Knöpfe an (höchstens 15, frühere als solche markiert). Es wird nichts abgerufen und nichts geprüft. Ein Klick übernimmt den Namen: Gibt es die Organisation schon, wird sie verwendet, sonst **sofort neu angelegt**. Dem Projekt zugeordnet ist sie erst nach dem Speichern.

### 7.4 Qualitätskontrolle (Seite "Audit")

![Audit-Dashboard: Abdeckung der Module im Store, Lücken nach Beliebtheit und Kategorie.](images/04-audit.png)

*Audit-Dashboard: Abdeckung der Module im Store, Lücken nach Beliebtheit und Kategorie.*

Das Audit prüft **freigegebene** Übersetzungen von Modulen ab Drupal 10. Die Treffer sind Hinweise für Menschen.

| Prüfung | Frage |
|---|---|
| Titel | Ist der Titel der englische Modulname? Gehört die Übersetzung überhaupt zu diesem Modul? |
| Modulnamen | Stehen Modul- und Maschinennamen unverändert im Text? |
| Links | Sind alle Linkziele erhalten? |
| Glossar | Wurden die vereinbarten Begriffe verwendet? |
| Vollständigkeit | Ist die Übersetzung gekürzt? |
| Code-Auszeichnung | Stehen Befehle und Code richtig ausgezeichnet und unübersetzt? |
| HTML-Struktur | Sind alle HTML-Elemente richtig geschlossen? |

Treffer werden nach Aufwand sortiert: **automatisch** korrigierbar, **zu entscheiden**, **von Hand**. Korrekturen laufen nur auf Klick; vorher entsteht eine **Sicherung**, die sich rückgängig machen lässt. Auf Wunsch klärt die KI unklare Zuordnungen. Das **Dashboard** zeigt, wie viel von dem, was der Store anzeigt, übersetzt ist, und kann fehlende Module in die Warteschlange stellen.

### 7.5 Kategorien (Seite "Kategorien")

![Kategorienamen je Sprache.](images/05-kategorien.png)

*Kategorienamen je Sprache.*

Die Modulkategorien von drupal.org werden je Sprache übersetzt und an beide Module ausgeliefert.

### 7.6 Auswertungen (Seite "Analytics")

![Analytics: Übersetzungsstand, je Drupal-Version und je Woche.](images/06-analytics.png)

*Analytics: Übersetzungsstand, je Drupal-Version und je Woche.*

Fortschritt je Sprache, Abdeckung je Drupal-Version und je Woche: neue bzw. geänderte Module und veraltet gewordene Übersetzungen.

### 7.7 Der Store-Bereich (Seite "Store-Daten")

![Store-Daten, Reiter „Lücken“, mit laufendem Abruf der Maintainer.](images/07-store-luecken.png)

*Store-Daten, Reiter „Lücken“, mit laufendem Abruf der Maintainer.*

Alles, was Project Store zusätzlich zu drupal.org anzeigt.

| Reiter | Funktion |
|---|---|
| **Lücken** | Zeigt, welche Angaben bei beliebten Modulen fehlen. |
| **Projekte** | Angaben je Modul pflegen: Maintainer, Unterstützer, Links, Bilder, Lizenz, Kurztext je Sprache, ausblenden. Schlägt Unterstützer aus dem Beschreibungstext vor. |
| **Personen** | Maintainer mit Profil und Bild-Adresse. |
| **Organisationen** | Unterstützende Organisationen mit Logo, Sitz, Webseite und Kurzprofil. |
| **Empfehlungen** | Große Kacheln auf der Startseite des Stores. Von Hand gesetzte stehen vorn; der Hub füllt täglich mit zufällig gewählten Modulen auf (mit Mindestanforderungen, höchstens zwei je Kategorie). Neu würfeln möglich. |
| **Kategorien** | Beschreibungstexte der Kategorien. |
| **Bewertungen** | Stimmen ansehen und Missbrauch ausblenden. Ein Durchschnitt erscheint erst ab 5 Stimmen. |
| **Suche** | Stand des Suchindex, Synonyme pflegen, neu aufbauen. |
| **Anwendungsfälle** | "Wofür kann ich das nutzen?": übersetzen lassen und Kosten schätzen. |
| **Läufe** | Automatische Abrufe bei drupal.org ein- und ausschalten, Zeitfenster und Tempo einstellen, Fortschritt sehen, Tagesbericht aufs Handy. |


![Empfehlungen](images/08-store-empfehlungen.png)

*Automatische Empfehlungen mit Mindestanforderungen und der Auswahl des Tages.*

![Suche](images/09-store-suche.png)

*Suchindex, Probesuche und Synonyme.*

**Suche.** Eigener Index je Sprache. Treffer im Titel und Kurznamen zählen am meisten, ein genauer Name steht oben, Synonyme helfen beim Finden. Filter: von der Sicherheitsabdeckung erfasst, gepflegt, in aktiver Entwicklung; dieselben Filter gelten für die Zahlen je Kategorie. Neuaufbau täglich, Änderungen alle 10 Minuten.

**Anwendungsfälle und Stichwörter** stammen aus dem Projekt [agent-module-documentation](https://github.com/Drupal-AI/agent-module-documentation) von **Marcus Johansson** (MIT-Lizenz). Sie sind **automatisch von einer KI erzeugt und nicht gegengelesen**, und so werden sie gekennzeichnet. Der Hub übersetzt sie. Von Hand korrigierte Übersetzungen überschreibt die KI nie (die Korrektur geht derzeit nur über die Schnittstelle, eine Eingabemaske fehlt). Das Einlesen neuer Stände wird von Hand gestartet.


![Anwendungsfälle übersetzen](images/10-store-anwendungsfaelle.png)

*Massenübersetzung der Anwendungsfälle mit Kostenschätzung.*

![Läufe](images/11-store-laeufe.png)

*Reiter „Läufe“: Tagesbericht, Verbrauch des Servers und Nachricht aufs Handy.*

**Maintainer und Organisationen** liest der Hub selbstständig von drupal.org, mit mindestens 10 Sekunden Abstand. Bei einer Bremse (Überlastung oder Sperre) pausiert er 15 Minuten bis 6 Stunden. **Von Hand gepflegte Angaben werden nie überschrieben.**

**Trends.** Die Installationszahlen werden etwa wöchentlich gespeichert (drupal.org veröffentlicht sie wöchentlich) und 120 Tage aufbewahrt.

**Bewertungen.** Gespeichert werden Modul, Sterne und der Fingerabdruck einer zufälligen Kennung der Website. Keine Adresse, kein Name, keine IP-Adresse. Begrenzt auf 60 Stimmen je Website und 1.000 insgesamt je Stunde.

### 7.8 Installationen (Seite "Installationen", nur Admin)

Zeigt, welche Websites PB Localizer nutzen. Grundlage ist allein eine freiwillige, im Modul abschaltbare Angabe der Website-Adresse. Sie ist selbst gemeldet und nicht überprüfbar. Daten verfallen nach 90 Tagen.

### 7.9 Konten, Einstellungen, Bedienung

Registrierung mit Wahl der Sprachen und der gewünschten Rolle, Freischaltung durch einen Admin, Profil mit Bild, Passwort ändern, Einführungstour, Farbwelten, wahlweise Fotohintergründe, Oberfläche auf Deutsch und Englisch, installierbar als App.

---

## 8. Was von allein passiert

| Wann | Was |
|---|---|
| Beim Start | Datenbank wird bei Bedarf umgebaut (Migrationen). Fehlen sämtliche Übersetzungsdateien, werden sie aus der Datenbank neu erzeugt. |
| Täglich 04:00 Uhr (einstellbar) | Abgleich mit drupal.org. |
| Alle 10 Minuten | Suchindex zieht Änderungen nach. |
| Täglich | Suchindex wird neu aufgebaut. |
| Etwa wöchentlich (Prüfung alle 6 Stunden) | Installationszahlen messen. |
| Laufend, in den erlaubten Zeitfenstern | Organisationen, danach Maintainer lesen. Neue Durchläufe der Organisationen nach 7 Tagen, Maintainer spätestens nach 90 Tagen erneut. |
| Alle 5 Minuten | Ressourcenverbrauch messen (14 Tage aufbewahrt). |
| Einmal täglich zur eingestellten Zeit | Tagesbericht als Push-Nachricht. |
| Alle 30 Sekunden / 6 Stunden | Nutzungszahlen der Websites speichern / alte löschen. |
| Täglich um Mitternacht | Neue automatische Empfehlungen. |

---

## 9. Schnittstellen für Websites

Diese Adressen brauchen keine Anmeldung. Basis: `https://<Adresse des Hubs>/api`.

| Adresse | Liefert | Genutzt von |
|---|---|---|
| `GET` bzw. `HEAD /health` | "Ich bin erreichbar" | PB Localizer |
| `GET /{sprache}/{modul}.json` | Freigegebene Übersetzung eines Moduls | PB Localizer, Project Store |
| `GET /categories/names` | Übersetzte Kategorienamen | beide |
| `GET /languages` | Unterstützte Sprachen | Project Store |
| `GET /store/search` | Suche und Listen mit Filtern | Project Store |
| `GET /store/category-counts` | Anzahl je Kategorie | Project Store |
| `GET /store/category-texts` | Kategoriebeschreibungen | Project Store |
| `GET /store/projects` | Maintainer, Unterstützer, Links, Bewertung | Project Store |
| `GET /store/docs` | Anwendungsfälle und Stichwörter | Project Store |
| `GET /store/picks` | Empfehlungen | Project Store |
| `GET /store/trending` | Module mit dem größten Zuwachs | Project Store |
| `POST /store/ratings` | Bewertung abgeben | Project Store |

Die vollständige Liste aller Adressen steht in [HUB_API.md](HUB_API.md).

**Was eine Website sendet:** Modulnamen, Sprache, bei der Suche die Suchwörter und die Drupal-Version; bei einer Bewertung Modul, Sterne und eine zufällige Kennung. PB Localizer sendet zusätzlich die Adresse der Website, wenn diese Einstellung eingeschaltet ist.

**Wenn der Hub ausfällt:** PB Localizer prüft die Erreichbarkeit, pausiert 60 Sekunden und nutzt lokale Dateien. Project Store zeigt die englischen Daten von drupal.org; Funktionen, die nur der Hub kann (zum Beispiel Filter, Anwendungsfälle, Bewertungen), entfallen so lange.

---

## 10. Welche Daten der Hub hält

| Gruppe | Inhalt (Tabellen) |
|---|---|
| Module | Katalog von drupal.org (`projects`), Änderungsprotokoll (`sync_events`), Listen (`priority_projects`, `ignored_projects`) |
| Übersetzungen | `translations`, frühere Fassungen und Vorschläge (`translation_suggestions`), `glossary_terms`, KI-Warteschlange (`ai_queue_*`) |
| Store | `store_picks*`, `store_category_texts`, `store_people`, `store_organizations`, `store_project_*`, `store_ratings`, `store_module_docs*` |
| Suche und Trends | `store_search_*`, `project_install_snapshots`, `store_usage_history` |
| Läufe und Bericht | `store_scrape_*`, `store_org_*`, `store_report_settings`, `store_push_*`, `store_resource_samples` |
| Verwaltung | `users`, `site_settings`, `site_usage_*`, `schema_migrations` |

Zusätzlich liegen **Dateien** vor: Übersetzungen je Sprache als JSON, die **Kategorienamen (nur als Datei, nicht in der Datenbank)**, Rohdaten von drupal.org, Audit-Sicherungen und Berichte, Profilbilder, ein Abzug der Anwendungsfälle.

### Zahlen am 25.11.2026

| Kennzahl | Wert |
|---|---|
| Module im Katalog (Datenbank) | 63.156, davon 12.206 mit Drupal 11 oder neuer |
| Deutsch, laut Oberfläche | 20.842 freigegeben, 20 veraltet, 0 im Review |
| Deutsche Datensätze in der Datenbank (alle freigegebenen, auch zu nicht gelisteten Modulen) | 21.163 |
| Abdeckung Drupal 9 bis 12 laut „Analytics“ | 100 %. Es fehlen nur Module ohne Versionsangabe. |
| Store (Drupal 11) laut „Audit“ | 11.785 von 11.861 übersetzt; 76 ohne übersetzte Beschreibung (strengere Zählung als in „Analytics“) |
| Französisch | nur einzelne Übersetzungen (7 freigegeben, 2 offen) |
| Weitere Sprachen | nur Erprobung (Niederländisch 32 offene, sonst einzelne) |
| Module mit Anwendungsfällen | 8.791, davon 8.774 ins Deutsche übersetzt (KI) |
| Module im Suchindex | 40.208 |
| Kategorien | 20 von 20 ins Deutsche übersetzt |
| Personen (Maintainer) / Organisationen | rund 5.240 / 2.546 |
| Noch nicht gelesene Maintainer-Angaben | rund 62.000 Projekte, etwa 9 Tage bei laufendem Abruf |
| Frühere Fassungen und Vorschläge | 21.931 |
| Datenbankgröße | rund 1 GB |
| Konten | 1 |
| Websites mit gemeldeter Adresse (30 Tage) | 3 |

---

## 11. Externe Dienste und Abhängigkeiten

| Dienst | Wofür | Ohne ihn |
|---|---|---|
| drupal.org (mehrere Schnittstellen) | Modulkatalog, Maintainer, Organisationen, Zahlen | Der Bestand bleibt, wird aber alt. |
| Google Gemini | KI-Übersetzung (Modell im Server einstellbar) | Übersetzen von Hand oder mit DeepL. |
| DeepL | Übersetzung je Modul | wie oben |
| GitHub (agent-module-documentation) | Anwendungsfälle | Bestand bleibt. |
| Unsplash | Hintergrundfotos der Oberfläche | Farbverlauf bzw. Ersatzbild. |
| Push-Dienste der Browser | Tagesbericht aufs Handy | kein Bericht aufs Handy |

Empfindlich: Die Auswertung der wöchentlichen Nutzungszahlen liest eine drupal.org-**Webseite** aus (keine Schnittstelle) und kann nach einer Umgestaltung ausfallen. Sie läuft nur auf Anforderung.

---

## 12. Datenschutz in Kürze

- Konten: Benutzername, Name, E-Mail, Passwort (nur als Hash), Sprachen, Profilbild, verschlüsselte KI-Schlüssel.
- Websites: Bei Bewertungen nur der Fingerabdruck einer Zufallskennung. Die Website-Adresse nur, wenn PB Localizer sie sendet, höchstens 90 Tage.
- Der Anwendungsserver speichert keine IP-Adressen. **Der davorliegende Webserver führt übliche Zugriffsprotokolle;** deren Aufbewahrung ist noch zu klären.
- Eine Datenschutzerklärung für den öffentlichen Betrieb sollte vor einer breiteren Nutzung geprüft werden.

---

## 13. Betrieb

**Wo:** ein einzelner Server, vier Docker-Container (Datenbank, Anwendungsserver, Weboberfläche, LanguageTool), davor ein Webserver mit HTTPS-Zertifikat.

| Aufgabe | Werkzeug |
|---|---|
| Neue Version ausrollen | `scripts/rollout.sh` in der Reihenfolge `preflight`, `backup`, `deploy`, `verify` (Anleitung: `ROLLOUT.md`) |
| Zurückrollen | `rollout.sh rollback-code` (Programm) und `rollback-data` (Daten) |
| Sichern | `backup.sh` bzw. der Schritt `backup`. **Es gibt keine automatische tägliche Sicherung des Hubs.** |
| Datenbankänderungen | nummerierte Dateien in `server/migrations/`, laufen beim Start automatisch |
| Einzelaufgaben | Skripte in `server/scripts/` (Anwendungsfälle einlesen und übersetzen, Suchindex neu bauen, Maintainer oder Organisationen gezielt lesen, Audit auf der Kommandozeile, Sicherungen zurückspielen) |
| Tests | `node --test tests/*.test.js` im Ordner `server` |

**Einstellungen** stehen in `server/.env` (Geheimnisse, nicht weitergeben):

| Name | Zweck |
|---|---|
| `JWT_SECRET` | Pflicht: signiert Anmeldungen. Ohne eigenen `ENCRYPTION_KEY` hängt auch die Verschlüsselung der KI-Schlüssel daran: Wird es geändert, müssen alle ihre Schlüssel neu eintragen. |
| `ENCRYPTION_KEY` | eigener Schlüssel für die KI-Schlüssel (empfohlen) |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT` | Datenbank |
| `CORS_ALLOWED_ORIGINS` | erlaubte Herkunft für Browser-Anfragen |
| `GEMINI_MODEL`, `GEMINI_MODEL_LABEL`, `GEMINI_PRICE_*` | KI-Modell und Preise für die Schätzung |
| `SYNC_DELAY_MS`, `SYNC_CONTACT`, `AUTO_SYNC_INTERVAL_HOURS`, `STORE_SCRAPE_DELAY_MS` | Rücksicht auf drupal.org |
| `LANGUAGETOOL_URL` | Adresse der Rechtschreibprüfung |
| `PB_DEBUG_KEY` | Zugang für Fehlersuche (zeigt auch ungeprüfte Übersetzungen) |
| `UNSPLASH_ACCESS_KEY`, `HELP_VIDEO_DE`, `HELP_VIDEO_EN` | Hintergründe, Hilfevideos |

**Eine Website anschließen:** Beide Module verwenden ohne weitere Angaben den Hub der Community. Für einen eigenen Hub trägt man dessen Adresse in den Moduleinstellungen ein.

---

## 14. Stand, Grenzen und offene Punkte

Das sollte man wissen, bevor man darauf aufbaut:

1. **Ein Server, eine Person.** Es gibt keine Ausfallsicherung, ein Konto und keine automatische Sicherung des Hubs.
2. **Last unbekannt.** Wie viele Websites der Hub gleichzeitig bedienen kann, wurde nicht gemessen.
3. **Rechte nachschärfen** und weitere technische Härtungen sind offen (intern festgehalten).
4. **Sprachen:** Inhaltlich gepflegt ist Deutsch. Die Technik ist mehrsprachig, andere Sprachen brauchen Übersetzer und Prüfer.
5. **Sprache im Code:** Kommentare, Oberflächentexte als Ausgangssprache und Teile der Dokumentation sind deutsch. Für internationale Mitarbeit wäre Englisch nötig.
6. **Lizenz:** Es gibt keine Lizenzdatei, und die Angaben widersprechen sich (`package.json`: GPL-2.0-or-later, `server/package.json`: ISC). Vor einer Übergabe oder Veröffentlichung muss die Lizenz geklärt werden.
7. **Alte Unterlagen:** `README.md`, `DOCUMENTATION.md` und `FLUTTER_DOCUMENTATION.md` beschreiben teils den früheren Stand (Flutter-Oberfläche). Dieses Dokument hat Vorrang.
8. **Funktional offen:** Tägliche automatische Sicherung, Eingabemaske für die Korrektur von Anwendungsfällen, Übersetzung der Stichwörter je Sprache prüfen, Anwendungsfälle für Module, die im Quellprojekt fehlen, sowie ein lückenloser Verlauf (DeepL sichert die alte Fassung nicht, Freigaben hinterlassen keinen Eintrag).

---

## 15. Ansatzpunkte für den Project Browser

Als Gesprächsgrundlage, ohne Absprache mit dem Project-Browser-Team:

| Möglich | Was dafür zu klären wäre |
|---|---|
| Übersetzte Modultexte über die vorhandene JSON-Schnittstelle | Zuständigkeit für Prüfung und Qualität je Sprache |
| Suche und Filter des Hubs als weitere Datenquelle des Project Browsers | Betrieb, Verfügbarkeit, Lasttests, Datenschutz |
| Anwendungsfälle, Maintainer, Organisationen, Bewertungen, Trends | Kennzeichnung KI-erzeugter Texte, Missbrauchsschutz bei Bewertungen |
| Betrieb durch die Drupal Association oder eine andere Stelle | Lizenz, Übergabe der Daten, Verantwortliche |

---

## 16. Kleines Wörterbuch

| Begriff | Bedeutung |
|---|---|
| **Abgleich (Sync)** | Daten von drupal.org holen |
| **API / Schnittstelle** | feste Adresse, über die Programme Daten austauschen |
| **Container (Docker)** | abgeschlossenes Paket, in dem ein Teil des Servers läuft |
| **Freigabe / Review** | ein Mensch bestätigt eine Übersetzung |
| **Maintainer** | Personen, die ein Modul betreuen |
| **Maschinenname** | der technische Kurzname eines Moduls, etwa `pathauto` |
| **Migration** | kontrollierter Umbau der Datenbank |
| **Veraltet** | der englische Text hat sich seit der Übersetzung geändert |
