<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { aiQueue } from '#lib/state/aiQueue.svelte.js';

	type Row = { total: number; translated: number; missing: number; percent: number };
	type Dash = {
		langcode: string;
		core: number;
		generatedAt: string;
		totals: Row & { summaryFromBody: number };
		tiers: (Row & { id: string })[];
		categories: (Row & { uuid: string })[];
		topGaps: { machine_name: string; installs: number }[];
	};

	/** Das Dashboard liegt über dem Audit-Lauf: die Abdeckung kommt live aus der Datenbank, die Hinweise aus dem letzten Lauf. */
	let {
		langcode,
		counts,
		checkLabels,
		onPickCheck
	}: {
		langcode: string;
		counts: Record<string, number>;
		checkLabels: Record<string, string>;
		onPickCheck: (id: string) => void;
	} = $props();

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const TIER_LABEL: Record<string, string> = {
		top50: t('Die 50 beliebtesten'),
		top250: t('Platz 51 bis 250'),
		top1000: t('Platz 251 bis 1.000'),
		top5000: t('Platz 1.001 bis 5.000'),
		rest: t('Alle übrigen')
	};

	let dash = $state<Dash | null>(null);
	let names = $state<Record<string, string>>({});
	let error = $state('');
	let showAllCats = $state(false);

	async function load(fresh = false) {
		error = '';
		try {
			dash = await api.get<Dash>('/audit/dashboard', { query: { langcode, core: 11, fresh: fresh ? '1' : '' } });
			names = await api.get<Record<string, string>>('/categories/names', { query: { langcode } }).catch(() => ({}));
		} catch {
			error = t('Das Dashboard konnte nicht geladen werden.');
		}
	}
	onMount(() => load());

	/** Obergrenze je Auftrag der Server-Warteschlange (MAX_ITEMS in routes/aiQueue.js). */
	const QUEUE_LIMIT = 2000;
	let confirming = $state(false);
	let queuing = $state(false);
	let queueMsg = $state('');
	let queueErr = $state('');

	/** Die fehlenden Module in die KI-Warteschlange geben: beliebteste zuerst, mit dem Schlüssel des Angemeldeten. */
	async function queueMissing() {
		if (!dash) return;
		queuing = true;
		queueErr = '';
		queueMsg = '';
		try {
			const r = await api.post<{ id: number; total: number; skipped: number }>('/ai/queue', {
				langcode,
				filter: 'missing',
				search: '',
				core_version: String(dash.core),
				limit: QUEUE_LIMIT,
				note: t('Audit-Dashboard: fehlende Module')
			});
			queueMsg = t('{n} Module sind in der Warteschlange. Der Fortschritt steht oben in der Navigation; Sie können die Seite schließen.', { n: nf.format(r.total) });
			confirming = false;
			void aiQueue.refresh();
		} catch (e) {
			queueErr = e instanceof ApiError ? e.message : t('Der Auftrag konnte nicht angelegt werden.');
		} finally {
			queuing = false;
		}
	}

	const catName = (uuid: string) => names[uuid] ?? uuid.slice(0, 8);
	const cats = $derived(dash ? (showAllCats ? dash.categories : dash.categories.slice(0, 6)) : []);
	const maxMissing = $derived(Math.max(1, ...(dash?.categories ?? []).map((c) => c.missing)));
	const findings = $derived(
		Object.entries(counts)
			.filter(([, n]) => n > 0)
			.sort((a, b) => b[1] - a[1])
	);
	const maxFindings = $derived(Math.max(1, ...findings.map(([, n]) => n)));
	/** Ton nach Abdeckung: voll grün, ab 95 % neutral, darunter Warnung */
	const tone = (p: number) => (p >= 99 ? 'ok' : p >= 95 ? 'mid' : 'low');
</script>

