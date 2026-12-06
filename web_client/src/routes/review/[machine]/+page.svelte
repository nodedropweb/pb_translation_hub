<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto, beforeNavigate } from '$app/navigation';
	import { ArrowLeft, ArrowRight, Save, BadgeCheck, Undo2, Eye, Code, History, Lock, LockOpen, RotateCcw, Sparkles, GitCompare, Languages } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import { sanitizeHtml } from '#lib/sanitize.js';
	import AiTranslateDialog from '#lib/components/AiTranslateDialog.svelte';
	import HtmlToolbar from '#lib/components/HtmlToolbar.svelte';
	import DiffView from '#lib/components/DiffView.svelte';
	import RichEditor from '#lib/components/RichEditor.svelte';
	import { glossaryHighlight } from '#lib/editor/glossaryHighlight.js';
	import { reviewCount } from '#lib/state/reviewCount.svelte.js';
	import DeeplDialog from '#lib/components/DeeplDialog.svelte';
	import AuditBar from '#lib/components/AuditBar.svelte';
	import { auditMarks, revealMark } from '#lib/editor/auditMarks.js';
	import { buildRules } from '#lib/editor/auditRules.js';
	import { celebrate } from '#lib/state/celebrate.svelte.js';
	import { vt } from '#lib/state/transition.js';
	import type { ProjectDetail, Suggestion, TranslationStatus, GlossaryTerm, AuditCase } from '#lib/api/types.js';

	const STATUS_LABEL: Record<string, string> = {
		missing: t('Fehlt'),
		translated: t('Übersetzt'),
		review: t('Im Review'),
		stale: t('Veraltet'),
		released: t('Freigegeben')
	};

	const machine = $derived(page.params.machine ?? '');
	const lang = $derived(page.url.searchParams.get('lang') ?? 'de');
	const filter = $derived(page.url.searchParams.get('filter') ?? 'all');
	/** "module", "theme" oder leer: "Nächstes" bleibt in dieser Auswahl. */
	const type = $derived(page.url.searchParams.get('type') ?? '');

	let detail = $state<ProjectDetail['data'] | null>(null);
	let loading = $state(true);
	let error = $state('');
	let notice = $state('');
	let busy = $state<'' | 'save' | 'approve' | 'unreview'>('');

	// Bearbeitungszustand
	let title = $state('');
	let summary = $state('');
	let body = $state('');
	let baseline = $state('');
	let bodyView = $state<'visual' | 'edit' | 'diff'>('visual');
	// Zuletzt gespeicherte Fassung (Grundlage für die Änderungsansicht)
	let baseSummary = $state('');
	let baseBody = $state('');
	let compareId = $state<number | null>(null);
	// Modulnamen bleiben Englisch: Titel ist gesperrt, bis man ihn bewusst entsperrt
	// (z. B. um einen von der KI versehentlich übersetzten Titel zu korrigieren).
	let titleLocked = $state(true);
	let aiOpen = $state(false);
	let sumEl: HTMLTextAreaElement | undefined = $state();
	let bodyEl: HTMLTextAreaElement | undefined = $state();

	let deeplOpen = $state(false);
	const hasDeepl = $derived(!!auth.user?.has_deepl_api_key);
	const srcChars = $derived((detail?.attributes.body?.summary?.length ?? 0) + (detail?.attributes.body?.value?.length ?? 0));

	function openDeepl() {
		if (dirty && !confirm(t('Die DeepL-Übersetzung überschreibt deine ungespeicherten Änderungen. Fortfahren?'))) return;
		deeplOpen = true;
	}

	function openAi() {
		if (dirty && !confirm(t('Die KI-Übersetzung überschreibt deine ungespeicherten Änderungen. Fortfahren?'))) return;
		aiOpen = true;
	}

	let suggestions = $state<Suggestion[]>([]);
	let showSuggestions = $state(false);

	const canApprove = $derived(auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer');
	// Alt-Texte der Screenshots (Bild-ID → übersetzter Text)
	let alts = $state<Record<string, string>>({});
	const shots = $derived(detail?.meta.screenshot_urls ?? []);
	const snapshot = $derived(JSON.stringify([title, summary, body, alts]));
	const dirty = $derived(!loading && snapshot !== baseline);
	const status = $derived<TranslationStatus>(detail?.meta.translation_status ?? 'missing');

	const src = $derived(detail?.attributes);
	const srcSummary = $derived(sanitizeHtml(src?.body?.summary ?? ''));
	const srcBody = $derived(sanitizeHtml(src?.body?.value ?? ''));

	// Glossar: Begriffe im Original finden, im Original und in der Übersetzung hervorheben
	let glossary = $state<GlossaryTerm[]>([]);
	$effect(() => {
		const l = lang;
		api.get<GlossaryTerm[]>('/glossary', { query: { langcode: l } })
			.then((r) => (glossary = r))
			.catch(() => (glossary = []));
	});
	const plain = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');
	const hasWord = (text: string, w: string) =>
		w.trim().length > 1 && new RegExp(`(?<![\\p{L}\\p{N}_])${w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
	const srcPlain = $derived(plain((src?.title ?? '') + ' ' + (src?.body?.summary ?? '') + ' ' + (src?.body?.value ?? '')));
	const glHits = $derived(glossary.filter((t) => [t.source_word, ...t.word_forms].some((w) => hasWord(srcPlain, w))));
	const trPlain = $derived(plain(summary + ' ' + body));
	const glRows = $derived(glHits.map((t) => ({ t, used: hasWord(trPlain, t.preferred_word) })));
	const glMissing = $derived(glRows.filter((r) => !r.used).length);
	// Sprachprüfung: Wörter, die nie als Rechtschreibfehler gelten (stehen schon im Original, Glossar, Modulname)
	const ltKnown = $derived(
		new Set<string>([
			...(`${srcPlain} ${title} ${machine.replace(/_/g, ' ')}`.toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? []),
			...glossary.flatMap((t) => (t.preferred_word.toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? []))
		])
	);
	const emptyLt = { spelling: 0, grammar: 0, checking: false, supported: true };
	let ltSum = $state({ ...emptyLt });
	let ltBody = $state({ ...emptyLt });
	const ltSupported = $derived(ltSum.supported && ltBody.supported);
	const ltSpelling = $derived(ltSum.spelling + ltBody.spelling);
	const ltGrammar = $derived(ltSum.grammar + ltBody.grammar);
	// Original ohne eigene Kurzbeschreibung: links steht nur der automatische Auszug (wie im Project Browser)
	// Kann der visuelle Editor einen Text nicht laden: HTML-Ansicht zeigen, damit nichts leer wirkt oder überschrieben wird
	function editorFailed() {
		bodyView = 'edit';
		notice = t('Der visuelle Editor kann diesen Text nicht darstellen – er steht unverändert in der HTML-Ansicht.');
	}
	const sumGenerated = $derived(!!detail?.meta.summary_generated);
	// Ohne Original-Kurzbeschreibung und mit leerem Feld: Editor einklappen, bis jemand ihn bewusst öffnet
	let sumOpen = $state(false);
	$effect(() => {
		void machine;
		sumOpen = false;
	});
	const sumCollapsed = $derived(sumGenerated && !summary.trim() && !sumOpen);
	const srcWords = $derived(glHits.flatMap((t) => [t.source_word, ...t.word_forms]));
	const trWords = $derived(glHits.map((t) => t.preferred_word));

	// ── Audit-Modus: Aufruf aus der Audit-Liste (…?audit=1&check=…) ──────────────────────────────
	// Zeigt die Treffer dieses Moduls, markiert sie im Original und im Editor und führt zum nächsten Fall.
	const AUDIT_KEYS = ['check', 'kind', 'assign', 'severity'];
	const auditOn = $derived(page.url.searchParams.get('audit') === '1' && canApprove);
	const auditFilter = $derived(Object.fromEntries(AUDIT_KEYS.map((k) => [k, page.url.searchParams.get(k) ?? ''])));
	const auditQs = $derived(
		new URLSearchParams(AUDIT_KEYS.flatMap((k) => (page.url.searchParams.get(k) ? [[k, page.url.searchParams.get(k)!]] : []))).toString()
	);
	const auditListHref = $derived(`/audit${auditQs ? `?${auditQs}` : ''}`);
	const auditCaseHref = (m: string) => `/review/${m}?lang=${lang}&audit=1${auditQs ? `&${auditQs}` : ''}`;
	let auditCase = $state<AuditCase | null>(null);
	let auditError = $state('');
	let auditBusy = $state(false);
	const rules = $derived(auditOn && auditCase ? buildRules(auditCase.findings, (src?.body?.summary ?? '') + (src?.body?.value ?? '')) : { src: [], tr: [] });

	async function loadAuditCase() {
		auditError = '';
		try {
			auditCase = await api.get<AuditCase>('/audit/module', { query: { machine_name: machine, ...auditFilter } });
		} catch (e) {
			auditCase = null;
			auditError =
				e instanceof ApiError && e.status === 404
					? t('Kein Audit-Ergebnis vorhanden (der Server wurde neu gestartet?). Bitte den Audit in der Liste neu starten.')
					: t('Audit-Daten konnten nicht geladen werden.');
		}
	}
	async function recheckAudit() {
		if (!auditOn || auditBusy) return;
		auditBusy = true;
		auditError = '';
		const hadFindings = (auditCase?.findings.length ?? 0) > 0;
		try {
			auditCase = await api.post<AuditCase>('/audit/recheck', { machine_name: machine, ...auditFilter });
			// Alle Hinweise dieses Falls erledigt → kleines Konfetti
			if (hadFindings && auditCase.findings.length === 0) celebrate.small();
		} catch (e) {
			auditError = e instanceof ApiError ? e.message : t('Erneutes Prüfen fehlgeschlagen.');
		} finally {
			auditBusy = false;
		}
	}
	$effect(() => {
		void machine;
		if (auditOn) void loadAuditCase();
		else auditCase = null;
	});

	let loadToken = 0;
	async function load() {
		const token = ++loadToken;
		loading = true;
		error = '';
		notice = '';
		suggestions = [];
		showSuggestions = false;
		try {
			const res = await api.get<ProjectDetail>(`/projects/${encodeURIComponent(machine)}`, {
				query: { langcode: lang, filter, type }
			});
			if (token !== loadToken) return;
			detail = res.data;
			const tr = res.data.meta.translation;
			title = tr?.title || res.data.attributes.title;
			titleLocked = true;
			summary = tr?.summary ?? '';
			body = tr?.body ?? '';
			alts = { ...(tr?.screenshot_alts ?? {}) };
			baseline = JSON.stringify([title, summary, body, alts]);
			baseSummary = summary;
			baseBody = body;
			compareId = null;
			bodyView = 'visual';
		} catch (e) {
			if (token !== loadToken) return;
			error =
				e instanceof ApiError && e.status === 404
					? t('Projekt nicht gefunden.')
					: t('Das Projekt konnte nicht geladen werden.');
		} finally {
			if (token === loadToken) loading = false;
		}
	}

	async function toggleSuggestions() {
		showSuggestions = !showSuggestions;
		if (!showSuggestions || suggestions.length) return;
		try {
			suggestions = await api.get<Suggestion[]>(`/suggestions/${lang}/${encodeURIComponent(machine)}`);
		} catch {
			notice = t('Vorschläge konnten nicht geladen werden.');
		}
	}

	function applySuggestion(s: Suggestion) {
		if (!titleLocked) title = s.title ?? '';
		summary = s.summary ?? '';
		body = s.body ?? '';
		bodyView = 'visual';
	}

	async function save(approve: boolean) {
		if (busy) return;
		busy = approve ? 'approve' : 'save';
		error = '';
		notice = '';
		try {
			await api.post(`/translations/${lang}/${encodeURIComponent(machine)}`, {
				title,
				summary,
				body,
				screenshot_alts: alts,
				is_review: approve
			});
			baseline = snapshot;
			baseSummary = summary;
			baseBody = body;
			if (detail) {
				const st: TranslationStatus = approve ? 'released' : 'review';
				detail.meta.translation_status = st;
				detail.meta.translation = { title, summary, body, status: st, is_reviewed: approve, screenshot_alts: { ...alts } };
			}
			notice = approve ? t('Freigegeben.') : t('Gespeichert (im Review).');
			if (approve) {
				// Letztes Modul im Review freigegeben → großes Konfetti
				await reviewCount.refresh(lang);
				if (reviewCount.n === 0) celebrate.big();
			} else void reviewCount.refresh(lang);
			if (auditOn) await recheckAudit(); // Treffer neu berechnen, damit erledigte Stellen verschwinden
			if (approve && (auditOn ? auditCase?.next : detail?.meta.next_machine_name)) await next();
		} catch (e) {
			error = e instanceof ApiError ? t('Speichern fehlgeschlagen: {message}', { message: e.message }) : t('Speichern fehlgeschlagen.');
		} finally {
			busy = '';
		}
	}

	async function unreview() {
		if (busy) return;
		busy = 'unreview';
		try {
			await api.patch(`/translations/${lang}/${encodeURIComponent(machine)}/unreview`);
			if (detail) detail.meta.translation_status = 'review';
			notice = t('Freigabe zurückgezogen.');
			void reviewCount.refresh(lang);
		} catch {
			error = t('Zurückziehen fehlgeschlagen.');
		} finally {
			busy = '';
		}
	}

	async function next() {
		if (auditOn) {
			// Im Audit-Modus geht „weiter“ zum nächsten Fall der Audit-Liste, nicht zum nächsten Review-Modul
			if (auditCase?.next) {
				vt.direction = 'next';
				await goto(auditCaseHref(auditCase.next));
			}
			return;
		}
		const n = detail?.meta.next_machine_name;
		if (n) await goto(`/review/${n}?lang=${lang}&filter=${filter}${type ? `&type=${type}` : ''}`);
	}

	function back(e: MouseEvent) {
		e.preventDefault();
		if (history.length > 1) history.back();
		else goto('/');
	}

	// Neu laden, wenn sich Projekt/Sprache/Filter in der URL ändern
	$effect(() => {
		void machine;
		void lang;
		void filter;
		load();
	});

	// Ungespeicherte Änderungen: Warnung beim Verlassen
	beforeNavigate((nav) => {
		if (dirty && !nav.willUnload && nav.to && !confirm(t('Ungespeicherte Änderungen verwerfen?'))) nav.cancel();
	});
	onMount(() => {
		const onUnload = (e: BeforeUnloadEvent) => {
			if (dirty) e.preventDefault();
		};
		const onKey = async (e: KeyboardEvent) => {
			const mod = e.ctrlKey || e.metaKey;
			// Strg+Alt+S: speichern (falls geändert) und zum nächsten Modul
			if (mod && e.altKey && e.code === 'KeyS') {
				e.preventDefault();
				if (e.repeat || busy) return;
				if (dirty) {
					await save(false);
					if (error) return; // Speichern fehlgeschlagen → hier bleiben
				}
				await next();
				return;
			}
			// Strg+S: nur speichern
			if (mod && !e.altKey && e.key.toLowerCase() === 's') {
				e.preventDefault();
				if (dirty) save(false);
			}
		};
		window.addEventListener('beforeunload', onUnload);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('beforeunload', onUnload);
			window.removeEventListener('keydown', onKey);
		};
	});
</script>

<svelte:head><title>{src?.title ?? machine} {t('· Review · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<a class="btn btn-ghost" href="/" onclick={back}>
			<ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Zurück')}
		</a>
		<div class="titles">
			<h2>{src?.title ?? machine}</h2>
			<p class="mn">{machine} · {lang}</p>
		</div>
		{#if bodyView === 'visual' && ltSupported}
			<span class="lt-count" title={t('Rechtschreib- und Grammatikprüfung (LanguageTool). Klick auf eine Markierung zeigt Vorschläge.')}>
				{#if ltSum.checking || ltBody.checking}{t('Prüfe …')}
				{:else if ltSpelling + ltGrammar === 0}{t('Keine Sprachhinweise')}
				{:else}
					<span class="s">{ltSpelling} {t('Rechtschreibung')}</span> · <span class="g">{ltGrammar} {t('Grammatik')}</span>
				{/if}
			</span>
		{/if}
		{#if reviewCount.n !== null}
			<span class="open-count" title={t('Module im Review (Sprache und Drupal-Version wie im Dashboard gewählt)')}>
				<strong>{reviewCount.n}</strong> {reviewCount.n === 1 ? t('Modul') : t('Module')} {t('im Review')}
			</span>
		{/if}
		<span class="badge" data-status={status}>{STATUS_LABEL[status]}</span>
	</div>

	{#if auditOn}
		<AuditBar
			data={auditCase}
			error={auditError}
			busy={auditBusy}
			listHref={auditListHref}
			caseHref={auditCaseHref}
			onrecheck={recheckAudit}
			onreveal={(id) => revealMark('au-src', id)}
		/>
	{/if}

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if notice}<p class="msg ok" role="status">{notice}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
		<div class="skeleton sk"></div>
	{:else if detail}
		{#if glRows.length}
			<section class="glass-card gl-strip" aria-label={t('Glossar-Begriffe in diesem Modul')}>
				<span class="gl-title">{t('Glossar in diesem Text')}</span>
				<ul class="gl-list">
					{#each glRows as r (r.t.id)}
						<li class="gl-chip" class:miss={!r.used} title={r.t.explanation ?? ''}>
							<span class="en">{r.t.source_word}</span>
							<span aria-hidden="true">→</span>
							<strong>{r.t.preferred_word}</strong>
							<span class="state">{r.used ? t('verwendet') : t('fehlt')}</span>
						</li>
					{/each}
				</ul>
				{#if glMissing}<span class="gl-note">{glMissing} {glMissing === 1 ? t('Begriff fehlt') : t('Begriffe fehlen')} {t('noch in der Übersetzung')}</span>{/if}
			</section>
		{/if}
		<!-- Split-View: links das Original, rechts die Übersetzung — zeilenweise ausgerichtet (Titel · Kurzbeschreibung · Beschreibung) -->
		<section class="glass-card split" aria-label={t('Original und Übersetzung')}>
			<h3 class="colh src-h" id="src-h">{t('Original')} <span class="lang">{t('Englisch')}</span></h3>
			<h3 class="colh tr-h" id="tr-h">{t('Übersetzung')} <span class="lang">{lang}</span> <span class="dirty" hidden={!dirty}>{t('· ungespeichert')}</span></h3>

			<!-- Titel -->
			<div class="cell src">
				<span class="label">{t('Titel')}</span>
				<p class="val">{src?.title}</p>
			</div>
			<div class="cell tr">
				<label class="label" for="tr-title">{t('Titel (Modulname, bleibt Englisch)')}</label>
				<div class="title-row">
					<input id="tr-title" class="input" bind:value={title} readonly={titleLocked} class:locked={titleLocked} />
					{#if title !== src?.title}
						<button class="btn btn-ghost btn-icon" onclick={() => (title = src?.title ?? '')} aria-label={t('Originaltitel wiederherstellen')} title={t('Originaltitel wiederherstellen')}>
							<RotateCcw class="icon" strokeWidth={1.5} />
						</button>
					{/if}
					<button
						class="btn btn-glass btn-icon"
						onclick={() => (titleLocked = !titleLocked)}
						aria-pressed={!titleLocked}
						aria-label={titleLocked ? t('Titel zum Bearbeiten entsperren') : t('Titel sperren')}
						title={titleLocked ? t('Titel entsperren') : t('Titel sperren')}
					>
						{#if titleLocked}<Lock class="icon" strokeWidth={1.5} />{:else}<LockOpen class="icon" strokeWidth={1.5} />{/if}
					</button>
				</div>
			</div>

			<!-- Kurzbeschreibung -->
			<div class="cell src">
				<span class="label">{t('Kurzbeschreibung')}{#if sumGenerated} <em class="auto">{t('(automatisch)')}</em>{/if}</span>
				{#if srcSummary}
					<div class="prose" use:glossaryHighlight={{ words: srcWords, name: 'gl-src', dep: srcSummary }} use:auditMarks={{ rules: rules.src, name: 'au-src' }}>{@html srcSummary}</div>
				{:else}
					<p class="muted">{t('Das Original hat keine Kurzbeschreibung.')}</p>
				{/if}
				{#if sumGenerated}
					<p class="hint">
						{t('Das Original hat')} <strong>{t('keine eigene Kurzbeschreibung')}</strong>{t('. Der Project Browser zeigt in der Liste stattdessen die ersten 200 Zeichen der Beschreibung (gekürzt an der Wortgrenze, mit „…“). Die Beschreibung steht darunter vollständig.')}
					</p>
				{/if}
			</div>
			<div class="cell tr">
				<label class="label" for="tr-sum">{t('Kurzbeschreibung')}{#if sumGenerated} <em class="auto">{t('(bleibt leer)')}</em>{/if}</label>
				{#if sumCollapsed}
					<!-- Kurz halten: sonst entsteht links eine große Lücke (Zeilen sind zeilenweise ausgerichtet) -->
					<p class="hint">
						{t('Leer lassen ist richtig: Der Project Browser macht die Kurzbeschreibung selbst aus den ersten 200 Zeichen deiner übersetzten Beschreibung.')}
					</p>
					<div>
						<button type="button" class="btn btn-ghost" onclick={() => (sumOpen = true)}>{t('Eigene Kurzbeschreibung schreiben')}</button>
					</div>
				{:else}
					{#if sumGenerated}
						{#if summary.trim()}
							<p class="hint warn">
								{t('Das Original hat keine Kurzbeschreibung. Dieser Text ersetzt in der Liste den automatischen Auszug der Beschreibung. Gewollt? Sonst leeren, dann erzeugt der Project Browser den Auszug aus deiner übersetzten Beschreibung.')}
							</p>
						{:else}
							<p class="hint">{t('Der Project Browser würde sonst die ersten 200 Zeichen der Beschreibung zeigen.')}</p>
						{/if}
					{/if}
					{#if bodyView === 'visual'}
						<RichEditor value={summary} onchange={(v) => (summary = v)} minHeight="5rem" label={t('Kurzbeschreibung')} terms={trWords} langcode={lang} known={ltKnown} onlt={(r) => (ltSum = r)} onfail={editorFailed} auditRules={rules.tr} />
					{:else}
						<HtmlToolbar target={sumEl} value={summary} onchange={(v) => (summary = v)} />
						<textarea id="tr-sum" class="input code fit" rows="4" bind:this={sumEl} bind:value={summary} spellcheck="false"></textarea>
					{/if}
				{/if}
			</div>

			<!-- Beschreibung -->
			<div class="cell src">
				<span class="label">{t('Beschreibung')}</span>
				<div class="prose" use:glossaryHighlight={{ words: srcWords, name: 'gl-src', dep: srcBody }} use:auditMarks={{ rules: rules.src, name: 'au-src' }}>{@html srcBody || t('<p class="muted">Keine Beschreibung.</p>')}</div>
			</div>
			<div class="cell tr">
				<div class="row">
					<label class="label" for="tr-body">{t('Beschreibung (HTML)')}</label>
					<div class="seg" role="tablist" aria-label={t('Ansicht')}>
						<button
							role="tab"
							aria-selected={bodyView === 'visual'}
							class:on={bodyView === 'visual'}
							onclick={() => (bodyView = 'visual')}
						>
							<Eye class="icon-sm" strokeWidth={1.5} /> {t('Visuell')}
						</button>
						<button
							role="tab"
							aria-selected={bodyView === 'edit'}
							class:on={bodyView === 'edit'}
							onclick={() => (bodyView = 'edit')}
						>
							<Code class="icon-sm" strokeWidth={1.5} /> {t('HTML')}
						</button>
						<button
							role="tab"
							aria-selected={bodyView === 'diff'}
							class:on={bodyView === 'diff'}
							onclick={() => (bodyView = 'diff')}
						>
							<GitCompare class="icon-sm" strokeWidth={1.5} /> {t('Änderungen')}
						</button>
					</div>
				</div>
				{#if bodyView === 'edit'}
					<HtmlToolbar target={bodyEl} value={body} onchange={(v) => (body = v)} />
					<textarea id="tr-body" class="input code fit tall" rows="16" bind:this={bodyEl} bind:value={body} spellcheck="false"></textarea>
				{:else if bodyView === 'diff'}
					<DiffView
						before={baseSummary + (baseSummary && baseBody ? '\n\n' : '') + baseBody}
						after={summary + (summary && body ? '\n\n' : '') + body}
						beforeLabel={t('Zuletzt gespeichert')}
						afterLabel={t('Aktuell im Editor')}
					/>
				{:else}
					<RichEditor value={body} onchange={(v) => (body = v)} minHeight="16rem" label={t('Beschreibung')} terms={trWords} langcode={lang} known={ltKnown} onlt={(r) => (ltBody = r)} onfail={editorFailed} auditRules={rules.tr} />
					<p class="hint">{t('Du kannst direkt in das Feld schreiben. Formatieren über die Leiste, den Rohtext findest du im Tab „HTML“.')}</p>
				{/if}
			</div>
		</section>

		<!-- 2b) Screenshot-Alt-Texte -->
		{#if shots.length}
			<section class="glass-card block" aria-labelledby="alt-h">
				<h3 id="alt-h">{t('Screenshot-Alt-Texte')}</h3>
				<p class="muted">{t('Beschreibungen für Screenshots (Barrierefreiheit). Leer lassen, um den englischen Text zu verwenden.')}</p>
				{#each shots as s, i (s.id)}
					<div class="shot">
						<img
							class="shot-img"
							src={s.url}
							referrerpolicy="no-referrer"
							alt={s.alt || t('Screenshot {i}', { i: i + 1 })}
							loading="lazy"
							decoding="async"
						/>
						<div class="field">
							<span class="label">{t('Screenshot')} {i + 1} {t('· Original:')} {s.alt || '—'}</span>
							<label class="sr-only" for={`alt-${s.id}`}>{t('Übersetzter Alt-Text für Screenshot')} {i + 1}</label>
							<input
								id={`alt-${s.id}`}
								class="input"
								value={alts[s.id] ?? ''}
								oninput={(e) => (alts[s.id] = e.currentTarget.value)}
								placeholder={t('Übersetzter Alt-Text …')}
							/>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		<!-- 3) Frühere Versionen -->
		<section class="glass-card block">
			<button class="btn btn-ghost sug-toggle" onclick={toggleSuggestions} aria-expanded={showSuggestions}>
				<History class="icon-sm" strokeWidth={1.5} /> {t('Frühere Versionen & Vorschläge')}
			</button>
			{#if showSuggestions}
				{#if suggestions.length === 0}
					<p class="muted">{t('Keine Vorschläge vorhanden.')}</p>
				{:else}
					<ul class="sugs">
						{#each suggestions as s (s.id)}
							<li>
								<div>
									<strong>{s.title || t('(ohne Titel)')}</strong>
									<p class="mn">
										{s.username ?? 'unbekannt'} · {s.suggestion_type} · {new Date(s.created_at).toLocaleString(i18n.bcp47)}
									</p>
								</div>
								<div class="sug-acts">
									<button class="btn btn-ghost" onclick={() => (compareId = compareId === s.id ? null : s.id)} aria-expanded={compareId === s.id}>
										<GitCompare class="icon-sm" strokeWidth={1.5} /> {t('Vergleichen')}
									</button>
									<button class="btn btn-glass" onclick={() => applySuggestion(s)}>{t('Übernehmen')}</button>
								</div>
								{#if compareId === s.id}
									<div class="cmp">
										<DiffView
											before={(s.summary ? s.summary + '\n\n' : '') + (s.body ?? '')}
											after={summary + (summary && body ? '\n\n' : '') + body}
											beforeLabel={t('Dieser Vorschlag')}
											afterLabel={t('Aktuell im Editor')}
										/>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
		</section>
	{/if}
</div>

<DeeplDialog
	bind:open={deeplOpen}
	machineName={machine}
	langcode={lang}
	chars={srcChars}
	ondone={() => load().then(() => (notice = t('DeepL-Übersetzung gespeichert (im Review). Bitte prüfen.')))}
/>

<AiTranslateDialog
	bind:open={aiOpen}
	machineNames={[machine]}
	langcode={lang}
	ondone={(n) => {
		if (n > 0) {
			load().then(() => (notice = t('KI-Übersetzung gespeichert (im Review). Bitte prüfen.')));
		}
	}}
/>

{#if detail && !loading}
	<div class="bar glass-nav" role="toolbar" aria-label={t('Aktionen')}>
		<div class="bar-in">
			<button class="btn btn-glass" onclick={openAi} disabled={!!busy}>
				<Sparkles class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('KI-Übersetzung')}</span>
			</button>
			{#if hasDeepl}
				<button class="btn btn-glass" onclick={openDeepl} disabled={!!busy}>
					<Languages class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('DeepL')}</span>
				</button>
			{/if}
			<button class="btn btn-glass" onclick={() => save(false)} disabled={!!busy || !dirty} title={t('Speichern (Strg+S) · Strg+Alt+S: speichern und weiter')}>
				<Save class="icon-sm" strokeWidth={1.5} />
				{busy === 'save' ? t('Speichern …') : t('Speichern')}
			</button>
			{#if canApprove}
				<button
					class="btn btn-primary"
					onclick={() => save(true)}
					disabled={!!busy || (!dirty && status === 'released') || !title.trim()}
				>
					<BadgeCheck class="icon-sm" strokeWidth={1.5} />
					{busy === 'approve' ? t('Freigeben …') : t('Freigeben')}
				</button>
				{#if status === 'released'}
					<button class="btn btn-ghost" onclick={unreview} disabled={!!busy}>
						<Undo2 class="icon-sm" strokeWidth={1.5} /> {t('Zurückziehen')}
					</button>
				{/if}
			{/if}
			<span class="spacer"></span>
			<button class="btn btn-ghost" onclick={next} disabled={!detail.meta.next_machine_name} title={type === 'theme' ? t('Zum nächsten Theme · Strg+Alt+S speichert und geht weiter') : t('Zum nächsten Modul · Strg+Alt+S speichert und geht weiter')}>
				{t('Weiter')} <ArrowRight class="icon-sm" strokeWidth={1.5} />
			</button>
		</div>
	</div>
{/if}

<style>
	.page {
		max-width: 1440px;
		margin: 0 auto;
		padding: clamp(1rem, 3vw, 2rem) clamp(1rem, 3vw, 1.5rem) 7rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.titles {
		flex: 1 1 14rem;
		min-width: 0;
	}
	.titles h2 {
		overflow-wrap: anywhere;
	}
	.mn {
		font: 400 0.8rem var(--font-mono);
		color: var(--text-muted);
	}
	.block {
		display: grid;
		gap: 1.1rem;
	}

	/* ── Split-View: Original links, Übersetzung rechts, Zeile für Zeile ausgerichtet ── */
	.split {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		column-gap: 1.75rem;
		row-gap: 1.5rem;
		align-items: start;
		/* kein overflow:hidden — sonst funktioniert die klebende Kopfzeile nicht */
	}
	.cell {
		display: grid;
		/* Eine Spalte, die nie breiter wird als die Zelle (sonst sprengen breite Inhalte die Karte) */
		grid-template-columns: minmax(0, 1fr);
		gap: 0.35rem;
		min-width: 0;
		/* Inhalt oben ausrichten – sonst verteilt das Grid die Zeilen, wenn die Nachbarzelle höher ist */
		align-content: start;
	}
	/* Original leicht abgesetzt, damit man sofort sieht, was nur gelesen wird */
	.cell.src {
		padding-right: 1.5rem;
		border-right: 1px solid var(--glass-border);
		align-self: stretch;
	}
	/* Spaltenköpfe: weiße Glas-Pille wie die übrigen Bedienelemente (keine festen Dunkelfarben) */
	.colh {
		position: sticky;
		top: 76px; /* unter der Navigationsleiste */
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0;
		padding: 0.55rem 1.1rem;
		font-size: 1rem;
		/* Text läuft beim Scrollen darunter durch – deshalb dichter als normales Glas */
		background: color-mix(in srgb, var(--bg-secondary) 94%, transparent);
		-webkit-backdrop-filter: blur(24px) saturate(180%);
		backdrop-filter: blur(24px) saturate(180%);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		box-shadow:
			var(--glass-specular),
			0 8px 24px rgba(0, 0, 0, 0.25);
	}
	.lang {
		font: 600 0.7rem var(--font-body);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-secondary);
		padding: 0.12rem 0.6rem;
		border-radius: var(--radius-pill);
		background: rgba(255, 255, 255, 0.1);
		border: 1px solid var(--glass-border);
	}
	/* Textfelder wachsen mit ihrem Inhalt (wo der Browser es kann), mindestens so hoch wie angegeben */
	.fit {
		field-sizing: content;
	}
	.fit.tall {
		min-height: 22rem;
	}
	@media (max-width: 960px) {
		/* Schmale Bildschirme: Original und Übersetzung untereinander, je Feld abwechselnd */
		.split {
			grid-template-columns: minmax(0, 1fr);
			row-gap: 1rem;
		}
		.cell.src {
			padding-right: 0;
			border-right: 0;
			padding-bottom: 0.75rem;
			border-bottom: 1px dashed var(--glass-border);
		}
		.colh {
			position: static;
			background: none;
			backdrop-filter: none;
			-webkit-backdrop-filter: none;
			border: 0;
			box-shadow: none;
			padding: 0;
		}
		.colh.tr-h {
			display: none; /* auf dem Handy steht „Übersetzung“ in der Feldbeschriftung */
		}
	}
	.field {
		display: grid;
		gap: 0.25rem;
	}
	.shot {
		display: grid;
		grid-template-columns: minmax(7rem, 11rem) 1fr;
		gap: 1rem;
		align-items: start;
	}
	.shot-img {
		width: 100%;
		aspect-ratio: 16 / 10;
		object-fit: cover;
		border-radius: var(--radius-md);
		background: rgba(255, 255, 255, 0.06);
	}
	@media (max-width: 560px) {
		.shot {
			grid-template-columns: 1fr;
		}
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.title-row {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.input.locked {
		color: var(--text-secondary);
		cursor: default;
	}
	.val {
		color: var(--text-primary);
		font-weight: 500;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.row .label {
		margin: 0;
	}
	.auto {
		font-style: normal;
		text-transform: none;
		letter-spacing: 0;
		color: var(--text-muted);
	}
	.hint.warn {
		color: var(--status-review);
	}
	.open-count {
		margin-left: auto;
		padding: 0.3rem 0.85rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		font: 500 0.8rem var(--font-body);
		color: var(--text-secondary);
	}
	.lt-count {
		margin-left: auto;
		padding: 0.3rem 0.85rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		font: 500 0.8rem var(--font-body);
		color: var(--text-secondary);
	}
	.lt-count .s {
		color: #fca5a5;
	}
	.lt-count .g {
		color: #fcd34d;
	}
	.lt-count + .open-count {
		margin-left: 0;
	}
	.open-count strong {
		color: var(--status-review);
		font-weight: 700;
	}
	.dirty {
		font: 500 0.8rem var(--font-body);
		color: var(--status-review);
	}
	.seg {
		display: inline-flex;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		padding: 2px;
	}
	.seg button {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		min-height: 32px;
		padding: 0 0.85rem;
		border: 0;
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-secondary);
		font: 500 0.82rem var(--font-body);
		cursor: pointer;
	}
	.seg button.on {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.code {
		font: 400 0.88rem/1.55 var(--font-mono);
	}
	.prose {
		color: var(--text-primary);
		line-height: 1.7;
		overflow-wrap: anywhere;
	}
	.prose :global(p),
	.prose :global(li) {
		color: var(--text-primary);
	}
	.prose :global(p) {
		margin: 0 0 0.9em;
	}
	.prose :global(img) {
		max-width: 100%;
		height: auto;
		border-radius: var(--radius-sm);
	}
	.prose :global(pre) {
		overflow-x: auto;
		padding: 0.8rem 1rem;
		background: rgba(0, 0, 0, 0.3);
		border-radius: var(--radius-sm);
	}
	.prose :global(code) {
		font-family: var(--font-mono);
		font-size: 0.9em;
	}
	.prose :global(h2),
	.prose :global(h3),
	.prose :global(h4) {
		margin: 1.2em 0 0.5em;
		font-size: 1.1rem;
	}
	.prose :global(table) {
		border-collapse: collapse;
		display: block;
		overflow-x: auto;
	}
	.prose :global(td),
	.prose :global(th) {
		border: 1px solid var(--glass-border);
		padding: 0.35rem 0.6rem;
	}
	.muted {
		color: var(--text-muted);
	}
	.msg {
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
		font-size: 0.9rem;
	}
	.err {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
		border: 1px solid rgba(248, 113, 113, 0.3);
	}
	.ok {
		color: var(--status-released);
		background: rgba(74, 222, 128, 0.08);
		border: 1px solid rgba(74, 222, 128, 0.25);
	}
	.sk {
		height: 260px;
	}
	.sug-toggle {
		justify-self: start;
	}
	.sugs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}
	.sug-acts {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.cmp {
		flex: 1 1 100%;
	}
	.sugs li {
		flex-wrap: wrap;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.6rem 0;
		border-top: 1px solid var(--glass-border);
	}
	/* Aktionsleiste: schwebende Glas-Insel am unteren Rand statt durchgehendem Balken */
	.bar {
		position: fixed;
		z-index: 40;
		inset: auto 0 calc(0.9rem + env(safe-area-inset-bottom)) 0;
		margin-inline: auto;
		width: min(1180px, calc(100% - 1.5rem));
		padding: 0.55rem 0.9rem;
		background: var(--glass-bg-hover);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-xl);
		box-shadow:
			var(--glass-specular),
			var(--glass-shadow);
	}
	.bar-in {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.spacer {
		flex: 1;
	}
	@media (max-width: 560px) {
		.lbl {
			display: none;
		}
		.bar-in .btn {
			padding-inline: 0.9rem;
		}
	}

	.hint {
		margin: 0.5rem 0 0;
		font: 400 0.78rem var(--font-body);
		color: var(--text-muted);
	}
	.gl-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem 0.9rem;
		padding: 0.75rem 1.1rem;
		margin-bottom: 1rem;
	}
	.gl-title {
		font: 600 0.72rem var(--font-body);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}
	.gl-list {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.gl-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.25rem 0.7rem;
		border-radius: var(--radius-pill);
		border: 1px solid var(--glass-border);
		background: var(--glass-bg);
		font: 500 0.8rem var(--font-body);
		color: var(--text-secondary);
	}
	.gl-chip strong {
		color: var(--text-primary);
	}
	.gl-chip .state {
		font-size: 0.7rem;
		color: #86efac;
	}
	.gl-chip.miss {
		border-color: rgba(251, 191, 36, 0.55);
	}
	.gl-chip.miss .state {
		color: #fbbf24;
	}
	.gl-note {
		margin-left: auto;
		font: 500 0.8rem var(--font-body);
		color: #fbbf24;
	}
</style>
