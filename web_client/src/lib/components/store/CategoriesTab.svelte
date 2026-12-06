<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { CategoryTerm, Language } from '#lib/api/types.js';

	let { languages }: { languages: Language[] } = $props();

	let lang = $state('en');
	let categories = $state<CategoryTerm[]>([]);
	let texts = $state<Record<string, string>>({});
	let original = $state<Record<string, string>>({});
	let loading = $state(true);
	let saving = $state(false);
	let error = $state('');
	let saved = $state(false);

	const changed = $derived(Object.keys(texts).filter((id) => (texts[id] ?? '') !== (original[id] ?? '')));

	async function load() {
		loading = true;
		error = '';
		saved = false;
		try {
			const [cats, existing] = await Promise.all([
				api.get<{ data: CategoryTerm[] }>('/categories', { query: { langcode: lang } }),
				api.get<Record<string, string>>('/store/category-texts', { query: { langcode: lang, exact: 1 } })
			]);
			categories = cats.data;
			texts = Object.fromEntries(categories.map((c) => [c.id, existing[c.id] ?? '']));
			original = { ...texts };
		} catch {
			error = t('Die Kategorien konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function save() {
		saving = true;
		error = '';
		saved = false;
		try {
			const body: Record<string, string> = {};
			for (const id of changed) body[id] = texts[id] ?? '';
			await api.put('/admin/store/category-texts', { langcode: lang, texts: body });
			original = { ...texts };
			saved = true;
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}

	onMount(load);
</script>

<section aria-labelledby="cat-h">
	<h2 id="cat-h">{t('Beschreibungen der Kategorien')}</h2>
	<p class="intro">
		{t('Ein bis zwei Sätze zu jeder Kategorie, sie erscheinen auf den Kacheln im Store. Leer lassen heißt: keine Beschreibung. Fehlt eine Sprache, zeigt der Store den englischen Text. Die Kategorienamen selbst übersetzt ihr auf der Seite „Kategorien“.')}
	</p>
	<div class="toolbar">
		<label class="label" for="cat-lang">{t('Sprache')}</label>
		<select id="cat-lang" class="select" bind:value={lang} onchange={load}>
			{#each languages as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
		</select>
		<button class="btn btn-primary" onclick={save} disabled={saving || changed.length === 0}>
			{saving ? t('Speichern …') : changed.length ? (changed.length === 1 ? t('1 Änderung speichern') : t('{n} Änderungen speichern', { n: changed.length })) : t('Keine Änderungen')}
		</button>
	</div>
	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if saved}<p class="msg ok" role="status">{t('Gespeichert.')}</p>{/if}
	{#if loading}
		<div class="skeleton sk"></div>
	{:else}
		<ul class="list">
			{#each categories as c (c.id)}
				<li class="glass-card item">
					<label class="label" for={`ct-${c.id}`}>
						{c.attributes.name}
						{#if lang !== 'en' && c.meta?.translated_name}<span class="tr">({c.meta.translated_name})</span>{/if}
					</label>
					<textarea id={`ct-${c.id}`} class="input" rows="2" maxlength="500" bind:value={texts[c.id]} oninput={() => (saved = false)}></textarea>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	.toolbar { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-bottom: 1rem; }
	.select { min-height: 44px; background: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 0 1.2rem; font: 500 0.95rem var(--font-body); }
	.select option { color: #111; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
	.item { padding: 1rem 1.25rem; display: grid; gap: 0.4rem; }
	.tr { color: var(--text-muted); font-weight: 400; }
	.sk { height: 240px; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-bottom: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
