<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount, onDestroy } from 'svelte';
	import { api } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { ScrapeOverview, ScrapeRunRow } from '#lib/api/types.js';
	import ScrapeCard from './ScrapeCard.svelte';
	import ReportCard from './ReportCard.svelte';
	import RunOrder from './RunOrder.svelte';

	/** Läufe des Hubs: Reihenfolge, Zustand, Einstellungen (an/aus, Zeitfenster, Pause) und Verlauf. */
	const isAdmin = $derived(auth.user?.role === 'admin');
	const nf = new Intl.NumberFormat(i18n.bcp47);
	const when = (iso: string) => new Date(iso).toLocaleString(i18n.bcp47, { dateStyle: 'short', timeStyle: 'short' });

	let ov = $state<ScrapeOverview | null>(null);
	let failed = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	async function load() {
		try {
			ov = await api.get<ScrapeOverview>('/admin/store/scrape');
			failed = false;
		} catch {
			failed = true;
		}
	}

	const KIND_NAME = { maintainers: t('Projektverantwortliche'), organizations: t('Organisationen'), themes: t('Themes'), releases: t('Release-Daten') };
	const STOPPED: Record<string, string> = {
		stopped: t('abgebrochen'),
		'time limit': t('Zeitlimit erreicht'),
		disabled: t('ausgeschaltet'),
		'outside window': t('Zeitfenster zu Ende'),
		errors: t('mehrere Fehler'),
		yield: t('Platz gemacht'),
		blocked: t('gebremst'),
		'page limit': t('Seitenlimit erreicht'),
		'too many gone': t('zu viele Themes fehlten, nichts entfernt')
	};

	function duration(r: ScrapeRunRow): string {
		const s = Math.max(0, Math.round((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 1000));
		if (s < 90) return t('{s} Sek.', { s });
		const m = Math.round(s / 60);
		return m < 90 ? t('{m} Min.', { m }) : t('{h} Std. {m} Min.', { h: Math.floor(m / 60), m: m % 60 });
	}
	function summary(r: ScrapeRunRow): string {
		const x = r.result;
		if (r.kind === 'themes') {
			const synced = x.pages || !x.usage_pages ? t('{n} Themes abgeglichen ({pages} Seiten, entfernt {removed})', { n: nf.format(x.themes ?? 0), pages: x.pages ?? 0, removed: x.removed ?? 0 }) : '';
			const usage = x.usage_pages ? t('Installationszahlen: {pages} Listenseiten', { pages: nf.format(x.usage_pages) }) : '';
			return [synced, usage].filter(Boolean).join(' · ');
		}
		if (r.kind === 'releases') return t('{n} Pakete gelesen (fehlgeschlagen {failed})', { n: nf.format(x.checked ?? 0), failed: x.failed ?? 0 });
		if (r.kind === 'maintainers') return t('{n} Projekte (ok {ok}, leer {empty}, fehlgeschlagen {failed}, gebremst {blocked})', { n: nf.format(x.projects ?? 0), ok: x.ok ?? 0, empty: x.empty ?? 0, failed: x.failed ?? 0, blocked: x.blocked ?? 0 });
		return t('{n} Abrufe (Einträge {items}, Organisationen {orgs}, Listenseiten {pages}, gebremst {blocked})', { n: nf.format(x.steps ?? 0), items: x.items ?? 0, orgs: x.orgs ?? 0, pages: x.pages ?? 0, blocked: x.blocked ?? 0 });
	}

	onMount(() => {
		load();
		timer = setInterval(load, 5000);
	});
	onDestroy(() => timer && clearInterval(timer));
</script>

<section aria-labelledby="sc-h">
	<h2 id="sc-h">{t('Läufe')}</h2>
	<p class="intro">
		{t('Die automatischen Läufe holen Daten von drupal.org und packages.drupal.org. Hier siehst du, was gerade passiert, und legst fest, welche Läufe laufen, in welcher Reihenfolge und wann. Änderungen gelten sofort, ein Neustart ist nicht nötig.')}
	</p>

	{#if !ov}
		<p class="muted">{failed ? t('Der Zustand der Läufe konnte nicht gelesen werden.') : t('Lade …')}</p>
	{:else}
		<div class="cards">
			<ReportCard />
			<RunOrder control={ov.control} {isAdmin} onChanged={load} />
			<!-- Karten in der Reihenfolge der Läufe -->
			{#each ov.control.order as id (id)}
				{#if id === 'organizations'}
					<ScrapeCard
						kind="organizations"
						data={ov.organizations}
						queue={ov.control.runs.find((r) => r.id === id)}
						minDelay={ov.min_delay_seconds}
						{isAdmin}
						pending={[
							t('{n} Projekte gelesen', { n: nf.format(ov.organizations.projects_read) }),
							t('{n} Einträge offen', { n: nf.format(ov.organizations.items) }),
							t('{n} Organisationen erfasst ({missing} noch zu lesen)', { n: nf.format(ov.organizations.organizations), missing: nf.format(ov.organizations.organizations_missing) })
						]}
						extra={ov.organizations.sweeps}
						onChanged={load}
					/>
				{:else if id === 'maintainers'}
					<ScrapeCard
						kind="maintainers"
						data={ov.maintainers}
						queue={ov.control.runs.find((r) => r.id === id)}
						minDelay={ov.min_delay_seconds}
						{isAdmin}
						pending={[t('{n} Projekte noch offen', { n: nf.format(ov.maintainers.pending) })]}
						onChanged={load}
					/>
				{:else if id === 'themes'}
					<ScrapeCard
						kind="themes"
						data={ov.themes}
						queue={ov.control.runs.find((r) => r.id === id)}
						minDelay={ov.min_delay_seconds}
						{isAdmin}
						pending={[
							t('{n} Themes, davon {releases} mit Releases und {installs} mit Installationen', { n: nf.format(ov.themes.themes), releases: nf.format(ov.themes.releases_read), installs: nf.format(ov.themes.with_installs) }),
							ov.themes.synced_at ? t('Zuletzt abgeglichen: {when}', { when: when(ov.themes.synced_at) }) : t('Noch nie abgeglichen.')
						]}
						onChanged={load}
					/>
				{:else}
					<ScrapeCard
						kind="releases"
						data={ov.releases}
						queue={ov.control.runs.find((r) => r.id === id)}
						minDelay={ov.min_delay_seconds}
						{isAdmin}
						pending={[t('{done} von {total} Paketen aktuell', { done: nf.format(ov.releases.done), total: nf.format(ov.releases.total) })]}
						onChanged={load}
					/>
				{/if}
			{/each}
		</div>

		<div class="glass-card box">
			<h3>{t('Verlauf')}</h3>
			{#if ov.runs.length}
				<div class="wrap">
					<table>
						<thead>
							<tr><th>{t('Lauf')}</th><th>{t('Start')}</th><th>{t('Dauer')}</th><th>{t('Art')}</th><th>{t('Ergebnis')}</th></tr>
						</thead>
						<tbody>
							{#each ov.runs as r (r.id)}
								<tr>
									<td>{KIND_NAME[r.kind]}</td>
									<td>{when(r.started_at)}</td>
									<td>{duration(r)}</td>
									<td>{r.trigger === 'manual' ? t('von Hand') : t('automatisch')}</td>
									<td>{summary(r)}{r.stopped ? ` · ${STOPPED[r.stopped] ?? r.stopped}` : ''}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p class="muted">{t('Noch kein Lauf beendet.')}</p>
			{/if}
		</div>
	{/if}
</section>

<style>
	.intro { color: var(--text-secondary); max-width: 46rem; margin: 0.25rem 0 1rem; }
	.cards { display: grid; gap: 1rem; margin-bottom: 1rem; }
	.box { padding: 1.25rem; display: grid; gap: 0.6rem; }
	h3 { margin: 0; font-size: 1.05rem; }
	.muted { color: var(--text-muted); margin: 0; }
	.wrap { overflow-x: auto; }
	table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
	th, td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--glass-border, rgba(255, 255, 255, 0.1)); vertical-align: top; }
	th { color: var(--text-secondary); font-weight: 600; }
</style>
