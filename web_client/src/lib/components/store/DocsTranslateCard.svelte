<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount, onDestroy } from 'svelte';
	import { Languages, Play, Square, Calculator } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { DocsTranslateStatus, DocsTranslateEstimate, Language } from '#lib/api/types.js';

	/**
	 * Massenübersetzung der Anwendungsfälle (Quelle: agent-module-documentation). Der Hub übersetzt die beliebtesten Module,
	 * die noch keine Übersetzung in der Sprache haben, im Hintergrund mit dem Google-AI-Schlüssel dessen, der startet.
	 */
	let { languages }: { languages: Language[] } = $props();

	let lang = $state(localStorage.getItem('pb-lang') && localStorage.getItem('pb-lang') !== 'en' ? (localStorage.getItem('pb-lang') as string) : 'de');
	let top = $state(200);
	let redo = $state(false);
	let status = $state<DocsTranslateStatus | null>(null);
	let estimate = $state<DocsTranslateEstimate | null>(null);
	let busy = $state(false);
	let info = $state('');
	let error = $state('');
	let timer: ReturnType<typeof setInterval> | undefined;

	const nf = $derived(new Intl.NumberFormat(i18n.bcp47));
	const running = $derived(!!status?.job.running);
	const pct = $derived(status && status.job.total > 0 ? Math.min(100, Math.round((status.job.done / status.job.total) * 100)) : 0);
	const targets = $derived(languages.filter((l) => l.code !== 'en'));

	async function load() {
		try {
			status = await api.get<DocsTranslateStatus>('/admin/store/docs-translate/status', { query: { lang } });
		} catch {
			error = t('Der Stand der Übersetzung konnte nicht geladen werden.');
		}
	}

	async function act(fn: () => Promise<unknown>, done = '') {
		busy = true;
		error = '';
		info = '';
		try {
			await fn();
			info = done;
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Das hat nicht geklappt.');
		} finally {
			busy = false;
		}
	}

	const estimateCost = () =>
		act(async () => {
			estimate = await api.post<DocsTranslateEstimate>('/admin/store/docs-translate/estimate', { langcode: lang, top, redo });
		});
	const start = () =>
		act(async () => {
			const r = await api.post<{ started: boolean; total?: number; reason?: string }>('/admin/store/docs-translate/start', { langcode: lang, top, redo });
			if (!r.started) info = t('Es gibt nichts zu übersetzen: Die ausgewählten Module haben schon eine Übersetzung.');
		});
	// Deutsch: vorhandene KI-Texte ohne direkte Anrede neu fassen (Richtlinie der deutschen Übersetzung).
	const open = $derived(status?.coverage?.address ?? 0);
	let rewriteEstimate = $state<DocsTranslateEstimate | null>(null);
	const rewriteBody = () => ({ langcode: lang, top, mode: 'rewrite' });
	const estimateRewrite = () =>
		act(async () => {
			rewriteEstimate = await api.post<DocsTranslateEstimate>('/admin/store/docs-translate/estimate', rewriteBody());
		});
	const rewrite = () =>
		act(async () => {
			const r = await api.post<{ started: boolean }>('/admin/store/docs-translate/start', rewriteBody());
			if (!r.started) info = t('Kein Modul enthält mehr eine direkte Anrede.');
		});
	const money = (e: DocsTranslateEstimate) => (e.cost === null ? t('unbekannt') : `${e.cost.toFixed(2)} USD`);
	const stop = () => act(() => api.post('/admin/store/docs-translate/stop', {}), t('Wird nach dem aktuellen Modul angehalten.'));

	$effect(() => {
		lang;
		estimate = null;
		rewriteEstimate = null;
		load();
	});
	onMount(() => {
		timer = setInterval(() => {
			if (running) load();
		}, 3000);
	});
	onDestroy(() => clearInterval(timer));

	const cost = $derived(estimate ? (estimate.cost === null ? t('unbekannt') : `${estimate.cost.toFixed(2)} USD`) : '');
</script>

