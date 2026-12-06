<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Search, Pencil, Trash2, X, ExternalLink, Plus } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { StoreOrg } from '#lib/api/types.js';
	import OrgDialog from './OrgDialog.svelte';

	/** Alle Organisationen: die automatisch gefundenen und die von Hand angelegten. Suchen, filtern, bearbeiten, schützen. */
	const PAGE = 50;
	const isAdmin = $derived(auth.user?.role === 'admin');
	const nf = new Intl.NumberFormat(i18n.bcp47);

	let orgs = $state<StoreOrg[]>([]);
	let total = $state(0);
	let search = $state('');
	let source = $state('');
	let sort = $state('projects');
	let noLogo = $state(false);
	let lockedOnly = $state(false);
	let loading = $state(true);
	let loadingMore = $state(false);
	let error = $state('');
	let confirm = $state<number | null>(null);
	let dlg: OrgDialog | undefined = $state();
	let timer: ReturnType<typeof setTimeout> | undefined;

	function query(offset: number) {
		return { search, source, sort, offset, limit: PAGE, ...(noLogo ? { logo: 'missing' } : {}), ...(lockedOnly ? { locked: '1' } : {}) };
	}

	async function load() {
		loading = true;
		error = '';
		try {
			const r = await api.get<{ organizations: StoreOrg[]; total: number }>('/admin/store/orgs', { query: query(0) });
			orgs = r.organizations;
			total = r.total;
		} catch {
			error = t('Die Organisationen konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function more() {
		loadingMore = true;
		try {
			const r = await api.get<{ organizations: StoreOrg[]; total: number }>('/admin/store/orgs', { query: query(orgs.length) });
			orgs = [...orgs, ...r.organizations];
			total = r.total;
		} catch {
			error = t('Die Organisationen konnten nicht geladen werden.');
		} finally {
			loadingMore = false;
		}
	}

	function onSearch() {
		clearTimeout(timer);
		timer = setTimeout(load, 250);
	}

	async function remove(id: number) {
		try {
			await api.delete(`/admin/store/orgs/${id}`);
			confirm = null;
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Löschen fehlgeschlagen.');
		}
	}

	onMount(load);
</script>

<section aria-labelledby="org-h">
	<h2 id="org-h">{t('Organisationen')}</h2>
	<p class="intro">
		{t('Hier stehen alle Organisationen, die auf drupal.org als Unterstützer von Projekten eingetragen sind (automatisch gefunden) und die, die du von Hand angelegt hast. Wenn du eine automatisch gefundene bearbeitest, wird sie „von Hand“ und der Lauf überschreibt sie nicht mehr. „Geschützt“ sichert sie zusätzlich.')}
	</p>

	<div class="toolbar">
		<div class="search">
			<Search class="search-icon" strokeWidth={1.5} />
			<input class="input" type="search" placeholder={t('Name suchen …')} bind:value={search} oninput={onSearch} aria-label={t('Organisationen durchsuchen')} />
		</div>
		<select class="input sel" bind:value={source} onchange={load} aria-label={t('Quelle')}>
			<option value="">{t('Alle Quellen')}</option>
			<option value="scraped">{t('Automatisch gefunden')}</option>
			<option value="manual">{t('Von Hand')}</option>
		</select>
		<select class="input sel" bind:value={sort} onchange={load} aria-label={t('Sortierung')}>
			<option value="projects">{t('Meiste Projekte zuerst')}</option>
			<option value="name">{t('Nach Name')}</option>
		</select>
		<label class="check"><input type="checkbox" bind:checked={noLogo} onchange={load} /> {t('Ohne Logo')}</label>
		<label class="check"><input type="checkbox" bind:checked={lockedOnly} onchange={load} /> {t('Nur geschützte')}</label>
		<button class="btn btn-glass" onclick={() => dlg?.open()}><Plus class="icon-sm" strokeWidth={1.5} /> {t('Organisation')}</button>
	</div>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
	{:else}
		<p class="count">{t('{n} Organisationen', { n: nf.format(total) })}</p>
		{#if orgs.length === 0}<p class="empty">{t('Keine Organisationen gefunden.')}</p>{/if}
		<ul class="list">
			{#each orgs as o (o.id)}
				<li class="glass-card item">
					<span class="logo">{#if o.logo_url}<img src={o.logo_url} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}</span>
					<div class="main">
						<span class="nm">{o.name}</span>
						<span class="sub">
							{t('{n} Projekte', { n: nf.format(o.projects ?? 0) })} · {o.source === 'manual' ? t('von Hand') : t('automatisch gefunden')}{o.locked ? t(' · geschützt') : ''}{o.logo_url ? '' : t(' · ohne Logo')}
						</span>
						<span class="links">
							{#if o.url}<a href={o.url} target="_blank" rel="noopener noreferrer">{o.url.replace('https://www.', '').replace('https://', '')} <ExternalLink class="icon-sm" strokeWidth={1.5} /></a>{/if}
						</span>
					</div>
					<div class="acts">
						{#if confirm === o.id}
							<button class="btn btn-primary" onclick={() => remove(o.id)}>{t('Löschen')}</button>
							<button class="btn btn-ghost btn-icon" onclick={() => (confirm = null)} aria-label={t('Abbrechen')}><X class="icon" strokeWidth={1.5} /></button>
						{:else}
							<button class="btn btn-ghost btn-icon" onclick={() => dlg?.open(o)} aria-label={t('{name} bearbeiten', { name: o.name })}><Pencil class="icon" strokeWidth={1.5} /></button>
							{#if isAdmin}<button class="btn btn-ghost btn-icon" onclick={() => (confirm = o.id)} aria-label={t('{name} löschen', { name: o.name })}><Trash2 class="icon" strokeWidth={1.5} /></button>{/if}
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		{#if orgs.length < total}
			<button class="btn btn-glass more" onclick={more} disabled={loadingMore}>{t('Weitere laden ({n} von {total})', { n: nf.format(orgs.length), total: nf.format(total) })}</button>
		{/if}
	{/if}
</section>

<OrgDialog bind:this={dlg} onSaved={load} />

<style>
	.intro { color: var(--text-secondary); max-width: 46rem; margin: 0.25rem 0 1rem; }
	.toolbar { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; }
	.search { position: relative; flex: 1 1 16rem; }
	.search :global(.search-icon) { position: absolute; left: 1rem; top: 50%; translate: 0 -50%; z-index: 1; color: var(--text-secondary); pointer-events: none; }
	.search .input { padding-left: 2.8rem; }
	.sel { width: auto; }
	.check { display: flex; gap: 0.4rem; align-items: center; font-size: 0.9rem; }
	.count { color: var(--text-secondary); font-size: 0.9rem; margin: 1rem 0 0.5rem; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
	.item { display: flex; align-items: center; gap: 1rem; padding: 0.8rem 1.25rem; }
	.logo { flex: none; width: 56px; height: 56px; border-radius: 8px; background: rgba(255, 255, 255, 0.9); display: grid; place-items: center; overflow: hidden; }
	.logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
	.main { display: grid; gap: 0.1rem; min-width: 0; flex: 1; }
	.nm { font-weight: 600; overflow-wrap: anywhere; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); }
	.links a { font-size: 0.85rem; display: inline-flex; gap: 0.25rem; align-items: center; }
	.acts { display: flex; gap: 0.25rem; flex: none; }
	.more { margin-top: 1rem; }
	.sk { height: 240px; }
	.empty { color: var(--text-muted); padding: 0.5rem 0; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-top: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
</style>
