<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount, tick, untrack } from 'svelte';
	import { Search, Sparkles } from '@lucide/svelte';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { reviewCount } from '#lib/state/reviewCount.svelte.js';
	import { api } from '#lib/api/client.js';
	import AiTranslateDialog from '#lib/components/AiTranslateDialog.svelte';
	import {
		toListItem,
		type FilterCounts,
		type FilterId,
		type Language,
		type ProjectListItem,
		type ProjectsResponse
	} from '#lib/api/types.js';

	const PAGE_SIZE = 50;

	const FILTERS: { id: FilterId; label: string }[] = [
		{ id: 'all', label: t('Alle') },
		{ id: 'missing', label: t('Fehlend') },
		{ id: 'review', label: t('Review') },
		{ id: 'stale', label: t('Veraltet') },
		{ id: 'released', label: t('Freigegeben') },
		{ id: 'translated', label: t('Übersetzt') }
	];
	// Drupal-Version: Das Project Browser-Modul zeigt nur Module, deren Kompatibilitäts-Bereich die Version der
	// jeweiligen Drupal-Seite enthält. Module OHNE Angabe erscheinen dort nie – für Übersetzer also niedrige Priorität.
	const VERSIONS: { id: string; label: string }[] = [
		{ id: '', label: t('Alle Versionen') },
		{ id: '10-12', label: t('Drupal 10–12 (aktuell)') },
		{ id: '12', label: 'Drupal 12' },
		{ id: '11', label: 'Drupal 11' },
		{ id: '10', label: 'Drupal 10' },
		{ id: '9', label: 'Drupal 9' },
		{ id: 'none', label: t('Ohne Versionsangabe') }
	];
	const STATUS_LABEL: Record<string, string> = {
		missing: t('Fehlt'),
		translated: t('Übersetzt'),
		review: t('Im Review'),
		stale: t('Veraltet'),
		released: t('Freigegeben')
	};

	// Alles zusammen, nur Module oder nur Themes. Wie die Version in der Adresse und im Browser gemerkt.
	const TYPES: { id: string; label: string }[] = [
		{ id: '', label: t('Alle') },
		{ id: 'module', label: t('Module') },
		{ id: 'theme', label: t('Themes') }
	];
	const VALID_TYPE = TYPES.map((x) => x.id);

	let langcode = $state(localStorage.getItem('pb-lang') ?? 'de');
	const VALID: FilterId[] = ['all', 'missing', 'review', 'stale', 'released', 'translated'];
	const urlFilter = (): FilterId => {
		const f = new URL(location.href).searchParams.get('filter') as FilterId | null;
		return f && VALID.includes(f) ? f : 'missing';
	};
	const VALID_CORE = VERSIONS.map((v) => v.id);
	const urlCore = (): string => {
		const v = new URL(location.href).searchParams.get('core');
		if (v !== null) return VALID_CORE.includes(v) ? v : '';
		const saved = localStorage.getItem('pb-core') ?? '';
		return VALID_CORE.includes(saved) ? saved : '';
	};
	const urlType = (): string => {
		const v = new URL(location.href).searchParams.get('type') ?? localStorage.getItem('pb-type') ?? '';
		return VALID_TYPE.includes(v) ? v : '';
	};
	let filter = $state<FilterId>(urlFilter());
	let core = $state<string>(urlCore());
	let type = $state<string>(urlType());
	let noneMissing = $state<number | null>(null);
	let search = $state('');
	let languages = $state<Language[]>([]);
	let counts = $state<FilterCounts | null>(null);

	let items = $state<ProjectListItem[]>([]);
	let total = $state(0);
	let loading = $state(false);
	let error = $state('');

	let sentinel: HTMLDivElement | undefined = $state();
	let controller: AbortController | null = null;
	let searchTimer: ReturnType<typeof setTimeout>;

	const hasMore = $derived(items.length < total);

	// Mehrfach-Übersetzung: Anzahl wählbar (10/25/50/100/eigene), die Namen holt der Dialog vom Server.
	let aiOpen = $state(false);
	/** Lesbarer Filter für den KI-Dialog und die Auftragsliste, z. B. „Fehlend · Drupal 11 · Suche „commerce““ */
	const filterSummary = $derived(
		[
			FILTERS.find((x) => x.id === filter)?.label ?? filter,
			type ? (TYPES.find((x) => x.id === type)?.label ?? '') : '',
			VERSIONS.find((v) => v.id === core)?.label ?? t('Alle Versionen'),
			search.trim() ? t('Suche „{trim}“', { trim: search.trim() }) : ''
		]
			.filter(Boolean)
			.join(' · ')
	);
	const aiAllowed = $derived(filter === 'missing' || filter === 'stale');

	async function load(reset: boolean) {
		// Veraltete Anfrage abbrechen — nur die neueste Antwort zählt.
		controller?.abort();
		controller = new AbortController();
		const signal = controller.signal;

		if (reset) {
			items = [];
			total = 0;
		}
		loading = true;
		error = '';
		try {
			const res = await api.get<ProjectsResponse>('/projects', {
				signal,
				query: {
					limit: PAGE_SIZE,
					offset: reset ? 0 : items.length,
					filter,
					langcode,
					core_version: core,
					type,
					search: search.trim()
				}
			});
			items = reset ? res.data.map(toListItem) : [...items, ...res.data.map(toListItem)];
			total = res.meta.count;
		} catch (e) {
			if ((e as Error).name === 'AbortError') return;
			error = t('Die Projekte konnten nicht geladen werden.');
		} finally {
			if (!signal.aborted) loading = false;
		}
	}

	async function loadCounts() {
		try {
			counts = await api.get<FilterCounts>('/projects/filter-counts', { query: { langcode, core_version: core, type } });
			// Rückstand der Module ohne Versionsangabe (für die Prioritäten-Leiste)
			api.get<FilterCounts>('/projects/filter-counts', { query: { langcode, core_version: 'none', type } })
				.then((c) => (noneMissing = c.missing))
				.catch(() => {});
		} catch {
			/* Zähler sind nice-to-have */
		}
	}

	/** Filter + Version in der Adresse halten → Link, Zurück-Button und Nav „Review“ funktionieren */
	function syncUrl() {
		const q = new URLSearchParams();
		if (filter !== 'missing') q.set('filter', filter);
		if (core) q.set('core', core);
		if (type) q.set('type', type);
		const qs = q.toString();
		replaceState(qs ? `/?${qs}` : '/', {});
	}

	function setFilter(id: FilterId) {
		filter = id;
		syncUrl();
		load(true);
	}

	function setCore(v: string) {
		core = v;
		localStorage.setItem('pb-core', v);
		void reviewCount.refresh(); // die Review-Zahl in der Navigation folgt der Auswahl
		syncUrl();
		load(true);
		loadCounts();
	}

	function setType(v: string) {
		type = v;
		localStorage.setItem('pb-type', v);
		void reviewCount.refresh();
		syncUrl();
		load(true);
		loadCounts();
	}

	/** Klick auf eine Zahl der Prioritäten-Leiste: „Fehlend“ + diese Version */
	function showMissingFor(v: string) {
		filter = 'missing';
		setCore(v);
	}

	// Nav-Link „Review“ (/?filter=review) während man schon auf dem Dashboard ist
	// WICHTIG: reagiert NUR auf Änderungen der Adresse. `filter` wird mit untrack gelesen – sonst würde der
	// Effekt bei jedem Klick auf einen Filter (Auswahl ändert sich, Adresse zieht erst danach nach) die Auswahl
	// sofort auf den alten Adresswert zurücksetzen, und die Ansicht bliebe auf „Fehlend“ hängen.
	$effect(() => {
		const f = page.url.searchParams.get('filter') as FilterId | null;
		const next = f && VALID.includes(f) ? f : 'missing';
		const cv = page.url.searchParams.get('core');
		const tv = page.url.searchParams.get('type');
		untrack(() => {
			const nextCore = cv === null ? core : VALID_CORE.includes(cv) ? cv : '';
			const nextType = tv === null ? type : VALID_TYPE.includes(tv) ? tv : '';
			if (next !== filter || nextCore !== core || nextType !== type) {
				filter = next;
				core = nextCore;
				type = nextType;
				load(true);
				loadCounts();
			}
		});
	});
	function onSearch() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => load(true), 250);
	}
	function onLang() {
		localStorage.setItem('pb-lang', langcode);
		void reviewCount.refresh();
		load(true);
		loadCounts();
	}

	onMount(() => {
		api.get<Language[]>('/languages').then((l) => (languages = l)).catch(() => {});
		loadCounts();
		load(true);
	});

	// Unendliches Nachladen: Sentinel unter der Liste beobachten.
	$effect(() => {
		if (!sentinel) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries[0].isIntersecting && hasMore && !loading) load(false);
			},
			{ rootMargin: '600px' }
		);
		io.observe(sentinel);
		return () => io.disconnect();
	});

	const fmt = new Intl.NumberFormat(i18n.bcp47);
