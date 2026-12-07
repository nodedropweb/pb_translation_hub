/** Typen für die Hub-API (nur, was der Client wirklich nutzt). */

export type TranslationStatus = 'missing' | 'translated' | 'review' | 'stale' | 'released';

export type FilterId =
	| 'all'
	| 'missing'
	| 'translated'
	| 'review'
	| 'stale'
	| 'released'
	| 'ignored';

export interface User {
	id: number;
	username: string;
	name: string | null;
	email: string | null;
	avatar_url: string | null;
	role: 'admin' | 'user';
	user_type: 'translator' | 'reviewer';
	target_languages: string[];
	/** Eigene Profildaten (Anmeldung und /auth/me). Die Schlüssel selbst sendet der Server nie. */
	ai_batch_limit?: number | null;
	ai_prompt?: string | null;
	has_google_ai_key?: boolean;
	google_ai_key_hint?: string | null;
	has_deepl_api_key?: boolean;
	deepl_api_key_hint?: string | null;
}

export interface GlossaryTerm {
	id: number;
	lang_code: string;
	source_word: string;
	preferred_word: string;
	word_forms: string[];
	explanation: string | null;
	creator_name?: string | null;
}

export interface LoginResponse {
	token: string;
	user: User;
}

export interface Language {
	code: string;
	name: string;
}

export interface FilterCounts {
	all: number;
	missing: number;
	review: number;
	released: number;
	stale: number;
	translated: number;
	ignored: number;
	/** Zahlen je Drupal-Hauptversion (9–12), unabhängig vom gewählten Versionsfilter */
	version_counts?: VersionCounts;
}

/** Rohform eines Listeneintrags (JSON:API-Objekt von /api/projects). */
export interface RawProject {
	type?: string;
	attributes: {
		title: string;
		changed?: string;
		field_project_machine_name: string;
		body?: { summary?: string; value?: string };
	};
	meta?: {
		translation?: { title: string; summary: string; body: string; status: TranslationStatus };
		translation_status?: TranslationStatus;
		logo_url?: string | null;
		/** Themes: Zahl der Websites */
		installs?: number;
	};
}

export interface ProjectsResponse {
	data: RawProject[];
	meta: { count: number };
}

/** Schlanke Listenform, wie die UI sie braucht. */
export interface ProjectListItem {
	machineName: string;
	title: string;
	summary: string;
	status: TranslationStatus;
	logoUrl: string | null;
	changed: string | null;
	isTheme: boolean;
	installs: number | null;
}

function stripHtml(html: string): string {
	return html
		.replace(/<[^>]*>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;/g, "'")
		.replace(/\s+/g, ' ')
		.trim();
}

export function toListItem(raw: RawProject): ProjectListItem {
	const tr = raw.meta?.translation;
	const summarySrc = tr?.summary || raw.attributes.body?.summary || '';
	const text = stripHtml(summarySrc);
	return {
		machineName: raw.attributes.field_project_machine_name,
		title: tr?.title || raw.attributes.title,
		summary: text.length > 220 ? text.slice(0, 220).trimEnd() + '…' : text,
		status: raw.meta?.translation_status ?? 'missing',
		logoUrl: raw.meta?.logo_url ?? null,
		changed: raw.attributes.changed ?? null,
		isTheme: raw.type === 'node--project_theme',
		installs: raw.meta?.installs ?? null
	};
}

/** Detailansicht eines Projekts (/api/projects/:mn). */
export interface ProjectDetail {
	data: {
		attributes: {
			title: string;
			changed?: string;
			field_project_machine_name: string;
			body?: { summary?: string; value?: string };
		};
		meta: {
			translation?: {
				title: string;
				summary: string;
				body: string;
				status: TranslationStatus;
				is_reviewed: boolean;
				screenshot_alts?: Record<string, string>;
			};
			screenshot_urls?: { id: string; url: string; alt: string }[];
			translation_status: TranslationStatus;
			/** true = das Original hat keine Kurzbeschreibung; angezeigt wird nur ein Auszug der Beschreibung */
			summary_generated?: boolean;
			logo_url: string | null;
			is_ignored: boolean;
			next_machine_name: string | null;
			filter_count: number;
			review_count?: number;
		};
	};
}

