<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Search, EyeOff, Eye } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { StoreRatings } from '#lib/api/types.js';

	let data = $state<StoreRatings | null>(null);
	let name = $state('');
	let hiddenOnly = $state(false);
	let loading = $state(true);
	let error = $state('');
	let info = $state('');
	let timer: ReturnType<typeof setTimeout>;

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const when = (iso: string) => new Date(iso).toLocaleString(i18n.bcp47, { dateStyle: 'short', timeStyle: 'short' });
	const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

	async function load() {
		loading = true;
		error = '';
		try {
			data = await api.get<StoreRatings>('/admin/store/ratings', { query: { machine_name: name.trim().toLowerCase(), hidden: hiddenOnly ? 1 : 0, limit: 100 } });
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die Bewertungen konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}
	function onInput() {
		clearTimeout(timer);
		timer = setTimeout(load, 350);
	}

	async function hide(machineName: string, siteHash: string, hidden: boolean) {
		info = '';
		error = '';
		try {
			await api.post('/admin/store/ratings/hide', { machine_name: machineName, site_hash: siteHash, hidden });
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Aktion fehlgeschlagen.');
		}
	}
	async function hideSite(siteHash: string, hidden: boolean) {
		info = '';
		error = '';
		try {
			const r = await api.post<{ affected: number }>('/admin/store/ratings/hide-site', { site_hash: siteHash, hidden });
			info = (r.affected === 1 ? (hidden ? t('1 Stimme dieser Seite ausgeblendet.') : t('1 Stimme dieser Seite wieder eingeblendet.')) : (hidden ? t('{n} Stimmen dieser Seite ausgeblendet.', { n: r.affected }) : t('{n} Stimmen dieser Seite wieder eingeblendet.', { n: r.affected })));
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Aktion fehlgeschlagen.');
		}
	}

	onMount(load);
</script>

<section aria-labelledby="rt-h">
	<h2 id="rt-h">{t('Bewertungen')}</h2>
	<p class="intro">
		{t('Seiten, die den Store nutzen, können Module mit 1 bis 5 Sternen bewerten, eine Stimme je Seite und Modul. Der Durchschnitt erscheint im Store erst ab')} {data?.min_votes ?? 5} {t('Stimmen. Hier siehst du die letzten Stimmen und kannst auffällige ausblenden. Die Seiten sind nur an einer zufälligen Kennung zu erkennen (hier die ersten Zeichen davon), nicht an Name oder Adresse.')}
	</p>

	{#if data}
		<p class="totals">
			{nf.format(data.totals.votes)} {t('Stimmen von')} {nf.format(data.totals.sites)} {t('Seiten für')} {nf.format(data.totals.modules)} {t('Module ·')} {nf.format(data.totals.hidden)} {t('ausgeblendet')}
		</p>
		{#if data.top.length}
			<h3>{t('Am meisten bewertet')}</h3>
			<ul class="top">
				{#each data.top as row (row.machine_name)}
					<li><button class="chip" onclick={() => { name = row.machine_name; load(); }}>{row.machine_name} · {row.votes} {t('Stimmen · Ø')} {row.average}</button></li>
				{/each}
			</ul>
		{/if}
	{/if}

	<div class="toolbar">
		<div class="search">
			<Search class="icon search-icon" strokeWidth={1.5} />
			<input class="input" type="search" placeholder={t('Modulname filtern …')} bind:value={name} oninput={onInput} aria-label={t('Nach Modul filtern')} />
		</div>
		<label class="check"><input type="checkbox" bind:checked={hiddenOnly} onchange={load} /> {t('nur ausgeblendete')}</label>
	</div>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	{#if loading && !data}
		<div class="skeleton sk"></div>
	{:else if data && data.ratings.length === 0}
		<p class="empty">{t('Keine Stimmen gefunden.')}</p>
	{:else if data}
		<ul class="list">
			{#each data.ratings as r (r.machine_name + r.site_hash)}
				<li class="glass-card item" class:muted={r.hidden}>
					<div class="main">
						<span class="nm">{r.machine_name} <span class="st" aria-label={t('{n} von 5 Sternen', { n: r.stars })}>{stars(r.stars)}</span></span>
						<span class="sub">{t('Seite')} {r.site} · {when(r.updated_at)}{r.hidden ? ' · ausgeblendet' : ''}</span>
					</div>
					<div class="acts">
						<button class="btn btn-ghost" onclick={() => hide(r.machine_name, r.site_hash, !r.hidden)} aria-label={r.hidden ? t('Stimme wieder einblenden') : t('Stimme ausblenden')}>
							{#if r.hidden}<Eye class="icon-sm" strokeWidth={1.5} /> {t('Einblenden')}{:else}<EyeOff class="icon-sm" strokeWidth={1.5} /> {t('Ausblenden')}{/if}
						</button>
						<button class="btn btn-ghost" onclick={() => hideSite(r.site_hash, !r.hidden)} title={t('Alle Stimmen dieser Seite')}>
							{r.hidden ? t('Alle dieser Seite einblenden') : t('Alle dieser Seite ausblenden')}
						</button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	.totals { font-weight: 600; margin-bottom: 0.5rem; }
	h3 { margin: 1rem 0 0.5rem; font-size: 1.05rem; }
	.top { list-style: none; margin: 0 0 1rem; padding: 0; display: flex; flex-wrap: wrap; gap: 0.4rem; }
	.chip { padding: 0.3rem 0.8rem; border-radius: var(--radius-pill); background: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); font: 600 0.85rem var(--font-body); cursor: pointer; }
	.chip:hover { border-color: var(--accent-primary); }
	.toolbar { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; margin-bottom: 1rem; }
	.search { position: relative; flex: 1 1 16rem; }
	.search :global(.search-icon) { position: absolute; left: 1rem; top: 50%; translate: 0 -50%; z-index: 1; color: var(--text-secondary); pointer-events: none; }
	.search .input { padding-left: 2.8rem; }
	.check { display: flex; gap: 0.4rem; align-items: center; font-size: 0.9rem; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
	.item { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.7rem 1.25rem; flex-wrap: wrap; }
	.item.muted { opacity: 0.6; }
	.main { display: grid; gap: 0.1rem; min-width: 0; }
	.nm { font-weight: 600; }
	.st { color: var(--accent-primary); letter-spacing: 0.1em; margin-left: 0.5rem; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); }
	.acts { display: flex; gap: 0.25rem; flex-wrap: wrap; }
	.sk { height: 200px; }
	.empty { color: var(--text-muted); padding: 1rem 0; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-bottom: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
