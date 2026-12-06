<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { untrack } from 'svelte';
	import { Play, Square, Save, Plus, Trash2, RotateCcw } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { ScrapeKind, ScrapeKindState, ScrapeRunState, ScrapeSettings, ScrapeSweep } from '#lib/api/types.js';

	/** Ein Lauf: Zustand, Einstellungen, Zeitfenster und Knöpfe. Pause und Menge gibt es nur bei Maintainern und Organisationen. */
	let {
		kind,
		data,
		minDelay,
		isAdmin,
		pending,
		extra,
		queue,
		onChanged
	}: {
		kind: ScrapeKind;
		data: ScrapeKindState;
		minDelay: number;
		isAdmin: boolean;
		/** Zeilen für Zahlen, die nur zu diesem Lauf gehören */
		pending: string[];
		extra?: ScrapeSweep[];
		/** Stand in der Reihenfolge; fehlt in den ersten Minuten nach einem Neustart */
		queue?: ScrapeRunState;
		onChanged: () => void;
	} = $props();

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const when = (iso: string) => new Date(iso).toLocaleString(i18n.bcp47, { dateStyle: 'short', timeStyle: 'short' });
	const DAYS = [
		{ n: 1, label: t('Mo') },
		{ n: 2, label: t('Di') },
		{ n: 3, label: t('Mi') },
		{ n: 4, label: t('Do') },
		{ n: 5, label: t('Fr') },
		{ n: 6, label: t('Sa') },
		{ n: 7, label: t('So') }
	];
	const TITLES: Record<ScrapeKind, { name: string; text: string }> = {
		maintainers: {
			name: t('Projektverantwortliche'),
			text: t('Wer pflegt ein Projekt? Liest je Projekt die Schnittstelle von drupal.org für Projektverantwortliche und für neue Personen die Profilseite (Name und Bild).')
		},
		organizations: {
			name: t('Unterstützer (Organisationen)'),
			text: t('Welche Organisationen unterstützen ein Projekt, mit Name, Adresse und Logo? Liest die Projektlisten, dann die Einträge und die Organisationen. Aus den Listen kommen auch die Ecosystem-Verknüpfungen.')
		},
		themes: {
			name: t('Themes'),
			text: t('Welche Themes gibt es? Liest einmal am Tag die Themeliste von drupal.org (rund 70 Abrufe) und einmal pro Woche die Zahl der Websites (rund 70 Abrufe, etwa 20 Minuten). Releases kommen mit den Release-Daten.')
		},
		releases: {
			name: t('Release-Daten'),
			text: t('Welche Releases gibt es, mit welchen Drupal-Versionen laufen sie und was setzen Module voraus? Liest packages.drupal.org, stündlich die Änderungen.')
		}
	};
	/** Läufe mit eigener Pause zwischen den Abrufen */
	const paced = $derived(kind === 'maintainers' || kind === 'organizations');

	function clone(s: ScrapeSettings): ScrapeSettings {
		return { ...s, windows: s.windows.map((w) => ({ ...w, days: [...w.days] })) };
	}

	let draft = $state<ScrapeSettings>(clone(untrack(() => data.settings)));
	let dirty = $state(false);
	let info = $state('');
	let error = $state('');
	let busy = $state(false);

	// Neue Werte vom Server übernehmen, solange nichts bearbeitet wird
	$effect(() => {
		const s = data.settings;
		if (!dirty) draft = clone(s);
	});

	const touch = () => {
		dirty = true;
		info = '';
	};

	function toggleDay(w: { days: number[] }, n: number) {
		w.days = w.days.includes(n) ? w.days.filter((d) => d !== n) : [...w.days, n].sort((a, b) => a - b);
		touch();
	}
	function addWindow() {
		draft.windows = [...draft.windows, { days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }];
		touch();
	}
	function removeWindow(i: number) {
		draft.windows = draft.windows.filter((_, j) => j !== i);
		touch();
	}

	async function act(fn: () => Promise<unknown>, done: string) {
		busy = true;
		error = '';
		info = '';
		try {
			await fn();
			info = done;
			onChanged();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Das hat nicht geklappt.');
		} finally {
			busy = false;
		}
	}
	const save = () =>
		act(async () => {
			await api.put(`/admin/store/scrape/${kind}/settings`, draft);
			dirty = false;
		}, t('Gespeichert.'));
	const start = () => act(() => api.post(`/admin/store/scrape/${kind}/start`, {}), t('Der Lauf wurde gestartet.'));
	const stop = () => act(() => api.post(`/admin/store/scrape/${kind}/stop`, {}), t('Der Lauf endet nach dem aktuellen Abruf.'));
	const restart = () => act(() => api.post('/admin/store/scrape/organizations/restart', {}), t('Ein neuer Durchlauf über alle Projekte beginnt beim nächsten Lauf.'));

	function dur(seconds: number | null | undefined): string {
		if (seconds == null) return '';
		const m = Math.round(seconds / 60);
		if (m < 1) return t('unter einer Minute');
		if (m < 90) return t('{m} Min.', { m });
		const h = Math.floor(m / 60);
		if (h < 48) return t('{h} Std. {m} Min.', { h, m: m % 60 });
		return t('{d} Tage', { d: Math.round(h / 24) });
	}

	const phase = $derived(
		data.running ? (data.pause ? 'pause' : 'running')
			: !data.settings.enabled ? 'off'
			: !data.allowed.allowed ? 'window'
			: queue?.state === 'idle' ? 'idle'
			: queue?.state === 'next' || queue?.state === 'waiting' ? 'queued'
			: queue?.state === 'rest' ? 'rest'
			: 'ready'
	);
	const LABEL = $derived({
		running: t('Läuft'),
		pause: t('Pausiert (gebremst)'),
		off: t('Aus'),
		ready: t('Bereit'),
		idle: t('Nichts zu tun'),
		queued: t('Wartet'),
		rest: t('Macht Pause'),
		window: t('Wartet auf das Zeitfenster')
	});
	const SWEEP_NAME: Record<string, string> = {
		project_module: t('Module'),
		project_theme: t('Themes'),
		project_distribution: t('Distributionen'),
		project_core: t('Core'),
		project_theme_engine: t('Theme-Engines'),
		project_drupalorg: t('drupal.org'),
		project_general: t('Allgemein'),
		project_translation: t('Übersetzungen')
	};
