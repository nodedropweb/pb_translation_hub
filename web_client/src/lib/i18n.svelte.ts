import { en } from '#lib/i18n/en.js';

/**
 * Oberflächensprache des Hubs. Die Texte im Code sind Deutsch und dienen zugleich als Schlüssel: `t('Anmelden')`.
 * Für Englisch gibt es das Wörterbuch `i18n/en.ts`; fehlt ein Eintrag, erscheint der deutsche Text.
 *
 * Wahl der Sprache: gespeicherte Auswahl, sonst die Browsersprache (Deutsch → Deutsch, alles andere → Englisch).
 */
export type Locale = 'de' | 'en';
const KEY = 'pb-hub-lang';

function detect(): Locale {
	try {
		const saved = localStorage.getItem(KEY);
		if (saved === 'de' || saved === 'en') return saved;
	} catch {
		/* Speicher gesperrt */
	}
	const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : ['de'];
	const first = (langs[0] ?? 'de').toLowerCase();
	return first.startsWith('de') ? 'de' : 'en';
}

class I18n {
	locale = $state<Locale>('de');

	init() {
		this.set(detect(), false);
	}

	set(locale: Locale, remember = true) {
		this.locale = locale;
		if (typeof document !== 'undefined') document.documentElement.lang = locale;
		if (remember) {
			try {
				localStorage.setItem(KEY, locale);
			} catch {
				/* egal */
			}
		}
	}

	/** Zahlen und Daten in der Sprache der Oberfläche */
	get bcp47(): string {
		return this.locale === 'de' ? 'de-DE' : 'en-GB';
	}
}

export const i18n = new I18n();

/** Übersetzt einen deutschen Text. `{name}` im Text wird durch den Wert aus `params` ersetzt. */
export function t(text: string, params?: Record<string, string | number>): string {
	let out = i18n.locale === 'en' ? (en[text] ?? text) : text;
	if (params) for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
	return out;
}

/**
 * Meldungen, die der Server auf Deutsch schickt (Fehlertexte, Audit-Befunde). Feste Sätze stehen im Wörterbuch;
 * Sätze mit eingesetzten Werten werden hier nach Mustern übersetzt. Unbekanntes bleibt unverändert.
 */
const SERVER_PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
	[/^Übersetzter Titel ist leer — im Project Browser erscheint der Originaltitel „(.*)“$/s, (m) => `Translated title is empty — the Project Browser shows the original title “${m[1]}”`],
	[/^Groß-\/Kleinschreibung weicht ab: „(.*)“ statt „(.*)“$/s, (m) => `Upper/lower case differs: “${m[1]}” instead of “${m[2]}”`],
	[/^Titel „(.*)“ ist der Titel eines anderen Moduls \(Original hier: „(.*)“\) — Zuordnung der Übersetzung prüfen$/s, (m) => `Title “${m[1]}” is the title of another module (original here: “${m[2]}”) — check the assignment of the translation`],
	[/^Titel wurde eingedeutscht\/verändert: „(.*)“ statt „(.*)“$/s, (m) => `Title was translated into German/changed: “${m[1]}” instead of “${m[2]}”`],
	[/^Modulnamen? fehlt unverändert in der Übersetzung: (.*)$/s, (m) => `Module name missing unchanged in the translation: ${m[1]}`],
	[/^(\d+) Links? aus dem Original fehlen? oder wurden? verändert: (.*)$/s, (m) => `${m[1]} link${m[1] === '1' ? '' : 's'} from the original ${m[1] === '1' ? 'is' : 'are'} missing or changed: ${m[2]}`],
	[/^(?:Neue Adressen?) in der Übersetzung, die das Original nicht nennt: (.*)$/s, (m) => `New address in the translation that the original does not mention: ${m[1]}`],
	[/^Übersetzung wirkt unvollständig: (.*)$/s, (m) => `Translation looks incomplete: ${m[1].replace(/Code-Blöcke: (\d+) statt (\d+)/, 'Code blocks: $1 instead of $2')}`],
	[/^Code\/Befehle nicht wie im Original ausgezeichnet: (\d+) Code-Ausdrücke? fehlt? ganz oder weichen? ab — bitte von Hand prüfen$/s, (m) => `Code/commands not marked up as in the original: ${m[1]} code expression${m[1] === '1' ? '' : 's'} missing completely or different — please check by hand`],
	[/^Code\/Befehle nicht wie im Original ausgezeichnet: (.*)$/s, (m) => `Code/commands not marked up as in the original: ${m[1]}`],
	[/^HTML-Struktur der Übersetzung ist fehlerhaft: (.*)$/s, (m) => `HTML structure of the translation is faulty: ${m[1]}`],
	[/^Glossar: „(.*)“ sollte „(.*)“ heißen — in der Übersetzung nicht gefunden$/s, (m) => `Glossary: “${m[1]}” should be “${m[2]}” — not found in the translation`],
	[/^Geht nicht im Status „(.*)“\.$/s, (m) => `Not possible in status “${m[1]}”.`],
	[/^Zum Veröffentlichen bitte erst alle Platzhalter ausfüllen: (.*)$/s, (m) => `Please fill in all placeholders before publishing: ${m[1]}`],
	[/^DeepL API Fehler \((\d+)\)(?:: (.*))?$/s, (m) => `DeepL API error (${m[1]})${m[2] ? `: ${m[2]}` : ''}`]
];

/** Übersetzt eine deutsche Server-Meldung in die Sprache der Oberfläche. */
export function ts(message: string | null | undefined): string {
	if (!message || i18n.locale === 'de') return message ?? '';
	if (en[message]) return en[message];
	for (const [re, fn] of SERVER_PATTERNS) {
		const m = message.match(re);
		if (m) return fn(m);
	}
	return message;
}

/** Wählt Einzahl oder Mehrzahl: `plural(n, 'Projekt', 'Projekte')`; Englisch nimmt die Einträge aus dem Wörterbuch. */
export function plural(n: number, one: string, many: string): string {
	return n === 1 ? t(one) : t(many);
}

// Sprache beim ersten Import festlegen, damit auch Konstanten auf Modulebene in der richtigen Sprache entstehen.
if (typeof window !== 'undefined') i18n.init();
