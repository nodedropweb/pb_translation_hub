<script lang="ts">
	/** Zeitreihe als gestapelte Flächen oder Linien, mit Fadenkreuz, Werteanzeige und Legende. */
	type Series = { label: string; color: string; values: (number | null)[] };
	let {
		title,
		times,
		series,
		format,
		stamp,
		stacked = false,
		height = 220
	}: {
		title: string;
		times: number[];
		series: Series[];
		format: (v: number) => string;
		stamp: (t: number) => string;
		stacked?: boolean;
		height?: number;
	} = $props();

	const LEFT = 70;
	const RIGHT = 8;
	const TOP = 8;
	const BOTTOM = 22;
	let width = $state(640);
	let at = $state<number | null>(null);

	// Gestapelt: obere und untere Kante je Reihe.
	const layers = $derived.by(() => {
		const base = times.map(() => 0);
		return series.map((s) => {
			const low = stacked ? [...base] : times.map(() => 0);
			const high = s.values.map((v, i) => (v == null ? null : low[i] + v));
			if (stacked) high.forEach((v, i) => (base[i] = v ?? base[i]));
			return { ...s, low, high };
		});
	});
	/** Runde Obergrenze der Achse: 1, 2, 2.5 oder 5 mal Zehnerpotenz. */
	const top = $derived.by(() => {
		const max = Math.max(0, ...layers.flatMap((l) => l.high.map((v) => v ?? 0)));
		if (max <= 0) return 1;
		const unit = 10 ** Math.floor(Math.log10(max));
		return [1, 2, 2.5, 5, 10].map((f) => f * unit).find((v) => v >= max) ?? max;
	});
	const t0 = $derived(times[0] ?? 0);
	const span = $derived(Math.max(1, (times[times.length - 1] ?? 1) - t0));
	const x = (t: number) => LEFT + ((t - t0) / span) * (width - LEFT - RIGHT);
	const y = (v: number) => TOP + (1 - v / top) * (height - TOP - BOTTOM);
	/** Lücken in der Messung (Neustart, Ausfall) bleiben Lücken. */
	const step = $derived.by(() => {
		const d = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
		return d[Math.floor(d.length / 2)] || 1;
	});
	const segments = (values: (number | null)[]) => {
		const out: number[][] = [];
		let run: number[] = [];
		values.forEach((v, i) => {
			if (v == null || (run.length && times[i] - times[run[run.length - 1]] > step * 3)) {
				if (run.length) out.push(run);
				run = [];
			}
			if (v != null) run.push(i);
		});
		if (run.length) out.push(run);
		return out;
	};
	const line = (run: number[], values: (number | null)[]) => run.map((i, n) => `${n ? 'L' : 'M'}${x(times[i]).toFixed(1)} ${y(values[i] ?? 0).toFixed(1)}`).join('');
	const area = (run: number[], high: (number | null)[], low: number[]) =>
		`${line(run, high)}${[...run].reverse().map((i) => `L${x(times[i]).toFixed(1)} ${y(low[i]).toFixed(1)}`).join('')}Z`;

	function move(e: PointerEvent) {
		const box = (e.currentTarget as SVGElement).getBoundingClientRect();
		const t = t0 + ((e.clientX - box.left - LEFT) / (width - LEFT - RIGHT)) * span;
		let best = 0;
		times.forEach((v, i) => {
			if (Math.abs(v - t) < Math.abs(times[best] - t)) best = i;
		});
		at = times.length ? best : null;
	}
</script>

<figure class="chart">
	<figcaption>{title}</figcaption>
	{#if series.length > 1}
		<ul class="legend">
			{#each series as s (s.label)}
				<li><span class="key" style:background={s.color}></span>{s.label}</li>
			{/each}
		</ul>
	{/if}
	<div class="plot" bind:clientWidth={width}>
		<svg viewBox="0 0 {width} {height}" {width} {height} role="img" aria-label={title} onpointermove={move} onpointerleave={() => (at = null)}>
			{#each [0, 0.5, 1] as f (f)}
				<line class="grid" x1={LEFT} x2={width - RIGHT} y1={y(top * f)} y2={y(top * f)} />
				<text x={LEFT - 6} y={y(top * f) + 4} text-anchor="end">{format(top * f)}</text>
			{/each}
			{#if times.length}
				<text x={LEFT} y={height - 6}>{stamp(t0)}</text>
				<text x={width - RIGHT} y={height - 6} text-anchor="end">{stamp(times[times.length - 1])}</text>
			{/if}
			{#each layers as l (l.label)}
				{#each segments(l.high) as run (run[0])}
					<path d={area(run, l.high, l.low)} fill={l.color} fill-opacity={stacked ? 0.45 : 0.1} />
					<path d={line(run, l.high)} fill="none" stroke={l.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
					<!-- Ein einzelner Messwert ergibt keine Linie: als Punkt zeigen. -->
					{#if run.length === 1}
						<circle cx={x(times[run[0]])} cy={y(l.high[run[0]] ?? 0)} r="4" fill={l.color} />
					{/if}
				{/each}
			{/each}
			{#if at !== null && times[at] !== undefined}
				<line class="cross" x1={x(times[at])} x2={x(times[at])} y1={TOP} y2={height - BOTTOM} />
			{/if}
		</svg>
		{#if at !== null && times[at] !== undefined}
			<div class="tip" style:left="{Math.min(Math.max(x(times[at]) + 12, LEFT), width - 200)}px">
				<strong>{stamp(times[at])}</strong>
				{#each series as s (s.label)}
					<span><span class="key" style:background={s.color}></span>{s.label}: {s.values[at] == null ? '–' : format(s.values[at] as number)}</span>
				{/each}
				{#if stacked && series.length > 1}
					<span>Σ {format(series.reduce((sum, s) => sum + (s.values[at as number] ?? 0), 0))}</span>
				{/if}
			</div>
		{/if}
	</div>
</figure>

<style>
	.chart {
		margin: 0;
		min-width: 0;
	}
	figcaption {
		font: 600 1rem var(--font-heading);
		margin-bottom: 0.4rem;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
		list-style: none;
		margin: 0 0 0.4rem;
		padding: 0;
		font-size: 0.85rem;
		color: var(--text-secondary);
	}
	.key {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 3px;
		margin-right: 0.35rem;
		-webkit-print-color-adjust: exact;
		print-color-adjust: exact;
	}
	.plot {
		position: relative;
		width: 100%;
	}
	svg {
		display: block;
		max-width: 100%;
		touch-action: pan-y;
	}
	text {
		fill: var(--text-secondary);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	.grid {
		stroke: var(--glass-border);
	}
	.cross {
		stroke: var(--text-secondary);
		stroke-dasharray: 3 3;
	}
	.tip {
		position: absolute;
		top: 8px;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 180px;
		padding: 0.5rem 0.7rem;
		font-size: 0.8rem;
		pointer-events: none;
		background: var(--glass-solid-fallback);
		border: 1px solid var(--glass-border-hover);
		border-radius: var(--radius-sm);
	}
</style>
