<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { Language } from '#lib/api/types.js';
	import PicksTab from '#lib/components/store/PicksTab.svelte';
	import CategoriesTab from '#lib/components/store/CategoriesTab.svelte';
	import ProjectsTab from '#lib/components/store/ProjectsTab.svelte';
	import PeopleTab from '#lib/components/store/PeopleTab.svelte';
	import OrgsTab from '#lib/components/store/OrgsTab.svelte';
	import GapsTab from '#lib/components/store/GapsTab.svelte';
	import RatingsTab from '#lib/components/store/RatingsTab.svelte';
	import SearchTab from '#lib/components/store/SearchTab.svelte';
	import ScrapeTab from '#lib/components/store/ScrapeTab.svelte';
	import ResourcesTab from '#lib/components/store/ResourcesTab.svelte';
	import DocsTranslateCard from '#lib/components/store/DocsTranslateCard.svelte';
	import DocsEditor from '#lib/components/store/DocsEditor.svelte';
	import ProgressDialog from '#lib/components/store/ProgressDialog.svelte';

	const TABS = [
		{ id: 'gaps', label: t('Lücken') },
		{ id: 'projects', label: t('Projekte') },
		{ id: 'people', label: t('Personen') },
		{ id: 'orgs', label: t('Organisationen') },
		{ id: 'picks', label: t('Empfehlungen') },
		{ id: 'categories', label: t('Kategorien') },
		{ id: 'ratings', label: t('Bewertungen') },
		{ id: 'search', label: t('Suche') },
		{ id: 'docs', label: t('Anwendungsfälle') },
		{ id: 'scrape', label: t('Läufe') },
		{ id: 'resources', label: t('Ressourcen') }
	] as const;
	type TabId = (typeof TABS)[number]['id'];

	const canEdit = $derived(auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer');
	const tab = $derived<TabId>(TABS.some((t) => t.id === page.url.searchParams.get('tab')) ? (page.url.searchParams.get('tab') as TabId) : 'gaps');
	const project = $derived(page.url.searchParams.get('project') ?? '');

	let languages = $state<Language[]>([{ code: 'en', name: 'English' }]);

	function go(next: TabId, projectName = '') {
		const q = new URLSearchParams();
		q.set('tab', next);
		if (projectName) q.set('project', projectName);
		goto(`/store?${q}`);
	}

	onMount(async () => {
		try {
			const l = await api.get<Language[]>('/languages');
			languages = [{ code: 'en', name: 'English' }, ...l.filter((x) => x.code !== 'en')];
		} catch {
			/* nur Englisch */
		}
	});
</script>

<svelte:head><title>{t('Store-Daten · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Store-Daten')}</h1>
		<p>
			{t('Daten für das Drupal-Modul „Store“, die drupal.org nicht liefert: Empfehlungen, Projektverantwortliche, Unterstützer, Links und Kurztexte. Namen, Links und Bilder gelten in allen Sprachen gleich, nur Texte gibt es je Sprache.')}
		</p>
	</div>

	{#if !auth.user}
		<p class="empty">{t('Bitte melde dich an.')}</p>
	{:else if !canEdit}
		<p class="empty">{t('Diesen Bereich dürfen Reviewer und Admins bearbeiten.')}</p>
	{:else}
		<div class="progress-row"><ProgressDialog /></div>
		<div class="tabs" role="tablist" aria-label={t('Store-Daten')}>
			{#each TABS.filter((x) => x.id !== 'resources' || auth.user?.role === 'admin') as t (t.id)}
				<button role="tab" class="tab" class:active={tab === t.id} aria-selected={tab === t.id} onclick={() => go(t.id)}>{t.label}</button>
			{/each}
		</div>
		<div class="panel" role="tabpanel">
			{#if tab === 'gaps'}
				<GapsTab onEdit={(name) => go('projects', name)} />
			{:else if tab === 'projects'}
				<ProjectsTab {languages} selected={project} onSelect={(name) => go('projects', name)} />
			{:else if tab === 'people'}
				<PeopleTab />
			{:else if tab === 'orgs'}
				<OrgsTab />
			{:else if tab === 'picks'}
				<PicksTab {languages} />
			{:else if tab === 'ratings'}
				<RatingsTab />
			{:else if tab === 'search'}
				<SearchTab {languages} />
			{:else if tab === 'docs'}
				<DocsTranslateCard {languages} />
				<DocsEditor {languages} />
			{:else if tab === 'scrape'}
				<ScrapeTab />
			{:else if tab === 'resources'}
				<ResourcesTab />
			{:else}
				<CategoriesTab {languages} />
			{/if}
		</div>
	{/if}
</div>

<style>
	.page { max-width: 920px; margin: 0 auto; padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem; display: grid; gap: 1.25rem; }
	.head p { color: var(--text-secondary); max-width: 44rem; margin-top: 0.4rem; }
	.progress-row { display: flex; justify-content: flex-end; margin-bottom: -0.5rem; }
	.tabs { display: flex; gap: 0.4rem; flex-wrap: wrap; }
	.tab { min-height: 44px; padding: 0 1.2rem; border-radius: var(--radius-pill); background: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); font: 600 0.95rem var(--font-body); cursor: pointer; }
	.tab:hover { border-color: var(--accent-primary); }
	.tab.active { background: var(--accent-primary); color: #1a1208; border-color: transparent; }
	.empty { text-align: center; padding: 2rem 0; color: var(--text-muted); }
</style>
