<script lang="ts">
	import { onMount } from 'svelte';
	import { ArrowDownUp } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { t, i18n } from '#lib/i18n.svelte.js';

	interface Overview {
		settings: { publish: boolean; fetch: boolean; source: string };
		package: { created: string; bytes: number } | null;
		status: { running: boolean; done: number; total: number };
		last: { at: string; added?: number; updated?: number; kept?: number; errors?: number; error?: string } | null;
	}

	let data = $state<Overview | null>(null);
	let publish = $state(false);
	let fetchOn = $state(false);
	let source = $state('');
	let busy = $state(false);
	let message = $state('');
	let failed = $state(false);

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const df = new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'medium', timeStyle: 'short' });

	function take(o: Overview) {
		data = o;
		publish = o.settings.publish;
		fetchOn = o.settings.fetch;
		source = o.settings.source;
	}
	function say(text: string, error = false) {
		message = text;
		failed = error;
	}

	async function act(fn: () => Promise<void>) {
		busy = true;
		say('');
		try {
			await fn();
		} catch (e) {
			say(e instanceof ApiError ? e.message : t('Aktion fehlgeschlagen.'), true);
		} finally {
			busy = false;
		}
	}
	const send = () => api.put<Overview>('/admin/exchange', { publish, fetch: fetchOn, source });
	const save = () =>
		act(async () => {
			take(await send());
			say(t('Gespeichert.'));
		});
	const runNow = () =>
		act(async () => {
			take(await send());
			await api.post('/admin/exchange/run');
			data = { ...data!, status: { running: true, done: 0, total: 0 } };
		});

	// Während ein Abgleich läuft, alle 3 s nachsehen (ohne die Eingaben zu überschreiben).
	onMount(() => {
		let timer: ReturnType<typeof setTimeout>;
		let stopped = false;
		const tick = async () => {
			try {
				const o = await api.get<Overview>('/admin/exchange');
				if (!data) take(o);
				else data = o;
			} catch {
				/* der nächste Versuch kommt */
			}
			if (!stopped) timer = setTimeout(tick, data?.status.running ? 3000 : 20000);
		};
		tick();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
</script>

<section class="glass-card block" aria-labelledby="exchange-h">
	<h3 id="exchange-h"><ArrowDownUp class="icon" strokeWidth={1.5} /> {t('Datenabgleich mit einem anderen Hub')}</h3>
	{#if !data}
		<div class="skeleton sk"></div>
	{:else}
		<p class="muted">
			{t('Holt Module, Themes, Organisationen, Übersetzungen, Anwendungsfälle und Glossar von einem anderen Hub. Konten, Schlüssel, Namen von Betreuern, Bewertungen, Statistiken und Rechtstexte werden nicht übertragen.')}
		</p>
		<label class="chk"><input type="checkbox" bind:checked={fetchOn} /> {t('Jede Nacht Daten holen')}</label>
		<label for="exchange-source">{t('Adresse des anderen Hubs')}</label>
		<input id="exchange-source" class="input" type="url" bind:value={source} />
		<p class="hint">
			{t('Fehlendes wird ergänzt, neuere KI-Texte ersetzen ältere. Was hier von Hand geschrieben, geändert, freigegeben oder gelöscht wurde, bleibt.')}
		</p>
		<label class="chk"><input type="checkbox" bind:checked={publish} /> {t('Eigene Daten als Paket für andere Hubs bereitstellen (öffentlich)')}</label>
		{#if data.settings.publish}
			<p class="hint">
				{data.package
					? t('Paket vom {date}, {size} MB', { date: df.format(new Date(data.package.created)), size: nf.format(Math.round(data.package.bytes / 1048576)) })
					: t('Das Paket wird gerade erzeugt.')}
			</p>
		{/if}
		<div class="row">
			<button class="btn btn-primary" onclick={save} disabled={busy}>{t('Speichern')}</button>
			<button class="btn btn-glass" onclick={runNow} disabled={busy || data.status.running}>{t('Jetzt holen')}</button>
		</div>
		{#if message}<p class="msg" class:err={failed} class:ok={!failed} role="status">{message}</p>{/if}
		{#if data.status.running}
			<p class="muted" role="status">{t('Abgleich läuft: {done} von {total} Paketteilen', { done: data.status.done, total: data.status.total })}</p>
		{:else if data.last}
			{#if data.last.error}
				<p class="msg err">{t('Letzter Abgleich {date} fehlgeschlagen: {error}', { date: df.format(new Date(data.last.at)), error: data.last.error })}</p>
			{:else}
				<p class="muted">
					{t('Letzter Abgleich {date}: {added} neu, {updated} ersetzt, {kept} behalten, {errors} Fehler', {
						date: df.format(new Date(data.last.at)),
						added: nf.format(data.last.added ?? 0),
						updated: nf.format(data.last.updated ?? 0),
						kept: nf.format(data.last.kept ?? 0),
						errors: nf.format(data.last.errors ?? 0)
					})}
				</p>
			{/if}
		{/if}
	{/if}
</section>

<style>
	.block {
		display: flex;
		flex-direction: column;
		gap: var(--space-3, 0.75rem);
		align-items: flex-start;
	}
	.input {
		width: 100%;
		max-width: 28rem;
	}
	.chk {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.sk {
		height: 8rem;
		width: 100%;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
	.hint {
		font-size: 0.85rem;
		color: var(--text-muted);
	}
	.msg {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
		font-size: 0.9rem;
	}
	h3 {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.err {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
		border: 1px solid rgba(248, 113, 113, 0.3);
	}
	.ok {
		color: var(--status-released);
		background: rgba(74, 222, 128, 0.08);
		border: 1px solid rgba(74, 222, 128, 0.25);
	}
</style>