<section class="glass-card box" aria-labelledby="dt-h">
	<h3 id="dt-h"><Languages class="icon" strokeWidth={1.5} /> {t('Anwendungsfälle übersetzen')}</h3>
	<p class="sub">
		{t('Die Anwendungsfälle der Module kommen auf Englisch und von einer KI (Quelle: agent-module-documentation von Marcus Johansson, MIT). Hier übersetzt der Hub sie im Hintergrund für alle Module auf einmal, damit niemand jedes Modul einzeln öffnen muss. Die beliebtesten ohne Übersetzung kommen zuerst. Es wird der Google-AI-Schlüssel aus Ihrem Profil benutzt; von Hand korrigierte Texte bleiben unberührt.')}
	</p>
	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	<div class="row">
		<label>{t('Sprache')}
			<select class="select" bind:value={lang} disabled={running}>
				{#each targets as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
				{#if !targets.some((l) => l.code === lang)}<option value={lang}>{lang}</option>{/if}
			</select>
		</label>
		<label>{t('Wie viele Module (die beliebtesten zuerst)')}
			<input class="input num" type="number" min="1" max="20000" bind:value={top} oninput={() => { estimate = null; rewriteEstimate = null; }} disabled={running} />
		</label>
		<label class="check"><input type="checkbox" bind:checked={redo} onchange={() => (estimate = null)} disabled={running} /> {t('Auch schon von der KI übersetzte neu übersetzen')}</label>
	</div>

	{#if status?.coverage}
		<p class="sub">
			{t('Für {lang} sind {n} von {m} Modulen übersetzt', { lang, n: nf.format(status.coverage.translated), m: nf.format(status.coverage.docs) })}{status.coverage.human ? t(', davon {h} von Hand', { h: nf.format(status.coverage.human) }) : ''}.
		</p>
	{/if}
	{#if status && !status.hasKey}
		<p class="msg err" role="alert">{t('In Ihrem Profil fehlt der Google-AI-Schlüssel. Ohne ihn kann der Hub nicht übersetzen.')}</p>
	{/if}

	<div class="row">
		<button class="btn btn-glass" onclick={estimateCost} disabled={busy || running}><Calculator class="icon-sm" strokeWidth={1.5} /> {t('Kosten schätzen')}</button>
		<button class="btn btn-primary" onclick={start} disabled={busy || running || !status?.hasKey}><Play class="icon-sm" strokeWidth={1.5} /> {t('Übersetzen')}</button>
		<button class="btn btn-ghost" onclick={stop} disabled={busy || !running}><Square class="icon-sm" strokeWidth={1.5} /> {t('Anhalten')}</button>
	</div>
	{#if estimate}
		<p class="sub" role="status">{t('{n} Module, etwa {i} Token hinein und {o} hinaus. Geschätzte Kosten: {c}.', { n: nf.format(estimate.count), i: nf.format(estimate.inputTokens), o: nf.format(estimate.outputTokens), c: cost })}</p>
	{/if}

	{#if lang === 'de' && open}
		<div class="rewrite">
			<h4>{t('Direkte Anrede entfernen')}</h4>
			<p class="sub">{t('{n} von der KI übersetzte Module sprechen die Leser direkt an („Sie“, „du“). Die KI stellt nur diese Sätze um; von Hand gespeicherte Texte bleiben unberührt. Es gilt die oben eingestellte Zahl der Module.', { n: nf.format(open) })}</p>
			<div class="row">
				<button class="btn btn-glass" onclick={estimateRewrite} disabled={busy || running}><Calculator class="icon-sm" strokeWidth={1.5} /> {t('Kosten schätzen')}</button>
				<button class="btn btn-primary" onclick={rewrite} disabled={busy || running || !status?.hasKey}><Play class="icon-sm" strokeWidth={1.5} /> {t('Umschreiben')}</button>
			</div>
			{#if rewriteEstimate}
				<p class="sub" role="status">{t('{n} Module, etwa {i} Token hinein und {o} hinaus. Geschätzte Kosten: {c}.', { n: nf.format(rewriteEstimate.count), i: nf.format(rewriteEstimate.inputTokens), o: nf.format(rewriteEstimate.outputTokens), c: money(rewriteEstimate) })}</p>
			{/if}
		</div>
	{/if}

	{#if status && (running || status.job.total > 0)}
		<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct} aria-label={t('Fortschritt')}>
			<div class="fill" style:transform={`scaleX(${pct / 100})`}></div>
		</div>
		<p class="sub" role="status" aria-live="polite">
			{#if running}
				{t('{d} von {n} Modulen, zuletzt {m}', { d: nf.format(status.job.done), n: nf.format(status.job.total), m: status.job.current ?? '…' })}
			{:else if status.job.stopped}
				{t('Angehalten bei {d} von {n} Modulen. Ein neuer Start macht dort weiter.', { d: nf.format(status.job.done), n: nf.format(status.job.total) })}
			{:else}
				{t(status.job.mode === 'rewrite' ? 'Fertig: {t} umgeschrieben, {f} mit Fehler.' : 'Fertig: {t} übersetzt, {f} mit Fehler.', { t: nf.format(status.job.translated), f: nf.format(status.job.failed) })}
			{/if}
		</p>
		{#if status.job.error}<p class="msg err" role="alert">{status.job.error}</p>{/if}
		{#if status.job.errors.length}
			<details>
				<summary>{t('Fehler anzeigen')} ({status.job.errors.length})</summary>
				<ul class="errs">{#each status.job.errors as e (e)}<li>{e}</li>{/each}</ul>
			</details>
		{/if}
	{/if}
</section>

<style>
	.box { padding: 1.25rem; margin-bottom: 1.25rem; display: grid; gap: 0.75rem; }
	h3 { margin: 0; font-size: 1.05rem; display: flex; align-items: center; gap: 0.5rem; }
	.rewrite { display: grid; gap: 0.6rem; border-top: 1px solid var(--glass-border); padding-top: 0.75rem; }
	h4 { margin: 0; font-size: 0.95rem; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); margin: 0; max-width: 46rem; }
	.row { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: end; }
	.row label { display: grid; gap: 0.2rem; font-size: 0.85rem; color: var(--text-secondary); }
	.check { display: flex !important; align-items: center; gap: 0.5rem; grid-template-columns: none; }
	.num { width: 8rem; }
	.select { min-height: 44px; background-color: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 0 2.2rem 0 1.2rem; font: 500 0.95rem var(--font-body); }
	.bar { height: 10px; border-radius: var(--radius-pill); background: rgba(255, 255, 255, 0.08); overflow: hidden; }
	.fill { height: 100%; background: var(--accent-primary); transform-origin: left; transition: transform 0.4s ease; }
	.errs { margin: 0.4rem 0 0; padding-left: 1.2rem; font-size: 0.85rem; display: grid; gap: 0.2rem; }
	.msg { padding: 0.5rem 0.9rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