export interface Suggestion {
	id: number;
	title: string;
	summary: string;
	body: string;
	username: string | null;
	suggestion_type: string;
	created_at: string;
	user_id: number | null;
}

export interface CostEstimate {
	totalTokens: number;
	/** Anzahl passender Glossar-Begriffe, die in den Prompt eingefügt werden */
	glossaryTerms?: number;
	/** true = Stichprobe gezählt und hochgerechnet */
	sampled?: boolean;
	estimatedOutputTokens: number;
	/** null = Preis unbekannt */
	estimatedCost: string | null;
	model: string;
	modelLabel: string;
	pricing: { input: number | null; output: number | null; currency: string; per: number };
	pricingKnown: boolean;
}

export interface TranslateBulkResponse {
	count: number;
	results: { machine_name: string; success: boolean; error?: string }[];
}

export interface SyncStatus {
	active: boolean;
	finished: boolean;
	current: number;
	total: number;
	lastMachineName: string;
	error: string | null;
	shouldStop: boolean;
	lastFullSync: string | null;
	lastQuickSync: string | null;
	syncType: 'quick' | 'full' | null;
	/** Beginn des laufenden/letzten Laufs (ISO) und was darin passiert ist – fehlt bei älteren Servern. */
	startedAt?: string;
	added?: number;
	updated?: number;
	skipped?: number;
}

export interface ModelInfo {
	model: string;
	label: string;
	pricing: { input: number | null; output: number | null; currency: string; per: number };
	pricingKnown: boolean;
}

export interface CategoryTerm {
	id: string;
	attributes: { name: string };
	meta?: { translated_name: string | null };
}

export interface AdminUser {
	id: number;
	username: string;
	name: string | null;
	email: string | null;
	user_type: 'translator' | 'reviewer';
	requested_role?: 'translator' | 'reviewer' | null;
	target_languages: string[];
	avatar_url: string | null;
	created_at: string;
}

export interface VersionCounts {
	[coreVersion: string]: { all: number; missing: number; review: number; released: number };
}

export interface WeeklyData {
	type: 'new_description' | 'stale';
	weeks: number;
	data: { week_start: string; count: number; modules: string[]; truncated: boolean }[];
}

export type AuditCheck = 'title' | 'modules' | 'links' | 'glossary' | 'complete' | 'markup' | 'structure';

export interface AuditStatus {
	running: boolean;
	langcode: string | null;
	checks: AuditCheck[];
	startedAt: string | null;
	finishedAt: string | null;
	processed: number;
	total: number;
	error: string | null;
	counts: Partial<Record<AuditCheck, number>>;
	modulesWithFindings: number;
	titleKinds: Partial<Record<AuditTitleKind, number>>;
	/** Aufteilung der „Andere Zuordnung“-Treffer */
	assignCounts: Partial<Record<AuditAssign, number>>;
	verify: { running: boolean; processed: number; total: number; error: string | null; startedAt: string | null; finishedAt: string | null };
	findingsTotal: number;
	byTerm: Record<string, { term: string; preferred: string; count: number }>;
	/** Vom Audit ausgenommene Übersetzungen (Modul nicht mit Drupal 10+ kompatibel) – fehlt bei älteren Servern */
	excluded?: number;
}

export interface AuditFinding {
	machine_name: string;
	title: string;
	check: AuditCheck;
	/** Nur bei Titel-Treffern */
	kind?: AuditTitleKind;
	trTitle?: string;
	/** Nur bei „Andere Zuordnung“: wohin gehört der gespeicherte Inhalt? */
	assign?: AuditAssign;
	otherModule?: string;
	otherTitle?: string;
	aiChecked?: boolean;
	severity: 'high' | 'medium' | 'low';
	detail: string;
	term?: string;
	preferred?: string;
	forms?: string[];
	/** Je nach Prüfung: fehlende Modulnamen · fehlende Link-Ziele (normalisiert) · Gründe der Unvollständigkeit */
	items?: string[];
	srcPre?: number;
	trPre?: number;
	/** Nur bei „Code-Tags“/„HTML-Struktur“: lässt sich automatisch korrigieren */
	fixable?: boolean;
	/** auto = Server kennt die Korrektur · decide = Mensch wählt · manual = Mensch bearbeitet */
	effort?: 'auto' | 'decide' | 'manual';
	/** Zahl der Stellen, die die automatische Korrektur ändern würde */
	changes?: number;
}

