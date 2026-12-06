<script lang="ts">
	import { t, i18n, ts } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { Play, ShieldCheck, RotateCcw, Trash2, Sparkles, Columns2 } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import AuditWorkbench from '#lib/components/AuditWorkbench.svelte';
	import AuditDashboard from '#lib/components/AuditDashboard.svelte';
	import type { AuditAssign, AuditCheck, AuditDetail, AuditFinding, AuditStatus, AuditTitleKind, Language } from '#lib/api/types.js';

	/** „, 3 fehlgeschlagen“ – leer, wenn nichts fehlschlug */
	const failedNote = (n: number | undefined) => (n ? t(', {n} fehlgeschlagen', { n }) : '');

	const ASSIGNS: { id: AuditAssign; label: string; help: string }[] = [
		{ id: 'other', label: t('Falsch zugeordnet'), help: t('Der gespeicherte Inhalt gehört zu einem anderen Modul. Die Übersetzung kann entfernt werden – das Modul gilt dann wieder als „Fehlend“ und lässt sich neu übersetzen. Das andere Modul behält seine eigene Übersetzung.') },
		{ id: 'title-only', label: t('Nur Titel falsch'), help: t('Der Inhalt passt zu diesem Modul, nur der Titel stammt von einem anderen. Der Titel wird auf das englische Original zurückgesetzt, der Text bleibt.') },
		{ id: 'unclear', label: t('Unklar'), help: t('Die automatischen Merkmale (Links, Fachbegriffe) reichen nicht für ein Urteil. Per KI klären lassen (kostet wenige Cent) oder einzeln ansehen.') }
	];

	const TITLE_KINDS: { id: AuditTitleKind; label: string; help: string; resettable: boolean }[] = [
		{ id: 'translated', label: t('Eingedeutscht'), help: t('Der Titel wurde übersetzt oder verändert. Zurücksetzen auf den englischen Originaltitel ist eindeutig richtig.'), resettable: true },
		{ id: 'other-module', label: t('Andere Zuordnung'), help: t('Der gespeicherte Titel ist der Titel eines anderen Moduls. Darunter ist aufgeteilt, ob der ganze Inhalt falsch zugeordnet ist oder nur der Titel.'), resettable: false },
		{ id: 'empty', label: t('Leer'), help: t('Kein Titel gespeichert – im Project Browser erscheint der Originaltitel. Zurücksetzen trägt ihn sauber ein.'), resettable: true },
		{ id: 'case', label: t('Schreibweise'), help: t('Nur Groß-/Kleinschreibung weicht ab.'), resettable: true }
	];

	const CHECKS: { id: AuditCheck; label: string; help: string }[] = [
		{ id: 'title', label: t('Titel'), help: t('Der Titel (Modulname) muss dem englischen Original entsprechen.') },
		{ id: 'modules', label: t('Modulnamen'), help: t('Modulnamen aus dem Original (Links, Code) müssen unverändert im Text stehen.') },
		{ id: 'links', label: t('Links'), help: t('Alle Link-Ziele des Originals sollten in der Übersetzung erhalten sein.') },
		{ id: 'glossary', label: t('Glossar'), help: t('Kommt ein Glossar-Begriff im Original vor, sollte die bevorzugte Übersetzung vorkommen.') },
		{ id: 'complete', label: t('Unvollständig'), help: t('Die Übersetzung ist deutlich kürzer als das Original oder es fehlen Code-Beispiele, Listen, Tabellen oder Bilder. Prüft auch Module im Review.') },
		{ id: 'structure', label: t('HTML-Struktur'), help: t('Die Übersetzung hat offene oder überzählige Tags, das Original nicht. Die Korrektur ergänzt/entfernt nur diese Tags.') },
		{ id: 'markup', label: t('Code-Tags'), help: t('Befehle und Code des Originals (<code>, <pre>) sollen in der Übersetzung im selben Tag stehen. Eindeutige Fälle lassen sich automatisch korrigieren.') }
	];
	const SEV: Record<string, string> = { high: t('Hoch'), medium: t('Mittel'), low: t('Niedrig') };

	let langcode = $state(localStorage.getItem('pb-lang') ?? 'de');
	let languages = $state<Language[]>([]);
	let status = $state<AuditStatus | null>(null);
	let findings = $state<AuditFinding[]>([]);
	let total = $state(0);
	// Filter steckt in der Adresse (…/audit?check=links), damit man aus dem Review-Editor genau hierher zurückkommt
	const q0 = new URL(location.href).searchParams;
	const CHECK_IDS = ['title', 'modules', 'links', 'glossary', 'complete', 'markup', 'structure'];
	const init0 = (CHECK_IDS.includes(q0.get('check') ?? '') ? q0.get('check') : '') as AuditCheck | '';
	const initKind0 = (init0 === 'title' ? (q0.get('kind') ?? '') : '') as AuditTitleKind | '';
	const initAssign0 = (initKind0 === 'other-module' ? (q0.get('assign') ?? '') : '') as AuditAssign | '';
	let filter = $state<AuditCheck | ''>(init0);
	let kind = $state<AuditTitleKind | ''>(initKind0);
	let assign = $state<AuditAssign | ''>(initAssign0);
	function syncUrl() {
		const p = new URLSearchParams();
		if (filter) p.set('check', filter);
		if (kind) p.set('kind', kind);
		if (assign) p.set('assign', assign);
		replaceState(p.toString() ? `/audit?${p}` : '/audit', {});
	}
	/** Adresse des Review-Editors im Audit-Modus: gleicher Filter, damit dort „Nächster Fall“ und „Zur Audit-Liste“ passen */
	const reviewHref = (m: string) => {
		const p = new URLSearchParams({ lang: status?.langcode ?? langcode, audit: '1' });
		if (filter) p.set('check', filter);
		if (kind) p.set('kind', kind);
		if (assign) p.set('assign', assign);
		return `/review/${m}?${p}`;
	};
	let confirmAssign = $state<'' | 'remove' | 'title' | 'incomplete'>('');
	let detailFor = $state('');
	let detail = $state<AuditDetail | null>(null);
	let detailLoading = $state(false);
	let loading = $state(false);
	let error = $state('');
	let notice = $state('');
	let confirmBulk = $state(false);
	let busyId = $state('');
	let bulkBusy = $state(false);

	const allowed = $derived(auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer');
	const nf = new Intl.NumberFormat(i18n.bcp47);
	const df = new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'medium', timeStyle: 'short' });
	const pct = $derived(status && status.total > 0 ? Math.min(100, Math.round((status.processed / status.total) * 100)) : 0);
	const hasResult = $derived(!!status?.finishedAt && !status.running);
	const terms = $derived(Object.values(status?.byTerm ?? {}).sort((a, b) => b.count - a.count));

	async function refresh() {
		try {
			status = await api.get<AuditStatus>('/audit/status');
		} catch (e) {
			error = e instanceof ApiError && e.status === 403 ? t('Nur für Reviewer und Admins.') : t('Status konnte nicht geladen werden.');
		}
	}

	async function loadFindings(reset: boolean) {
		loading = true;
		try {
			const res = await api.get<{ total: number; items: AuditFinding[] }>('/audit/findings', {
				query: {
					check: filter,
					kind: filter === 'title' ? kind : '',
					assign: filter === 'title' && kind === 'other-module' ? assign : '',
					offset: reset ? 0 : findings.length,
					limit: 100
				}
			});
			findings = reset ? res.items : [...findings, ...res.items];
			total = res.total;
		} finally {
			loading = false;
		}
	}

	async function start() {
		error = '';
		findings = [];
		total = 0;
		try {
			const r = await api.post<{ success: boolean; reason?: string }>('/audit/run', { langcode });
			if (!r.success) error = t('Es läuft bereits ein Audit.');
			await refresh();
		} catch {
			error = t('Audit konnte nicht gestartet werden.');
		}
	}

	function setFilter(c: AuditCheck | '') {
		filter = c;
		kind = c === 'title' ? 'translated' : '';
		assign = '';
		confirmBulk = false;
		notice = '';
		syncUrl();
		loadFindings(true);
	}

	function setKind(k: AuditTitleKind | '') {
		kind = k;
		assign = k === 'other-module' ? 'other' : '';
		confirmBulk = false;
		confirmAssign = '';
		detailFor = '';
		notice = '';
		syncUrl();
		loadFindings(true);
	}

	function setAssign(a: AuditAssign | '') {
		assign = a;
		confirmAssign = '';
		detailFor = '';
		notice = '';
		syncUrl();
		loadFindings(true);
	}

	const assignInfo = $derived(ASSIGNS.find((a) => a.id === assign));

	/** Gegenüberstellung (Original · gespeicherte Übersetzung · Original des anderen Moduls) auf-/zuklappen. */
	async function toggleDetail(f: AuditFinding) {
		if (detailFor === f.machine_name) {
			detailFor = '';
			return;
		}
		detailFor = f.machine_name;
		detail = null;
		detailLoading = true;
		try {
			detail = await api.get<AuditDetail>('/audit/finding-detail', { query: { machine_name: f.machine_name } });
		} catch {
			error = t('Die Gegenüberstellung konnte nicht geladen werden.');
			detailFor = '';
		} finally {
			detailLoading = false;
		}
	}

	/** Falsch zugeordnete Übersetzung EINES Moduls entfernen (Sicherung legt der Server an). */
	async function removeOne(f: AuditFinding) {
		busyId = f.machine_name;
		error = '';
		try {
			await api.post('/audit/remove-translation', { machine_name: f.machine_name });
			findings = findings.filter((x) => x.machine_name !== f.machine_name);
			total = Math.max(total - 1, 0);
			detailFor = '';
			notice = t('„{machine_name}“: Übersetzung entfernt – das Modul gilt wieder als „Fehlend“.', { machine_name: f.machine_name });
			await refresh();
		} catch (e) {
			error = e instanceof ApiError ? t('Entfernen fehlgeschlagen: {message}', { message: e.message }) : t('Entfernen fehlgeschlagen.');
		} finally {
			busyId = '';
		}
	}

	/** Sammelaktion für die gewählte Zuordnungs-Gruppe. */
	async function fixAssignments() {
		if (!confirmAssign) return;
		bulkBusy = true;
		error = '';
		try {
			const action = confirmAssign === 'incomplete' ? 'remove-incomplete' : confirmAssign === 'remove' ? 'remove-misfiled' : 'reset-title-only';
			const r = await api.post<{ fixed: number; failed: number; backup?: string | null }>('/audit/fix-assignments', { action });
			confirmAssign = '';
			notice =
				action === 'remove-incomplete'
					? t('{fixed} unvollständige Übersetzungen entfernt{failed} – die Module gelten wieder als „Fehlend“. Sicherung auf dem Server: {backup}', { fixed: nf.format(r.fixed), failed: failedNote(r.failed), backup: r.backup ?? '–' })
					: action === 'remove-misfiled'
					? t('{fixed} falsch zugeordnete Übersetzungen entfernt{failed}. Sicherung auf dem Server: {backup}', { fixed: nf.format(r.fixed), failed: failedNote(r.failed), backup: r.backup ?? '–' })
					: t('{fixed} Titel auf Englisch zurückgesetzt{failed}.', { fixed: nf.format(r.fixed), failed: failedNote(r.failed) });
			await refresh();
			await loadFindings(true);
		} catch (e) {
			error = e instanceof ApiError ? t('Aktion fehlgeschlagen: {message}', { message: e.message }) : t('Aktion fehlgeschlagen.');
		} finally {
			bulkBusy = false;
		}
	}

	/** Unklare Fälle von der KI klären lassen. */
	async function verifyUnclear() {
		error = '';
		try {
			const r = await api.post<{ total: number }>('/audit/verify-assignments');
			if (!r.total) notice = t('Es gibt keine unklaren Fälle.');
			await refresh();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('KI-Prüfung konnte nicht gestartet werden.');
		}
	}

	const kindInfo = $derived(TITLE_KINDS.find((k) => k.id === kind));

	/** Titel EINES Moduls auf den englischen Originaltitel zurücksetzen. */
	async function fixOne(f: AuditFinding) {
		busyId = f.machine_name;
		error = '';
		try {
			const r = await api.post<{ title: string }>('/audit/fix-title', { machine_name: f.machine_name });
			findings = findings.filter((x) => !(x.machine_name === f.machine_name && x.check === 'title'));
			total = Math.max(total - 1, 0);
			notice = t('„{machine_name}“: Titel ist jetzt „{title}“.', { machine_name: f.machine_name, title: r.title });
			await refresh();
		} catch (e) {
			error = e instanceof ApiError ? t('Zurücksetzen fehlgeschlagen: {message}', { message: e.message }) : t('Zurücksetzen fehlgeschlagen.');
		} finally {
			busyId = '';
		}
	}

	/** Code und Befehle EINER Übersetzung korrigieren (Server sichert vorher). */
	async function fixMarkupOne(f: AuditFinding) {
		busyId = f.machine_name;
		error = '';
		try {
			const r = await api.post<{ changed: boolean; changes: number }>('/audit/fix-markup', { machine_name: f.machine_name });
			notice = r.changes === 1 ? t('„{machine_name}“: 1 Stelle korrigiert.', { machine_name: f.machine_name }) : t('„{machine_name}“: {changes} Stellen korrigiert.', { machine_name: f.machine_name, changes: r.changes });
			await refresh();
			await loadFindings(true);
		} catch (e) {
			error = e instanceof ApiError ? t('Korrektur fehlgeschlagen: {message}', { message: e.message }) : t('Korrektur fehlgeschlagen.');
		} finally {
			busyId = '';
		}
	}

	/** Alle automatisch korrigierbaren Code-Tag-Treffer (Liste kommt vom Server) korrigieren. */
	async function fixMarkupAll() {
		bulkBusy = true;
		error = '';
		try {
			const r = await api.post<{ fixed: number; failed: number; backup?: string }>('/audit/fix-markups');
			notice = t('{fixed} Übersetzungen korrigiert{failed}. Sicherung: {backup}', { fixed: nf.format(r.fixed), failed: failedNote(r.failed), backup: r.backup ?? '–' });
			await refresh();
			await loadFindings(true);
		} catch (e) {
			error = e instanceof ApiError ? t('Sammelkorrektur fehlgeschlagen: {message}', { message: e.message }) : t('Sammelkorrektur fehlgeschlagen.');
		} finally {
			bulkBusy = false;
		}
	}

	/** Alle Titel der gewählten Art (Server nimmt die Liste aus dem letzten Lauf) zurücksetzen. */
	async function fixAll() {
		if (!kind) return;
		bulkBusy = true;
		error = '';
		try {
			const r = await api.post<{ fixed: number; failed: number }>('/audit/fix-titles', { kind });
			confirmBulk = false;
			notice = t('{fixed} Titel auf Englisch zurückgesetzt{failed}.', { fixed: nf.format(r.fixed), failed: failedNote(r.failed) });
			await refresh();
			await loadFindings(true);
		} catch (e) {
			error = e instanceof ApiError ? t('Sammel-Reset fehlgeschlagen: {message}', { message: e.message }) : t('Sammel-Reset fehlgeschlagen.');
		} finally {
			bulkBusy = false;
		}
	}

	// Während des Laufs Fortschritt abfragen; nach Ende die Treffer laden.
	let wasRunning = false;
	let wasVerifying = false;
	onMount(() => {
		api.get<Language[]>('/languages').then((l) => (languages = l)).catch(() => {});
		let timer: ReturnType<typeof setTimeout>;
		let stopped = false;
		const tick = async () => {
			await refresh();
			if (status?.running) wasRunning = true;
			else if (status?.finishedAt && (wasRunning || findings.length === 0)) {
				wasRunning = false;
				if (!findings.length && status.findingsTotal) await loadFindings(true);
			}
			// KI-Prüfung beendet → Gruppen haben sich verschoben, Liste neu laden
			if (status?.verify?.running) wasVerifying = true;
			else if (wasVerifying) {
				wasVerifying = false;
				await loadFindings(true);
			}
			if (!stopped) timer = setTimeout(tick, status?.running || status?.verify?.running ? 1000 : 10000);
		};
		tick();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
</script>

<svelte:head><title>{t('Audit · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<div>
			<h1>{t('Audit')}</h1>
			<p>{t('Prüft freigegebene Übersetzungen auf Titel, Modulnamen, Links und Glossar-Begriffe. Die Treffer sind Hinweise zur Prüfung. Geändert wird nur etwas, wenn du bei einem Titel auf „Auf Englisch zurücksetzen“ klickst.')}</p>
				<p class="scope">{t('Geprüft und verändert werden')} <strong>{t('nur Module, die mit Drupal 10 oder neuer kompatibel sind')}</strong>{t('. Module nur für Drupal 9 und älter sowie Module ohne Versionsangabe bleiben außen vor.')}</p>
		</div>
	</div>

	{#if !allowed && auth.ready}
		<p class="msg err" role="alert">{t('Nur für Reviewer und Admins.')}</p>
	{:else}
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}

		{#key langcode}
			<AuditDashboard
				{langcode}
				counts={{ ...(status?.counts ?? {}), __all: status?.findingsTotal ?? 0 }}
				checkLabels={Object.fromEntries(CHECKS.map((c) => [c.id, c.label]))}
				onPickCheck={(id) => { setFilter(id as AuditCheck); document.querySelector('.chips')?.scrollIntoView({ behavior: 'smooth' }); }}
			/>
		{/key}

		<section class="glass-card block">
			<div class="row">
				<select class="select" bind:value={langcode} aria-label={t('Sprache')} disabled={status?.running}>
					{#each languages as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
					{#if !languages.some((l) => l.code === langcode)}<option value={langcode}>{langcode}</option>{/if}
				</select>
				<button class="btn btn-primary" onclick={start} disabled={status?.running}>
					<Play class="icon-sm" strokeWidth={1.5} /> {status?.running ? t('Audit läuft …') : t('Audit starten')}
				</button>
				{#if status?.finishedAt && !status.running}
					<span class="muted">{t('Letzter Lauf (')}{status.langcode}): {df.format(new Date(status.finishedAt))}</span>
				{/if}
			</div>

			{#if status?.running}
				<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct} aria-label={t('Fortschritt')}>
					<div class="fill" style:transform={`scaleX(${pct / 100})`}></div>
				</div>
				<p class="muted">{nf.format(status.processed)} {t('von')} {nf.format(status.total)} {t('Modulen geprüft')}</p>
			{/if}
			{#if status?.error}<p class="msg err">{status.error}</p>{/if}
		</section>

		{#if hasResult && status}
			<AuditWorkbench finishedAt={status.finishedAt} onChanged={async () => { await refresh(); await loadFindings(true); }} />

			<section class="tiles" aria-label={t('Zusammenfassung')}>
				<div class="glass-card tile"><span class="n">{nf.format(status.processed)}</span><span class="l">{t('Module geprüft')}</span></div>
				<div class="glass-card tile"><span class="n warn">{nf.format(status.modulesWithFindings)}</span><span class="l">{t('mit mindestens einem Hinweis')}</span></div>
				{#if status.excluded !== undefined}
					<div class="glass-card tile" title={t('Nur Drupal 9 und älter oder ohne Versionsangabe – vom Audit ausgenommen')}>
						<span class="n">{nf.format(status.excluded)}</span><span class="l">{t('übersprungen (nicht Drupal 10+)')}</span>
					</div>
				{/if}
			</section>

			<div class="chips" role="tablist" aria-label={t('Prüfung wählen')}>
				<button role="tab" aria-selected={filter === ''} class="chip" class:on={filter === ''} onclick={() => setFilter('')}>
					{t('Alle')} <span class="n2">{nf.format(status.findingsTotal)}</span>
				</button>
				{#each CHECKS as c (c.id)}
					<button role="tab" aria-selected={filter === c.id} class="chip" class:on={filter === c.id} onclick={() => setFilter(c.id)} title={c.help}>
						{c.label} <span class="n2">{nf.format(status.counts[c.id] ?? 0)}</span>
					</button>
				{/each}
			</div>

			{#if filter === 'complete' && (status.counts.complete ?? 0) > 0}
				<section class="glass-card block kindbox">
					<p>
						{t('Diese Übersetzungen sind deutlich kürzer als das Original oder es fehlen Code-Beispiele, Listen, Tabellen oder Bilder. Geprüft werden auch Module im Review. Vor dem Neuübersetzen ansehen: Manche Module sind schlicht kurz oder das Original sehr ausschweifend.')}
					</p>
					{#if confirmAssign === 'incomplete'}
						<div class="row">
							<span class="muted">
								{t('Wirklich alle')} {nf.format(status.counts.complete ?? 0)} {t('Übersetzungen entfernen? Vorher wird eine Sicherung auf dem Server angelegt. Die Module erscheinen danach wieder als „Fehlend“; freigegebene verschwinden bis zur neuen Freigabe aus Drupal. Von Hand bearbeitete Texte sind ebenfalls betroffen.')}
							</span>
							<button class="btn btn-primary" onclick={fixAssignments} disabled={bulkBusy}>{bulkBusy ? t('Entferne …') : t('Ja, alle entfernen')}</button>
							<button class="btn btn-ghost" onclick={() => (confirmAssign = '')} disabled={bulkBusy}>{t('Abbrechen')}</button>
						</div>
					{:else}
						<div>
							<button class="btn btn-glass" onclick={() => (confirmAssign = 'incomplete')}>
								<Trash2 class="icon-sm" strokeWidth={1.5} /> {t('Alle')} {nf.format(status.counts.complete ?? 0)} {t('entfernen und neu einreihen')}
							</button>
						</div>
					{/if}
				</section>
			{/if}

			{#if filter === 'markup' && (status.counts.markup ?? 0) > 0}
				<section class="glass-card block kindbox">
					<p>
						{t('Befehle und Code stehen im Original in')} <code>&lt;code&gt;</code> {t('oder')} <code>&lt;pre&gt;</code>{t('. Hier sind sie in der Übersetzung Fließtext, weichen im Code-Block ab oder fehlen. „Korrigieren“ setzt den Tag, holt den Original-Block zurück oder packt rohen PHP-Code in einen Block, aber nur dort, wo es eindeutig ist. Vorher wird eine Sicherung auf dem Server angelegt. Fehlt ein Ausdruck ganz, bleibt es ein Hinweis für dich.')}
					</p>
					<div>
						<button class="btn btn-glass" onclick={fixMarkupAll} disabled={bulkBusy}>
							<RotateCcw class="icon-sm" strokeWidth={1.5} /> {bulkBusy ? t('Korrigiere …') : t('Alle korrigierbaren automatisch korrigieren')}
						</button>
					</div>
				</section>
			{/if}

			{#if filter === 'glossary' || filter === ''}
				{#if terms.length}
					<section class="glass-card block">
						<h3><ShieldCheck class="icon" strokeWidth={1.5} /> {t('Glossar-Hinweise pro Begriff')}</h3>
						<p class="muted">
							{t('Wenn ein einzelner Begriff sehr oft auftaucht, liegt es manchmal am Glossar selbst (Tippfehler, zu eng gefasste Schreibweise) und nicht an den Übersetzungen. Prüfe zuerst diese Einträge.')}
						</p>
						<table>
							<thead><tr><th scope="col">{t('Begriff')}</th><th scope="col">{t('Soll heißen')}</th><th scope="col" class="r">{t('Hinweise')}</th></tr></thead>
							<tbody>
								{#each terms as t (t.term)}
									<tr><td>{t.term}</td><td>{t.preferred}</td><td class="r">{nf.format(t.count)}</td></tr>
								{/each}
							</tbody>
						</table>
					</section>
				{/if}
			{/if}

			{#if filter === 'title'}
				<div class="chips sub" role="tablist" aria-label={t('Art der Titel-Abweichung')}>
					{#each TITLE_KINDS as k (k.id)}
						<button role="tab" aria-selected={kind === k.id} class="chip" class:on={kind === k.id} onclick={() => setKind(k.id)} title={k.help}>
							{k.label} <span class="n2">{nf.format(status.titleKinds?.[k.id] ?? 0)}</span>
						</button>
					{/each}
					<button role="tab" aria-selected={kind === ''} class="chip" class:on={kind === ''} onclick={() => setKind('')}>{t('Alle')}</button>
				</div>

				{#if kindInfo}
					<section class="glass-card block kindbox">
						<p>{kindInfo.help}</p>
						{#if kindInfo.resettable && (status.titleKinds?.[kindInfo.id] ?? 0) > 0}
							{#if confirmBulk}
								<div class="row">
									<span class="muted">
										{t('Wirklich alle')} {nf.format(status.titleKinds?.[kindInfo.id] ?? 0)} {t('Titel auf den englischen Originaltitel setzen? Nur der Titel ändert sich, der Freigabestatus bleibt.')}
									</span>
									<button class="btn btn-primary" onclick={fixAll} disabled={bulkBusy}>{bulkBusy ? t('Setze zurück …') : t('Ja, alle zurücksetzen')}</button>
									<button class="btn btn-ghost" onclick={() => (confirmBulk = false)} disabled={bulkBusy}>{t('Abbrechen')}</button>
								</div>
							{:else}
								<div>
									<button class="btn btn-glass" onclick={() => (confirmBulk = true)}>
										<RotateCcw class="icon-sm" strokeWidth={1.5} /> {t('Alle')} {nf.format(status.titleKinds?.[kindInfo.id] ?? 0)} {t('auf Englisch zurücksetzen')}
									</button>
								</div>
							{/if}
						{/if}
					</section>
				{/if}

				{#if kind === 'other-module'}
					<div class="chips sub" role="tablist" aria-label={t('Wohin gehört der Inhalt?')}>
						{#each ASSIGNS as a (a.id)}
							<button role="tab" aria-selected={assign === a.id} class="chip" class:on={assign === a.id} onclick={() => setAssign(a.id)} title={a.help}>
								{a.label} <span class="n2">{nf.format(status.assignCounts?.[a.id] ?? 0)}</span>
							</button>
						{/each}
						<button role="tab" aria-selected={assign === ''} class="chip" class:on={assign === ''} onclick={() => setAssign('')}>{t('Alle')}</button>
					</div>

					{#if assignInfo}
						<section class="glass-card block kindbox">
							<p>{assignInfo.help}</p>

							{#if assign === 'other' && (status.assignCounts?.other ?? 0) > 0}
								{#if confirmAssign === 'remove'}
									<div class="row">
										<span class="muted">
											{t('Wirklich alle')} {nf.format(status.assignCounts?.other ?? 0)} {t('falsch zugeordneten Übersetzungen entfernen? Vorher wird eine Sicherung auf dem Server angelegt. Die Module erscheinen danach wieder als „Fehlend“.')}
										</span>
										<button class="btn btn-primary" onclick={fixAssignments} disabled={bulkBusy}>{bulkBusy ? t('Entferne …') : t('Ja, alle entfernen')}</button>
										<button class="btn btn-ghost" onclick={() => (confirmAssign = '')} disabled={bulkBusy}>{t('Abbrechen')}</button>
									</div>
								{:else}
									<div>
										<button class="btn btn-glass" onclick={() => (confirmAssign = 'remove')}>
											<Trash2 class="icon-sm" strokeWidth={1.5} /> {t('Alle')} {nf.format(status.assignCounts?.other ?? 0)} {t('falsch zugeordneten entfernen')}
										</button>
									</div>
								{/if}
							{/if}

							{#if assign === 'title-only' && (status.assignCounts?.['title-only'] ?? 0) > 0}
								{#if confirmAssign === 'title'}
									<div class="row">
										<span class="muted">{t('Titel aller')} {nf.format(status.assignCounts?.['title-only'] ?? 0)} {t('Module auf das englische Original setzen? Der Text bleibt.')}</span>
										<button class="btn btn-primary" onclick={fixAssignments} disabled={bulkBusy}>{bulkBusy ? t('Setze zurück …') : t('Ja, zurücksetzen')}</button>
										<button class="btn btn-ghost" onclick={() => (confirmAssign = '')} disabled={bulkBusy}>{t('Abbrechen')}</button>
									</div>
								{:else}
									<div>
										<button class="btn btn-glass" onclick={() => (confirmAssign = 'title')}>
											<RotateCcw class="icon-sm" strokeWidth={1.5} /> {t('Alle')} {nf.format(status.assignCounts?.['title-only'] ?? 0)} {t('Titel zurücksetzen')}
										</button>
									</div>
								{/if}
							{/if}

							{#if assign === 'unclear' && (status.assignCounts?.unclear ?? 0) > 0}
								{#if status.verify?.running}
									<p class="muted">{t('KI prüft …')} {nf.format(status.verify.processed)} {t('von')} {nf.format(status.verify.total)}</p>
								{:else}
									<div>
										<button class="btn btn-glass" onclick={verifyUnclear}>
											<Sparkles class="icon-sm" strokeWidth={1.5} /> {t('Die')} {nf.format(status.assignCounts?.unclear ?? 0)} {t('unklaren per KI prüfen')}
										</button>
									</div>
									<p class="muted">{t('Gemini bekommt je Modul die ersten ~1.500 Zeichen von Original und Übersetzung. Kosten: wenige Cent.')}</p>
								{/if}
								{#if status.verify?.error}<p class="msg err">{status.verify.error}</p>{/if}
							{/if}
						</section>
					{/if}
				{/if}
			{/if}

			{#if notice}<p class="msg ok" role="status">{notice}</p>{/if}

			<section class="list" aria-label={t('Treffer')}>
				{#each findings as f, i (f.machine_name + f.check + i)}
					<article class="glass-card item">
						<div class="top">
							<a class="name" href={reviewHref(f.machine_name)}>{f.title || f.machine_name}</a>
							<span class="sev" data-sev={f.severity}>{SEV[f.severity]}</span>
							<span class="badge">{CHECKS.find((c) => c.id === f.check)?.label}</span>
						</div>
						<p class="mn">{f.machine_name}</p>
						<p class="detail">{ts(f.detail)}</p>
						{#if f.check === 'markup'}
							<div class="acts">
								{#if f.fixable}
									<button class="btn btn-glass" onclick={() => fixMarkupOne(f)} disabled={busyId === f.machine_name}>
										<RotateCcw class="icon-sm" strokeWidth={1.5} /> {busyId === f.machine_name ? t('Korrigiere …') : t('Automatisch korrigieren')}
									</button>
								{:else}
									<span class="muted">{t('Nicht eindeutig: bitte im Editor prüfen.')}</span>
								{/if}
								<a class="btn btn-ghost" href={reviewHref(f.machine_name)}>{t('Im Editor öffnen')}</a>
							</div>
						{/if}
						{#if f.check === 'title' && f.kind && f.kind !== 'other-module'}
							<div class="acts">
								<button class="btn btn-glass" onclick={() => fixOne(f)} disabled={busyId === f.machine_name}>
									<RotateCcw class="icon-sm" strokeWidth={1.5} />
									{busyId === f.machine_name ? t('Setze zurück …') : t('Titel auf Englisch: „{title}“', { title: f.title })}
								</button>
							</div>
						{/if}

						{#if f.check === 'title' && f.kind === 'other-module'}
							<div class="acts">
								<button class="btn btn-ghost" onclick={() => toggleDetail(f)} aria-expanded={detailFor === f.machine_name}>
									<Columns2 class="icon-sm" strokeWidth={1.5} /> {detailFor === f.machine_name ? t('Gegenüberstellung schließen') : t('Gegenüberstellung ansehen')}
								</button>
								{#if f.assign === 'other' || f.assign === 'unclear'}
									<button class="btn btn-glass" onclick={() => removeOne(f)} disabled={busyId === f.machine_name}>
										<Trash2 class="icon-sm" strokeWidth={1.5} /> {busyId === f.machine_name ? t('Entferne …') : t('Übersetzung entfernen')}
									</button>
								{/if}
								{#if f.assign === 'title-only' || f.assign === 'unclear'}
									<button class="btn btn-glass" onclick={() => fixOne(f)} disabled={busyId === f.machine_name}>
										<RotateCcw class="icon-sm" strokeWidth={1.5} /> {t('Nur Titel auf Englisch')}
									</button>
								{/if}
							</div>
							{#if f.otherModule}
								<p class="muted">
									{t('Inhalt/Titel gehört vermutlich zu')}
									<a href={`/review/${f.otherModule}?lang=${status.langcode}`}>{f.otherTitle} ({f.otherModule})</a>
								</p>
							{/if}

							{#if detailFor === f.machine_name}
								<div class="cmp3">
									{#if detailLoading || !detail}
										<div class="skeleton cmp-sk"></div>
									{:else}
										<div class="cmpcol">
											<span class="cmplabel">{t('Original dieses Moduls')}</span>
											<strong>{detail.source.title}</strong>
											<p>{detail.source.text || '—'}</p>
										</div>
										<div class="cmpcol hl">
											<span class="cmplabel">{t('Gespeicherte Übersetzung')}</span>
											<strong>{detail.translation.title}</strong>
											<p>{detail.translation.text || '—'}</p>
										</div>
										{#if detail.other}
											<div class="cmpcol">
												<span class="cmplabel">{t('Original von „')}{detail.other.title}“</span>
												<strong>{detail.other.title}</strong>
												<p>{detail.other.text || '—'}</p>
											</div>
										{/if}
									{/if}
								</div>
							{/if}
						{/if}
					</article>
				{/each}
				{#if !loading && findings.length === 0 && status.findingsTotal === 0}
					<p class="empty">{t('Keine Hinweise – alles in Ordnung.')}</p>
				{/if}
				{#if findings.length < total}
					<button class="btn btn-glass more" onclick={() => loadFindings(false)} disabled={loading}>
						{loading ? t('Lade …') : t('Mehr laden ({findings} weitere)', { findings: nf.format(total - findings.length) })}
					</button>
				{/if}
			</section>
		{:else if !status?.running}
			<p class="muted">{t('Noch kein Lauf. Der Audit dauert wenige Sekunden.')}</p>
		{/if}
	{/if}
</div>

<style>
	.page {
		max-width: 900px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head p {
		max-width: 44rem;
		margin-top: 0.35rem;
	}
	.head .scope {
		color: var(--text-secondary);
	}
	.block {
		display: grid;
		gap: 0.9rem;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.select {
		min-height: 44px;
		background: var(--glass-bg);
		color: var(--text-primary);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		padding: 0 1.2rem;
		font: 500 0.95rem var(--font-body);
	}
	.select option {
		color: #111;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.88rem;
	}
	.bar {
		height: 10px;
		border-radius: var(--radius-pill);
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		background: var(--accent-primary);
		transform-origin: left;
		transition: transform 0.4s ease;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: 1rem;
	}
	.tile {
		display: grid;
		gap: 0.15rem;
		padding: 1.1rem 1.25rem;
	}
	.n {
		font: 800 1.9rem var(--font-heading);
		color: var(--text-primary);
		font-variant-numeric: tabular-nums;
	}
	.n.warn {
		color: var(--status-review);
	}
	.l {
		font-size: 0.85rem;
		color: var(--text-secondary);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 40px;
		padding: 0 1rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		color: var(--text-secondary);
		font: 500 0.9rem var(--font-body);
		cursor: pointer;
	}
	.chip:hover {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.chip.on {
		background: var(--accent-primary);
		border-color: transparent;
		color: var(--on-accent);
	}
	.n2 {
		font-size: 0.78rem;
		opacity: 0.8;
		font-variant-numeric: tabular-nums;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.92rem;
	}
	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-top: 1px solid var(--glass-border);
		color: var(--text-secondary);
	}
	thead th {
		border-top: 0;
		font: 500 0.78rem var(--font-body);
		color: var(--text-muted);
	}
	.r {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.list {
		display: grid;
		gap: 0.75rem;
	}
	.item {
		display: grid;
		gap: 0.3rem;
		padding: 1rem 1.25rem;
		text-decoration: none;
		color: inherit;
		content-visibility: auto;
		contain-intrinsic-size: auto 96px;
	}
	.name {
		color: var(--text-primary);
		font-weight: 700;
		margin-right: auto;
		overflow-wrap: anywhere;
	}
	.acts {
		margin-top: 0.4rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.cmp3 {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
		gap: 0.75rem;
		margin-top: 0.5rem;
	}
	.cmpcol {
		display: grid;
		gap: 0.3rem;
		align-content: start;
		padding: 0.8rem 1rem;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
		font-size: 0.88rem;
	}
	.cmpcol.hl {
		border-color: var(--accent-primary);
	}
	.cmpcol strong {
		color: var(--text-primary);
	}
	.cmplabel {
		font: 500 0.72rem var(--font-body);
		letter-spacing: 0.03em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.cmp-sk {
		height: 120px;
		grid-column: 1 / -1;
	}
	.chips.sub {
		margin-top: -0.4rem;
	}
	.kindbox {
		padding: 1rem 1.25rem;
		gap: 0.7rem;
	}
	.msg.ok {
		color: var(--status-released);
		background: rgba(74, 222, 128, 0.08);
		border: 1px solid rgba(74, 222, 128, 0.25);
	}
	.top {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.sev {
		font: 600 0.72rem var(--font-body);
		padding: 0.1rem 0.6rem;
		border-radius: var(--radius-pill);
		border: 1px solid var(--glass-border);
	}
	.sev[data-sev='high'] {
		color: var(--status-missing);
	}
	.sev[data-sev='medium'] {
		color: var(--status-review);
	}
	.sev[data-sev='low'] {
		color: var(--text-muted);
	}
	.mn {
		font: 400 0.8rem var(--font-mono);
		color: var(--text-muted);
	}
	.detail {
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}
	.more {
		justify-self: center;
	}
	.empty {
		text-align: center;
		padding: 2rem 0;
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
</style>
