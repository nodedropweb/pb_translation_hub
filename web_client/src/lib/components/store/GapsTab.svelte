<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Pencil } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { StoreCoverage, StoreScrapeStatus } from '#lib/api/types.js';
	import { formatEta } from '#lib/eta.js';

	let { onEdit }: { onEdit: (machineName: string) => void } = $props();

	let data = $state<StoreCoverage | null>(null);
	let limit = $state(100);
	let loading = $state(true);
	let error = $state('');
	let info = $state('');
	let scrape = $state<StoreScrapeStatus | null>(null);
	let scrapeCount = $state(10);

	const isAdmin = $derived(auth.user?.role === 'admin');
	const LABELS: Record<string, string> = { maintainers: t('Verantwortliche fehlen'), tagline: t('Kurztext fehlt'), 'summary:de': t('Zusammenfassung (de) fehlt') };
	const only = $derived(data ? data.rows.filter((r) => r.gaps.length > 0) : []);
	const nf = new Intl.NumberFormat(i18n.bcp47);

	async function load() {
		loading = true;
		error = '';
		try {
			data = await api.get<StoreCoverage>('/admin/store/coverage', { query: { limit } });
		} catch {
			error = t('Der Lückenbericht konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function measure() {
		info = '';
		error = '';
		try {
			await api.post('/admin/store/snapshot');
			info = t('Die Messung der Install-Zahlen läuft im Hintergrund und dauert einige Minuten.');
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die Messung konnte nicht gestartet werden.');
		}
	}

	async function loadScrape() {
		try {
			scrape = await api.get<StoreScrapeStatus>('/admin/store/scrape-status');
		} catch {
			scrape = null;
		}
	}

	async function stopScrape() {
		try {
			await api.post('/admin/store/scrape-stop');
			info = t('Der Lauf hört nach dem aktuellen Abruf auf.');
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Abbrechen fehlgeschlagen.');
		}
		await loadScrape();
	}

	// Solange ein Lauf läuft, alle 4 s den Fortschritt holen; danach die Lückenliste aktualisieren.
	let wasRunning = false;
	function poll() {
		const timer = setInterval(async () => {
			if (document.hidden) return;
			await loadScrape();
			if (wasRunning && scrape && !scrape.running) await load();
			wasRunning = !!scrape?.running;
		}, 4000);
		return () => clearInterval(timer);
	}

	async function startScrape() {
		info = '';
		error = '';
		try {
			await api.post('/admin/store/scrape-maintainers', { limit: scrapeCount });
			info = t('Der Hub fragt jetzt {count} Projekte bei drupal.org ab, mit {pause} Sekunden Pause dazwischen. Das dauert einige Minuten. Danach „Aktualisieren“.', { count: scrapeCount, pause: scrape?.pause_seconds ?? 10 });
			await loadScrape();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Der Lauf konnte nicht gestartet werden.');
		}
	}

	onMount(() => {
		load();
		loadScrape();
		return poll();
	});
</script>

<section aria-labelledby="gap-h">
	<h2 id="gap-h">{t('Lücken bei den beliebtesten Projekten')}</h2>
	<p class="intro">
		{t('Sortiert nach Installs. „Verantwortliche fehlen“ gilt für jedes Projekt. „Kurztext fehlt“ nur, wenn drupal.org weder eine Kurzbeschreibung noch einen Beschreibungstext hat (sonst nimmt der Store den Anfang der Beschreibung als Teaser) und hier auch keiner gepflegt ist. Mit dem Stift öffnest du das Projekt zum Ausfüllen. „Zusammenfassung (de) fehlt“ gilt, wenn die Übersetzung im Hub leer ist (die englische Zusammenfassung kommt von drupal.org); der Chip führt direkt in den Übersetzungs-Editor.')}
	</p>
	<div class="toolbar">
		<label class="label" for="gap-limit">{t('Wie viele Projekte')}</label>
		<select id="gap-limit" class="select" bind:value={limit} onchange={load}>
			{#each [50, 100, 200, 500] as n (n)}<option value={n}>{t('die')} {n} {t('beliebtesten')}</option>{/each}
		</select>
		{#if isAdmin}<button class="btn btn-glass" onclick={measure}>{t('Install-Zahlen jetzt messen')}</button>{/if}
	</div>
	{#if scrape}
		<div class="glass-card scrape">
			<strong>{t('Projektverantwortliche von drupal.org holen')}</strong>
			<p>
				{t('Der Hub fragt die Projektverantwortlichen aller Projekte von selbst bei der Schnittstelle von drupal.org ab, nur als Verweise (Name, Profil, Bild). Projekte der letzten 30 Tage kommen zuerst dran, egal wie viele Installs sie haben; danach die mit den meisten Installs. Von Hand gepflegte Projektverantwortliche werden nie angefasst. Automatischer Lauf:')} <b>{scrape.scheduled ? t('an') : t('aus')}</b> · {scrape.pause ? t('pausiert') : scrape.running ? t('läuft gerade') : t('läuft nicht')} {t('· ausstehend:')} {scrape.pending} {t('Projekte')}
				{#if scrape.pause}· <b>{t('Pause bis')} {new Date(scrape.pause.until).toLocaleTimeString(i18n.bcp47)}</b>: {scrape.pause.reason}{t('. Der Hub fragt in der Zeit nicht bei drupal.org nach.')}{/if}
				{#if scrape.last_run}{t('· zuletzt')} {new Date(scrape.last_run.at).toLocaleString(i18n.bcp47)}: {scrape.last_run.ok} {t('gelesen,')} {scrape.last_run.empty} {t('ohne Treffer,')} {scrape.last_run.failed} {t('fehlgeschlagen')}{#if scrape.last_run.blocked}, {scrape.last_run.blocked}{t('× gebremst')}{/if}{/if}
			</p>
			{#if scrape.running && scrape.progress}
				<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax={scrape.progress.total} aria-valuenow={scrape.progress.done} aria-label={t('Fortschritt der Suche nach Projektverantwortlichen')}>
					<div class="fill" style:transform={`scaleX(${scrape.progress.total ? scrape.progress.done / scrape.progress.total : 0})`}></div>
				</div>
				<p>
					<strong>{scrape.progress.done} {t('von')} {scrape.progress.total}</strong> {t('Projekten gelesen')}
					{#if scrape.progress.current}{t('· gerade bei')} <code>{scrape.progress.current}</code>{/if}
					{scrape.progress.stopping ? t(' · wird gestoppt …') : scrape.progress.eta_seconds !== null ? t(' · {eta_seconds}', { eta_seconds: formatEta(scrape.progress.eta_seconds) }) : ''}
				</p>
				{#if isAdmin}
					<div class="row"><button class="btn btn-glass" onclick={stopScrape} disabled={scrape.progress.stopping}>{t('Abbrechen')}</button></div>
				{/if}
			{/if}
			{#if isAdmin}
				<div class="row">
					<label class="label" for="sc-n">{t('Wie viele jetzt')}</label>
					<select id="sc-n" class="select" bind:value={scrapeCount}>
						{#each [10, 25, 50, 100] as n (n)}<option value={n}>{n} {t('Projekte (ca.')} {Math.ceil((n * (scrape.pause_seconds + 2)) / 60)} {t('Min.)')}</option>{/each}
					</select>
					<button class="btn btn-glass" onclick={startScrape} disabled={scrape.running}>{t('Lauf starten')}</button>
					<button class="btn btn-ghost" onclick={() => { load(); loadScrape(); }}>{t('Aktualisieren')}</button>
				</div>
			{/if}
		</div>
	{/if}
	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
	{:else if data}
		{#if data.rows.length === 0}
			<p class="empty">{t('Es gibt noch keine Messung der Install-Zahlen. Der Hub misst wöchentlich von selbst.')}</p>
		{:else}
			<p class="totals">
				{data.totals.complete} {t('von')} {data.totals.projects} {t('vollständig ·')} {data.totals.missing.maintainers ?? 0} {t('ohne Verantwortliche ·')} {data.totals.missing.tagline ?? 0} {t('ohne Kurztext')}
			</p>
			<ul class="list">
				{#each only as r (r.machine_name)}
					<li class="glass-card item">
						<div class="main">
							<span class="nm">{r.machine_name}</span>
							<span class="sub">{nf.format(r.installs)} {t('Installs')}</span>
						</div>
						<div class="chips">
							{#each r.gaps as g (g)}
								{#if g.startsWith('summary:')}
									<a class="chip chip-link" href={`/review/${r.machine_name}?lang=${g.slice(8)}`} title={t('Im Übersetzungs-Editor öffnen')}>{LABELS[g] ?? g}</a>
								{:else}
									<span class="chip">{LABELS[g] ?? g}</span>
								{/if}
							{/each}
						</div>
						<button class="btn btn-ghost btn-icon" onclick={() => onEdit(r.machine_name)} aria-label={`${r.machine_name} bearbeiten`}><Pencil class="icon" strokeWidth={1.5} /></button>
					</li>
				{/each}
			</ul>
			{#if only.length === 0}<p class="empty">{t('Bei diesen Projekten fehlt nichts.')}</p>{/if}
		{/if}
	{/if}
</section>

<style>
	.chip-link { text-decoration: none; cursor: pointer; }
	.chip-link:hover, .chip-link:focus-visible { text-decoration: underline; }
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	.toolbar { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-bottom: 1rem; }
	.select { min-height: 44px; background: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 0 1.2rem; font: 500 0.95rem var(--font-body); }
	.select option { color: #111; }
	.scrape { padding: 1rem 1.25rem; display: grid; gap: 0.5rem; margin-bottom: 1rem; }
	.scrape p { color: var(--text-secondary); font-size: 0.9rem; }
	.bar { height: 8px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); overflow: hidden; }
	.fill { height: 100%; width: 100%; transform-origin: left; background: var(--accent-primary); transition: transform 0.4s ease; }
	.row { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
	.totals { font-weight: 600; margin-bottom: 0.75rem; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
	.item { display: flex; align-items: center; gap: 1rem; padding: 0.7rem 1.25rem; flex-wrap: wrap; }
	.main { display: grid; flex: 1; min-width: 10rem; }
	.nm { font-weight: 600; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); }
	.chips { display: flex; gap: 0.4rem; flex-wrap: wrap; }
	.chip { font-size: 0.8rem; padding: 0.15rem 0.6rem; border-radius: var(--radius-pill); background: rgba(251, 191, 36, 0.14); border: 1px solid rgba(251, 191, 36, 0.4); }
	.sk { height: 240px; }
	.empty { color: var(--text-muted); padding: 1rem 0; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-bottom: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
