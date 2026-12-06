<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Globe, Search } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';

	interface Site {
		host: string;
		first_seen: string;
		last_seen: string;
		total: number;
		r7: number;
		r30: number;
		languages: string[];
	}
	interface SitesResponse {
		retentionDays: number;
		total: number;
		active7: number;
		active30: number;
		anonymous: { r7: number; r30: number; total: number; last_seen: string } | null;
		sites: Site[];
		daily: { day: string; requests: number; sites: number }[];
	}

	type SortKey = 'last_seen' | 'r7' | 'r30' | 'total' | 'first_seen' | 'host';

	let data = $state<SitesResponse | null>(null);
	let error = $state('');
	let loading = $state(true);
	let q = $state('');
	let sort = $state<SortKey>('last_seen');
	let lang = $state('');

	const isAdmin = $derived(auth.user?.role === 'admin');
	const nf = new Intl.NumberFormat(i18n.bcp47);
	const df = new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'medium', timeStyle: 'short' });
	const dayf = new Intl.DateTimeFormat(i18n.bcp47, { day: '2-digit', month: '2-digit' });
	const fmt = (iso: string) => df.format(new Date(iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z')));

	async function load() {
		loading = true;
		error = '';
		try {
			data = await api.get<SitesResponse>('/admin/sites');
		} catch (e) {
			error = e instanceof ApiError && e.status === 403 ? t('Nur für Admins.') : t('Die Auswertung konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}
	onMount(load);

	const allLangs = $derived([...new Set((data?.sites ?? []).flatMap((s) => s.languages))].sort());

	const rows = $derived.by(() => {
		const list = (data?.sites ?? []).filter(
			(s) => (!q.trim() || s.host.includes(q.trim().toLowerCase())) && (!lang || s.languages.includes(lang))
		);
		const by: Record<SortKey, (a: Site, b: Site) => number> = {
			last_seen: (a, b) => b.last_seen.localeCompare(a.last_seen),
			first_seen: (a, b) => b.first_seen.localeCompare(a.first_seen),
			r7: (a, b) => b.r7 - a.r7,
			r30: (a, b) => b.r30 - a.r30,
			total: (a, b) => b.total - a.total,
			host: (a, b) => a.host.localeCompare(b.host)
		};
		return [...list].sort(by[sort]);
	});

	// Tagesverlauf der letzten 30 Tage (fehlende Tage = 0)
	const series = $derived.by(() => {
		const map = new Map((data?.daily ?? []).map((d) => [d.day, d]));
		const out: { day: string; requests: number; sites: number }[] = [];
		for (let i = 29; i >= 0; i--) {
			const d = new Date();
			d.setDate(d.getDate() - i);
			const key = d.toISOString().slice(0, 10);
			out.push(map.get(key) ?? { day: key, requests: 0, sites: 0 });
		}
		return out;
	});
	const maxSites = $derived(Math.max(1, ...series.map((s) => s.sites)));

	/** Anzeige ohne Schema: https://example.com → example.com */
	const label = (host: string) => host.replace(/^https?:\/\//, '');
	const isHttp = (host: string) => host.startsWith('http://');
</script>

<svelte:head><title>{t('Installationen · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Installationen')}</h1>
		<p>{t('Websites, die das Modul')} <code>pb_localizer</code> {t('nutzen und den Hub abfragen.')}</p>
	</div>

	<section class="glass-card block intro" aria-labelledby="intro-h">
		<h3 id="intro-h">{t('Was zeigt diese Seite?')}</h3>
		<p>
			<code>pb_localizer</code> {t('ist das Drupal-Modul, das im Project Browser die Übersetzungen aus diesem Hub anzeigt. Jede Website, auf der es läuft, fragt den Hub nach Übersetzungen. Dabei sagt das Modul (ab Version 3.0.12) mit, von welcher Website die Anfrage kommt. Der Hub zählt die Anfragen pro Website und zeigt hier,')} <strong>{t('wer das Modul nutzt, wie aktiv und in welchen Sprachen')}</strong>.
		</p>
		<p class="muted">
			{t('Gezählt wird nur, wer sich meldet. Websites mit einer älteren Modulversion oder mit abgeschalteter Option „Diese Website dem Hub gegenüber kenntlich machen“ erscheinen nur in der Summe „Anfragen ohne Kennung“. Die Liste füllt sich deshalb erst nach und nach, und sie zeigt nicht alle Installationen, sondern mindestens die, die sich zu erkennen geben.')}
		</p>
	</section>

	{#if !isAdmin && auth.user}
		<p class="msg err" role="alert">{t('Nur für Admins.')}</p>
	{:else if error}
		<p class="msg err" role="alert">{error}</p>
	{:else if loading && !data}
		<div class="skeleton sk"></div>
	{:else if data}
		<section class="tiles" aria-label={t('Kennzahlen')}>
			<div class="glass-card tile">
				<span class="n">{nf.format(data.total)}</span>
				<span class="l">{t('Websites insgesamt')}</span>
			</div>
			<div class="glass-card tile">
				<span class="n">{nf.format(data.active7)}</span>
				<span class="l">{t('aktiv in 7 Tagen')}</span>
			</div>
			<div class="glass-card tile">
				<span class="n">{nf.format(data.active30)}</span>
				<span class="l">{t('aktiv in 30 Tagen')}</span>
			</div>
			<div class="glass-card tile">
				<span class="n">{nf.format(data.anonymous?.r30 ?? 0)}</span>
				<span class="l">{t('Anfragen ohne Kennung (30 Tage)')}</span>
			</div>
		</section>

		<section class="glass-card block" aria-labelledby="chart-h">
			<h3 id="chart-h"><Globe class="icon" strokeWidth={1.5} /> {t('Aktive Websites pro Tag')}</h3>
			<div class="chart" role="img" aria-label={t('Aktive Websites pro Tag in den letzten 30 Tagen')}>
				{#each series as s (s.day)}
					<div class="col" title={t('{day}: {sites} Websites, {requests} Anfragen', { day: dayf.format(new Date(s.day)), sites: s.sites, requests: nf.format(s.requests) })}>
						<div class="bar" style:height={`${Math.max(s.sites ? 4 : 0, (s.sites / maxSites) * 100)}%`}></div>
					</div>
				{/each}
			</div>
			<div class="axis"><span>{dayf.format(new Date(series[0].day))}</span><span>{t('heute')}</span></div>
		</section>

		<section class="glass-card block" aria-labelledby="list-h">
			<h3 id="list-h">{t('Websites')}</h3>
			<div class="filters">
				<label class="search">
					<Search class="icon-sm" strokeWidth={1.5} />
					<span class="sr-only">{t('Website suchen')}</span>
					<input class="input" placeholder={t('Website suchen …')} bind:value={q} autocomplete="off" spellcheck="false" />
				</label>
				<label class="sel">
					<span class="sr-only">{t('Sprache')}</span>
					<select class="select" bind:value={lang}>
						<option value="">{t('Alle Sprachen')}</option>
						{#each allLangs as l (l)}<option value={l}>{l}</option>{/each}
					</select>
				</label>
				<label class="sel">
					<span class="sr-only">{t('Sortierung')}</span>
					<select class="select" bind:value={sort}>
						<option value="last_seen">{t('Zuletzt aktiv')}</option>
						<option value="r7">{t('Meiste Anfragen (7 Tage)')}</option>
						<option value="r30">{t('Meiste Anfragen (30 Tage)')}</option>
						<option value="total">{t('Meiste Anfragen (gesamt)')}</option>
						<option value="first_seen">{t('Neueste zuerst')}</option>
						<option value="host">{t('Name A–Z')}</option>
					</select>
				</label>
			</div>

			{#if data.sites.length === 0}
				<p class="muted">
					{t('Noch keine Website gemeldet. Sobald Installationen mit pb_localizer ab Version 3.0.12 (Einstellung „Diese Website dem Hub gegenüber kenntlich machen“ an) Übersetzungen abrufen, erscheinen sie hier.')}
				</p>
			{:else if rows.length === 0}
				<p class="muted">{t('Keine Treffer.')}</p>
			{:else}
				<div class="tbl" role="table" aria-label={t('Websites')}>
					<div class="tr th" role="row">
						<span role="columnheader">{t('Website')}</span>
						<span role="columnheader" class="num">{t('7 Tage')}</span>
						<span role="columnheader" class="num">{t('30 Tage')}</span>
						<span role="columnheader" class="num">{t('Gesamt')}</span>
						<span role="columnheader">{t('Sprachen')}</span>
						<span role="columnheader">{t('Zuletzt aktiv')}</span>
					</div>
					{#each rows as s (s.host)}
						<div class="tr" role="row">
							<span role="cell" class="host" data-l={t('Website')}>
								<strong>{label(s.host)}</strong>
								{#if isHttp(s.host)}<span class="tag" title={t('Unverschlüsselte Adresse (http)')}>{'http'}</span>{/if}
								<span class="since">{t('seit')} {fmt(s.first_seen).split(',')[0]}</span>
							</span>
							<span role="cell" class="num" data-l={t('7 Tage')}>{nf.format(s.r7)}</span>
							<span role="cell" class="num" data-l={t('30 Tage')}>{nf.format(s.r30)}</span>
							<span role="cell" class="num" data-l={t('Gesamt')}>{nf.format(s.total)}</span>
							<span role="cell" class="langs" data-l={t('Sprachen')}>
								{#each s.languages as l (l)}<span class="chip">{l}</span>{/each}
							</span>
							<span role="cell" class="when" data-l={t('Zuletzt aktiv')}>{fmt(s.last_seen)}</span>
						</div>
					{/each}
				</div>
				<p class="muted">{nf.format(rows.length)} {t('von')} {nf.format(data.sites.length)} {t('Websites.')}</p>
			{/if}
		</section>

		<section class="glass-card block" aria-labelledby="about-h">
			<h3 id="about-h">{t('So entstehen die Zahlen')}</h3>
			<ul class="notes">
				<li>
					{t('Das Modul sendet bei jeder Anfrage den Header')} <code>X-PB-Site-Url</code> {t('mit Schema und Host der Website (z. B.')}
					<code>https://example.com</code>{t('). Das lässt sich im Modul unter „Datenschutz“ abschalten – solche Websites zählen nur unter „Anfragen ohne Kennung“.')}
				</li>
				<li>{t('Die Angabe wird von der Website selbst gemeldet und lässt sich nicht überprüfen. Die Zahlen sind ein Anhaltspunkt, kein Beleg.')}</li>
				<li>{t('Es werden keine IP-Adressen und keine Besucherdaten gespeichert. Gezählt werden nur Anfragen nach Übersetzungen und Kategorienamen.')}</li>
				<li>
					{t('Die Zahlen sind')} <strong>{t('Anfragen')}</strong>{t(', keine Besucher: Eine Seite des Project Browsers mit 12 Modulen erzeugt 12 Anfragen. Aussagekräftig ist darum vor allem, ob und wie oft eine Website aktiv ist, und weniger die genaue Zahl.')}
				</li>
				<li>
					{t('„Aktiv in 7/30 Tagen“ heißt: In diesem Zeitraum kam mindestens eine Anfrage. Spiegel, Tests und Entwicklungs-Websites (häufig an Adressen wie')} <code>.ddev.site</code> {t('oder')} <code>localhost</code>{t(') tauchen ebenfalls auf.')}
				</li>
				<li>{t('Alles, was älter als')} {data.retentionDays} {t('Tage ist, wird automatisch gelöscht; eine Website, die sich')} {data.retentionDays} {t('Tage nicht meldet, verschwindet aus der Liste.')}</li>
			</ul>
		</section>
	{/if}
</div>

<style>
	.page {
		max-width: 980px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: grid;
		gap: 0.35rem;
	}
	.sk {
		height: 220px;
	}
	.msg.err {
		color: var(--status-missing);
	}
	.block {
		display: grid;
		gap: 0.9rem;
	}
	h3 {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.intro p {
		margin: 0;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: 0.75rem;
	}
	.tile {
		display: grid;
		gap: 0.25rem;
		padding: 1.1rem 1.25rem;
	}
	.tile .n {
		font: 800 2rem var(--font-heading);
		font-variant-numeric: tabular-nums;
		color: var(--text-primary);
	}
	.tile .l {
		color: var(--text-secondary);
		font-size: 0.9rem;
	}
	.chart {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 110px;
		border-bottom: 1px solid var(--glass-border);
	}
	.col {
		flex: 1;
		height: 100%;
		display: flex;
		align-items: flex-end;
	}
	.bar {
		width: 100%;
		background: var(--accent-primary);
		border-radius: 3px 3px 0 0;
		min-height: 0;
	}
	.axis {
		display: flex;
		justify-content: space-between;
		font-size: 0.8rem;
		color: var(--text-muted);
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.search {
		position: relative;
		flex: 1 1 220px;
		display: flex;
		align-items: center;
	}
	.search :global(svg) {
		position: absolute;
		left: 0.9rem;
		color: var(--text-muted);
		pointer-events: none;
	}
	.search .input {
		width: 100%;
		padding-left: 2.4rem;
	}
	.sel select {
		min-height: 42px;
		padding: 0.5rem 2rem 0.5rem 1rem;
		font: 500 0.9rem var(--font-body);
		color: var(--text-primary);
		background-color: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		cursor: pointer;
	}
	.sel select option {
		color: #1c1510;
	}
	.sel select:focus-visible {
		outline: 2px solid var(--accent-primary);
		outline-offset: 2px;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.tbl {
		display: grid;
	}
	.tr {
		display: grid;
		grid-template-columns: minmax(0, 2.2fr) 0.7fr 0.7fr 0.8fr minmax(0, 1.1fr) 1.3fr;
		gap: 0.75rem;
		align-items: center;
		padding: 0.7rem 0.25rem;
		border-top: 1px solid var(--glass-border);
	}
	.tr.th {
		border-top: 0;
		font: 600 0.72rem var(--font-body);
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.host {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.2rem 0.6rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.since {
		font-size: 0.8rem;
		color: var(--text-muted);
	}
	.when {
		font-size: 0.9rem;
		color: var(--text-secondary);
	}
	.langs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.chip,
	.tag {
		padding: 0.05rem 0.5rem;
		font: 600 0.75rem var(--font-body);
		border-radius: var(--radius-pill);
		background: var(--glass-bg-hover);
		border: 1px solid var(--glass-border);
		color: var(--text-secondary);
	}
	.tag {
		color: var(--status-missing);
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
	.notes {
		margin: 0;
		padding-left: 1.2rem;
		display: grid;
		gap: 0.5rem;
		color: var(--text-secondary);
		font-size: 0.92rem;
	}
	code {
		font-family: var(--font-mono);
		font-size: 0.85em;
	}

	/* Schmale Bildschirme: jede Website als Karte, Spaltennamen vor den Werten */
	@media (max-width: 720px) {
		.tr.th {
			display: none;
		}
		.tr {
			grid-template-columns: 1fr 1fr;
			gap: 0.4rem 0.75rem;
			padding: 0.9rem 0.25rem;
		}
		.tr > .host {
			grid-column: 1 / -1;
		}
		.tr > [data-l]:not(.host)::before {
			content: attr(data-l) ': ';
			font-size: 0.78rem;
			color: var(--text-muted);
		}
		.num {
			text-align: left;
		}
		.langs,
		.when {
			grid-column: 1 / -1;
		}
	}
</style>
