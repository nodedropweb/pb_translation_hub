/**
 * Vorlagen für Impressum und Datenschutzerklärung. Sie beschreiben, was dieser Hub tatsächlich verarbeitet (Stand
 * 30.11.2026, siehe tools/datenschutz/verarbeitungsverzeichnis.md). Sie sind ein Entwurf, keine Rechtsberatung.
 * Alles in [[doppelten Klammern]] muss ausgefüllt oder gestrichen werden; vorher lässt der Hub das Veröffentlichen nicht zu.
 * Ändert sich, was der Hub verarbeitet, gehören die Vorlagen mit angepasst.
 */
import type { LegalSlug } from '#lib/state/legal.svelte.js';

export type LegalLang = 'de' | 'en';

export const legalTemplates: Record<LegalSlug, Record<LegalLang, { title: string; body: string }>> = {
	imprint: {
		de: {
			title: 'Impressum',
			body: `## Angaben gemäß § 5 DDG

[[Vor- und Nachname]]
[[Straße und Hausnummer]]
[[Postleitzahl und Ort]]
[[Land]]

## Kontakt

E-Mail: [[E-Mail-Adresse]]
Telefon: [[Telefonnummer oder Zeile streichen]]

## Verantwortlich für den Inhalt

[[Vor- und Nachname, Anschrift wie oben]]

## Hinweis

Der PB Translation Hub ist ein Gemeinschaftsprojekt zur Übersetzung von Modulbeschreibungen. Er ist kein Angebot der Drupal Association. Drupal ist eine eingetragene Marke von Dries Buytaert.`
		},
		en: {
			title: 'Legal notice',
			body: `## Information according to section 5 DDG (German Digital Services Act)

[[First and last name]]
[[Street and number]]
[[Postcode and town]]
[[Country]]

## Contact

Email: [[Email address]]
Phone: [[Phone number or delete this line]]

## Responsible for the content

[[First and last name, address as above]]

## Note

The PB Translation Hub is a community project that translates module descriptions. It is not a service of the Drupal Association. Drupal is a registered trademark of Dries Buytaert.`
		}
	},
	privacy: {
		de: {
			title: 'Datenschutzerklärung',
			body: `## Verantwortlicher

[[Vor- und Nachname]]
[[Anschrift]]
E-Mail: [[E-Mail-Adresse]]

## Wo die Daten liegen

Der Hub läuft auf einem Server in einem Rechenzentrum der Hetzner Online GmbH in Deutschland. Hetzner verarbeitet die Daten in unserem Auftrag (Art. 28 DSGVO). Eine zweite Kopie der Sicherungen liegt auf einem Rechner des Verantwortlichen.

## Aufrufe der Website und Anfragen anderer Websites

Beim Aufruf speichert der Webserver Ihre IP-Adresse, Zeit, aufgerufenen Pfad, Status, Größe der Antwort und die Programmkennung. Suchbegriffe stehen nicht im Zugriffsprotokoll; in das Fehlerprotokoll können sie bei Fehlern gelangen. Zweck ist, Angriffe abzuwehren und Fehler zu finden (Art. 6 Abs. 1 Buchst. f DSGVO). Die Einträge werden nach 7 Tagen gelöscht.

Um Überlastung und Missbrauch zu verhindern, merkt sich der Server IP-Adressen kurzzeitig im Arbeitsspeicher (Art. 6 Abs. 1 Buchst. f DSGVO). Sie werden mit Ablauf des Zeitfensters verworfen, spätestens beim Neustart.

Drupal-Websites, die den Hub nutzen, senden Modulnamen, Sprache, Core-Version und bei einer Suche die Suchwörter. Der Hub beantwortet damit die Anfrage.

## Konto für die Redaktion

Wenn Sie ein Konto beantragen, verarbeiten wir Benutzername, E-Mail-Adresse, Passwort (nur als Prüfwert, nicht im Klartext), gewünschte Rolle und Sprachen. Freiwillig können Sie Namen, Profilbild und einen Schlüssel für einen Übersetzungsdienst hinterlegen; der Schlüssel wird verschlüsselt gespeichert. Außerdem speichern wir, wer welche Texte übersetzt oder geprüft hat. Rechtsgrundlage ist Art. 6 Abs. 1 Buchst. b DSGVO. Ohne die Pflichtangaben gibt es kein Konto. Die Daten werden gelöscht [[Frist, z. B. „innerhalb von 30 Tagen, nachdem das Konto gelöscht wurde“]].

## Benachrichtigungen

Schalten Sie Benachrichtigungen ein, speichern wir die Adresse und die Schlüssel, die Ihr Browser dafür erzeugt, und eine Bezeichnung des Geräts (Art. 6 Abs. 1 Buchst. a DSGVO). Die Nachrichten laufen verschlüsselt über den Dienst Ihres Browser-Herstellers, der außerhalb der EU liegen kann. Sie können die Benachrichtigungen jederzeit ausschalten; dann werden die Daten gelöscht.

## Speicherung in Ihrem Browser

Der Hub setzt keine Cookies für Werbung oder Auswertung. In Ihrem Browser legt er nur ab, was für die Nutzung nötig ist: die Anmeldung, die gewählte Sprache, Darstellung und Filter sowie den Stand der Einführung.

## Hintergrundbilder

Nur wenn Sie als Hintergrund „Foto“ wählen, lädt Ihr Browser Bilder direkt von Unsplash oder Picsum. Diese Dienste sehen dabei Ihre IP-Adresse; sie können außerhalb der EU liegen (Art. 6 Abs. 1 Buchst. a DSGVO).

## Bewertungen und Nutzungszählung

Websites können Module bewerten. Gespeichert werden ein Prüfwert einer zufälligen Kennung der Website, das Modul und die Sterne (Art. 6 Abs. 1 Buchst. f DSGVO). Speicherdauer: [[Frist]].

Sendet das Modul PB Localizer die Adresse einer Website mit, zählen wir Anfragen und Sprachen je Website (Art. 6 Abs. 1 Buchst. f DSGVO). Diese Angaben werden nach 90 Tagen gelöscht.

## Angaben zu Projekten auf drupal.org

Zu Modulen zeigt der Hub öffentliche Angaben von drupal.org: Namen, Benutzernamen, Bild- und Profil-Adressen der Maintainer und unterstützende Organisationen. Quelle ist drupal.org (Art. 14 DSGVO); Zweck ist, die Beteiligten eines Projekts zu nennen (Art. 6 Abs. 1 Buchst. f DSGVO). Wenn Sie nicht genannt werden möchten, schreiben Sie an die oben genannte Adresse.

## Übersetzungsdienste

Für Übersetzungsvorschläge können Texte der Modulbeschreibungen an Google (Gemini) oder DeepL gesendet werden. Angaben über Sie werden dabei nicht mitgeschickt; die Beschreibungen selbst können Namen enthalten.

## Sicherungen

Wir sichern die Datenbank täglich. Auf dem Server werden 14 Stände aufbewahrt, auf dem Rechner des Verantwortlichen 60.

## Ihre Rechte

Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung und Datenübertragbarkeit. Verarbeitungen auf Grundlage berechtigter Interessen können Sie widersprechen. Eine Einwilligung können Sie jederzeit für die Zukunft widerrufen. Schreiben Sie dazu an die oben genannte Adresse.

Sie können sich bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel [[zuständige Aufsichtsbehörde am Wohnsitz des Verantwortlichen]].`
		},
		en: {
			title: 'Privacy policy',
			body: `## Controller

[[First and last name]]
[[Address]]
Email: [[Email address]]

## Where the data is kept

The hub runs on a server in a data centre of Hetzner Online GmbH in Germany. Hetzner processes the data on our behalf (Art. 28 GDPR). A second copy of the backups is kept on a computer of the controller.

## Visits to the website and requests from other websites

When you open the hub, the web server stores your IP address, the time, the path, the status, the size of the answer and the name of your browser or program. Search words are not part of the access log; when an error occurs they may appear in the error log. The purpose is to fend off attacks and to find errors (Art. 6(1)(f) GDPR). The entries are deleted after 7 days.

To prevent overload and abuse, the server keeps IP addresses in memory for a short time (Art. 6(1)(f) GDPR). They are discarded when the time window ends, at the latest on a restart.

Drupal websites that use the hub send module names, the language, the core version and, for a search, the search words. The hub uses them to answer the request.

## Accounts of translators and reviewers

When you request an account, we process your user name, email address, password (only as a hash, never in plain text), the role you ask for and your languages. You may add a name, a profile picture and a key for a translation service; the key is stored encrypted. We also store who translated or reviewed which texts. The legal basis is Art. 6(1)(b) GDPR. Without the required data there is no account. The data is deleted [[period, for example "within 30 days after the account is deleted"]].

## Notifications

If you switch notifications on, we store the address and the keys your browser creates for them, and a name for the device (Art. 6(1)(a) GDPR). The messages are sent encrypted through the service of your browser vendor, which may be outside the EU. You can switch notifications off at any time; the data is then deleted.

## Storage in your browser

The hub sets no cookies for advertising or analytics. It stores in your browser only what is needed to use it: your sign-in, the chosen language, appearance and filters, and the progress of the introduction.

## Background pictures

Only if you choose "Photo" as background does your browser load pictures directly from Unsplash or Picsum. These services see your IP address and may be outside the EU (Art. 6(1)(a) GDPR).

## Ratings and usage counts

Websites can rate modules. We store a hash of a random ID of the website, the module and the stars (Art. 6(1)(f) GDPR). Retention: [[period]].

If the PB Localizer module sends the address of a website, we count requests and languages per website (Art. 6(1)(f) GDPR). This data is deleted after 90 days.

## Information about projects on drupal.org

The hub shows public information from drupal.org about modules: names, user names, picture and profile addresses of maintainers and supporting organizations. The source is drupal.org (Art. 14 GDPR); the purpose is to name the people and organizations behind a project (Art. 6(1)(f) GDPR). If you do not wish to be named, write to the address above.

## Translation services

To suggest translations, texts of module descriptions may be sent to Google (Gemini) or DeepL. No data about you is sent along; the descriptions themselves may contain names.

## Backups

We back up the database daily. The server keeps 14 copies, the computer of the controller 60.

## Your rights

You have the right of access, rectification, erasure, restriction of processing and data portability. You may object to processing that is based on legitimate interests, and you may withdraw a consent at any time with effect for the future. Write to the address above.

You may lodge a complaint with a data protection supervisory authority, for example [[competent authority where the controller lives]].`
		}
	}
};
