<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { api } from '#lib/api/client.js';
	import type { FilterCounts, Language, VersionCounts, WeeklyData } from '#lib/api/types.js';

	let langcode = $state(localStorage.getItem('pb-lang') ?? 'de');
	let languages = $state<Language[]>([]);
	let counts = $state<(FilterCounts & { version_counts?: VersionCounts }) | null>(null);
	let weekly = $state<WeeklyData | null>(null);
	let weeklyType = $state<'new_description' | 'stale'>('new_description');
	let error = $state('');
	let openWeek = $state<string | null>(null);

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const df = new Intl.DateTimeFormat(i18n.bcp47, { day: '2-digit', month: '2-digit' });
	const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

	const done = $derived(counts ? counts.released + counts.review + counts.stale : 0);
	const maxWeek = $derived(Math.max(1, ...(weekly?.data.map((w) => w.count) ?? [1])));
	// Chronologisch (älteste links)
	const weeksAsc = $derived([...(weekly?.data ?? [])].reverse());

	async function loadCounts() {
		try {
			counts = await api.get('/projects/filter-counts', { query: { langcode } });
		} catch {
			error = t('Die Statistik konnte nicht geladen werden.');
		}
	}
	async function loadWeekly() {
		weekly = null;
		openWeek = null;
		try {
			weekly = await api.get<WeeklyData>('/dashboard/weekly', { query: { type: weeklyType, weeks: 12, langcode } });
		} catch {
			weekly = { type: weeklyType, weeks: 12, data: [] };
		}
	}
	function onLang() {
		localStorage.setItem('pb-lang', langcode);
		loadCounts();
		loadWeekly();
	}

	onMount(() => {
		api.get<Language[]>('/languages').then((l) => (languages = l)).catch(() => {});
		loadCounts();
		loadWeekly();
	});
</script>

