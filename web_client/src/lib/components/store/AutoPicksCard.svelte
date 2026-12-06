<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Save, Dices } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { AutoPicksState } from '#lib/api/types.js';

	/** Automatische Empfehlungen: jeden Tag eine neue Zufallsauswahl, die die von Hand gesetzten auffüllt. */
	let data = $state<AutoPicksState | null>(null);
	let enabled = $state(true);
	let count = $state(7);
	let minInstalls = $state(300);
	let dirty = $state(false);
	let busy = $state(false);
	let info = $state('');
	let error = $state('');

	async function load() {
		try {
			data = await api.get<AutoPicksState>('/admin/store/auto-picks');
			if (!dirty) {
				enabled = data.settings.auto_enabled;
				count = data.settings.pick_count;
				minInstalls = data.settings.min_installs;
			}
		} catch {
			error = t('Die automatischen Empfehlungen konnten nicht geladen werden.');
		}
	}

	async function act(fn: () => Promise<unknown>, done: string) {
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
	const save = () =>
		act(async () => {
			await api.put('/admin/store/auto-picks', { auto_enabled: enabled, pick_count: count, min_installs: minInstalls });
			dirty = false;
		}, t('Gespeichert.'));
	const reroll = () => act(() => api.post('/admin/store/auto-picks/reroll', {}), t('Für heute gibt es eine neue Auswahl.'));

	onMount(load);
</script>

<section class="glass-card box" aria-labelledby="ap-h">
	<h3 id="ap-h">{t('Automatische Empfehlungen')}</h3>
	<p class="sub">
		{t('Der Hub wählt jeden Tag zufällig Module aus den vorhandenen und füllt damit den Slider auf. Von Hand gesetzte Empfehlungen (unten) stehen immer vorn und zählen mit. Die Auswahl bleibt den ganzen Tag gleich und wechselt um Mitternacht. Es kommen nur Module in Frage, die zu Drupal 11 oder 12 passen, eine Zusammenfassung haben und deren Sicherheitsabdeckung nicht entzogen ist, höchstens zwei je Kategorie.')}
	</p>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	{#if data}
		<label class="check"><input type="checkbox" bind:checked={enabled} onchange={() => (dirty = true)} /> {t('Jeden Tag automatisch Empfehlungen ergänzen')}</label>
		<div class="row">
			<label>{t('Empfehlungen insgesamt (1 bis 10)')} <input class="input num" type="number" min="1" max="10" bind:value={count} oninput={() => (dirty = true)} /></label>
			<label>{t('Mindestens so viele Installs')} <input class="input num" type="number" min="0" bind:value={minInstalls} oninput={() => (dirty = true)} /></label>
			<button class="btn btn-primary" onclick={save} disabled={busy || !dirty}><Save class="icon-sm" strokeWidth={1.5} /> {t('Speichern')}</button>
			<button class="btn btn-glass" onclick={reroll} disabled={busy || !data.settings.auto_enabled}><Dices class="icon-sm" strokeWidth={1.5} /> {t('Neu würfeln')}</button>
		</div>
		<p class="sub">
			{#if !data.settings.auto_enabled}
				{t('Aus: Im Slider stehen nur die Empfehlungen, die du von Hand gesetzt hast.')}
			{:else if data.today.length}
				{t('Heute zusätzlich zu den {m} von Hand gesetzten:', { m: data.manual })}
			{:else}
				{t('Heute werden keine ergänzt: Von Hand sind schon genug gesetzt oder es gibt kein passendes Modul.')}
			{/if}
		</p>
		{#if data.today.length}
			<ol class="today">
				{#each data.today as p (p.machine_name)}<li><span class="nm">{p.title}</span> <span class="sub">{p.machine_name}</span></li>{/each}
			</ol>
		{/if}
	{:else if !error}
		<p class="sub">{t('Lade …')}</p>
	{/if}
</section>

<style>
	.box { padding: 1.25rem; margin-bottom: 1.25rem; display: grid; gap: 0.7rem; }
	h3 { margin: 0; font-size: 1.05rem; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); margin: 0; max-width: 46rem; }
	.check { display: flex; gap: 0.5rem; align-items: center; }
	.row { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: end; }
	.row label { display: grid; gap: 0.2rem; font-size: 0.85rem; color: var(--text-secondary); }
	.num { width: 8rem; }
	.today { margin: 0; padding-left: 1.4rem; display: grid; gap: 0.2rem; }
	.nm { font-weight: 600; }
	.msg { padding: 0.5rem 0.9rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
