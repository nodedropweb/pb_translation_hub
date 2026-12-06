<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Search, Save, CircleCheck, TriangleAlert } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { CategoryTerm, Language } from '#lib/api/types.js';

	let langcode = $state(localStorage.getItem('pb-lang') ?? 'de');
	let languages = $state<Language[]>([]);
	let terms = $state<CategoryTerm[]>([]);
	/** gespeicherter Stand: uuid → Übersetzung */
	let saved = $state<Record<string, string>>({});
	/** Eingaben im Formular: uuid → Text */
	let edits = $state<Record<string, string>>({});
	let loading = $state(true);
	let error = $state('');
	let search = $state('');
	let onlyOpen = $state(false);
	let saving = $state(false);
	let message = $state<{ text: string; ok: boolean } | null>(null);
	/** Was pb_localizer vom Server bekommt (GET /categories/names) */
	let publicCount = $state<number | null>(null);

	const canEdit = $derived(auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer');
	const isAdmin = $derived(auth.user?.role === 'admin');

	const changed = $derived(
		Object.entries(edits).filter(([id, v]) => v.trim() !== '' && v.trim() !== (saved[id] ?? '')).map(([id, v]) => [id, v.trim()] as const)
	);
	const translatedCount = $derived(terms.filter((term) => (saved[term.id] ?? '') !== '').length);
	const shown = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return terms.filter((term) => {
			if (onlyOpen && (saved[term.id] ?? '') !== '') return false;
			if (!q) return true;
			return term.attributes.name.toLowerCase().includes(q) || (edits[term.id] ?? '').toLowerCase().includes(q);
		});
	});

	async function load() {
		loading = true;
		error = '';
		message = null;
		try {
			const res = await api.get<{ data: CategoryTerm[] }>('/categories', { query: { langcode } });
			terms = res.data;
			const s: Record<string, string> = {};
			for (const term of res.data) if (term.meta?.translated_name) s[term.id] = term.meta.translated_name;
			saved = s;
			edits = { ...s };
		} catch {
			error = t('Die Kategorien konnten nicht geladen werden (drupal.org erreichbar?).');
		} finally {
			loading = false;
		}
		loadPublic();
	}

	async function loadPublic() {
		try {
			const map = await api.get<Record<string, string>>('/categories/names', { query: { langcode } });
			publicCount = Object.keys(map).length;
		} catch (e) {
			publicCount = e instanceof ApiError && e.status === 404 ? 0 : null;
		}
	}

	function onLang() {
		localStorage.setItem('pb-lang', langcode);
		load();
	}

	async function saveAll() {
		if (!changed.length || saving) return;
		saving = true;
		message = null;
		try {
			const translations = Object.fromEntries(changed);
			await api.post('/categories/translate', { langcode, translations });
			saved = { ...saved, ...translations };
			edits = { ...edits, ...translations };
			message = { text: `${changed.length === 1 ? '1 Kategorie' : `${changed.length} Kategorien`} gespeichert.`, ok: true };
			loadPublic();
		} catch (e) {
			message = { text: e instanceof ApiError ? e.message : t('Speichern fehlgeschlagen.'), ok: false };
		} finally {
			saving = false;
		}
	}

	async function importLocal() {
		message = null;
		try {
			const r = await api.post<{ count: number }>('/categories/import-local', { langcode });
			message = { text: t('{count} Übersetzungen aus dem Drupal-Cache importiert.', { count: r.count }), ok: true };
			await load();
		} catch (e) {
			message = {
				text: e instanceof ApiError && e.status === 404 ? t('Keine Cache-Datei auf diesem Server gefunden.') : t('Import fehlgeschlagen.'),
				ok: false
			};
		}
	}

	onMount(() => {
		api.get<Language[]>('/languages').then((l) => (languages = l)).catch(() => {});
		load();
		const warn = (e: BeforeUnloadEvent) => {
			if (changed.length) e.preventDefault();
		};
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});
</script>