</script>

<section class="glass-card box" aria-labelledby="sc-{kind}">
	<div class="head">
		<h3 id="sc-{kind}">{TITLES[kind].name}</h3>
		<span class="badge {phase}">{LABEL[phase]}</span>
	</div>
	<p class="sub">{TITLES[kind].text}</p>

	<!-- Zustand -->
	<div class="stats">
		{#each pending as line, i (i)}<span>{line}</span>{/each}
		{#if data.progress}
			<span>
				{#if data.progress.total != null}
					{t('Dieser Lauf: {done} von {total}', { done: nf.format(data.progress.done ?? 0), total: nf.format(data.progress.total) })}{data.progress.eta_seconds ? t(', noch etwa {time}', { time: dur(data.progress.eta_seconds) }) : ''}
				{:else}
					{t('Dieser Lauf: {n} Abrufe bisher', { n: nf.format(data.progress.steps ?? 0) })}
				{/if}
				{data.progress.current ? ` · ${data.progress.current}` : ''}
			</span>
		{/if}
		{#if data.pause}
			<span class="warn">{t('Pause bis {time}: drupal.org hat den Hub gebremst (Pause Nr. {n}).', { time: when(data.pause.until), n: data.pause.count })}</span>
		{/if}
		{#if data.last_run && data.last_run.at}
			<span>
				{t('Letzter Lauf: {when}', { when: when(data.last_run.at) })}
				{#if kind === 'maintainers'}
					· {t('{n} Projekte (ok {ok}, leer {empty}, fehlgeschlagen {failed}, gebremst {blocked})', { n: nf.format(data.last_run.projects ?? 0), ok: data.last_run.ok ?? 0, empty: data.last_run.empty ?? 0, failed: data.last_run.failed ?? 0, blocked: data.last_run.blocked ?? 0 })}
				{:else}
					· {t('{n} Abrufe (Einträge {items}, Organisationen {orgs}, Listenseiten {pages}, gebremst {blocked})', { n: nf.format(data.last_run.steps ?? 0), items: data.last_run.items ?? 0, orgs: data.last_run.orgs ?? 0, pages: data.last_run.pages ?? 0, blocked: data.last_run.blocked ?? 0 })}
				{/if}
			</span>
		{/if}
	</div>

	{#if extra}
		<ul class="sweeps" aria-label={t('Stand der Listendurchläufe')}>
			{#each extra as s (s.type)}
				<li>
					<span class="nm">{SWEEP_NAME[s.type] ?? s.type}</span>
					<span class="sub">{s.done ? t('fertig, {when}', { when: s.updated_at ? when(s.updated_at) : '–' }) : s.page === 0 && !s.updated_at ? t('noch nicht begonnen') : t('Seite {page} von {pages}', { page: nf.format(s.page), pages: s.pages ? nf.format(s.pages) : '?' })}</span>
				</li>
			{/each}
		</ul>
	{/if}

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	<!-- Einstellungen -->
	{#if isAdmin}
		<div class="form">
			<label class="check"><input type="checkbox" bind:checked={draft.enabled} onchange={touch} /> {t('Automatisch laufen')}</label>

			<fieldset class="mode" disabled={!draft.enabled}>
				<legend>{t('Wann?')}</legend>
				<label class="check"><input type="radio" value="always" bind:group={draft.mode} onchange={touch} /> {t('Immer, wenn etwas zu tun ist')}</label>
				<label class="check"><input type="radio" value="windows" bind:group={draft.mode} onchange={touch} /> {t('Nur in diesen Zeitfenstern')}</label>
			</fieldset>

			{#if draft.mode === 'windows'}
				<ul class="windows">
					{#each draft.windows as w, i (i)}
						<li>
							<span class="days" role="group" aria-label={t('Wochentage')}>
								{#each DAYS as d (d.n)}
									<button type="button" class="day" class:on={w.days.includes(d.n)} aria-pressed={w.days.includes(d.n)} onclick={() => toggleDay(w, d.n)}>{d.label}</button>
								{/each}
							</span>
							<label>{t('von')} <input class="input time" type="time" bind:value={w.from} onchange={touch} /></label>
							<label>{t('bis')} <input class="input time" type="time" bind:value={w.to} onchange={touch} /></label>
							<button type="button" class="btn btn-ghost btn-icon" onclick={() => removeWindow(i)} aria-label={t('Zeitfenster entfernen')}><Trash2 class="icon-sm" strokeWidth={1.5} /></button>
						</li>
					{/each}
				</ul>
				<div class="row">
					<button type="button" class="btn btn-glass" onclick={addWindow}><Plus class="icon-sm" strokeWidth={1.5} /> {t('Zeitfenster hinzufügen')}</button>
					<label>{t('Zeitzone')} <input class="input tz" bind:value={draft.timezone} onchange={touch} /></label>
				</div>
				<p class="sub">{t('Ein Fenster über Mitternacht (zum Beispiel 22:00 bis 06:00) gehört zu dem Tag, an dem es beginnt. Ist ein Fenster zu Ende, hört der Lauf nach dem aktuellen Abruf auf.')}</p>
			{/if}

			{#if paced}
			<div class="row">
				<label>{t('Pause zwischen zwei Abrufen (Sekunden)')} <input class="input num" type="number" min={minDelay} max="3600" bind:value={draft.delay_seconds} onchange={touch} /></label>
				{#if kind === 'maintainers'}
					<label>{t('Projekte je Lauf')} <input class="input num" type="number" min="1" max="1000" bind:value={draft.batch} onchange={touch} /></label>
				{/if}
			</div>
			<p class="sub">{t('Die Pause ist nie kürzer als {n} Sekunden (Vorgabe von drupal.org).', { n: minDelay })}</p>
			{/if}
		</div>

		<div class="row buttons">
			<button class="btn btn-primary" onclick={save} disabled={busy || !dirty}><Save class="icon-sm" strokeWidth={1.5} /> {t('Speichern')}</button>
			{#if data.running}
				<button class="btn btn-glass" onclick={stop} disabled={busy || data.progress?.stopping}><Square class="icon-sm" strokeWidth={1.5} /> {t('Stoppen')}</button>
			{:else}
				<button class="btn btn-glass" onclick={start} disabled={busy}><Play class="icon-sm" strokeWidth={1.5} /> {t('Jetzt starten')}</button>
			{/if}
			{#if kind === 'organizations'}
				<button class="btn btn-glass" onclick={restart} disabled={busy}><RotateCcw class="icon-sm" strokeWidth={1.5} /> {t('Neuen Durchlauf beginnen')}</button>
			{/if}
		</div>
	{:else}
		<p class="sub">
			{data.settings.enabled ? t('Läuft automatisch') : t('Aus')} ·
			{data.settings.mode === 'windows' ? t('nur in Zeitfenstern') : t('immer, wenn etwas zu tun ist')}{paced ? ` · ${t('Pause {n} Sekunden', { n: data.settings.delay_seconds })}` : ''}
		</p>
	{/if}
</section>

<style>
	.box { padding: 1.25rem; display: grid; gap: 0.7rem; }
	.head { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
	h3 { margin: 0; font-size: 1.1rem; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); margin: 0; }
	.badge { font-size: 0.78rem; padding: 0.15rem 0.6rem; border-radius: 999px; border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.2)); }
	.badge.running { color: var(--accent-primary); border-color: var(--accent-primary); }
	.badge.ready { color: var(--status-done, #4ade80); }
	.badge.pause, .badge.rest { color: var(--status-review, #fbbf24); }
	.badge.off, .badge.window, .badge.idle, .badge.queued { color: var(--text-muted); }
	.stats { display: grid; gap: 0.2rem; font-size: 0.9rem; }
	.warn { color: var(--status-review, #fbbf24); }
	.sweeps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 0.2rem 1rem; }
	.sweeps li { display: flex; justify-content: space-between; gap: 0.5rem; }
	.nm { font-weight: 600; }
	.form { display: grid; gap: 0.6rem; border-top: 1px solid var(--glass-border, rgba(255, 255, 255, 0.12)); padding-top: 0.75rem; }
	.check { display: flex; gap: 0.5rem; align-items: center; }
	.mode { border: 0; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
	.mode legend { font-size: 0.85rem; color: var(--text-secondary); padding: 0; margin-bottom: 0.2rem; }
	.windows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
	.windows li { display: flex; gap: 0.6rem; align-items: center; flex-wrap: wrap; }
	.days { display: inline-flex; gap: 0.25rem; }
	.day { min-width: 2.2rem; padding: 0.3rem 0.4rem; border-radius: var(--radius-md); border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.2)); background: transparent; color: var(--text-secondary); font: inherit; font-size: 0.8rem; cursor: pointer; }
	.day.on { background: var(--accent-primary); color: #fff; border-color: transparent; }
	.row { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; }
	.row label { display: flex; gap: 0.4rem; align-items: center; }
	.time { width: 7.5rem; }
	.num { width: 6rem; }
	.tz { width: 12rem; }
	.buttons { margin-top: 0.25rem; }
	.msg { padding: 0.5rem 0.9rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
