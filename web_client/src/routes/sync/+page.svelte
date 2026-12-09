<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Zap, Database, Square, Languages, TriangleAlert, Sparkles, Pause, Play, X, RotateCcw, PackagePlus, Clock, Trash2 } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import { celebrate } from '#lib/state/celebrate.svelte.js';
	import type { QueueJob, SyncStatus } from '#lib/api/types.js';
	import { aiQueue } from '#lib/state/aiQueue.svelte.js';
	import { formatEta } from '#lib/eta.js';
	import DataExchangeCard from '#lib/components/DataExchangeCard.svelte';

	let status = $state<SyncStatus | null>(null);
	let loadError = $state('');
	let days = $state(7);
	let busy = $state('');
	let message = $state('');
	let messageKind = $state<'ok' | 'err'>('ok');
	let confirmFull = $state(false);

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const df = new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'medium', timeStyle: 'short' });
	const fmtDate = (iso: string | null) => (iso ? df.format(new Date(iso)) : t('noch nie'));

	const active = $derived(status?.active ?? false);
	const pct = $derived(
		// Nur anzeigen, wenn die Gesamtzahl plausibel ist (ältere Server melden bei Voll-Sync die ausstehende Menge)
		status && status.total > 0 && status.current <= status.total
			? Math.min(99, Math.round((status.current / status.total) * 100))
			: null
	);

	/** Grobe Restzeit aus dem bisherigen Tempo – nur wenn der Lauf von vorn begonnen hat und die Zahlen plausibel sind. */
	const eta = $derived.by(() => {
		const s = status;
		if (!s?.active || !s.startedAt || pct === null || s.current < 200) return '';
		const started = new Date(s.startedAt).getTime();
		const mins = (Date.now() - started) / 60000;
		const since = df.format(started);
		if (mins < 1) return t('Gestartet {since}', { since });
		const perMin = s.current / mins;
		const left = Math.max(0, Math.round((s.total - s.current) / perMin));
		const rest = left < 60 ? t('{n} Min.', { n: left }) : t('{h} Std. {m} Min.', { h: Math.floor(left / 60), m: left % 60 });
		return t('Gestartet {since} · noch etwa {rest}', { since, rest });
	});

	// ── Zeitplan für den automatischen Sync ──
	interface NextRun {
		date: string;
		label: string;
		time: string;
	}
	interface Schedule {
		enabled: boolean;
		time: string;
		fullDay: number;
		next: { quick: NextRun; full: NextRun | null } | null;
	}
	let sched = $state<Schedule | null>(null);
	let schedBusy = $state(false);
	let schedMsg = $state('');
	const isAdmin = $derived(auth.user?.role === 'admin');
	const isReviewer = $derived(isAdmin || auth.user?.user_type === 'reviewer');

	async function loadSchedule() {
		try {
			const s = await api.get<Schedule>('/sync/schedule');
			s.fullDay = Number(s.fullDay);
			sched = s;
		} catch {
			/* Block bleibt als Platzhalter */
		}
	}
	async function saveSchedule() {
		if (!sched) return;
		schedBusy = true;
		schedMsg = '';
		try {
			const s = await api.put<Schedule>('/sync/schedule', { enabled: sched.enabled, time: sched.time, fullDay: Number(sched.fullDay) });
			s.fullDay = Number(s.fullDay);
			sched = s;
			schedMsg = t('Gespeichert.');
		} catch (e) {
			schedMsg = e instanceof ApiError ? e.message : t('Speichern fehlgeschlagen.');
		} finally {
			schedBusy = false;
		}
	}
	onMount(loadSchedule);

	function say(text: string, kind: 'ok' | 'err' = 'ok') {
		message = text;
		messageKind = kind;
	}

	async function refresh() {
		try {
			status = await api.get<SyncStatus>('/sync/status');
			loadError = '';
		} catch {
			loadError = t('Der Server ist nicht erreichbar.');
		}
	}

	// Polling: 1,5 s während ein Sync läuft, sonst 15 s; pausiert bei verstecktem Tab.
	onMount(() => {
		let timer: ReturnType<typeof setTimeout>;
		let stopped = false;
		const tick = async () => {
			if (!document.hidden) await refresh();
			if (!stopped) timer = setTimeout(tick, status?.active ? 1500 : 15000);
		};
		tick();
		const onVis = () => {
			if (!document.hidden) {
				clearTimeout(timer);
				tick();
			}
		};
		document.addEventListener('visibilitychange', onVis);
		return () => {
			stopped = true;
			clearTimeout(timer);
			document.removeEventListener('visibilitychange', onVis);
		};
	});

	async function run(key: string, fn: () => Promise<void>) {
		if (busy) return;
		busy = key;
		message = '';
		try {
			await fn();
		} catch (e) {
			say(e instanceof ApiError ? e.message : t('Aktion fehlgeschlagen.'), 'err');
		} finally {
			busy = '';
			await refresh();
		}
	}

	const quick = () =>
		run('quick', async () => {
			const r = await api.post<{ success: boolean; reason?: string }>('/sync/quick', { days });
			if (!r.success) say(t('Es läuft bereits ein Sync.'), 'err');
			else say(t('Schnell-Sync gestartet ({range}).', { range: days === 1 ? t('letzte 24 Stunden') : t('letzte {days} Tage', { days }) }));
		});

	const full = () =>
		run('full', async () => {
			confirmFull = false;
			const r = await api.post<{ success: boolean }>('/sync/start');
			if (!r.success) say(t('Es läuft bereits ein Sync.'), 'err');
			else say(t('Voll-Sync gestartet.'));
		});

	const stop = () =>
		run('stop', async () => {
			await api.post('/sync/stop');
			say(t('Stopp angefordert – der Sync beendet die aktuelle Seite und hält dann an.'));
		});

	const importTranslations = () =>
		run('tr', async () => {
			const r = await api.post<{ synced?: number; skipped?: string[]; recovered?: string[] }>('/sync/translations');
			const parts = [t('{count} Übersetzungen importiert', { count: nf.format(r.synced ?? 0) })];
			if (r.recovered?.length) parts.push(`${r.recovered.length} teilweise gerettet`);
			if (r.skipped?.length) parts.push(t('{count} unlesbar übersprungen', { count: r.skipped.length }));
			say(parts.join(', ') + '.', r.skipped?.length ? 'err' : 'ok');
		});


	// ── Einzelnes Modul von drupal.org nachladen (Projektname oder URL) ──
	let addInput = $state('');
	let addBusy = $state(false);
	let addResult = $state<{ ok: boolean; text: string; name?: string; compat?: string | null } | null>(null);

	/** „https://www.drupal.org/project/dcgi?x=1“ oder „dcgi“ → „dcgi“ */
	function projectName(raw: string): string {
		let v = raw.trim();
		// Adresse mit „/project/<name>“ → <name>; sonst Eingabe ohne Anhang/Schrägstrich am Ende, letzter Abschnitt
		const m = /\/project\/([^/?#\s]+)/i.exec(v);
		if (m) v = m[1];
		else v = v.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '';
		return v.trim().toLowerCase();
	}

	/** Bereich aus den Drupal-Versionszahlen (z. B. 10000000…12999999 → „Drupal 10–12“) */
	function compatText(min: number, max: number): string | null {
		if (!max) return null;
		const vs = [9, 10, 11, 12].filter((v) => min <= v * 1e6 + 999999 && max >= v * 1e6);
		if (vs.length) return vs.length > 1 ? t('Drupal {vs}–{vs2}', { vs: vs[0], vs2: vs[vs.length - 1] }) : t('Drupal {vs}', { vs: vs[0] });
		return t('Drupal {e6}–{e62}', { e6: Math.floor(min / 1e6), e62: Math.floor(max / 1e6) });
	}

	async function addModule(e: SubmitEvent) {
		e.preventDefault();
		const name = projectName(addInput);
		if (!/^[a-z0-9_]{1,128}$/.test(name)) {
			addResult = { ok: false, text: t('Das ist kein gültiger Projektname. Gib den Teil hinter /project/ ein, z. B. „dcgi“.') };
			return;
		}
		addBusy = true;
		addResult = null;
		try {
			const r = await api.post<{ title: string; machine_name: string; already_known: boolean; semver_min: number; semver_max: number }>(
				`/sync/project/${encodeURIComponent(name)}`
			);
			addResult = {
				ok: true,
				name: r.machine_name,
				text: r.already_known ? t('„{title}“ ({machine_name}) wurde aktualisiert.', { title: r.title, machine_name: r.machine_name }) : t('„{title}“ ({machine_name}) wurde neu hinzugefügt.', { title: r.title, machine_name: r.machine_name }),
				compat: compatText(r.semver_min, r.semver_max)
			};
			addInput = '';
		} catch (err) {
			addResult = {
				ok: false,
				text:
					err instanceof ApiError && err.status === 404
						? t('Zu „{name}“ gibt es auf drupal.org kein Modul-Projekt. Falls die Projektseite existiert, ist es ein Projekt anderer Art (z. B. Theme, Rezept, Distribution oder Installer) – diese stellt drupal.org nicht über die Modul-Schnittstelle bereit, und der Project Browser listet sie nicht unter „Module“. Bitte Schreibweise prüfen.', { name })
						: err instanceof ApiError
							? err.message
							: t('Nachladen fehlgeschlagen.')
			};
		} finally {
			addBusy = false;
		}
	}

	// ── KI-Übersetzungen im Hintergrund (Warteschlange auf dem Server) ──
	let jobs = $state<QueueJob[]>([]);
	let jobsLoaded = $state(false);
	let jobMsg = $state('');
	let openJob = $state<number | null>(null);
	let failures = $state<{ machine_name: string; error: string | null }[]>([]);
	const JOB_STATE: Record<QueueJob['status'], { label: string; badge: string }> = {
		running: { label: t('Läuft'), badge: 'translated' },
		paused: { label: t('Pausiert'), badge: 'review' },
		done: { label: t('Fertig'), badge: 'released' },
		cancelled: { label: t('Abgebrochen'), badge: 'missing' }
	};
	const jobPct = (j: QueueJob) => (j.total > 0 ? Math.round(((j.ok + j.failed) / j.total) * 100) : 0);

	async function refreshJobs() {
		try {
			const fresh = (await api.get<{ jobs: QueueJob[] }>('/ai/queue')).jobs;
			// Ein Auftrag ist vor unseren Augen fertig geworden → Konfetti (nicht beim ersten Laden der Seite)
			if (jobsLoaded && fresh.some((j) => j.status === 'done' && jobs.find((o) => o.id === j.id)?.status === 'running')) celebrate.big();
			jobs = fresh;
		} catch {
			/* Anzeige ist nice-to-have */
		} finally {
			jobsLoaded = true;
		}
	}

	async function jobAction(j: QueueJob, action: 'pause' | 'resume' | 'cancel' | 'retry-failed') {
		jobMsg = '';
		try {
			await api.post(`/ai/queue/${j.id}/${action}`);
			if (action === 'retry-failed') jobMsg = t('Auftrag #{id}: fehlgeschlagene Module werden noch einmal versucht.', { id: j.id });
		} catch (e) {
			jobMsg = e instanceof ApiError ? e.message : t('Aktion fehlgeschlagen.');
		}
		await refreshJobs();
	}

	/** Einen beendeten Auftrag aus der Liste entfernen. */
	async function removeJob(j: QueueJob) {
		jobMsg = '';
		try {
			await api.delete(`/ai/queue/${j.id}`);
			if (openJob === j.id) openJob = null;
			jobMsg = t('Auftrag #{id} entfernt.', { id: j.id });
		} catch (e) {
			jobMsg = e instanceof ApiError ? e.message : t('Entfernen fehlgeschlagen.');
		}
		await refreshJobs();
	}

	const finishedJobs = $derived(jobs.filter((j) => j.status === 'done' || j.status === 'cancelled'));
	/** Alle beendeten Aufträge auf einmal entfernen. */
	async function clearFinished() {
		jobMsg = '';
		try {
			const r = await api.post<{ removed: number }>('/ai/queue/clear-finished');
			jobMsg = r.removed === 1 ? t('1 beendeter Auftrag entfernt.') : t('{n} beendete Aufträge entfernt.', { n: r.removed });
		} catch (e) {
			jobMsg = e instanceof ApiError ? e.message : t('Aufräumen fehlgeschlagen.');
		}
		await refreshJobs();
	}

	async function toggleFailures(j: QueueJob) {
		if (openJob === j.id) {
			openJob = null;
			return;
		}
		openJob = j.id;
		failures = [];
		try {
			failures = (await api.get<{ failures: { machine_name: string; error: string | null }[] }>(`/ai/queue/${j.id}`)).failures;
		} catch {
			jobMsg = t('Fehlerliste konnte nicht geladen werden.');
		}
	}

	// Alle 3 s, solange ein Auftrag läuft, sonst alle 15 s; pausiert bei verstecktem Tab.
	onMount(() => {
		let timer: ReturnType<typeof setTimeout>;
		let stopped = false;
		const tick = async () => {
			if (!document.hidden) await refreshJobs();
			if (!stopped) timer = setTimeout(tick, jobs.some((j) => j.status === 'running') ? 3000 : 15000);
		};
		tick();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
</script>

<svelte:head><title>{t('Sync · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Synchronisierung')}</h1>
		<p>{t('Modul-Metadaten von drupal.org holen. Anfragen laufen nacheinander und schonend.')}</p>
	</div>

	{#if loadError}<p class="msg err" role="alert">{loadError}</p>{/if}
	{#if message}<p class="msg" class:err={messageKind === 'err'} class:ok={messageKind === 'ok'} role="status">{message}</p>{/if}

	<section class="glass-card status" aria-live="polite">
		{#if !status}
			<div class="skeleton sk"></div>
		{:else}
			<div class="state">
				<span class="dot" class:on={active} aria-hidden="true"></span>
				<h3>
					{#if active}{status.syncType === 'quick' ? t('Schnell-Sync läuft') : t('Voll-Sync läuft')}{:else}{t('Bereit')}{/if}
				</h3>
			</div>

			{#if active}
				<div
					class="bar"
					role="progressbar"
					aria-valuemin="0"
					aria-valuemax="100"
					aria-valuenow={pct ?? undefined}
					aria-label={t('Fortschritt')}
				>
					<div class="fill" class:indeterminate={pct === null} style:transform={pct !== null ? `scaleX(${pct / 100})` : undefined}></div>
				</div>
				<p class="what">
					{#if status.syncType === 'quick'}
						{t('Holt die Module, die sich bei drupal.org in dem gewählten Zeitraum geändert haben.')}
					{:else}
						{t('Geht den gesamten Katalog von drupal.org durch – in Seiten zu 50 Modulen, alphabetisch nach Projektname.')}
					{/if}
				</p>
				<p class="muted">
					{nf.format(status.current)}{pct !== null ? t(' von ca. {total}', { total: nf.format(status.total) }) : ''} {t('Module geprüft')}
					{#if pct !== null}({pct} %){/if}
					{#if status.syncType === 'full' && status.lastMachineName}{t('· gerade bei')} <code>{status.lastMachineName}</code>{/if}
				</p>
				{#if status.added !== undefined}
					<p class="muted">
						<strong>{nf.format(status.added)}</strong> {t('neu eingetragen ·')} <strong>{nf.format(status.updated ?? 0)}</strong> {t('aktualisiert ·')}
						{nf.format(status.skipped ?? 0)} {t('unverändert übersprungen')}
					</p>
				{/if}
				<p class="muted">
					{#if eta}{eta}{' · '}{/if}{t('Die Seite aktualisiert sich selbst. Neue Module erscheinen sofort unter „Fehlend“ – die Zähler im Dashboard ändern sich deshalb während des Laufs.')}
				</p>
			{/if}

			{#if status.error}
				<p class="msg err"><TriangleAlert class="icon-sm" strokeWidth={1.5} /> {status.error}</p>
			{/if}

			<dl class="facts">
				<div><dt>{t('Letzter Voll-Sync')}</dt><dd>{fmtDate(status.lastFullSync)}</dd></div>
				<div><dt>{t('Letzter Schnell-Sync')}</dt><dd>{fmtDate(status.lastQuickSync)}</dd></div>
				<div><dt>{t('Zuletzt verarbeitet')}</dt><dd>{nf.format(status.current)} {t('Module')}</dd></div>
			</dl>

			{#if active}
				<div class="row">
					<button class="btn btn-glass" onclick={stop} disabled={!isAdmin || !!busy || status.shouldStop}>
						<Square class="icon-sm" strokeWidth={1.5} /> {status.shouldStop ? t('Wird gestoppt …') : t('Stoppen')}
					</button>
				</div>
			{/if}
		{/if}
	</section>

	<section class="glass-card block">
		<h3><Zap class="icon" strokeWidth={1.5} /> {t('Schnell-Sync')}</h3>
		<p>{t('Holt nur Module, die sich im gewählten Zeitraum geändert haben oder neu erschienen sind. Dauert meist Sekunden bis wenige Minuten.')}</p>
		<div class="row">
			<label class="sr-only" for="days">{t('Zeitraum')}</label>
			<select id="days" class="select" bind:value={days} disabled={active}>
				<option value={1}>{t('letzte 24 Stunden')}</option>
				<option value={3}>{t('letzte 3 Tage')}</option>
				<option value={7}>{t('letzte 7 Tage')}</option>
				<option value={30}>{t('letzte 30 Tage')}</option>
				<option value={90}>{t('letzte 90 Tage')}</option>
			</select>
			<button class="btn btn-primary" onclick={quick} disabled={!isAdmin || active || !!busy}>
				{busy === 'quick' ? t('Starte …') : t('Schnell-Sync starten')}
			</button>
		</div>
	</section>

	<section class="glass-card block" aria-labelledby="sched-h">
		<h3 id="sched-h"><Clock class="icon" strokeWidth={1.5} /> {t('Automatischer Sync')}</h3>
		{#if !sched}
			<div class="skeleton sk-job"></div>
		{:else}
			<p class="muted">
				{t('Der Server holt zur eingestellten Uhrzeit von selbst die neuen und geänderten Module – auch wenn niemand angemeldet ist. Zeiten gelten in deutscher Zeit. Am besten nachts, dann ändern sich die Zähler im Dashboard tagsüber nicht.')}
			</p>
			<label class="chk">
				<input type="checkbox" bind:checked={sched.enabled} disabled={!isAdmin} />
				{t('Automatischen Sync einschalten')}
			</label>
			<div class="row">
				<label for="sch-time">{t('Uhrzeit')}</label>
				<input id="sch-time" class="input time" type="time" bind:value={sched.time} disabled={!isAdmin || !sched.enabled} />
				<label for="sch-full">{t('Voll-Sync zusätzlich')}</label>
				<select id="sch-full" class="select" bind:value={sched.fullDay} disabled={!isAdmin || !sched.enabled}>
					<option value={-1}>{t('nie')}</option>
					<option value={1}>{t('montags')}</option>
					<option value={2}>{t('dienstags')}</option>
					<option value={3}>{t('mittwochs')}</option>
					<option value={4}>{t('donnerstags')}</option>
					<option value={5}>{t('freitags')}</option>
					<option value={6}>{t('samstags')}</option>
					<option value={0}>{t('sonntags')}</option>
				</select>
			</div>
			<p class="hint">
				{t('Täglich läuft der schnelle Abgleich (nur Änderungen seit dem letzten Lauf). An dem gewählten Wochentag läuft stattdessen der Voll-Sync über den ganzen Katalog – nötig nur, damit nichts durchrutscht.')}
			</p>
			{#if sched.next}
				<p class="muted">
					{t('Nächster Lauf:')} <strong>{sched.next.quick.label} {t('um')} {sched.next.quick.time} {t('Uhr')}</strong>{' '}{#if sched.next.full && sched.next.full.date !== sched.next.quick.date}
						{t('· Voll-Sync:')} <strong>{sched.next.full.label} {t('um')} {sched.next.full.time} {t('Uhr')}</strong>{:else if sched.next.full}
						{t('(als Voll-Sync)')}{/if}
				</p>
			{:else if !sched.enabled}
				<p class="muted">{t('Aus – es läuft nichts automatisch.')}</p>
			{/if}
			{#if isAdmin}
				<div class="row">
					<button class="btn btn-primary" onclick={saveSchedule} disabled={schedBusy || !sched.time}>{schedBusy ? t('Speichere …') : t('Speichern')}</button>
					{#if schedMsg}<span class="muted" role="status">{schedMsg}</span>{/if}
				</div>
			{:else}
				<p class="muted">{t('Nur Admins können den Zeitplan ändern.')}</p>
			{/if}
		{/if}
	</section>

	{#if !isAdmin}
		<p class="muted">{t('Abgleiche starten und stoppen kann nur ein Admin. Einzelne Module laden Reviewer und Admins nach.')}</p>
	{/if}

	<section class="glass-card block">
		<h3><Database class="icon" strokeWidth={1.5} /> {t('Voll-Sync')}</h3>
		<p>{t('Geht den gesamten Katalog durch (inzwischen über 60.000 Einträge, Seite für Seite, schonend nacheinander) und dauert entsprechend lange. Nur nötig, wenn Module fehlen, die der Schnell-Sync nicht findet. Neue Module landen sofort unter „Fehlend“. Du kannst ihn jederzeit stoppen; ein neuer Voll-Sync beginnt wieder von vorn, bereits aktuelle Module werden dabei schnell übersprungen.')}</p>
		<div class="row">
			{#if confirmFull}
				<span class="muted">{t('Wirklich den gesamten Katalog neu laden?')}</span>
				<button class="btn btn-primary" onclick={full} disabled={!isAdmin || active || !!busy}>{t('Ja, starten')}</button>
				<button class="btn btn-ghost" onclick={() => (confirmFull = false)}>{t('Abbrechen')}</button>
			{:else}
				<button class="btn btn-glass" onclick={() => (confirmFull = true)} disabled={!isAdmin || active || !!busy}>{t('Voll-Sync starten')}</button>
			{/if}
		</div>
	</section>

	<section class="glass-card block" aria-labelledby="add-h">
		<h3 id="add-h"><PackagePlus class="icon" strokeWidth={1.5} /> {t('Einzelnes Modul nachladen')}</h3>
		<p class="muted">
			{t('Fehlt ein Modul in der Liste? Gib den Projektnamen von drupal.org ein – das ist der Teil hinter dem letzten Schrägstrich der Projektadresse, bei')}
			<code>https://www.drupal.org/project/dcgi</code> {t('also')} <code>dcgi</code>{t('. Du kannst auch die ganze Adresse einfügen.')}
		</p>
		<form class="row" onsubmit={addModule}>
			<label class="sr-only" for="add-name">{t('Projektname oder Adresse')}</label>
			<input id="add-name" class="input add-input" bind:value={addInput} placeholder={t('z. B. dcgi')} autocomplete="off" spellcheck="false" />
			<button class="btn btn-primary" disabled={!isReviewer || addBusy || !addInput.trim()}>{addBusy ? t('Lade …') : t('Nachladen')}</button>
		</form>
		{#if addResult}
			<div class="msg" class:ok={addResult.ok} class:err={!addResult.ok} role="status">
				<div class="add-res">
					<span>{addResult.text}</span>
					{#if addResult.ok}
						<span class="muted">
							{addResult.compat
								? t('Kompatibel mit {compat} – erscheint im Project Browser.', { compat: addResult.compat })
								: t('Keine Drupal-Version angegeben – der Project Browser zeigt dieses Modul nicht an.')}
						</span>
						<a href={`/review/${addResult.name}?lang=${localStorage.getItem('pb-lang') ?? 'de'}`}>{t('Im Review öffnen →')}</a>
					{/if}
				</div>
			</div>
		{/if}
	</section>

	{#if isAdmin}<DataExchangeCard />{/if}

	<section class="glass-card block" id="queue" aria-labelledby="queue-h">
		<h3 id="queue-h"><Sparkles class="icon" strokeWidth={1.5} /> {t('KI-Übersetzungen im Hintergrund')}</h3>
		<p class="muted">
			{t('Aufträge, die der Server selbst abarbeitet – auch wenn du den Browser schließt, und nach einem Neustart geht es weiter. Starten kannst du sie im Dashboard über „Per KI übersetzen …“. Die Liste räumt sich selbst auf: Es bleiben die letzten 10 beendeten Aufträge, laufende und pausierte immer.')}
		</p>
		{#if jobMsg}<p class="msg ok" role="status">{jobMsg}</p>{/if}

		{#if finishedJobs.length}
			<div class="row">
				<button class="btn btn-glass" onclick={clearFinished}><Trash2 class="icon-sm" strokeWidth={1.5} /> {t('Beendete entfernen (')}{finishedJobs.length})</button>
			</div>
		{/if}

		{#if !jobsLoaded}
			<div class="skeleton sk-job"></div>
		{:else if jobs.length === 0}
			<p class="muted">{t('Noch kein Auftrag.')}</p>
		{/if}

		{#each jobs as j (j.id)}
			<div class="job">
				<div class="job-top">
					<strong>{t('Auftrag #')}{j.id}</strong>
					<span class="badge" data-status={JOB_STATE[j.status].badge}>{JOB_STATE[j.status].label}</span>
					<span class="muted">{j.langcode}{j.note ? ` · ${j.note}` : ''}{j.username ? ` · ${j.username}` : ''}</span>
				</div>
				<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={jobPct(j)} aria-label={t('Fortschritt Auftrag {id}', { id: j.id })}>
					<div class="fill" style:transform={`scaleX(${jobPct(j) / 100})`}></div>
				</div>
				<p class="muted">
					{nf.format(j.ok)} {t('übersetzt')}{j.failed ? t(' · {n} fehlgeschlagen', { n: nf.format(j.failed) }) : ''} · {nf.format(j.pending + j.working)} {t('offen · von')} {nf.format(j.total)}
					{j.status === 'running' && aiQueue.etaSeconds !== null ? t(' · {etaSeconds}', { etaSeconds: formatEta(aiQueue.etaSeconds) }) : ''}
				</p>
				{#if j.last_error}<p class="msg err"><TriangleAlert class="icon-sm" strokeWidth={1.5} /> {j.last_error}</p>{/if}
				<div class="row">
					{#if j.status === 'running'}
						<button class="btn btn-glass" onclick={() => jobAction(j, 'pause')}><Pause class="icon-sm" strokeWidth={1.5} /> {t('Pausieren')}</button>
					{/if}
					{#if j.status === 'paused'}
						<button class="btn btn-primary" onclick={() => jobAction(j, 'resume')}><Play class="icon-sm" strokeWidth={1.5} /> {t('Fortsetzen')}</button>
					{/if}
					{#if j.status === 'running' || j.status === 'paused'}
						<button class="btn btn-ghost" onclick={() => jobAction(j, 'cancel')}><X class="icon-sm" strokeWidth={1.5} /> {t('Abbrechen')}</button>
					{/if}
					{#if j.status === 'done' || j.status === 'cancelled'}
						<button class="btn btn-ghost" onclick={() => removeJob(j)}><Trash2 class="icon-sm" strokeWidth={1.5} /> {t('Entfernen')}</button>
					{/if}
					{#if j.failed > 0}
						<button class="btn btn-glass" onclick={() => jobAction(j, 'retry-failed')}><RotateCcw class="icon-sm" strokeWidth={1.5} /> {t('Fehlgeschlagene wiederholen')}</button>
						<button class="btn btn-ghost" onclick={() => toggleFailures(j)} aria-expanded={openJob === j.id}>
							{openJob === j.id ? t('Fehlerliste ausblenden') : t('Fehlerliste')}
						</button>
					{/if}
				</div>
				{#if openJob === j.id}
					<ul class="fails">
						{#each failures as f (f.machine_name)}<li><code>{f.machine_name}</code> {f.error ?? ''}</li>{/each}
						{#if failures.length === 0}<li class="muted">{t('Keine Einträge.')}</li>{/if}
					</ul>
				{/if}
			</div>
		{/each}
	</section>

	<section class="glass-card block">
		<h3>{t('Weitere Aktionen')}</h3>
		<div class="row">
			<button class="btn btn-glass" onclick={importTranslations} disabled={!isAdmin || !!busy}>
				<Languages class="icon-sm" strokeWidth={1.5} /> {busy === 'tr' ? t('Importiere …') : t('Übersetzungen aus Dateien importieren')}
			</button>
		</div>
	</section>
</div>

<style>
	.page {
		max-width: 760px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: grid;
		gap: 0.35rem;
	}
	.status,
	.block {
		display: grid;
		gap: 0.9rem;
	}
	h3 {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.sk {
		height: 150px;
	}
	.state {
		display: flex;
		align-items: center;
		gap: 0.7rem;
	}
	.chk {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
	}
	.time {
		width: auto;
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--text-muted);
	}
	.dot.on {
		background: var(--status-released);
		animation: pulse 1.4s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dot.on {
			animation: none;
		}
	}
	.bar {
		height: 10px;
		border-radius: var(--radius-pill);
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		width: 100%;
		background: var(--accent-primary);
		border-radius: inherit;
		transform-origin: left;
		/* nur transform animieren (Performance-Regel) */
		transition: transform 0.6s ease;
	}
	.fill.indeterminate {
		width: 35%;
		animation: slide 1.4s ease-in-out infinite;
	}
	@keyframes slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(300%);
		}
	}
	.add-input {
		flex: 1 1 16rem;
		max-width: 28rem;
	}
	.add-res {
		display: grid;
		gap: 0.2rem;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.job {
		display: grid;
		gap: 0.55rem;
		padding: 0.9rem 1rem;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
	}
	.job-top {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.sk-job {
		height: 90px;
	}
	.fails {
		margin: 0;
		padding-left: 1.2rem;
		font-size: 0.85rem;
		color: var(--text-secondary);
		max-height: 10rem;
		overflow: auto;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
	.hint {
		font-size: 0.85rem;
		color: var(--text-muted);
	}
	code {
		font-family: var(--font-mono);
		font-size: 0.85em;
	}
	.facts {
		margin: 0;
		display: grid;
		gap: 0.35rem;
	}
	.facts > div {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}
	dt {
		color: var(--text-secondary);
	}
	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
		text-align: right;
	}
	.row {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.select {
		min-height: 44px;
		background-color: var(--glass-bg);
		color: var(--text-primary);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		padding: 0 2.2rem 0 1.2rem;
		font: 500 0.95rem var(--font-body);
	}
	.msg {
		display: flex;
		align-items: center;
		gap: 0.5rem;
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
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
</style>
