<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount, onDestroy } from 'svelte';
	import { Search, Plus, Trash2, RefreshCw } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { Language, StoreSearchHit, StoreSearchStatus, StoreSynonym } from '#lib/api/types.js';

	/** Suche des Stores: Zustand des Index, Probesuche und die Synonyme (Suchwort → weitere Wörter). */
	let { languages }: { languages: Language[] } = $props();

	const isAdmin = $derived(auth.user?.role === 'admin');
	const nf = new Intl.NumberFormat(i18n.bcp47);
	const when = (iso: string) => new Date(iso).toLocaleString(i18n.bcp47, { dateStyle: 'short', timeStyle: 'short' });

	// ── Zustand ──
	let status = $state<StoreSearchStatus | null>(null);
	let info = $state('');
	let error = $state('');
	let timer: ReturnType<typeof setInterval> | undefined;

	async function loadStatus() {
		try {
			status = await api.get<StoreSearchStatus>('/admin/store/search-status');
			if (status.running && !timer) timer = setInterval(loadStatus, 4000);
			if (!status.running && timer) {
				clearInterval(timer);
				timer = undefined;
			}
		} catch {
			status = null;
		}
	}
	async function rebuild() {
		info = '';
		error = '';
		try {
			const r = await api.post<{ started: boolean }>('/admin/store/search-rebuild');
			info = r.started ? t('Der Index wird neu gebaut. Das dauert etwa anderthalb Minuten.') : t('Der Index wird gerade schon gebaut.');
			await loadStatus();
			if (!timer) timer = setInterval(loadStatus, 4000);
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Das Neubauen konnte nicht gestartet werden.');
		}
	}

	// ── Probesuche ──
	let q = $state('');
	let lang = $state('de');
	let hits = $state<StoreSearchHit[]>([]);
	let total = $state<number | null>(null);
	let searching = $state(false);

	async function trySearch(e?: Event) {
		e?.preventDefault();
		if (!q.trim()) return;
		searching = true;
		error = '';
		try {
			const r = await api.get<{ total: number; results: StoreSearchHit[] }>('/store/search', { query: { q: q.trim(), lang, limit: 12, core: 11004000 } });
			hits = r.results;
			total = r.total;
		} catch (e2) {
			error = e2 instanceof ApiError ? e2.message : t('Die Probesuche ist fehlgeschlagen.');
		} finally {
			searching = false;
		}
	}

	// ── Synonyme ──
	let synonyms = $state<StoreSynonym[]>([]);
	let filter = $state('');
	let dirty = $state(false);
	let saving = $state(false);
	const shown = $derived(
		synonyms.map((s, i) => ({ s, i })).filter(({ s }) => !filter.trim() || `${s.term} ${s.expansion}`.toLowerCase().includes(filter.trim().toLowerCase()))
	);

	async function loadSynonyms() {
		try {
			synonyms = (await api.get<{ synonyms: StoreSynonym[] }>('/admin/store/search-synonyms')).synonyms;
			dirty = false;
		} catch {
			error = t('Die Synonyme konnten nicht geladen werden.');
		}
	}
	function addRow() {
		filter = '';
		synonyms.unshift({ lang: lang || 'de', term: '', expansion: '' });
		dirty = true;
	}
	function removeRow(i: number) {
		synonyms.splice(i, 1);
		dirty = true;
	}
	async function save() {
		saving = true;
		info = '';
		error = '';
		const clean = synonyms.filter((s) => s.term.trim() || s.expansion.trim());
		try {
			const r = await api.put<{ count: number }>('/admin/store/search-synonyms', { synonyms: clean });
			info = t('{count} Synonyme gespeichert. Die Suche übernimmt sie innerhalb von fünf Minuten.', { count: nf.format(r.count) });
			await loadSynonyms();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}

	onMount(() => {
		loadStatus();
		loadSynonyms();
	});
	onDestroy(() => timer && clearInterval(timer));
</script>

<section aria-labelledby="se-h">
	<h2 id="se-h">{t('Suche im Store')}</h2>
	<p class="intro">
		{t('Die Suche des Stores nutzt einen eigenen Index aus den Texten dieses Hubs (Englisch und alle Übersetzungen). Neue Übersetzungen kommen alle zehn Minuten dazu, nachts wird der ganze Index neu gebaut. Mit Synonymen kannst du festlegen, was ein Suchwort zusätzlich bedeutet, zum Beispiel „Kontaktformular“ → „webform contact form“.')}
	</p>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	<div class="glass-card box">
		<h3>{t('Index')}</h3>
		{#if status}
			<p>
				<strong>{nf.format(status.modules)}</strong> {t('Module im Index')}{status.built_at ? t(', zuletzt aktualisiert {when}', { when: when(status.built_at) }) : ''}.
				{#if status.running}<span class="run"><RefreshCw class="icon-sm spin" strokeWidth={1.5} /> {t('wird gerade gebaut …')}</span>{/if}
			</p>
			{#if status.last}
				<p class="sub">
					{t('Letzter Neuaufbau:')} {when(status.last.at)}{status.last.error ? t(' · Fehler: {error}', { error: status.last.error }) : t(' · {modules} Module, {translated} Übersetzungen, {seconds} s', { modules: nf.format(status.last.modules ?? 0), translated: nf.format(status.last.translated ?? 0), seconds: status.last.seconds ?? 0 })}
				</p>
			{/if}
			{#if isAdmin}
				<button class="btn btn-glass" onclick={rebuild} disabled={status.running}><RefreshCw class="icon-sm" strokeWidth={1.5} /> {t('Index jetzt neu bauen')}</button>
			{/if}
		{:else}
			<p class="muted">{t('Der Zustand des Index konnte nicht gelesen werden.')}</p>
		{/if}
	</div>

	<div class="glass-card box">
		<h3>{t('Probesuche')}</h3>
		<p class="sub">{t('So sieht die Trefferliste im Store aus (für Drupal 11).')}</p>
		<form class="row" onsubmit={trySearch}>
			<div class="search">
				<Search class="search-icon" strokeWidth={1.5} />
				<input class="input" bind:value={q} placeholder={t('Suchwort, z. B. Kontaktformular')} aria-label={t('Suchwort')} />
			</div>
			<select class="input lang" bind:value={lang} aria-label={t('Sprache')}>
				{#each languages as l (l.code)}<option value={l.code}>{l.name}</option>{/each}
			</select>
			<button class="btn btn-primary" type="submit" disabled={searching || !q.trim()}>{t('Suchen')}</button>
		</form>
		{#if total !== null}
			<p class="sub">{nf.format(total)} {t('Treffer')}{hits.length < total ? t(', die ersten {n}', { n: hits.length }) : ''}.</p>
			<ol class="hits">
				{#each hits as h (h.machine_name)}
					<li><span class="nm">{h.machine_name}</span> <span class="sub">{t('Rang')} {h.score}</span></li>
				{/each}
			</ol>
			{#if hits.length === 0}<p class="muted">{t('Nichts gefunden. Ein Synonym könnte helfen.')}</p>{/if}
		{/if}
	</div>

	<div class="glass-card box">
		<h3>{t('Synonyme (')}{nf.format(synonyms.length)})</h3>
		<div class="row">
			<input class="input grow" bind:value={filter} placeholder={t('Liste filtern …')} aria-label={t('Synonyme filtern')} />
			<button class="btn btn-glass" onclick={addRow}><Plus class="icon-sm" strokeWidth={1.5} /> {t('Neu')}</button>
			<button class="btn btn-primary" onclick={save} disabled={!dirty || saving}>{saving ? t('Speichere …') : t('Speichern')}</button>
		</div>
		<p class="sub">{t('Links das Suchwort (klein geschrieben, ein Wort), rechts die zusätzlichen Wörter. Mehrere Wörter mit Leerzeichen trennen.')}</p>
		<ul class="syn">
			{#each shown as { s, i } (i)}
				<li>
					<select class="input lang" bind:value={s.lang} onchange={() => (dirty = true)} aria-label={t('Sprache')}>
						{#each languages as l (l.code)}<option value={l.code}>{l.code}</option>{/each}
					</select>
					<input class="input term" bind:value={s.term} oninput={() => (dirty = true)} placeholder={t('Suchwort')} aria-label={t('Suchwort')} />
					<input class="input grow" bind:value={s.expansion} oninput={() => (dirty = true)} placeholder={t('zusätzliche Wörter')} aria-label={t('zusätzliche Wörter')} />
					<button class="btn btn-ghost btn-icon" onclick={() => removeRow(i)} aria-label={`${s.term || 'Eintrag'} entfernen`}><Trash2 class="icon" strokeWidth={1.5} /></button>
				</li>
			{/each}
		</ul>
		{#if shown.length === 0}<p class="muted">{t('Keine Synonyme')}{filter ? t(' zu diesem Filter') : ''}.</p>{/if}
	</div>
</section>

<style>
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	.box { padding: 1.25rem; margin-bottom: 1rem; display: grid; gap: 0.6rem; }
	h3 { margin: 0; font-size: 1.05rem; }
	.row { display: flex; gap: 0.6rem; flex-wrap: wrap; align-items: center; }
	.search { position: relative; flex: 1 1 16rem; }
	.search :global(.search-icon) { position: absolute; left: 1rem; top: 50%; translate: 0 -50%; z-index: 1; color: var(--text-secondary); pointer-events: none; }
	.search .input { padding-left: 2.8rem; }
	.lang { width: 7.5rem; }
	.grow { flex: 1 1 14rem; }
	.term { width: 11rem; }
	.hits { margin: 0; padding-left: 1.4rem; display: grid; gap: 0.2rem; }
	.nm { font-weight: 600; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); margin: 0; }
	.muted { color: var(--text-muted); margin: 0; }
	.syn { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
	.syn li { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
	.run { margin-left: 0.5rem; color: var(--accent-primary); }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-bottom: 0.75rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