export type AuditLane = 'auto' | 'decide' | 'manual';
export interface AuditLanes {
	langcode: string | null;
	running: boolean;
	lanes: Record<AuditLane, { total: number; byCheck: Partial<Record<AuditCheck, number>> }>;
}
export interface AuditSnippet {
	before: string;
	after: string;
}
export interface AuditCase {
	machine_name: string;
	title: string;
	check: AuditCheck;
	effort: AuditLane;
	severity: 'high' | 'medium' | 'low';
	detail: string;
	fixable: boolean;
	items: string[];
	snippets: AuditSnippet[];
	reviewHref?: string;
	gone?: boolean;
}
export interface AuditAction {
	name: string;
	created: string;
	by: string;
	label: string;
	langcode: string;
	count: number;
	undone: boolean;
}

/** Fall im Review-Editor: Treffer eines Moduls + Vorheriger/Nächster der gefilterten Audit-Liste */
export interface AuditCase {
	langcode: string;
	machine_name: string;
	findings: AuditFinding[];
	position: number | null;
	total: number;
	prev: string | null;
	next: string | null;
}

export type AuditTitleKind = 'translated' | 'other-module' | 'empty' | 'case';

export type AuditAssign = 'other' | 'title-only' | 'unclear';

export interface AuditDetail {
	machine_name: string;
	assign: AuditAssign | null;
	scM: number | null;
	scO: number | null;
	source: { title: string; text: string };
	translation: { title: string; text: string };
	other: { machine_name: string; title: string; text: string } | null;
}

export interface QueueJob {
	id: number;
	user_id: number;
	username: string | null;
	langcode: string;
	status: 'running' | 'paused' | 'done' | 'cancelled';
	total: number;
	note: string | null;
	last_error: string | null;
	created_at: string;
	updated_at: string;
	ok: number;
	failed: number;
	pending: number;
	working: number;
}

// ── Store-Daten (pb_store), siehe STORE_DATA.md ──────────────────────────────

export interface StorePickText {
	headline: string;
	text: string;
}
export interface StorePick {
	machine_name: string;
	banner_url: string | null;
	active: boolean;
	/** je Sprache; 'en' ist der Ausgangstext */
	texts: Record<string, StorePickText>;
}
export interface StorePerson {
	username: string;
	display_name: string;
	profile_url: string | null;
	picture_url: string | null;
	source?: 'scraped' | 'manual';
	locked?: number;
	/** Zahl der Projekte, bei denen die Person Maintainer ist */
	projects?: number;
}
export interface StoreOrg {
	id: number;
	name: string;
	url: string | null;
	logo_url: string | null;
	/** Profil von drupal.org (nur lesbar): Kurzbeschreibung als Text, Sitz, eigene Webseite */
	description?: string | null;
	headquarters?: string | null;
	homepage_url?: string | null;
	source?: 'scraped' | 'manual';
	locked?: number;
	projects?: number;
	/** Knotennummer der Organisation auf drupal.org (nur bei automatisch gefundenen) */
	nid?: number | null;
}
export interface StoreProjectMeta {
	logo_url: string | null;
	banner_url: string | null;
	license: string | null;
	homepage_url: string | null;
	docs_url: string | null;
	issues_url: string | null;
	source_url: string | null;
	donate_url: string | null;
	demo_url: string | null;
	hidden: boolean;
}
export interface StoreProjectEdit {
	machine_name: string;
	title: string | null;
	meta: StoreProjectMeta;
	/** Herkunft je Feld: 'manual' = von Hand gesetzt */
	sources: Record<string, string>;
	maintainers: StorePerson[];
	supporters: StoreOrg[];
	/** Kurztext je Sprache */
	taglines: Record<string, string>;
}
export interface StoreCoverageRow {
	machine_name: string;
	installs: number;
	gaps: string[];
}
export interface StoreCoverage {
	rows: StoreCoverageRow[];
	totals: { projects: number; complete: number; missing: Record<string, number> };
	note?: string;
}

