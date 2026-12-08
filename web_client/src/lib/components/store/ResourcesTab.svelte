<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onDestroy } from 'svelte';
	import { Download, Printer } from '@lucide/svelte';
	import { api } from '#lib/api/client.js';
	import TimeChart from './TimeChart.svelte';

	type Part = { mem: number; cpu: number };
	type Point = { t: number; parts: Record<string, Part>; rx_kbs: number | null; tx_kbs: number | null };
	type Stats = { samples: number; mem_avg_mb: number; mem_p95_mb: number; mem_max_mb: number; cpu_avg_pct: number; cpu_p95_pct: number; cpu_max_pct: number };
	type Overview = {
		range: string;
		since: number | null;
		cgroup: boolean;
		points: Point[];
		summary: Record<string, Stats>;
		sizes: { t: number; db_mb: number; files_mb: number; uploads_mb: number }[];
	};

	// Feste Farbe je Bestandteil (auf dunklem Grund geprüft, auch bei Farbsehschwäche unterscheidbar).
	const PARTS = [
		{ key: 'app', label: t('Hub-App'), color: '#338ced' },
		{ key: 'db', label: t('Datenbank'), color: '#e76624' },
		{ key: 'languagetool', label: 'LanguageTool', color: '#00a888' },
		{ key: 'client', label: t('Webserver'), color: '#d28e05' }
	];
	const RANGES = [
		{ id: 'live', label: t('Live') },
		{ id: '24h', label: t('24 Stunden') },
		{ id: '7d', label: t('7 Tage') },
		{ id: '30d', label: t('30 Tage') },
		{ id: '90d', label: t('90 Tage') }
	];

	const nf = new Intl.NumberFormat(i18n.bcp47, { maximumFractionDigits: 1 });
	const mb = (v: number) => (v >= 1024 ? `${nf.format(v / 1024)} GB` : `${nf.format(v)} MB`);
	const pct = (v: number) => `${nf.format(v)} %`;
	const kbs = (v: number) => `${nf.format(v)} KB/s`;
	const day = (s: number) => new Date(s * 1000).toLocaleDateString(i18n.bcp47, { dateStyle: 'medium' });

	let range = $state('24h');
	let data = $state<Overview | null>(null);
	let failed = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let generation = 0;

	async function load(which: string) {
		const mine = ++generation;
		clearTimeout(timer);
		try {
			const d = await api.get<Overview>(`/admin/store/resources?range=${which}`);
			if (mine !== generation) return;
			data = d;
			failed = false;
		} catch {
			if (mine === generation) failed = true;
		}
		if (mine === generation) timer = setTimeout(() => load(which), which === 'live' ? 5000 : 60000);
	}
	$effect(() => {
		load(range);
	});
	onDestroy(() => {
		generation++;
		clearTimeout(timer);
	});

	const times = $derived(data?.points.map((p) => p.t) ?? []);
	const stamp = (s: number) =>
		new Date(s * 1000).toLocaleString(
			i18n.bcp47,
			data?.range === 'live' ? { timeStyle: 'medium' } : data?.range === '24h' ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' }
		);
	const present = $derived(PARTS.filter((c) => data?.points.some((p) => p.parts[c.key])));
	const series = (field: keyof Part) => present.map((c) => ({ label: c.label, color: c.color, values: data?.points.map((p) => p.parts[c.key]?.[field] ?? null) ?? [] }));
	const network = $derived([
		{ label: t('empfangen'), color: '#338ced', values: data?.points.map((p) => p.rx_kbs) ?? [] },
		{ label: t('gesendet'), color: '#e76624', values: data?.points.map((p) => p.tx_kbs) ?? [] }
	]);
	const disk = $derived([
		{ label: t('Datenbank'), color: '#e76624', values: data?.sizes.map((s) => s.db_mb) ?? [] },
		{ label: t('Dateien'), color: '#338ced', values: data?.sizes.map((s) => s.files_mb) ?? [] },
		{ label: t('Profilbilder'), color: '#00a888', values: data?.sizes.map((s) => s.uploads_mb) ?? [] }
	]);
	const total = $derived(data?.summary.total);
	const rows = $derived(PARTS.filter((c) => data?.summary[c.key]));
	const latestSize = $derived(data?.sizes.at(-1));

	function csv() {
		if (!data) return;
		const head = ['time', ...PARTS.flatMap((c) => [`${c.key}_mem_mb`, `${c.key}_cpu_pct`]), 'rx_kb_s', 'tx_kb_s'];
		const lines = data.points.map((p) =>
			[new Date(p.t * 1000).toISOString(), ...PARTS.flatMap((c) => [p.parts[c.key]?.mem ?? '', p.parts[c.key]?.cpu ?? '']), p.rx_kbs ?? '', p.tx_kbs ?? ''].join(';')
		);
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([[head.join(';'), ...lines].join('\n')], { type: 'text/csv' }));
		a.download = `pb-hub-ressourcen-${data.range}.csv`;
		a.click();
		URL.revokeObjectURL(a.href);
	}
