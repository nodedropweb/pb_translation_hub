<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { Sparkles, X, TriangleAlert } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { CostEstimate, TranslateBulkResponse } from '#lib/api/types.js';

	interface Pick {
		/** Filter der Liste (z. B. missing, stale) */
		filter: string;
		search?: string;
		/** Drupal-Version/-Bereich des Filters (z. B. "11", "10-12", "none") */
		coreVersion?: string;
		/** "module", "theme" oder leer für beides */
		type?: string;
		/** Lesbare Zusammenfassung des aktiven Filters, z. B. „Fehlend · Drupal 11 · Suche „commerce““ */
		describe?: string;
		/** Anzahl verfügbarer Module in diesem Filter */
		available: number;
	}
	interface Props {
		open: boolean;
		/** Feste Modulliste (z. B. ein Modul in der Review-Seite). Ohne `pick` wird sofort geschätzt. */
		machineNames?: string[];
		/** Mehrfach-Übersetzung: Anzahl wählbar, Namen kommen vom Server. */
		pick?: Pick;
		langcode: string;
		/** Wird nach dem Lauf aufgerufen (Anzahl erfolgreicher Module). */
		ondone?: (count: number) => void;
	}
	let { open = $bindable(), machineNames = [], pick, langcode, ondone }: Props = $props();

	const MAX_COUNT = 2000;
	const PRESETS = [10, 25, 50, 100, 500];

	let dlg: HTMLDialogElement | undefined = $state();
	let phase = $state<'choose' | 'estimating' | 'ready' | 'running' | 'done' | 'error' | 'queued'>('estimating');
	// Hintergrund-Auftrag (Server arbeitet weiter, auch wenn der Browser zu ist)
	let queuedId = $state<number | null>(null);
	let queuedTotal = $state(0);
	let queuedSkipped = $state(0);
	let queuing = $state(false);
	let estimate = $state<CostEstimate | null>(null);
	let error = $state('');
	let failed = $state<{ machine_name: string; error?: string }[]>([]);

	// Auswahl der Anzahl (nur im pick-Modus)
	let count = $state(10);
	let custom = $state('');
	const maxCount = $derived(pick ? Math.min(pick.available, MAX_COUNT) : 0);
	const effectiveCount = $derived(Math.min(Math.max(count, 1), Math.max(maxCount, 1)));
	/** Nur Themes gewählt: Die Sätze sprechen dann von Themes. */
	const themesOnly = $derived(pick?.type === 'theme');

	// Die Namen, die tatsächlich übersetzt werden
	let names = $state<string[]>([]);

	// Fortschritt
	let doneOk = $state(0);
	let processed = $state(0);
	let cancelRequested = $state(false);
	let stopReason = $state('');

	// Stapelgröße = Profil-Einstellung „Module pro KI-Stapel“, aber höchstens 3 pro Anfrage:
	// eine Anfrage übersetzt nacheinander und darf nicht länger als der Proxy-Timeout dauern.
	const batchSize = $derived(Math.max(1, Math.min(auth.user?.ai_batch_limit ?? 5, 3)));

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const usd = (v: number) =>
		new Intl.NumberFormat(i18n.bcp47, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v);
	/**
	 * Geschätzte Gesamtkosten: immer auf ganze Cent AUFGERUNDET (nie niedriger anzeigen als gerechnet),
	 * Bruchteile eines Cents als „unter 0,01 $“. Die festen Preise je 1 Mio. Token (usd) bleiben exakt.
	 */
	const usdCost = (v: number) => {
		if (v < 0.01) return 'unter 0,01 $';
		const cents = Math.ceil(v * 100 - 1e-9) / 100; // Toleranz gegen Gleitkomma-Rauschen (1,13 bleibt 1,13)
		return new Intl.NumberFormat(i18n.bcp47, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents);
	};
	const pct = $derived(names.length ? Math.round((processed / names.length) * 100) : 0);

	function reset() {
		estimate = null;
		error = '';
		failed = [];
		doneOk = 0;
		processed = 0;
		cancelRequested = false;
		stopReason = '';
		names = [...machineNames];
	}

	async function runEstimate() {
		phase = 'estimating';
		estimate = null;
		error = '';
		try {
			if (pick) {
				const r = await api.get<{ machineNames: string[] }>('/projects/names', {
					query: { filter: pick.filter, search: pick.search ?? '', core_version: pick.coreVersion ?? '', type: pick.type ?? '', langcode, limit: effectiveCount }
				});
				names = r.machineNames;
				if (!names.length) {
					error = themesOnly ? t('Keine Themes gefunden.') : t('Keine Module gefunden.');
					phase = 'error';
					return;
				}
			}
			estimate = await api.post<CostEstimate>('/ai/estimate-cost', { machineNames: names, langcode });
			phase = 'ready';
		} catch (e) {
			error =
				e instanceof ApiError && e.status === 400
					? t('In deinem Profil fehlt der Google-AI-Schlüssel.')
					: t('Die Kostenschätzung ist fehlgeschlagen.');
			phase = 'error';
		}
	}

	async function start() {
		phase = 'running';
		error = '';
		failed = [];
		doneOk = 0;
		processed = 0;
		cancelRequested = false;
		stopReason = '';

		for (let i = 0; i < names.length; i += batchSize) {
			if (cancelRequested) {
				stopReason = t('Abgebrochen – bereits übersetzte Module bleiben gespeichert.');
				break;
			}
			const chunk = names.slice(i, i + batchSize);
			try {
				const res = await api.post<TranslateBulkResponse>('/ai/translate-bulk', { machineNames: chunk, langcode });
				applyResults(res.results);
			} catch (e) {
				// 422 = alle Module des Stapels fehlgeschlagen; der Server liefert die Einzelergebnisse mit
				if (e instanceof ApiError && e.body && typeof e.body === 'object' && 'results' in e.body) {
					applyResults((e.body as TranslateBulkResponse).results);
				} else if (e instanceof ApiError && (e.status === 502 || e.status === 504)) {
					// Zeitüberschreitung am Proxy: Der Server arbeitet im Hintergrund weiter, das Ergebnis ist unklar.
					for (const m of chunk) failed.push({ machine_name: m, error: t('Zeitüberschreitung – möglicherweise trotzdem übersetzt, Liste neu laden und prüfen.') });
					processed += chunk.length;
				} else {
					for (const m of chunk) failed.push({ machine_name: m, error: e instanceof ApiError ? e.message : t('Netzwerkfehler') });
					processed += chunk.length;
					stopReason = t('Gestoppt wegen eines Fehlers.');
					break;
				}
			}
			// Gemini-Kontingent erschöpft → weitermachen wäre sinnlos
			const last = failed.slice(-chunk.length);
			if (last.length === chunk.length && last.every((f) => /429|quota|rate/i.test(f.error ?? ''))) {
				stopReason = t('Gemini-Limit erreicht – später mit den übrigen Modulen fortfahren.');
				break;
			}
		}
		ondone?.(doneOk);
		phase = 'done';
	}

	/** Auftrag an die Server-Warteschlange geben: dieselben Filter wie in der Liste (Status, Version, Suche). */
	async function startQueue() {
		if (!pick) return;
		queuing = true;
		error = '';
		try {
			const r = await api.post<{ id: number; total: number; skipped: number }>('/ai/queue', {
				langcode,
				filter: pick.filter,
				search: pick.search ?? '',
				core_version: pick.coreVersion ?? '',
				type: pick.type ?? '',
				limit: effectiveCount,
				note: pick.describe ?? ''
			});
			queuedId = r.id;
			queuedTotal = r.total;
			queuedSkipped = r.skipped;
			phase = 'queued';
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Der Auftrag konnte nicht angelegt werden.');
		} finally {
			queuing = false;
		}
	}

	function applyResults(results: TranslateBulkResponse['results']) {
		for (const r of results) {
			if (r.success) doneOk++;
			else failed.push({ machine_name: r.machine_name, error: r.error });
		}
		processed += results.length;
	}

	function chooseCount(n: number) {
		count = n;
		custom = '';
	}
	function onCustom() {
		const n = parseInt(custom, 10);
		if (Number.isFinite(n) && n > 0) count = Math.min(n, maxCount || MAX_COUNT);
	}

	// <dialog> steuern
	$effect(() => {
		if (!dlg) return;
		if (open && !dlg.open) {
			dlg.showModal();
			reset();
			if (pick) {
				count = Math.min(10, Math.max(maxCount, 1));
				custom = '';
				phase = 'choose';
			} else runEstimate();
		} else if (!open && dlg.open) {
			dlg.close();
		}
	});

	function onClose() {
		if (phase !== 'running') open = false;
	}
	function cancel(e: Event) {
		if (phase === 'running') e.preventDefault();
	}
