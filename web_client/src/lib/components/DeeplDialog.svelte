<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { Languages, X, TriangleAlert, Info } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';

	interface Props {
		open: boolean;
		machineName: string;
		langcode: string;
		/** Zeichen des Quelltexts (Kurzbeschreibung + Beschreibung) – das rechnet DeepL ab. */
		chars: number;
		ondone?: () => void;
	}
	let { open = $bindable(), machineName, langcode, chars, ondone }: Props = $props();

	let dlg: HTMLDialogElement | undefined = $state();
	let phase = $state<'loading' | 'ready' | 'running' | 'error'>('loading');
	let usage = $state<{ character_count: number; character_limit: number } | null>(null);
	let error = $state('');

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const remaining = $derived(usage ? usage.character_limit - usage.character_count : null);
	const tooBig = $derived(remaining !== null && chars > remaining);

	async function loadUsage() {
		phase = 'loading';
		error = '';
		usage = null;
		try {
			usage = await api.get('/ai/deepl-usage');
			phase = 'ready';
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die DeepL-Nutzung konnte nicht abgerufen werden.');
			phase = 'error';
		}
	}

	async function start() {
		phase = 'running';
		error = '';
		try {
			await api.post('/ai/deepl-translate', { machineName, langcode });
			ondone?.();
			open = false;
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die Übersetzung ist fehlgeschlagen.');
			phase = 'error';
		}
	}

	$effect(() => {
		if (!dlg) return;
		if (open && !dlg.open) {
			dlg.showModal();
			loadUsage();
		} else if (!open && dlg.open) dlg.close();
	});
	const onClose = () => {
		if (phase !== 'running') open = false;
	};
	const cancel = (e: Event) => {
		if (phase === 'running') e.preventDefault();
	};
</script>

<dialog bind:this={dlg} class="glass-menu dlg" onclose={onClose} oncancel={cancel} aria-labelledby="dl-h">
	<div class="in">
		<div class="top">
			<h3 id="dl-h"><Languages class="icon" strokeWidth={1.5} /> {t('DeepL-Übersetzung')}</h3>
			<button class="btn btn-ghost btn-icon" onclick={() => (open = false)} disabled={phase === 'running'} aria-label={t('Schließen')}>
				<X class="icon" strokeWidth={1.5} />
			</button>
		</div>

		<p class="lead">
			{t('Übersetzt Kurzbeschreibung und Beschreibung nach')} <strong>{langcode}</strong>{t('. Der Titel (Modulname) bleibt unverändert, Screenshot-Alt-Texte werden mitübersetzt. Eine vorhandene Übersetzung wird ersetzt (sie bleibt unter „Frühere Versionen" erhalten, sofern sie gespeichert war).')}
		</p>

		<p class="gloss-note">
			<Info class="icon-sm" strokeWidth={1.5} />
			<span>
				{t('DeepL berücksichtigt das Glossar des Hubs')} <strong>{t('nicht')}</strong> {t('– dessen Glossar-Schnittstelle setzt ein kostenpflichtiges Abo voraus. Für Module mit Glossar-Begriffen ist die KI-Übersetzung mit Gemini die bessere Wahl.')}
			</span>
		</p>

		{#if phase === 'loading'}
			<div class="skeleton sk"></div>
		{:else if usage}
			<dl class="rows">
				<div><dt>{t('Dieser Text')}</dt><dd>{nf.format(chars)} {t('Zeichen')}</dd></div>
				<div class="muted"><dt>{t('Bereits genutzt')}</dt><dd>{nf.format(usage.character_count)} {t('von')} {nf.format(usage.character_limit)}</dd></div>
				<div class="total"><dt>{t('Danach übrig')}</dt><dd>{nf.format(Math.max((remaining ?? 0) - chars, 0))} {t('Zeichen')}</dd></div>
			</dl>
			{#if tooBig}
				<p class="err" role="alert"><TriangleAlert class="icon-sm" strokeWidth={1.5} /> {t('Das Kontingent reicht für diesen Text nicht mehr aus.')}</p>
			{/if}
		{/if}

		{#if error}<p class="err" role="alert"><TriangleAlert class="icon-sm" strokeWidth={1.5} /> {error}</p>{/if}

		<div class="actions">
			<button class="btn btn-glass" onclick={() => (open = false)} disabled={phase === 'running'}>{t('Abbrechen')}</button>
			{#if phase === 'error' && !usage}
				<button class="btn btn-primary" onclick={loadUsage}>{t('Erneut versuchen')}</button>
			{:else}
				<button class="btn btn-primary" onclick={start} disabled={phase === 'loading' || phase === 'running' || tooBig}>
					{phase === 'running' ? t('Übersetze …') : t('Mit DeepL übersetzen')}
				</button>
			{/if}
		</div>
	</div>
</dialog>

<style>
	.dlg {
		width: min(30rem, calc(100vw - 2rem));
		padding: 0;
		color: var(--text-primary);
		background: rgba(30, 24, 20, 0.72);
		overflow: visible;
	}
	.dlg::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}
	.in {
		padding: 1.5rem;
		display: grid;
		gap: 1rem;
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
		height: 110px;
	}
	.gloss-note {
		display: flex;
		gap: 0.6rem;
		align-items: flex-start;
		padding: 0.7rem 0.9rem;
		font-size: 0.85rem;
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
	}
	.gloss-note :global(svg) {
		margin-top: 0.15rem;
	}
	.gloss-note strong {
		color: var(--text-primary);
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
	}
	.muted dt,
	.muted dd {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
	.total {
		margin-top: 0.3rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--glass-border);
		font-weight: 700;
	}
	.total dt,
	.total dd {
		color: var(--text-primary);
	}
	.err {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--status-missing);
		font-size: 0.9rem;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
</style>