export interface StoreScrapeStatus {
	/** Der Hub liest von selbst (aus nur mit STORE_MAINTAINER_SCRAPE=0) */
	scheduled: boolean;
	running: boolean;
	/** Fortschritt des laufenden Laufs */
	progress: { total: number; done: number; current: string | null; started_at: string; stopping: boolean; eta_seconds: number | null } | null;
	last_run: { at: string; projects: number; ok: number; empty: number; failed: number; blocked?: number; stopped: string | null } | null;
	/** Pause nach einer Sperre durch drupal.org (429/403), sonst null */
	pause: { until: string; reason: string; count: number } | null;
	/** Projekte, die dran sind (alle, die noch nie oder veraltet gelesen wurden) */
	pending: number;
	pause_seconds: number;
}

export interface StoreRatingRow {
	machine_name: string;
	/** voller Hash der Seitenkennung (für Aktionen) */
	site_hash: string;
	/** erste Zeichen davon, zur Anzeige */
	site: string;
	stars: number;
	hidden: boolean;
	updated_at: string;
}
export interface StoreRatings {
	min_votes: number;
	totals: { votes: number; hidden: number; sites: number; modules: number };
	top: { machine_name: string; votes: number; average: number }[];
	ratings: StoreRatingRow[];
}

export interface StoreSearchStatus {
	modules: number;
	built_at: string | null;
	running: boolean;
	last: { at: string; modules?: number; translated?: number; seconds?: number; error?: string } | null;
}
export interface StoreSearchHit {
	machine_name: string;
	score: number;
}
export interface StoreSynonym {
	lang: string;
	term: string;
	expansion: string;
}

// ── Läufe (Maintainer, Organisationen): Einstellungen, Zustand, Verlauf ──────
export type ScrapeKind = 'maintainers' | 'organizations' | 'themes' | 'releases';
export interface ScrapeRunState {
	id: ScrapeKind;
	server: string;
	state: 'running' | 'next' | 'waiting' | 'idle' | 'off' | 'window' | 'rest';
	manual?: boolean;
	waits_for?: ScrapeKind;
	until?: string;
}
export interface ScrapeControl {
	order: ScrapeKind[];
	parallel: 1 | 2;
	/** Leer in den ersten Minuten nach einem Neustart */
	runs: ScrapeRunState[];
}
export interface ScrapeWindow {
	/** 1 = Montag … 7 = Sonntag */
	days: number[];
	from: string;
	to: string;
}
export interface ScrapeSettings {
	kind: ScrapeKind;
	enabled: boolean;
	mode: 'always' | 'windows';
	windows: ScrapeWindow[];
	timezone: string;
	delay_seconds: number;
	batch: number;
}
export interface ScrapeAllowed {
	allowed: boolean;
	reason?: 'disabled' | 'outside window';
}
export interface ScrapePause {
	until: string;
	reason: string;
	count: number;
}
export interface ScrapeRunResult {
	at?: string;
	projects?: number;
	ok?: number;
	empty?: number;
	failed?: number;
	blocked?: number;
	steps?: number;
	items?: number;
	orgs?: number;
	pages?: number;
	themes?: number;
	removed?: number;
	usage_pages?: number;
	checked?: number;
	stopped?: string | null;
}
export interface ScrapeKindState {
	settings: ScrapeSettings;
	allowed: ScrapeAllowed;
	running: boolean;
	pause: ScrapePause | null;
	progress: { started_at: string; total?: number; done?: number; current?: string | null; steps?: number; stopping?: boolean; eta_seconds?: number | null } | null;
	last_run: ScrapeRunResult | null;
}
export interface ScrapeSweep {
	type: string;
	page: number;
	pages: number | null;
	done: boolean;
	updated_at: string | null;
}
export interface ScrapeRunRow {
	id: number;
	kind: ScrapeKind;
	started_at: string;
	ended_at: string;
	trigger: 'auto' | 'manual';
	stopped: string | null;
	result: ScrapeRunResult;
}
export interface ScrapeOverview {
	now: string;
	min_delay_seconds: number;
	maintainers: ScrapeKindState & { pending: number };
	organizations: ScrapeKindState & { items: number; organizations_missing: number; organizations: number; projects_read: number; sweeps: ScrapeSweep[] };
	themes: ScrapeKindState & { themes: number; releases_read: number; with_installs: number; synced_at: string | null };
	releases: ScrapeKindState & { total: number; done: number };
	control: ScrapeControl;
	runs: ScrapeRunRow[];
}