<section class="dash" aria-label={t('Dashboard')}>
	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if dash}
		<div class="kpis">
			<div class="glass-card kpi">
				<span class="n">{dash.totals.percent} %</span>
				<span class="l">{t('der Module im Store sind übersetzt')}</span>
				<span class="s">{nf.format(dash.totals.translated)} {t('von')} {nf.format(dash.totals.total)} · Drupal {dash.core}</span>
			</div>
			<div class="glass-card kpi" class:warn={dash.totals.missing > 0}>
				<span class="n">{nf.format(dash.totals.missing)}</span>
				<span class="l">{t('ohne Übersetzung')}</span>
				<span class="s">{t('Diese Module zeigt der Store auf Englisch.')}</span>
			</div>
			<div class="glass-card kpi">
				<span class="n">{nf.format(dash.totals.summaryFromBody)}</span>
				<span class="l">{t('ohne eigene Kurzfassung')}</span>
				<span class="s">{t('Der Store nimmt dafür den Anfang der Beschreibung.')}</span>
			</div>
			<div class="glass-card kpi" class:warn={(counts.__all ?? 0) > 0}>
				<span class="n">{nf.format(counts.__all ?? 0)}</span>
				<span class="l">{t('offene Audit-Hinweise')}</span>
				<span class="s">{t('aus dem letzten Lauf')}</span>
			</div>
		</div>

		<div class="cols">
			<div class="glass-card box">
				<h3>{t('Abdeckung nach Beliebtheit')}</h3>
				<ul class="bars">
					{#each dash.tiers as r (r.id)}
						<li>
							<span class="name">{TIER_LABEL[r.id]}</span>
							<span class="track" role="img" aria-label={`${r.percent} %`}><span class={`fill ${tone(r.percent)}`} style:width={`${r.percent}%`}></span></span>
							<span class="val">{r.percent} % <small>· {nf.format(r.missing)} {t('fehlen')}</small></span>
						</li>
					{/each}
				</ul>
			</div>

			<div class="glass-card box">
				<h3>{t('Audit-Hinweise je Prüfung')}</h3>
				{#if findings.length}
					<ul class="bars">
						{#each findings as [id, n] (id)}
							{#if id !== '__all'}
								<li>
									<button class="name link" onclick={() => onPickCheck(id)}>{checkLabels[id] ?? id}</button>
									<span class="track"><span class="fill low" style:width={`${(100 * n) / maxFindings}%`}></span></span>
									<span class="val">{nf.format(n)}</span>
								</li>
							{/if}
						{/each}
					</ul>
				{:else}
					<p class="muted">{t('Noch kein Audit-Lauf oder keine Hinweise.')}</p>
				{/if}
			</div>
		</div>

		<div class="cols">
			<div class="glass-card box">
				<h3>{t('Kategorien mit den meisten Lücken')}</h3>
				<ul class="bars">
					{#each cats as c (c.uuid)}
						<li>
							<span class="name">{catName(c.uuid)}</span>
							<span class="track"><span class={`fill ${tone(c.percent)}`} style:width={`${(100 * c.missing) / maxMissing}%`}></span></span>
							<span class="val">{nf.format(c.missing)} <small>· {c.percent} %</small></span>
						</li>
					{/each}
				</ul>
				{#if dash.categories.length > 6}
					<button class="more" onclick={() => (showAllCats = !showAllCats)}>{showAllCats ? t('Weniger anzeigen') : t('Alle Kategorien anzeigen')}</button>
				{/if}
			</div>

			<div class="glass-card box">
				<h3>{t('Beliebteste Module ohne Übersetzung')}</h3>
				{#if dash.topGaps.length}
					<ol class="gaps">
						{#each dash.topGaps as g (g.machine_name)}
							<li><a href={`/review/${g.machine_name}?lang=${dash.langcode}`}>{g.machine_name}</a> <small>{nf.format(g.installs)} {t('Installationen')}</small></li>
						{/each}
					</ol>
				{:else}
					<p class="muted">{t('Keine Lücken.')}</p>
				{/if}
				{#if dash.totals.missing > 0}
					<div class="queue">
						{#if queueErr}<p class="msg err" role="alert">{queueErr}</p>{/if}
						{#if queueMsg}<p class="msg ok" role="status">{queueMsg}</p>{/if}
						{#if confirming}
							<p class="muted">
								{t('Der Hub übersetzt bis zu {n} fehlende Module nacheinander im Hintergrund, die beliebtesten zuerst. Es wird der Google-AI-Schlüssel aus Ihrem Profil benutzt, und es entstehen Kosten bei Google. Bereits freigegebene Übersetzungen bleiben unberührt.', { n: nf.format(Math.min(QUEUE_LIMIT, dash.totals.missing)) })}
							</p>
							<div class="qrow">
								<button class="btn btn-primary" onclick={queueMissing} disabled={queuing}>{t('Jetzt übersetzen')}</button>
								<button class="btn btn-ghost" onclick={() => (confirming = false)} disabled={queuing}>{t('Abbrechen')}</button>
							</div>
						{:else}
							<button class="btn btn-glass" onclick={() => { confirming = true; queueMsg = ''; }}>{t('Fehlende Module übersetzen')}</button>
						{/if}
					</div>
				{/if}
			</div>
		</div>
		<p class="muted foot">
			{t('Stand')}: {new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(dash.generatedAt))}
			· <button class="more" onclick={() => load(true)}>{t('Neu berechnen')}</button>
		</p>
	{:else if !error}
		<p class="muted">{t('Lade Dashboard …')}</p>
	{/if}
</section>

<style>
	.dash {
		display: grid;
		gap: 1rem;
	}
	.kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
		gap: 1rem;
	}
	.kpi {
		display: grid;
		gap: 0.15rem;
		padding: 1.1rem 1.25rem;
	}
	.kpi .n {
		font: 800 2rem var(--font-heading);
		font-variant-numeric: tabular-nums;
		color: var(--text-primary);
	}
	.kpi.warn .n {
		color: var(--status-review);
	}
	.kpi .l {
		color: var(--text-primary);
		font-weight: 600;
	}
	.kpi .s,
	.muted {
		color: var(--text-muted);
		font-size: 0.85rem;
	}
	.cols {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
		gap: 1rem;
	}
	.box {
		display: grid;
		gap: 0.75rem;
		align-content: start;
		padding: 1.1rem 1.25rem;
	}
	.bars,
	.gaps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.55rem;
	}
	.bars li {
		display: grid;
		grid-template-columns: minmax(8rem, 12rem) 1fr minmax(6rem, auto);
		align-items: center;
		gap: 0.75rem;
		font-size: 0.9rem;
	}
	.name {
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.link,
	.more {
		background: none;
		border: 0;
		padding: 0;
		font: inherit;
		text-align: left;
		cursor: pointer;
		color: var(--accent-primary);
		text-decoration: underline;
	}
	.track {
		height: 10px;
		border-radius: var(--radius-pill);
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}
	.fill {
		display: block;
		height: 100%;
		min-width: 2px;
		border-radius: var(--radius-pill);
	}
	.fill.ok {
		background: var(--status-approved, #3fb950);
	}
	.fill.mid {
		background: var(--accent-primary);
	}
	.fill.low {
		background: var(--status-review);
	}
	.val {
		font-variant-numeric: tabular-nums;
		text-align: right;
		color: var(--text-primary);
	}
	.val small,
	.gaps small {
		color: var(--text-muted);
	}
	.gaps {
		grid-template-columns: 1fr;
		font-size: 0.9rem;
		padding-left: 1.2rem;
		list-style: decimal;
	}
	.foot {
		margin: 0;
	}
	@media (max-width: 40rem) {
		.bars li {
			grid-template-columns: 1fr auto;
		}
		.bars .track {
			grid-column: 1 / -1;
			order: 3;
		}
	}
	.msg { padding: 0.5rem 0.9rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.msg.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.msg.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
	.queue { display: grid; gap: 0.6rem; margin-top: 0.75rem; }
	.qrow { display: flex; gap: 0.6rem; flex-wrap: wrap; }
</style>