<svelte:head><title>{t('Kategorien · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Kategorien')}</h1>
		<p>
			{t('Die Modul-Kategorien des Project Browsers. Das Drupal-Modul')} <code>pb_localizer</code> {t('liest diese Übersetzungen vom Hub – fehlen sie, erscheinen die Kategorien im Project Browser wieder auf Englisch.')}
		</p>
	</div>

	<div class="toolbar">
		<div class="search">
			<Search class="icon search-icon" strokeWidth={1.5} />
			<input class="input" type="search" placeholder={t('Kategorie suchen …')} bind:value={search} aria-label={t('Kategorien durchsuchen')} />
		</div>
		<select class="select" bind:value={langcode} onchange={onLang} aria-label={t('Sprache')}>
			{#each languages as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
			{#if !languages.some((l) => l.code === langcode)}<option value={langcode}>{langcode}</option>{/if}
		</select>
	</div>

	{#if !loading && terms.length}
		<div class="glass-card status">
			<div class="stat">
				{#if translatedCount === terms.length}
					<CircleCheck class="icon ok-i" strokeWidth={1.5} />
				{:else}
					<TriangleAlert class="icon warn-i" strokeWidth={1.5} />
				{/if}
				<strong>{translatedCount} {t('von')} {terms.length}</strong> {t('Kategorien übersetzt (')}{langcode})
			</div>
			<p class="muted">
				{#if publicCount === null}
					{t('Abruf durch')} <code>pb_localizer</code> {t('konnte nicht geprüft werden.')}
				{:else if publicCount === 0}
					{t('Für diese Sprache liefert der Hub')} <strong>{t('noch keine')}</strong> {t('Kategorie-Übersetzungen aus – der Project Browser zeigt Englisch.')}
				{:else}
					<code>pb_localizer</code> {t('erhält vom Hub aktuell')} <strong>{publicCount}</strong> {t('Einträge.')}
				{/if}
			</p>
			<label class="chk"><input type="checkbox" bind:checked={onlyOpen} /> {t('Nur noch nicht übersetzte zeigen')}</label>
		</div>
	{/if}

	{#if error}<p class="msg err" role="alert">{error} <button class="btn btn-glass" onclick={load}>{t('Erneut versuchen')}</button></p>{/if}
	{#if message}<p class="msg" class:ok={message.ok} class:err={!message.ok} role="status">{message.text}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
	{:else}
		<ul class="list">
			{#each shown as term (term.id)}
				{@const dirty = (edits[term.id] ?? '').trim() !== (saved[term.id] ?? '') && (edits[term.id] ?? '').trim() !== ''}
				<li class="glass-card row" class:open={!(saved[term.id] ?? '')}>
					<label class="en" for={`c-${term.id}`}>{term.attributes.name}</label>
					<input
						id={`c-${term.id}`}
						class="input"
						class:dirty
						value={edits[term.id] ?? ''}
						oninput={(e) => (edits[term.id] = e.currentTarget.value)}
						readonly={!canEdit}
						placeholder={canEdit ? t('Übersetzung …') : '—'}
					/>
				</li>
			{/each}
			{#if shown.length === 0}<li class="empty">{t('Nichts gefunden.')}</li>{/if}
		</ul>
	{/if}

	{#if isAdmin}
		<p class="muted">
			{t('Admin:')} <button class="link" onclick={importLocal}>{t('Übersetzungen aus dem Drupal-Cache importieren')}</button>
		</p>
	{/if}
</div>

{#if canEdit && changed.length}
	<div class="bar glass-nav" role="toolbar" aria-label={t('Aktionen')}>
		<div class="bar-in">
			<span class="muted">{changed.length} {t('ungespeicherte Änderung')}{changed.length === 1 ? '' : 'en'}</span>
			<span class="spacer"></span>
			<button class="btn btn-ghost" onclick={() => (edits = { ...saved })} disabled={saving}>{t('Verwerfen')}</button>
			<button class="btn btn-primary" onclick={saveAll} disabled={saving}>
				<Save class="icon-sm" strokeWidth={1.5} /> {saving ? t('Speichern …') : t('Alle speichern')}
			</button>
		</div>
	</div>
{/if}

<style>
	.page {
		max-width: 860px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 7rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: grid;
		gap: 0.35rem;
	}
	code {
		font-family: var(--font-mono);
		font-size: 0.88em;
	}
	.toolbar {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.search {
		position: relative;
		flex: 1 1 16rem;
	}
	.search :global(.search-icon) {
		position: absolute;
		left: 1rem;
		top: 50%;
		translate: 0 -50%;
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
	.status {
		display: grid;
		gap: 0.5rem;
		padding: 1rem 1.25rem;
	}
	.stat {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		color: var(--text-primary);
	}
	:global(.ok-i) {
		color: var(--status-released);
	}
	:global(.warn-i) {
		color: var(--status-review);
	}
	.chk {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.9rem;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.88rem;
	}
	.muted strong {
		color: var(--text-secondary);
	}
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(8rem, 1fr) minmax(0, 1.2fr);
		align-items: center;
		gap: 1rem;
		padding: 0.6rem 1rem;
		content-visibility: auto;
		contain-intrinsic-size: auto 64px;
	}
	.row.open .en {
		color: var(--status-review);
	}
	.en {
		font-weight: 500;
		color: var(--text-primary);
		overflow-wrap: anywhere;
	}
	.input.dirty {
		border-color: var(--accent-primary);
	}
	@media (max-width: 560px) {
		.row {
			grid-template-columns: 1fr;
			gap: 0.4rem;
		}
	}
	.sk {
		height: 320px;
	}
	.empty {
		text-align: center;
		padding: 2rem 0;
		color: var(--text-muted);
	}
	.msg {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
		font-size: 0.9rem;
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
	.link {
		background: none;
		border: 0;
		padding: 0;
		color: var(--accent-primary);
		font: inherit;
		cursor: pointer;
		text-decoration: underline;
	}
	.bar {
		position: fixed;
		inset: auto 0 0 0;
		z-index: 40;
		border-bottom: 0;
		border-top: 1px solid rgba(255, 255, 255, 0.1);
		padding: 0.6rem clamp(0.75rem, 3vw, 1.5rem) calc(0.6rem + env(safe-area-inset-bottom));
	}
	.bar-in {
		max-width: 860px;
		margin: 0 auto;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.spacer {
		flex: 1;
	}
</style>
