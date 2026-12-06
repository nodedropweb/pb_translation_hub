import { t, i18n, type Locale } from '#lib/i18n.svelte.js';
import { goto } from '$app/navigation';
import { auth } from '#lib/state/auth.svelte.js';

export interface TourStep {
	id: string;
	title: string;
	text: string;
	/** CSS-Selektor des hervorgehobenen Elements; ohne Selektor erscheint die Karte mittig. */
	target?: string;
	/** Seite, auf der das Ziel liegt – die Tour wechselt dorthin. */
	route?: string;
	/** Nur für diese Rollen zeigen. */
	only?: 'admin' | 'reviewer-or-admin';
}

/** Schritte werden erst beim Zugriff gebaut, damit sie die aktuelle Sprache der Oberfläche benutzen (nicht die beim Laden der Seite). */
const buildSteps = (): TourStep[] => [
	{
		id: 'welcome',
		title: t('Willkommen im PB Translation Hub'),
		text: t('Hier übersetzt und prüft die Community die Beschreibungen der Drupal-Module, die im Project Browser erscheinen. In einer kurzen Tour zeige ich dir die wichtigsten Stellen – dauert eine Minute.')
	},
	{
		id: 'dashboard',
		route: '/',
		target: '[data-tour="nav-dashboard"]',
		title: 'Dashboard',
		text: t('Alle Module auf einen Blick. Hier suchst du, filterst und öffnest ein Modul zum Übersetzen.')
	},
	{
		id: 'filters',
		route: '/',
		target: '[data-tour="filters"]',
		title: t('Filter mit Zählern'),
		text: t('Fehlend = noch nicht übersetzt · Review = wartet auf Freigabe · Veraltet = das Original hat sich geändert · Freigegeben = im Project Browser sichtbar. Die Zahlen zeigen, wie viel Arbeit wartet.')
	},
	{
		id: 'toolbar',
		route: '/',
		target: '[data-tour="toolbar"]',
		title: t('Suche und Sprache'),
		text: t('Suche nach Name oder Titel und wähle die Zielsprache. Die Auswahl merkt sich die App.')
	},
	{
		id: 'review',
		target: '[data-tour="nav-review"]',
		title: t('Review-Warteschlange'),
		text: t('Alle Übersetzungen, die noch geprüft werden müssen. Dort siehst du Original und Übersetzung untereinander, kannst Änderungen vergleichen und – als Reviewer – freigeben.')
	},
	{
		id: 'sync',
		target: '[data-tour="nav-sync"]',
		title: 'Sync',
		text: t('Holt neue und geänderte Module von drupal.org. Der Schnell-Sync dauert Sekunden; ein täglicher läuft außerdem automatisch.')
	},
	{
		id: 'glossary',
		target: '[data-tour="nav-glossary"]',
		title: t('Glossar'),
		text: t('Einheitliche Fachbegriffe für alle Übersetzungen. Reviewer pflegen die Liste.')
	},
	{
		id: 'categories',
		target: '[data-tour="nav-categories"]',
		title: t('Kategorien'),
		text: t('Die Kategorien des Project Browsers. Das Drupal-Modul pb_localizer liest sie von hier – fehlen sie, erscheinen sie auf Englisch.')
	},
	{
		id: 'admin',
		only: 'admin',
		target: '[data-tour="nav-admin"]',
		title: t('Verwaltung'),
		text: t('Neue Benutzer freischalten (als Übersetzer oder Reviewer), sperren oder löschen und die Registrierung ein- oder ausschalten.')
	},
	{
		id: 'settings',
		target: '[data-tour="nav-settings"]',
		title: t('Einstellungen'),
		text: t('Hier hinterlegst du deinen Google-AI-Schlüssel für die KI-Übersetzung, wählst deine Farbvariante und kannst diese Tour jederzeit wiederholen.')
	},
	{
		id: 'tips',
		title: t('Drei Tipps zum Schluss'),
		text: t('Der Titel eines Moduls bleibt Englisch und ist darum gesperrt (Schloss zum Entsperren). Strg+S speichert. „Weiter“ springt zum nächsten Modul im aktuellen Filter. Viel Freude!')
	}
];

/** Erster Schritt beim ersten Login: Sprache wählen. Zweisprachig, unabhängig von der gerade geltenden Sprache. */
const LANGUAGE_STEP: TourStep = {
	id: 'language',
	title: 'Sprache wählen · Choose your language',
	text: 'In welcher Sprache soll der Hub angezeigt werden? · Which language should the hub use?'
};

const key = (id: number | undefined) => `pb-tour-done:${id ?? 'anon'}`;
const langKey = (id: number | undefined) => `pb-tour-lang:${id ?? 'anon'}`;
const read = (k: string) => {
	try {
		return localStorage.getItem(k);
	} catch {
		return null;
	}
};
const write = (k: string, v: string) => {
	try {
		localStorage.setItem(k, v);
	} catch {
		/* egal */
	}
};

class TourState {
	active = $state(false);
	index = $state(0);
	/** Nur beim ersten Login: vor dem ersten Schritt nach der Sprache fragen. */
	askLanguage = $state(false);

	steps = $derived.by(() =>
		[...(this.askLanguage ? [LANGUAGE_STEP] : []), ...buildSteps()].filter((s) => {
			if (s.only === 'admin') return auth.user?.role === 'admin';
			if (s.only === 'reviewer-or-admin') return auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer';
			return true;
		})
	);
	current = $derived(this.steps[this.index]);
	isFirst = $derived(this.index === 0);
	isLast = $derived(this.index === this.steps.length - 1);

	/** Beim ersten Login automatisch starten. */
	maybeAutoStart() {
		if (this.active || !auth.user) return;
		if (read(key(auth.user.id))) return;
		// Nach der Sprachwahl lädt die Seite neu; dann geht es ohne erneute Frage beim Willkommens-Schritt los.
		this.start(!read(langKey(auth.user.id)));
	}

	start(askLanguage = false) {
		this.askLanguage = askLanguage;
		this.index = 0;
		this.active = true;
	}

	/** Sprache der Oberfläche aus dem ersten Tour-Schritt. Bei einem Wechsel lädt die Seite neu, die Tour macht danach weiter. */
	chooseLanguage(locale: Locale) {
		if (auth.user) write(langKey(auth.user.id), locale);
		if (locale !== i18n.locale) {
			i18n.set(locale);
			location.reload();
			return;
		}
		this.askLanguage = false;
		this.index = 0;
	}

	async go(i: number) {
		const step = this.steps[i];
		if (!step) return;
		if (step.route && location.pathname !== step.route) await goto(step.route);
		this.index = i;
	}

	next() {
		if (this.isLast) this.finish();
		else this.go(this.index + 1);
	}

	prev() {
		if (!this.isFirst) this.go(this.index - 1);
	}

	finish() {
		this.active = false;
		this.askLanguage = false;
		if (auth.user) localStorage.setItem(key(auth.user.id), new Date().toISOString());
	}
}

export const tour = new TourState();