<svelte:head><title>{t('Analytics · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<div>
			<h1>{t('Analytics')}</h1>
			<p>{t('Übersetzungsstand und Entwicklung der letzten 12 Wochen.')}</p>
		</div>
		<select class="select" bind:value={langcode} onchange={onLang} aria-label={t('Sprache')}>
			{#each languages as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
			{#if !languages.some((l) => l.code === langcode)}<option value={langcode}>{langcode}</option>{/if}
		</select>
	</div>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}

	{#if !counts}
		<div class="skeleton sk"></div>
	{:else}
		<section class="tiles" aria-label={t('Kennzahlen')}>
			<div class="glass-card tile"><span class="n">{nf.format(counts.all)}</span><span class="l">{t('Module gesamt')}</span></div>
			<div class="glass-card tile"><span class="n ok">{nf.format(counts.released)}</span><span class="l">{t('Freigegeben')}</span></div>
			<div class="glass-card tile"><span class="n warn">{nf.format(counts.review)}</span><span class="l">{t('Im Review')}</span></div>
			<div class="glass-card tile"><span class="n stale">{nf.format(counts.stale)}</span><span class="l">{t('Veraltet')}</span></div>
			<div class="glass-card tile"><span class="n miss">{nf.format(counts.missing)}</span><span class="l">{t('Fehlen noch')}</span></div>
		</section>

		<section class="glass-card block">
			<h3>{t('Fortschritt (')}{langcode})</h3>
			<div class="stack" role="img" aria-label={`${pct(counts.released, counts.all)} Prozent freigegeben`}>
				<span class="seg s-ok" style:width={`${(counts.released / counts.all) * 100}%`}></span>
				<span class="seg s-warn" style:width={`${(counts.review / counts.all) * 100}%`}></span>
				<span class="seg s-stale" style:width={`${(counts.stale / counts.all) * 100}%`}></span>
			</div>
			<p class="muted">
				{pct(counts.released, counts.all)} {t('% freigegeben ·')} {pct(done, counts.all)} {t('% mindestens übersetzt')}			</p>
		</section>

		{#if counts.version_counts}
			<section class="glass-card block">
				<h3>{t('Nach Drupal-Version')}</h3>
				<table>
					<thead><tr><th scope="col">{t('Version')}</th><th scope="col">{t('Module')}</th><th scope="col">{t('Freigegeben')}</th><th scope="col">{t('Im Review')}</th><th scope="col">{t('Fehlt')}</th><th scope="col" class="bar-col">{t('Anteil freigegeben')}</th></tr></thead>
					<tbody>
						{#each Object.entries(counts.version_counts).sort((a, b) => Number(b[0]) - Number(a[0])) as [v, c] (v)}
							<tr>
								<th scope="row">{t('Drupal')} {v}</th>
								<td>{nf.format(c.all)}</td>
								<td>{nf.format(c.released)}</td>
								<td>{nf.format(c.review)}</td>
								<td>{nf.format(c.missing)}</td>
								<td class="bar-col">
									<span class="mini"><span class="mini-fill" style:width={`${pct(c.released, c.all)}%`}></span></span>
									<span class="pc">{pct(c.released, c.all)} %</span>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>
		{/if}
	{/if}

	<section class="glass-card block">
		<div class="row">
			<h3>{t('Pro Woche')}</h3>
			<div class="seg-ctl" role="tablist" aria-label={t('Art')}>
				<button role="tab" aria-selected={weeklyType === 'new_description'} class:on={weeklyType === 'new_description'} onclick={() => { weeklyType = 'new_description'; loadWeekly(); }}>{t('Neu / geändert')}</button>
				<button role="tab" aria-selected={weeklyType === 'stale'} class:on={weeklyType === 'stale'} onclick={() => { weeklyType = 'stale'; loadWeekly(); }}>{t('Veraltet')}</button>
			</div>
		</div>
		{#if !weekly}
			<div class="skeleton sk-s"></div>
		{:else if weekly.data.length === 0}
			<p class="muted">{t('Noch keine Daten – der Verlauf füllt sich mit jedem Sync.')}</p>
		{:else}
			<div class="chart">
				{#each weeksAsc as w (w.week_start)}
					<button
						class="col"
						class:sel={openWeek === w.week_start}
						onclick={() => (openWeek = openWeek === w.week_start ? null : w.week_start)}
						aria-label={t('Woche ab {week_start}: {count} Module', { week_start: df.format(new Date(w.week_start)), count: w.count })}
					>
						<span class="v">{w.count}</span>
						<span class="b"><span class="bf" style:height={`${(w.count / maxWeek) * 100}%`}></span></span>
						<span class="d">{df.format(new Date(w.week_start))}</span>
					</button>
				{/each}
			</div>
			{#if openWeek}
				{@const w = weekly.data.find((x) => x.week_start === openWeek)}
				{#if w}
					<div class="mods">
						<p class="muted">{w.count} {t('Module in der Woche ab')} {df.format(new Date(w.week_start))}{w.truncated ? t(' (Liste gekürzt)') : ''}:</p>
						<p class="list">
							{#each w.modules as m (m)}<a href={`/review/${m}?lang=${langcode}`}>{m}</a>{' '}{/each}
						</p>
					</div>
				{/if}
			{/if}
		{/if}
	</section>
</div>

<style>
	.page {
		max-width: 960px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 1rem;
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
	.sk {
		height: 200px;
	}
	.sk-s {
		height: 160px;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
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
	.n.ok {
		color: var(--status-released);
	}
	.n.warn {
		color: var(--status-review);
	}
	.n.stale {
		color: var(--status-stale);
	}
	.n.miss {
		color: var(--status-missing);
	}
	.l {
		font-size: 0.85rem;
		color: var(--text-secondary);
	}
	.block {
		display: grid;
		gap: 0.9rem;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.88rem;
	}
	.stack {
		display: flex;
		height: 14px;
		border-radius: var(--radius-pill);
		overflow: hidden;
		background: rgba(255, 255, 255, 0.08);
	}
	.seg {
		height: 100%;
	}
	.s-ok {
		background: var(--status-released);
	}
	.s-warn {
		background: var(--status-review);
	}
	.s-stale {
		background: var(--status-stale);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.92rem;
	}
	th,
	td {
		text-align: right;
		padding: 0.55rem 0.5rem;
		border-top: 1px solid var(--glass-border);
		font-variant-numeric: tabular-nums;
		color: var(--text-secondary);
	}
	thead th {
		border-top: 0;
		font: 500 0.78rem var(--font-body);
		color: var(--text-muted);
	}
	tbody th {
		text-align: left;
		color: var(--text-primary);
		font-weight: 600;
	}
	thead th:first-child {
		text-align: left;
	}
	.bar-col {
		min-width: 9rem;
		text-align: left;
	}
	.mini {
		display: inline-block;
		width: 5.5rem;
		height: 8px;
		background: rgba(255, 255, 255, 0.1);
		border-radius: var(--radius-pill);
		overflow: hidden;
		vertical-align: middle;
		margin-right: 0.5rem;
	}
	.mini-fill {
		display: block;
		height: 100%;
		background: var(--status-released);
	}
	.pc {
		font-size: 0.8rem;
	}
	@media (max-width: 640px) {
		table {
			display: block;
			overflow-x: auto;
		}
	}
	.seg-ctl {
		display: inline-flex;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		padding: 2px;
	}
	.seg-ctl button {
		min-height: 32px;
		padding: 0 0.9rem;
		border: 0;
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-secondary);
		font: 500 0.82rem var(--font-body);
		cursor: pointer;
	}
	.seg-ctl button.on {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.chart {
		display: flex;
		align-items: flex-end;
		gap: 0.4rem;
		height: 190px;
	}
	.col {
		flex: 1 1 0;
		min-width: 0;
		height: 100%;
		display: grid;
		grid-template-rows: auto 1fr auto;
		gap: 0.25rem;
		justify-items: center;
		background: transparent;
		border: 0;
		padding: 0;
		cursor: pointer;
		color: var(--text-muted);
		font: 500 0.72rem var(--font-body);
	}
	.b {
		width: 100%;
		display: flex;
		align-items: flex-end;
	}
	.bf {
		display: block;
		width: 100%;
		min-height: 2px;
		background: var(--accent-primary);
		border-radius: 6px 6px 2px 2px;
		opacity: 0.75;
		transition: opacity 0.2s;
	}
	.col:hover .bf,
	.col.sel .bf {
		opacity: 1;
	}
	.col.sel .d {
		color: var(--text-primary);
	}
	.v {
		color: var(--text-secondary);
	}
	.mods .list {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem 0.75rem;
		font: 400 0.82rem var(--font-mono);
		max-height: 10rem;
		overflow: auto;
	}
	.msg {
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
	}
	.err {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
		border: 1px solid rgba(248, 113, 113, 0.3);
	}
</style>