</script>

<section class="res" aria-labelledby="res-h">
	<div class="bar">
		<h2 id="res-h">{t('Ressourcen des PB Translation Hub')}</h2>
		<div class="ranges" role="group" aria-label={t('Zeitraum')}>
			{#each RANGES as r (r.id)}
				<button class="chip" class:active={range === r.id} aria-pressed={range === r.id} onclick={() => (range = r.id)}>{r.label}</button>
			{/each}
		</div>
		<div class="acts">
			<button class="btn btn-glass" onclick={csv} disabled={!data?.points.length}><Download class="icon-sm" strokeWidth={1.5} /> CSV</button>
			<button class="btn btn-glass" onclick={() => window.print()}><Printer class="icon-sm" strokeWidth={1.5} /> {t('Bericht drucken')}</button>
		</div>
	</div>

	{#if !data}
		<p class="muted">{failed ? t('Die Messwerte konnten nicht gelesen werden.') : t('Lade …')}</p>
	{:else}
		<p class="muted">
			{data.since ? t('Gemessen seit {datum}.', { datum: day(data.since) }) : t('Die ersten gespeicherten Werte kommen nach 5 Minuten; „Live“ zeigt sofort etwas an.')}
			{t('Gespeichert werden alle 5 Minuten Durchschnitt und Spitze, 400 Tage lang. CPU: ein Kern = 100 %.')}
		</p>

		{#if total}
			<dl class="tiles">
				<div class="glass-card tile"><dt>{t('Arbeitsspeicher, typisch')}</dt><dd>{mb(total.mem_avg_mb)}</dd></div>
				<div class="glass-card tile"><dt>{t('Reicht in 95 % der Zeit')}</dt><dd>{mb(total.mem_p95_mb)}</dd></div>
				<div class="glass-card tile"><dt>{t('Höchste Spitze')}</dt><dd>{mb(total.mem_max_mb)}</dd></div>
				<div class="glass-card tile"><dt>{t('CPU im Durchschnitt')}</dt><dd>{pct(total.cpu_avg_pct)}</dd></div>
				{#if latestSize}
					<div class="glass-card tile"><dt>{t('Speicherplatz')}</dt><dd>{mb(latestSize.db_mb + latestSize.files_mb + latestSize.uploads_mb)}</dd></div>
				{/if}
			</dl>
		{/if}

		{#if data.points.length}
			<div class="glass-card box"><TimeChart title={t('Arbeitsspeicher')} {times} series={series('mem')} format={mb} {stamp} stacked height={260} /></div>
			<div class="glass-card box"><TimeChart title={t('CPU')} {times} series={series('cpu')} format={pct} {stamp} /></div>
			<div class="glass-card box"><TimeChart title={t('Netzverkehr der Hub-App')} {times} series={network} format={kbs} {stamp} /></div>
		{:else}
			<p class="muted">{t('Für diesen Zeitraum gibt es noch keine Werte.')}</p>
		{/if}
		{#if data.sizes.length > 1}
			<div class="glass-card box"><TimeChart title={t('Speicherplatz')} times={data.sizes.map((s) => s.t)} series={disk} format={mb} stamp={day} /></div>
		{/if}

		{#if total}
			<div class="glass-card box wrap">
				<table>
					<caption>{t('Zahlen zum gewählten Zeitraum')}</caption>
					<thead>
						<tr>
							<th scope="col">{t('Bestandteil')}</th>
							<th scope="col">{t('RAM typisch')}</th>
							<th scope="col">{t('RAM 95 %')}</th>
							<th scope="col">{t('RAM Spitze')}</th>
							<th scope="col">{t('CPU typisch')}</th>
							<th scope="col">{t('CPU 95 %')}</th>
							<th scope="col">{t('CPU Spitze')}</th>
						</tr>
					</thead>
					<tbody>
						{#each [...rows, { key: 'total', label: t('Zusammen') }] as c (c.key)}
							{@const s = data.summary[c.key]}
							<tr class:sum={c.key === 'total'}>
								<th scope="row">{c.label}</th>
								<td>{mb(s.mem_avg_mb)}</td>
								<td>{mb(s.mem_p95_mb)}</td>
								<td>{mb(s.mem_max_mb)}</td>
								<td>{pct(s.cpu_avg_pct)}</td>
								<td>{pct(s.cpu_p95_pct)}</td>
								<td>{pct(s.cpu_max_pct)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
				{#if rows.length === 1}
					<p class="muted">{t('Gemessen wird nur die Hub-App. Datenbank und weitere Dienste sind in diesen Zahlen nicht enthalten.')}</p>
				{/if}
			</div>
		{/if}
	{/if}
</section>

<style>
	.res {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-width: 0;
	}
	.bar,
	.ranges,
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.bar {
		justify-content: space-between;
	}
	h2 {
		font-size: 1.25rem;
		margin: 0;
	}
	.chip {
		min-height: 36px;
		padding: 0 0.9rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		color: var(--text-primary);
		font: 600 0.85rem var(--font-body);
		cursor: pointer;
	}
	.chip.active {
		border-color: var(--accent-primary);
		background: var(--glass-bg-hover);
	}
	.muted {
		color: var(--text-secondary);
		font-size: 0.9rem;
		margin: 0;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
		gap: 0.75rem;
		margin: 0;
	}
	.tile {
		padding: 1rem;
	}
	dt {
		color: var(--text-secondary);
		font-size: 0.85rem;
	}
	dd {
		margin: 0.2rem 0 0;
		font: 600 1.6rem var(--font-heading);
	}
	.box {
		padding: 1rem;
	}
	.wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
		font-variant-numeric: tabular-nums;
	}
	caption {
		text-align: left;
		font: 600 1rem var(--font-heading);
		margin-bottom: 0.5rem;
	}
	th,
	td {
		text-align: right;
		padding: 0.4rem 0.6rem;
		border-bottom: 1px solid var(--glass-border);
		white-space: nowrap;
	}
	th:first-child {
		text-align: left;
	}
	.sum {
		font-weight: 700;
	}

	/* Ausdruck oder PDF für andere: heller Grund, ohne Menü und Knöpfe. */
	@media print {
		:global(:root),
		:global(:root[data-palette]) {
			--text-primary: #111;
			--text-secondary: #444;
			--glass-bg: #fff;
			--glass-border: #ccc;
			--glass-shadow: none;
			--glass-specular: 0 0 0 0 transparent;
		}
		:global(body) {
			background: #fff !important;
		}
		:global(.topbar),
		:global(footer),
		:global(.tabs),
		:global(.head),
		:global(.scene),
		:global(.progress-row),
		.ranges,
		.acts {
			display: none !important;
		}
		.box,
		.tile {
			break-inside: avoid;
		}
	}
</style>