// ── Tagesbericht und Push ────────────────────────────────────────────────────
export interface ReportSettings {
	enabled: boolean;
	send_time: string;
	timezone: string;
	lang: 'de' | 'en';
	last_sent_date: string | null;
}
export interface DailyReport {
	generated_at: string;
	hours: number;
	maintainers: { enabled: boolean; running: boolean; pending: number; read_24h: number; per_hour: number; eta_hours: number | null; people: number; people_without_picture: number };
	organizations: {
		enabled: boolean;
		running: boolean;
		projects_read: number;
		items_pending: number;
		organizations: number;
		organizations_missing: number;
		links: number;
		pages_done: number;
		pages_total: number;
		requests_left: number;
		eta_hours: number;
	};
	trouble: { runs: number; blocked: number; failed: number };
	resources: {
		samples: number;
		hours: number;
		cpu_cores: number;
		node: { rss_mb: number | null; rss_avg_mb: number | null; rss_max_mb: number | null; cpu_pct: number | null; cpu_avg_pct: number | null; cpu_max_pct: number | null; loop_p99_max_ms: number | null };
		host: { load1: number | null; load_avg: number | null; load_max: number | null; mem_used_mb: number | null; mem_total_mb: number | null; mem_max_mb: number | null; disk_free_gb: number | null; disk_total_gb: number | null; disk_free_min_gb: number | null };
		db: { size_mb: number | null; threads: number | null };
	};
}
export interface ReportOverview {
	report: DailyReport;
	settings: ReportSettings;
	push: { public_key: string | null; devices: { id: number; label: string | null; created_at: string; last_ok_at: string | null; fail_count: number; hash: string }[] };
}

// ── Automatische Empfehlungen ────────────────────────────────────────────────
export interface AutoPicksState {
	settings: { auto_enabled: boolean; pick_count: number; min_installs: number };
	/** Von Hand gesetzte Empfehlungen (zählen zur Gesamtzahl) */
	manual: number;
	today: { machine_name: string; title: string }[];
}

// ── Fortschritt der Läufe (Knopf im Store-Bereich) ───────────────────────────
export interface ProgressRun {
	id: 'organizations' | 'maintainers' | 'releases' | 'themes';
	state: 'running' | 'pause' | 'off' | 'window' | 'ready' | 'done';
	done: number;
	total: number;
	percent: number;
	eta_hours: number;
	/** Organisationen: wie viele sich auf drupal.org nicht lesen lassen. Themes: wann Liste und Installationszahlen gelesen wurden. */
	detail?: { unreadable?: number; synced_at?: string | null; usage?: { read_at: string | null; page: number; pages: number | null } };
}
export interface ProgressOverview {
	updated_at: string;
	overall: { eta_hours: number; finish_at: string | null; percent: number; windows: boolean };
	runs: ProgressRun[];
	problems: { blocked: number; failed: number; paused: boolean };
}

// ── Anwendungsfälle übersetzen (Store-Bereich) ───────────────────────────────
export interface DocsTranslateStatus {
	job: {
		running: boolean;
		mode?: 'translate' | 'rewrite';
		lang: string | null;
		total: number;
		done: number;
		translated: number;
		skippedHuman: number;
		failed: number;
		current: string | null;
		startedAt: string | null;
		finishedAt: string | null;
		stopped: boolean;
		error: string | null;
		errors: string[];
	};
	coverage: { lang: string; docs: number; translated: number; human: number; address?: number } | null;
	hasKey: boolean;
}

export interface DocsTranslateEstimate {
	count: number;
	inputTokens: number;
	outputTokens: number;
	cost: number | null;
	model?: string;
}
