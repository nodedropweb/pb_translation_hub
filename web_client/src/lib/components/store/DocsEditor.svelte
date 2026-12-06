<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { ArrowLeft, Save, Search } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { Language } from '#lib/api/types.js';

	/**
	 * Anwendungsfälle und Stichwörter je Modul von Hand verbessern. Die KI-Übersetzung ist der Ausgangspunkt; wer in einer Sprache
	 * schreibt, glättet sie hier. Von Hand gespeicherte Texte überschreibt die KI nie (store_module_docs_i18n.source = 'human').
	 */
	let { languages }: { languages: Language[] } = $props();

	type Item = { machine_name: string; installs: number; state: 'missing' | 'ai' | 'human'; translated_at: string | null };
	type Detail = {
		machine_name: string;
		summary: string;
		source: { keywords: string[]; use_cases: string[] };
		translation: { keywords: string[]; use_cases: string[]; source: 'ai' | 'human' } | null;
	};

	const PAGE = 30;
	const targets = $derived(languages.filter((l) => l.code !== 'en'));
	// Reviewer dürfen nur Sprachen ändern, die ihrem Konto zugeordnet sind (Admins alle).
	const own = $derived(auth.user?.role === 'admin' ? null : ((auth.user as { target_languages?: string[] } | null)?.target_languages ?? []));
	const mayEdit = (code: string) => own === null || own.includes(code);

	let lang = $state(localStorage.getItem('pb-lang') && localStorage.getItem('pb-lang') !== 'en' ? (localStorage.getItem('pb-lang') as string) : 'de');
	let stand = $state<'all' | 'missing' | 'ai' | 'human'>('ai');
	let q = $state('');
	let items = $state<Item[]>([]);
	let total = $state(0);
	let offset = $state(0);
	let loading = $state(true);
	let error = $state('');

	let open = $state<Detail | null>(null);
	let keywords = $state('');
	let cases = $state<string[]>([]);
	let saving = $state(false);
	let saved = $state(false);
	let detailError = $state('');

	const nf = $derived(new Intl.NumberFormat(i18n.bcp47));
	const editable = $derived(mayEdit(lang));
	const label = (s: Item['state']) => (s === 'human' ? t('von Hand') : s === 'ai' ? t('KI') : t('fehlt'));

	async function load() {
		loading = true;
		error = '';
		try {
			const r = await api.get<{ total: number; items: Item[] }>('/admin/store/docs-list', { query: { lang, state: stand, q, limit: PAGE, offset } });
			items = r.items;
			total = r.total;
		} catch {
			error = t('Die Liste konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	function refresh() {
		offset = 0;
		load();
	}

	async function edit(name: string) {
		detailError = '';
		saved = false;
		try {
			const d = await api.get<Detail>(`/admin/store/docs/${encodeURIComponent(name)}`, { query: { lang } });
			open = d;
			// Fehlt die Übersetzung noch, beginnt die Bearbeitung mit leeren Feldern (nichts wird erfunden).
			keywords = (d.translation?.keywords ?? d.source.keywords.map(() => '')).join(', ');
			cases = d.translation?.use_cases ? [...d.translation.use_cases] : d.source.use_cases.map(() => '');
		} catch {
			error = t('Das Modul konnte nicht geladen werden.');
		}
	}

	async function save() {
		if (!open) return;
		const list = keywords.split(',').map((k) => k.trim());
		if (list.length !== open.source.keywords.length || list.some((k) => !k)) {
			detailError = t('Es müssen genau {n} Stichwörter sein, durch Komma getrennt.', { n: open.source.keywords.length });
			return;
		}
		if (cases.some((c) => !c.trim())) {
			detailError = t('Kein Anwendungsfall darf leer sein.');
			return;
		}
		saving = true;
		detailError = '';
		try {
			await api.put(`/admin/store/docs/${encodeURIComponent(open.machine_name)}/${lang}`, { keywords: list, use_cases: cases.map((c) => c.trim()) });
			saved = true;
			await load();
		} catch (e) {
			detailError = e instanceof ApiError ? e.message : t('Das hat nicht geklappt.');
		} finally {
			saving = false;
		}
	}

	const close = () => {
		open = null;
		saved = false;
	};

	onMount(load);
</script>

<section class="glass-card card" aria-labelledby="de-h">
	<h3 id="de-h">{t('Anwendungsfälle bearbeiten')}</h3>
	<p class="muted">
		{t('Die Übersetzungen der KI sind der Ausgangspunkt. Hier lassen sie sich Modul für Modul glätten. Gespeicherte Texte gelten als von Hand geschrieben und werden von der KI nie überschrieben. Die Anrede bleibt neutral, ohne „Sie“ und „du“.')}
	</p>

	{#if open}
		<button class="btn btn-glass back" onclick={close}><ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Zur Liste')}</button>
		<h4>{open.machine_name}</h4>
		{#if open.summary}<p class="muted">{open.summary}</p>{/if}
		{#if !editable}<p class="msg err">{t('Diese Sprache ist Ihrem Konto nicht zugeordnet. Sie können die Texte ansehen, aber nicht speichern.')}</p>{/if}

		<div class="pair head"><span>{t('Englisch (Quelle)')}</span><span>{languages.find((l) => l.code === lang)?.name ?? lang}</span></div>
		<div class="pair">
			<p class="src">{open.source.keywords.join(', ')}</p>
			<label class="sr-only" for="de-kw">{t('Stichwörter')}</label>
			<input id="de-kw" class="input" bind:value={keywords} oninput={() => (saved = false)} disabled={!editable} />
		</div>
		{#each open.source.use_cases as source, i (i)}
			<div class="pair">
				<p class="src">{source}</p>
				<label class="sr-only" for={`de-c${i}`}>{t('Anwendungsfall {n}', { n: i + 1 })}</label>
				<textarea id={`de-c${i}`} class="input" rows="2" bind:value={cases[i]} oninput={() => (saved = false)} disabled={!editable}></textarea>
			</div>
		{/each}

		{#if detailError}<p class="msg err" role="alert">{detailError}</p>{/if}
		{#if saved}<p class="msg ok" role="status">{t('Gespeichert. Der Text gilt jetzt als von Hand geschrieben.')}</p>{/if}
		<div class="actions">
			<button class="btn btn-primary" onclick={save} disabled={saving || !editable}><Save class="icon-sm" strokeWidth={1.5} /> {saving ? t('Speichert …') : t('Speichern')}</button>
		</div>
	{:else}
		<div class="filters">
			<label class="fld"><span>{t('Sprache')}</span>
				<select class="select" bind:value={lang} onchange={refresh}>
					{#each targets as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
				</select>
			</label>
			<label class="fld"><span>{t('Stand')}</span>
				<select class="select" bind:value={stand} onchange={refresh}>
					<option value="ai">{t('Von der KI, noch nicht geprüft')}</option>
					<option value="human">{t('Von Hand geschrieben')}</option>
					<option value="missing">{t('Noch ohne Übersetzung')}</option>
					<option value="all">{t('Alle')}</option>
				</select>
			</label>
			<form class="fld grow" onsubmit={(e) => { e.preventDefault(); refresh(); }}>
				<span>{t('Modul suchen')}</span>
				<div class="search"><Search class="icon-sm" strokeWidth={1.5} /><input class="input" bind:value={q} placeholder={t('Name des Moduls')} /></div>
			</form>
		</div>

		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		{#if loading}
			<div class="glass-card sk" aria-hidden="true"></div>
		{:else if !items.length}
			<p class="muted">{t('Keine Module in dieser Auswahl.')}</p>
		{:else}
			<p class="muted">{t('{n} Module', { n: nf.format(total) })}</p>
			<ul class="list">
				{#each items as it (it.machine_name)}
					<li>
						<button class="row" onclick={() => edit(it.machine_name)}>
							<span class="name">{it.machine_name}</span>
							<span class="muted">{t('{n} Installationen', { n: nf.format(it.installs) })}</span>
							<span class={`chip ${it.state}`}>{label(it.state)}</span>
						</button>
					</li>
				{/each}
			</ul>
			<div class="actions">
				<button class="btn btn-glass" disabled={offset === 0} onclick={() => { offset = Math.max(offset - PAGE, 0); load(); }}>{t('Zurück')}</button>
				<button class="btn btn-glass" disabled={offset + PAGE >= total} onclick={() => { offset += PAGE; load(); }}>{t('Weiter')}</button>
			</div>
		{/if}
	{/if}
</section>

<style>
	.card { padding: 1.25rem 1.5rem; display: grid; gap: 0.9rem; margin-top: 1rem; }
	h3, h4 { margin: 0; }
	.muted { color: var(--text-muted); margin: 0; font-size: 0.9rem; }
	.filters { display: flex; flex-wrap: wrap; gap: 0.8rem; align-items: end; }
	.fld { display: grid; gap: 0.25rem; font-size: 0.8rem; color: var(--text-secondary); }
	.fld.grow { flex: 1 1 14rem; }
	.select { min-height: 44px; background-color: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 0 2.2rem 0 1.2rem; font: 500 0.95rem var(--font-body); }
	.search { display: flex; align-items: center; gap: 0.5rem; }
	.search .input { flex: 1; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
	.row { width: 100%; display: grid; grid-template-columns: 1fr auto auto; gap: 1rem; align-items: center; text-align: left; padding: 0.7rem 1rem; background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: var(--radius-md); color: var(--text-primary); cursor: pointer; font: inherit; }
	.row:hover { background: var(--glass-bg-hover); }
	.name { font-weight: 600; }
	.chip { font-size: 0.78rem; padding: 0.15rem 0.6rem; border-radius: var(--radius-pill); border: 1px solid currentColor; }
	.chip.human { color: var(--status-done, #4ade80); }
	.chip.ai { color: var(--accent-primary); }
	.chip.missing { color: var(--status-missing); }
	.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8rem; align-items: start; }
	.pair.head { font-size: 0.8rem; color: var(--text-muted); }
	.src { margin: 0; padding: 0.55rem 0.2rem; font-size: 0.92rem; color: var(--text-secondary); }
	.input { width: 100%; }
	.actions { display: flex; gap: 0.6rem; flex-wrap: wrap; }
	.back { justify-self: start; }
	.sk { height: 240px; }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
	@media (max-width: 40rem) { .pair { grid-template-columns: 1fr; } .row { grid-template-columns: 1fr auto; } }
</style>