</script>

<dialog bind:this={dlg} class="glass-menu dlg" onclose={onClose} oncancel={cancel} aria-labelledby="ai-h">
	<div class="in">
		<div class="top">
			<h3 id="ai-h"><Sparkles class="icon" strokeWidth={1.5} /> {t('KI-Übersetzung')}</h3>
			<button class="btn btn-ghost btn-icon" onclick={() => (open = false)} disabled={phase === 'running'} aria-label={t('Schließen')}>
				<X class="icon" strokeWidth={1.5} />
			</button>
		</div>

		{#if phase === 'choose' && pick}
			<p class="lead">
				{t('Wie viele der')} <strong>{nf.format(pick.available)}</strong> {themesOnly ? t('Themes in „') : t('Module in „')}{pick.filter === 'stale' ? t('Veraltet') : t('Fehlend')}{t('" sollen nach')}
				<strong>{langcode}</strong> {t('übersetzt werden? Es kommen immer die ersten der aktuellen Liste.')}
			</p>
			{#if pick.describe}<p class="filterline"><span>{t('Aktiver Filter')}</span> <strong>{pick.describe}</strong></p>{/if}
			<div class="chips" role="radiogroup" aria-label={t('Anzahl')}>
				{#each PRESETS.filter((n) => n <= maxCount) as n (n)}
					<button class="chip" class:on={count === n && !custom} role="radio" aria-checked={count === n && !custom} onclick={() => chooseCount(n)}>{n}</button>
				{/each}
				{#if pick.available <= MAX_COUNT && !PRESETS.includes(pick.available)}
					<button class="chip" class:on={count === pick.available && !custom} role="radio" aria-checked={count === pick.available && !custom} onclick={() => chooseCount(pick.available)}>
						{t('Alle')} {nf.format(pick.available)}
					</button>
				{/if}
				<label class="custom">
					<span class="sr-only">{t('Eigene Anzahl')}</span>
					<input class="input" type="number" min="1" max={maxCount} placeholder={t('eigene Zahl')} bind:value={custom} oninput={onCustom} />
				</label>
			</div>
			<p class="hint">{t('Höchstens')} {MAX_COUNT} {t('pro Lauf. Gewählt:')} <strong>{nf.format(effectiveCount)}</strong> {themesOnly ? t('Themes.') : t('Module.')}</p>
			<div class="actions">
				<button class="btn btn-glass" onclick={() => (open = false)}>{t('Abbrechen')}</button>
				<button class="btn btn-primary" onclick={runEstimate} disabled={maxCount < 1}>{t('Kosten schätzen')}</button>
			</div>
		{:else}
			<p class="lead">
				{#if themesOnly}
					{names.length === 1 ? t('1 Theme') : t('{n} Themes', { n: nf.format(names.length) })}
				{:else}
					{names.length === 1 ? t('1 Modul') : `${nf.format(names.length)} Module`}
				{/if}
				{t('nach')} <strong>{langcode}</strong>
				{themesOnly
					? t('übersetzen. Der Titel (Name des Themes) bleibt unverändert, Screenshot-Alt-Texte werden mitübersetzt.')
					: t('übersetzen. Der Titel (Modulname) bleibt unverändert, Screenshot-Alt-Texte werden mitübersetzt.')}
			</p>
			{#if pick?.describe}<p class="filterline"><span>{t('Aktiver Filter')}</span> <strong>{pick.describe}</strong></p>{/if}

			{#if phase === 'estimating'}
				<div class="skeleton sk"></div>
			{:else if estimate && phase !== 'done'}
				<dl class="rows">
					<div><dt>{t('Modell')}</dt><dd>{estimate.modelLabel}</dd></div>
					{#if estimate.pricingKnown && estimate.pricing.input !== null && estimate.pricing.output !== null}
						<div class="muted"><dt>{t('Preis Eingabe')}</dt><dd>{usd(estimate.pricing.input)} {t('/ 1 Mio. Token')}</dd></div>
						<div class="muted"><dt>{t('Preis Ausgabe')}</dt><dd>{usd(estimate.pricing.output)} {t('/ 1 Mio. Token')}</dd></div>
					{/if}
					<div><dt>{t('Eingabe')}{estimate.sampled ? ' (hochgerechnet)' : ''}</dt><dd>{nf.format(estimate.totalTokens)} {t('Token')}</dd></div>
					<div>
						<dt>{t('Glossar')}</dt>
						<dd>
							{#if estimate.glossaryTerms}
								{nf.format(estimate.glossaryTerms)} {estimate.glossaryTerms === 1 ? t('Begriff wird') : t('Begriffe werden')} {t('berücksichtigt')}
							{:else}
								{t('keine passenden Begriffe')}
							{/if}
						</dd>
					</div>
					<div><dt>{t('Ausgabe (geschätzt)')}</dt><dd>≈ {nf.format(estimate.estimatedOutputTokens)} {t('Token')}</dd></div>
					<div class="total">
						<dt>{t('Geschätzte Kosten')}</dt>
						<dd>
							{#if estimate.pricingKnown && estimate.estimatedCost !== null}
								{usdCost(Number(estimate.estimatedCost))}
							{:else}
								{t('Preis unbekannt')}
							{/if}
						</dd>
					</div>
				</dl>
				{#if estimate.sampled}
					<p class="hint">{t('Bei vielen Modulen wird eine Stichprobe gezählt und hochgerechnet – die Zahlen sind eine Schätzung.')}</p>
				{/if}
				{#if !estimate.pricingKnown}
					<p class="hint">
						{t('Für dieses Modell sind im Hub keine Preise hinterlegt. Setze')} <code>GEMINI_PRICE_INPUT_PER_M</code> {t('und')}
						<code>GEMINI_PRICE_OUTPUT_PER_M</code> {t('in der Server-')}<code>.env</code>{t(', um eine Schätzung zu sehen.')}
					</p>
				{:else}
					<p class="hint">{t('Inklusive 25 % Sicherheitsaufschlag. Die tatsächlichen Kosten rechnet Google ab.')}</p>
				{/if}
				{#if names.length > batchSize}
					<p class="hint">
						<strong>{t('Im Hintergrund auf dem Server:')}</strong> {t('läuft weiter, auch wenn du den Browser schließt, und macht nach einem Neustart weiter (etwa')} {Math.max(1, Math.round((names.length * 12) / 60))} {t('Min.). Fortschritt, Pause und Abbruch findest du auf der Sync-Seite.')}<br />
						<strong>{t('Hier im Browser:')}</strong> {t('in Stapeln zu')} {batchSize} {themesOnly ? t('Themes, nur solange dieses Fenster offen bleibt.') : t('Modulen, nur solange dieses Fenster offen bleibt.')}
					</p>
				{/if}
			{/if}

			{#if phase === 'running'}
				<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct} aria-label={t('Fortschritt')}>
					<div class="fill" style:transform={`scaleX(${pct / 100})`}></div>
				</div>
				<p class="muted">{nf.format(processed)} {t('von')} {nf.format(names.length)} {t('verarbeitet ·')} {nf.format(doneOk)} {t('übersetzt')}{failed.length ? t(' · {n} fehlgeschlagen', { n: failed.length }) : ''}</p>
			{/if}

			{#if phase === 'queued'}
				<p class="okmsg" role="status">{t('Auftrag #')}{queuedId} {t('angelegt:')} {nf.format(queuedTotal)} {themesOnly ? t('Themes werden jetzt auf dem Server übersetzt.') : t('Module werden jetzt auf dem Server übersetzt.')}</p>
				{#if queuedSkipped}<p class="hint">{queuedSkipped} {themesOnly ? t('Themes standen schon in einem laufenden Auftrag und wurden übersprungen.') : t('Module standen schon in einem laufenden Auftrag und wurden übersprungen.')}</p>{/if}
				<p class="hint">
					{t('Du kannst den Browser schließen. Den Fortschritt siehst du auf der')}
					<a href="/sync">{t('Sync-Seite unter „KI-Übersetzungen im Hintergrund“')}</a>{t('. Fertige Übersetzungen landen „Im Review“.')}
				</p>
			{/if}

			{#if phase === 'done'}
				<p class="okmsg" role="status">{nf.format(doneOk)} {t('von')} {nf.format(names.length)} {themesOnly ? t('Themes übersetzt (jetzt „Im Review“).') : t('Modulen übersetzt (jetzt „Im Review“).')}</p>
				{#if stopReason}<p class="hint">{stopReason}</p>{/if}
			{/if}

			{#if error}
				<p class="err" role="alert"><TriangleAlert class="icon-sm" strokeWidth={1.5} /> {error}</p>
			{/if}
			{#if failed.length}
				<p class="err"><TriangleAlert class="icon-sm" strokeWidth={1.5} /> {failed.length} {themesOnly ? (failed.length === 1 ? t('Theme') : t('Themes')) : failed.length === 1 ? t('Modul') : t('Module')} {t('nicht übersetzt:')}</p>
				<ul class="fails">
					{#each failed as f (f.machine_name)}<li><code>{f.machine_name}</code> {f.error ?? ''}</li>{/each}
				</ul>
			{/if}

			<div class="actions">
				{#if phase === 'running'}
					<button class="btn btn-glass" onclick={() => (cancelRequested = true)} disabled={cancelRequested}>
						{cancelRequested ? t('Stoppt nach diesem Stapel …') : t('Abbrechen')}
					</button>
				{:else if phase === 'done' || phase === 'queued'}
					<button class="btn btn-primary" onclick={() => (open = false)}>{t('Schließen')}</button>
				{:else}
					{#if pick && (phase === 'ready' || phase === 'error')}
						<button class="btn btn-ghost" onclick={() => (phase = 'choose')}>{t('Anzahl ändern')}</button>
					{/if}
					<button class="btn btn-glass" onclick={() => (open = false)}>{t('Abbrechen')}</button>
					{#if phase === 'error' && !estimate}
						<button class="btn btn-primary" onclick={runEstimate}>{t('Erneut versuchen')}</button>
					{:else}
						{#if pick && names.length > 1}
							<button class="btn btn-glass" onclick={start} disabled={phase !== 'ready' || queuing}>{t('Hier im Browser')}</button>
							<button class="btn btn-primary" onclick={startQueue} disabled={phase !== 'ready' || queuing}>
								{queuing ? t('Lege Auftrag an …') : t('{n} Module im Hintergrund übersetzen', { n: nf.format(names.length) })}
							</button>
						{:else}
							<button class="btn btn-primary" onclick={start} disabled={phase !== 'ready'}>
								{names.length > 1 ? t('{n} Module übersetzen', { n: nf.format(names.length) }) : t('Übersetzung starten')}
							</button>
						{/if}
					{/if}
				{/if}
			</div>
		{/if}
	</div>
</dialog>

<style>
	.dlg {
		width: min(34rem, calc(100vw - 2rem));
		padding: 0;
		color: var(--text-primary);
		background: rgba(30, 24, 20, 0.72);
		/* Nie höher als der Bildschirm: der Inhalt scrollt, die Buttons bleiben unten sichtbar (Handy, Quer- und Hochformat) */
		max-height: calc(100dvh - 1.5rem);
		overflow: hidden;
	}
	.dlg[open] {
		display: flex;
		flex-direction: column;
	}
	.dlg::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}
	.in {
		padding: 1.5rem;
		display: grid;
		gap: 1rem;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
	}
	@media (max-height: 520px), (max-width: 480px) {
		.in {
			padding: 1rem;
			gap: 0.75rem;
		}
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h3 {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.lead strong {
		color: var(--text-primary);
	}
	.sk {
		height: 190px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}
	.chip {
		min-height: 40px;
		min-width: 3.2rem;
		padding: 0 1rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		color: var(--text-secondary);
		font: 600 0.95rem var(--font-body);
		cursor: pointer;
	}
	.chip:hover {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.chip.on {
		background: var(--accent-primary);
		border-color: transparent;
		color: var(--on-accent);
	}
	.custom {
		width: 9.5rem;
	}
	.custom .input {
		min-height: 40px;
		padding-block: 0.4rem;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.rows {
		margin: 0;
		display: grid;
		gap: 0.4rem;
	}
	.rows > div {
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
	.muted dt,
	.muted dd,
	p.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
	.total {
		margin-top: 0.4rem;
		padding-top: 0.7rem;
		border-top: 1px solid var(--glass-border);
		font-weight: 700;
	}
	.total dt,
	.total dd {
		color: var(--text-primary);
		font-size: 1.1rem;
	}
	.hint {
		font-size: 0.85rem;
		color: var(--text-muted);
	}
	.filterline {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem;
		padding: 0.5rem 0.9rem;
		font-size: 0.9rem;
		background: rgba(255, 255, 255, 0.06);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
	}
	.filterline span {
		font: 600 0.7rem var(--font-body);
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.filterline strong {
		color: var(--text-primary);
	}
	.hint strong {
		color: var(--text-secondary);
	}
	code {
		font-family: var(--font-mono);
		font-size: 0.85em;
	}
	.bar {
		height: 10px;
		border-radius: var(--radius-pill);
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		background: var(--accent-primary);
		transform-origin: left;
		transition: transform 0.4s ease;
	}
	.okmsg {
		color: var(--status-released);
		font-weight: 600;
	}
	.err {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--status-missing);
		font-size: 0.9rem;
	}
	.fails {
		margin: 0;
		padding-left: 1.2rem;
		font-size: 0.85rem;
		color: var(--text-secondary);
		max-height: 8rem;
		overflow: auto;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		flex-wrap: wrap;
		/* Buttons kleben am unteren Rand des scrollenden Inhalts und bleiben immer erreichbar */
		position: sticky;
		bottom: -1.5rem;
		margin: 0 -1.5rem -1.5rem;
		padding: 0.8rem 1.5rem 1.5rem;
		background: linear-gradient(to bottom, transparent, rgba(30, 24, 20, 0.92) 0.8rem);
		backdrop-filter: blur(6px);
	}
	@media (max-height: 520px), (max-width: 480px) {
		.actions {
			bottom: -1rem;
			margin: 0 -1rem -1rem;
			padding: 0.6rem 1rem 1rem;
		}
	}
	@media (max-height: 520px) {
		/* Querformat am Handy: möglichst viel Platz für den Inhalt */
		.actions {
			gap: 0.4rem;
			padding-top: 0.4rem;
		}
		.actions :global(.btn) {
			min-height: 36px;
			padding: 0.3rem 0.9rem;
			font-size: 0.9rem;
		}
	}
</style>