</script>

<svelte:head><title>{t('Dashboard · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Projekt-Beschreibungen')}</h1>
		<p>{type === 'theme' ? t('Übersetzung der Drupal-Theme-Beschreibungen in die Zielsprache.') : t('Übersetzung der Drupal-Modulbeschreibungen in die Zielsprache.')}</p>
	</div>

	<div class="types" role="group" aria-label={t('Art der Projekte')}>
		{#each TYPES as x (x.id)}
			<button type="button" aria-pressed={type === x.id} class:on={type === x.id} onclick={() => setType(x.id)}>{x.label}</button>
		{/each}
	</div>

	<div class="toolbar" data-tour="toolbar">
		<div class="search">
			<Search class="icon search-icon" strokeWidth={1.5} />
			<input
				class="input"
				type="search"
				placeholder={type === 'theme' ? t('Theme suchen (Name, Titel …)') : t('Modul suchen (Name, Titel …)')}
				bind:value={search}
				oninput={onSearch}
				aria-label={type === 'theme' ? t('Themes suchen') : t('Module suchen')}
			/>
		</div>
		<select class="select" value={core} onchange={(e) => setCore(e.currentTarget.value)} aria-label={t('Drupal-Version')}>
			{#each VERSIONS as v (v.id)}<option value={v.id}>{v.label}</option>{/each}
		</select>
		<select class="select" bind:value={langcode} onchange={onLang} aria-label={t('Zielsprache')}>
			{#each languages as l (l.code)}
				<option value={l.code}>{l.name} ({l.code})</option>
			{/each}
			{#if !languages.some((l) => l.code === langcode)}
				<option value={langcode}>{langcode}</option>
			{/if}
		</select>
	</div>

	<div class="chips" data-tour="filters" role="tablist" aria-label={t('Filter')}>
		{#each FILTERS as f (f.id)}
			<button
				role="tab"
				aria-selected={filter === f.id}
				class="chip"
				class:on={filter === f.id}
				onclick={() => setFilter(f.id)}
			>
				{f.label}
				{#if counts}<span class="n">{fmt.format(counts[f.id as Exclude<keyof FilterCounts, 'version_counts'>] ?? 0)}</span>{/if}
			</button>
		{/each}
	</div>

	{#if counts?.version_counts}
		<section class="backlog" aria-label={t('Noch zu übersetzen nach Drupal-Version')}>
			<span class="bl-title">{t('Noch zu übersetzen, nach Drupal-Version')}</span>
			<div class="bl-row">
				{#each ['12', '11', '10', '9'] as v (v)}
					<button class="bl" class:on={core === v && filter === 'missing'} onclick={() => showMissingFor(v)}>
						{t('Drupal')} {v} <span class="bn">{fmt.format(counts.version_counts[v]?.missing ?? 0)}</span>
					</button>
				{/each}
				<button class="bl dim" class:on={core === 'none' && filter === 'missing'} onclick={() => showMissingFor('none')}>
					{t('Ohne Versionsangabe')} <span class="bn">{noneMissing === null ? '…' : fmt.format(noneMissing)}</span>
				</button>
			</div>
			<p class="bl-hint">
				{type === 'theme'
					? t('Der Theme-Store zeigt nur Themes, deren Releases gelesen sind. Die meistgenutzten stehen oben, die KI übersetzt sie zuerst.')
					: t('Der Project Browser zeigt nur Module, die eine Drupal-Version angeben. Module „ohne Versionsangabe“ erscheinen dort nie – sie zu übersetzen bringt Nutzern praktisch nichts.')}
			</p>
		</section>
	{/if}

	{#if error}
		<p class="error" role="alert">{error} <button class="btn btn-glass" onclick={() => load(true)}>{t('Erneut versuchen')}</button></p>
	{/if}

	<div class="countbar">
		<p class="count" aria-live="polite">
			{#if !loading || items.length}{fmt.format(total)} {type === 'theme' ? t('Themes') : type === 'module' ? t('Module') : t('Projekte')}{/if}
		</p>
		{#if aiAllowed && total > 0}
			<button class="btn btn-glass" onclick={() => (aiOpen = true)}>
				<Sparkles class="icon-sm" strokeWidth={1.5} /> {t('Per KI übersetzen …')}
			</button>
		{/if}
	</div>

	<AiTranslateDialog
		bind:open={aiOpen}
		pick={{ filter, search: search.trim(), coreVersion: core, type, describe: filterSummary, available: total }}
		langcode={langcode}
		ondone={() => {
			load(true);
			loadCounts();
		}}
	/>

	<ul class="grid">
		{#each items as p, i (p.machineName)}
			<li class="rise" style:--i={i % 10}>
				<a
					class="glass-card interactive card"
					href={`/review/${p.machineName}?lang=${langcode}&filter=${filter}${type ? `&type=${type}` : ''}`}
					onclick={(e) => {
						// Titel der angeklickten Karte „wandert“ in die Review-Seite (Namen nur für diesen Übergang, siehe layout.svelte)
						const h = e.currentTarget.querySelector('h3');
						if (h && document.documentElement.dataset.motion === 'on') {
							h.style.viewTransitionName = 'mod-title';
							h.setAttribute('data-vt-shared', '');
						}
					}}
				>
					<div class="card-head">
						{#if p.logoUrl}
							<img
								class="logo"
								src={p.logoUrl}
								alt=""
								loading="lazy"
								decoding="async"
								width="40"
								height="40"
								onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')}
							/>
						{/if}
						<h3>{p.title}</h3>
					</div>
					<p class="mn">
						{p.machineName}
						{#if p.isTheme}
							{#if type !== 'theme'}<span class="kind">{t('Theme')}</span>{/if}
							{#if p.installs}<span class="sites">{t('{n} Websites', { n: fmt.format(p.installs) })}</span>{/if}
						{/if}
					</p>
					<p class="sum">{p.summary || t('Keine Beschreibung.')}</p>
					<span class="badge" data-status={p.status}>{STATUS_LABEL[p.status] ?? p.status}</span>
				</a>
			</li>
		{/each}
		{#if loading}
			{#each Array(items.length ? 3 : 9) as _, i (i)}
				<li class="skeleton sk"></li>
			{/each}
		{/if}
	</ul>

	{#if !loading && !error && items.length === 0}
		<p class="empty">{type === 'theme' ? t('Keine Themes in dieser Ansicht.') : t('Keine Module in dieser Ansicht.')}</p>
	{/if}

	<div bind:this={sentinel} class="sentinel"></div>
</div>

<style>
	.page {
		max-width: 1200px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 2rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: grid;
		gap: 0.35rem;
		margin-bottom: 0.5rem;
	}
	.toolbar {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.types {
		display: inline-flex;
		justify-self: start;
		gap: 0.25rem;
		padding: 0.25rem;
		border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.12));
		border-radius: 999px;
		background: var(--glass-bg);
	}
	.types button {
		min-height: 44px;
		padding: 0 1.4rem;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--text-secondary);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.types button.on {
		background: var(--accent-primary);
		color: var(--on-accent);
	}
	.kind {
		margin-left: 0.5rem;
		padding: 0.05rem 0.5rem;
		border: 1px solid currentColor;
		border-radius: 999px;
		font-size: 0.75rem;
	}
	.sites {
		margin-left: 0.5rem;
	}
	.search {
		position: relative;
		flex: 1 1 18rem;
	}
	.search :global(.search-icon) {
		position: absolute;
		left: 1rem;
		top: 50%;
		translate: 0 -50%;
		/* Das Feld hat backdrop-filter (eigener Stacking-Context, später im DOM) →
		   ohne z-index würde es das Icon überdecken. */
		z-index: 1;
		color: var(--text-secondary);
		pointer-events: none;
	}
	.search .input {
		padding-left: 2.8rem;
	}
	.select {
		min-height: 44px;
		background: var(--glass-bg);
		color: var(--text-primary);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		padding: 0 1.2rem;
		font: 500 0.95rem var(--font-body);
	}
	.select option {
		color: #111;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 40px;
		padding: 0 1rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		color: var(--text-secondary);
		font: 500 0.9rem var(--font-body);
		cursor: pointer;
		transition: background 0.2s, border-color 0.2s, color 0.2s;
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
	.chip .n {
		font-size: 0.78rem;
		opacity: 0.8;
		font-variant-numeric: tabular-nums;
	}
	.backlog {
		display: grid;
		gap: 0.5rem;
		padding: 0.9rem 1.1rem;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
	}
	.bl-title {
		font: 600 0.8rem var(--font-body);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.bl-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.bl {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 40px;
		padding: 0 1rem;
		border-radius: var(--radius-pill);
		background: rgba(255, 255, 255, 0.06);
		border: 1px solid var(--glass-border);
		color: var(--text-primary);
		font: 500 0.9rem var(--font-body);
		cursor: pointer;
		transition: background 0.2s, border-color 0.2s;
	}
	.bl:hover {
		background: var(--glass-bg-hover);
	}
	.bl.on {
		border-color: var(--accent-primary);
		box-shadow: 0 0 0 1px var(--accent-primary);
	}
	.bl.dim {
		color: var(--text-secondary);
	}
	.bn {
		font: 700 0.95rem var(--font-body);
		font-variant-numeric: tabular-nums;
		color: var(--accent-primary);
	}
	.bl.dim .bn {
		color: var(--text-muted);
	}
	.bl-hint {
		font-size: 0.82rem;
		color: var(--text-muted);
		max-width: 52rem;
	}
	.countbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.count {
		font-size: 0.9rem;
		color: var(--text-muted);
		min-height: 1.4em;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr));
		gap: 1.25rem;
	}
	.card {
		display: grid;
		gap: 0.6rem;
		height: 100%;
		text-decoration: none;
		color: inherit;
		/* Karten außerhalb des Bildschirms nicht rendern → flüssiges Scrollen bei vielen Karten */
		content-visibility: auto;
		contain-intrinsic-size: auto 210px;
	}
	.card:hover {
		text-decoration: none;
	}
	.card-head {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.logo {
		width: 40px;
		height: 40px;
		border-radius: var(--radius-sm);
		object-fit: cover;
		flex: none;
		background: rgba(255, 255, 255, 0.06);
	}
	h3 {
		font-size: 1.1rem;
		overflow-wrap: anywhere;
	}
	.mn {
		font: 400 0.8rem var(--font-mono);
		color: var(--text-muted);
	}
	.sum {
		font-size: 0.92rem;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.badge {
		justify-self: start;
		align-self: end;
	}
	.sk {
		height: 190px;
	}
	.empty,
	.error {
		text-align: center;
		padding: 2rem 0;
	}
	.error {
		color: var(--status-missing);
		display: flex;
		gap: 1rem;
		justify-content: center;
		align-items: center;
		flex-wrap: wrap;
	}
	.sentinel {
		height: 1px;
	}
</style>
