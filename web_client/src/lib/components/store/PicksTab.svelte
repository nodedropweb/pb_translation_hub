<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { Plus, ArrowUp, ArrowDown, Trash2 } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { Language, StorePick } from '#lib/api/types.js';
	import AutoPicksCard from './AutoPicksCard.svelte';

	let { languages }: { languages: Language[] } = $props();

	let picks = $state<StorePick[]>([]);
	let lang = $state('en');
	let loading = $state(true);
	let saving = $state(false);
	let error = $state('');
	let saved = $state(false);
	let newName = $state('');
	/** Stand, wie er auf dem Server gespeichert ist (zum Erkennen ungespeicherter Änderungen). */
	let original = $state('[]');

	const serialize = () =>
		JSON.stringify(picks.map((p) => ({ machine_name: p.machine_name, banner_url: p.banner_url || null, active: p.active, texts: p.texts })));
	const dirty = $derived(!loading && serialize() !== original);

	// Auswahl nicht stillschweigend verlieren: beim Wechsel des Reiters oder dem Schließen der Seite nachfragen.
	beforeNavigate(({ cancel }) => {
		if (dirty && !confirm(t('Die Empfehlungen sind noch nicht gespeichert. Seite trotzdem verlassen?'))) cancel();
	});
	function warnUnload(e: BeforeUnloadEvent) {
		if (dirty) e.preventDefault();
	}

	async function load() {
		loading = true;
		error = '';
		try {
			picks = (await api.get<{ picks: StorePick[] }>('/admin/store/picks')).picks;
			original = serialize();
		} catch {
			error = t('Die Empfehlungen konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	function field(p: StorePick, key: 'headline' | 'text'): string {
		return p.texts[lang]?.[key] ?? '';
	}
	function setField(p: StorePick, key: 'headline' | 'text', value: string) {
		const current = p.texts[lang] ?? { headline: '', text: '' };
		p.texts[lang] = { ...current, [key]: value };
		saved = false;
	}

	function add() {
		const name = newName.trim().toLowerCase();
		if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) {
			error = t('Ein Modulname besteht aus Kleinbuchstaben, Ziffern und Unterstrichen und beginnt mit einem Buchstaben.');
			return;
		}
		if (picks.some((p) => p.machine_name === name)) {
			error = t('Dieses Modul ist schon in der Liste.');
			return;
		}
		error = '';
		picks.push({ machine_name: name, banner_url: null, active: true, texts: {} });
		newName = '';
		saved = false;
	}
	function move(i: number, by: number) {
		const j = i + by;
		if (j < 0 || j >= picks.length) return;
		[picks[i], picks[j]] = [picks[j], picks[i]];
		saved = false;
	}
	function remove(i: number) {
		picks.splice(i, 1);
		saved = false;
	}

	async function save() {
		saving = true;
		error = '';
		saved = false;
		try {
			await api.put('/admin/store/picks', {
				picks: picks.map((p) => ({
					machine_name: p.machine_name,
					banner_url: p.banner_url || null,
					active: p.active,
					texts: p.texts
				}))
			});
			saved = true;
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}

	async function discard() {
		saved = false;
		await load();
	}

	onMount(load);
</script>

<svelte:window onbeforeunload={warnUnload} />

<section aria-labelledby="picks-h">
	<h2 id="picks-h">{t('Empfehlungen im Slider')}</h2>
	<AutoPicksCard />
	<p class="intro">
		{t('Die Module ganz oben im Store, in dieser Reihenfolge (höchstens 12). Überschrift und Text gibt es je Sprache; fehlt eine Sprache, zeigt der Store den englischen Text. Modulnamen, Bilder und Reihenfolge gelten für alle Sprachen.')}
	</p>

	<div class="toolbar">
		<label class="label" for="picks-lang">{t('Text bearbeiten in')}</label>
		<select id="picks-lang" class="select" bind:value={lang}>
			{#each languages as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
		</select>
		<form class="add" onsubmit={(e) => { e.preventDefault(); add(); }}>
			<input class="input" bind:value={newName} placeholder={t('Modulname, z. B. metatag')} aria-label={t('Modulname hinzufügen')} />
			<button class="btn btn-glass" disabled={!newName.trim() || picks.length >= 12}><Plus class="icon-sm" strokeWidth={1.5} /> {t('Hinzufügen')}</button>
		</form>
	</div>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if saved}<p class="msg ok" role="status">{t('Gespeichert.')}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
	{:else if picks.length === 0}
		<p class="empty">{t('Noch keine Empfehlungen. Der Store zeigt dann den Slider nicht (oder die Module aus seinen Einstellungen).')}</p>
	{:else}
		<ol class="list">
			{#each picks as p, i (p.machine_name)}
				<li class="glass-card item">
					<div class="head">
						<strong class="name">{i + 1}. {p.machine_name}</strong>
						<label class="check"><input type="checkbox" bind:checked={p.active} onchange={() => (saved = false)} /> {t('aktiv')}</label>
						<div class="acts">
							<button class="btn btn-ghost btn-icon" onclick={() => move(i, -1)} disabled={i === 0} aria-label={t('Nach oben')}><ArrowUp class="icon" strokeWidth={1.5} /></button>
							<button class="btn btn-ghost btn-icon" onclick={() => move(i, 1)} disabled={i === picks.length - 1} aria-label={t('Nach unten')}><ArrowDown class="icon" strokeWidth={1.5} /></button>
							<button class="btn btn-ghost btn-icon" onclick={() => remove(i)} aria-label={t('Entfernen')}><Trash2 class="icon" strokeWidth={1.5} /></button>
						</div>
					</div>
					<div class="field">
						<label class="label" for={`pk-b-${i}`}>{t('Banner-Bild (https, für alle Sprachen)')}</label>
						<input id={`pk-b-${i}`} class="input" type="url" bind:value={p.banner_url} oninput={() => (saved = false)} />
					</div>
					<div class="field">
						<label class="label" for={`pk-h-${i}`}>{t('Überschrift (')}{lang})</label>
						<input id={`pk-h-${i}`} class="input" maxlength="190" value={field(p, 'headline')} oninput={(e) => setField(p, 'headline', e.currentTarget.value)} />
					</div>
					<div class="field">
						<label class="label" for={`pk-t-${i}`}>{t('Text (')}{lang})</label>
						<textarea id={`pk-t-${i}`} class="input" rows="2" maxlength="500" value={field(p, 'text')} oninput={(e) => setField(p, 'text', e.currentTarget.value)}></textarea>
					</div>
				</li>
			{/each}
		</ol>
	{/if}

	{#if !loading}
	<div class="savebar glass-card" class:dirty role="status" aria-live="polite">
		<span class="state">
			{#if dirty}<strong>{t('Ungespeicherte Änderungen.')}</strong> {t('Die Empfehlungen erscheinen im Store erst nach dem Speichern.')}{:else if saved}{t('Alles gespeichert.')}{:else}{t('Keine Änderungen.')}{/if}
		</span>
		<span class="btns">
			{#if dirty}<button class="btn btn-ghost" onclick={discard} disabled={saving}>{t('Verwerfen')}</button>{/if}
			<button class="btn btn-primary" onclick={save} disabled={saving || !dirty}>{saving ? t('Speichern …') : t('Empfehlungen speichern')}</button>
		</span>
	</div>
	{/if}
</section>

<style>
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	.toolbar { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: end; margin-bottom: 1rem; }
	.add { display: flex; gap: 0.5rem; flex: 1 1 16rem; }
	.add .input { flex: 1; }
	.select { min-height: 44px; background: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 0 1.2rem; font: 500 0.95rem var(--font-body); }
	.select option { color: #111; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
	.item { padding: 1rem 1.25rem; display: grid; gap: 0.75rem; }
	.head { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
	.name { flex: 1; min-width: 8rem; }
	.acts { display: flex; gap: 0.25rem; }
	.check { display: flex; gap: 0.4rem; align-items: center; font-size: 0.9rem; }
	.field { display: grid; gap: 0.25rem; }
	.savebar { position: sticky; bottom: 0.75rem; z-index: 5; margin-top: 1rem; padding: 0.75rem 1.25rem; display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; justify-content: space-between; }
	.savebar.dirty { border-color: var(--accent-primary); box-shadow: 0 0 0 2px var(--accent-primary); }
	.state { font-size: 0.9rem; }
	.btns { display: flex; gap: 0.5rem; }
	.sk { height: 200px; }
	.empty { text-align: center; padding: 2rem 0; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-bottom: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
