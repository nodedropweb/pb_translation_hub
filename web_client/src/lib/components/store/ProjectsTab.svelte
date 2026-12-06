<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { Search } from '@lucide/svelte';
	import { api } from '#lib/api/client.js';
	import type { Language } from '#lib/api/types.js';
	import ProjectEditor from './ProjectEditor.svelte';

	let { languages, selected, onSelect }: { languages: Language[]; selected: string; onSelect: (name: string) => void } = $props();

	interface Hit {
		id: string;
		attributes: { title: string; field_project_machine_name: string };
	}

	let query = $state('');
	let hits = $state<Hit[]>([]);
	let searching = $state(false);
	let error = $state('');
	let timer: ReturnType<typeof setTimeout>;
	let controller: AbortController | undefined;

	function onInput() {
		clearTimeout(timer);
		timer = setTimeout(run, 300);
	}
	async function run() {
		controller?.abort();
		const q = query.trim();
		if (q.length < 2) {
			hits = [];
			return;
		}
		controller = new AbortController();
		searching = true;
		error = '';
		try {
			const r = await api.get<{ data: Hit[] }>('/projects', { query: { search: q, limit: 15, langcode: 'en' }, signal: controller.signal });
			hits = r.data;
		} catch (e) {
			if ((e as Error).name !== 'AbortError') error = t('Die Suche ist fehlgeschlagen.');
		} finally {
			searching = false;
		}
	}
</script>

{#if selected}
	<ProjectEditor name={selected} {languages} onClose={() => onSelect('')} />
{:else}
	<section aria-labelledby="prj-h">
		<h2 id="prj-h">{t('Projekte')}</h2>
		<p class="intro">{t('Suche ein Modul und pflege seine Projektverantwortlichen, Unterstützer, Links, Bilder und den Kurztext. Beliebte Projekte mit Lücken findest du unter „Lücken“.')}</p>
		<div class="search">
			<Search class="icon search-icon" strokeWidth={1.5} />
			<input class="input" type="search" bind:value={query} oninput={onInput} placeholder={t('Modul suchen, z. B. metatag …')} aria-label={t('Projekt suchen')} />
		</div>
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		{#if searching}<p class="hint">{t('Suche …')}</p>{/if}
		<ul class="list">
			{#each hits as h (h.id)}
				<li>
					<button class="glass-card item" onclick={() => onSelect(h.attributes.field_project_machine_name)}>
						<span class="nm">{h.attributes.title}</span>
						<span class="mn">{h.attributes.field_project_machine_name}</span>
					</button>
				</li>
			{/each}
		</ul>
		{#if !searching && query.trim().length >= 2 && hits.length === 0 && !error}<p class="hint">{t('Nichts gefunden.')}</p>{/if}
	</section>
{/if}

<style>
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	.search { position: relative; }
	.search :global(.search-icon) { position: absolute; left: 1rem; top: 50%; translate: 0 -50%; z-index: 1; color: var(--text-secondary); pointer-events: none; }
	.search .input { padding-left: 2.8rem; }
	.list { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 0.5rem; }
	.item { width: 100%; display: flex; justify-content: space-between; gap: 1rem; padding: 0.8rem 1.25rem; text-align: left; cursor: pointer; color: inherit; font: inherit; border: 0; }
	.item:hover, .item:focus-visible { outline: 2px solid var(--accent-primary); }
	.nm { font-weight: 600; }
	.mn { color: var(--text-muted); }
	.hint { color: var(--text-muted); margin-top: 0.75rem; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-top: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
</style>
