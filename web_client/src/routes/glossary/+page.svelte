<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Search, Plus, Pencil, Trash2, X } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { GlossaryTerm, Language } from '#lib/api/types.js';

	let langcode = $state(localStorage.getItem('pb-lang') ?? 'de');
	let languages = $state<Language[]>([]);
	let terms = $state<GlossaryTerm[]>([]);
	let loading = $state(true);
	let error = $state('');
	let search = $state('');

	const canEdit = $derived(auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer');
	const shown = $derived.by(() => {
		const q = search.trim().toLowerCase();
		if (!q) return terms;
		return terms.filter(
			(term) =>
				term.source_word.toLowerCase().includes(q) ||
				term.preferred_word.toLowerCase().includes(q) ||
				term.word_forms.some((f) => f.toLowerCase().includes(q))
		);
	});

	async function load() {
		loading = true;
		error = '';
		try {
			terms = await api.get<GlossaryTerm[]>('/glossary', { query: { langcode } });
		} catch {
			error = t('Das Glossar konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}
	function onLang() {
		localStorage.setItem('pb-lang', langcode);
		load();
	}

	// ── Formular (Dialog) ──
	let dlg: HTMLDialogElement | undefined = $state();
	let editId = $state<number | null>(null);
	let fSource = $state('');
	let fPreferred = $state('');
	let fForms = $state('');
	let fExplain = $state('');
	let formError = $state('');
	let saving = $state(false);

	function openForm(t?: GlossaryTerm) {
		editId = t?.id ?? null;
		fSource = t?.source_word ?? '';
		fPreferred = t?.preferred_word ?? '';
		fForms = t?.word_forms.join(', ') ?? '';
		fExplain = t?.explanation ?? '';
		formError = '';
		dlg?.showModal();
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		formError = '';
		const body = {
			lang_code: langcode,
			source_word: fSource,
			preferred_word: fPreferred,
			word_forms: fForms.split(',').map((s) => s.trim()).filter(Boolean),
			explanation: fExplain
		};
		try {
			if (editId === null) await api.post('/glossary', body);
			else await api.put(`/glossary/${editId}`, body);
			dlg?.close();
			await load();
		} catch (err) {
			formError = err instanceof ApiError ? err.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}

	let confirmDel = $state<number | null>(null);
	async function remove(id: number) {
		try {
			await api.delete(`/glossary/${id}`);
			confirmDel = null;
			terms = terms.filter((term) => term.id !== id);
		} catch {
			error = t('Löschen fehlgeschlagen.');
		}
	}

	onMount(() => {
		api.get<Language[]>('/languages').then((l) => (languages = l)).catch(() => {});
		load();
	});
</script>

<svelte:head><title>{t('Glossar · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<div>
			<h1>{t('Glossar')}</h1>
			<p>{t('Einheitliche Fachbegriffe für die Übersetzung.')}</p>
			<p class="note">
				{t('Die KI-Übersetzung mit Gemini berücksichtigt passende Begriffe automatisch. DeepL kann das nicht (dessen Glossar-Schnittstelle braucht ein kostenpflichtiges Abo).')}
			</p>
		</div>
		{#if canEdit}
			<button class="btn btn-primary" onclick={() => openForm()}>
				<Plus class="icon-sm" strokeWidth={1.5} /> {t('Begriff hinzufügen')}
			</button>
		{/if}
	</div>

	<div class="toolbar">
		<div class="search">
			<Search class="icon search-icon" strokeWidth={1.5} />
			<input class="input" type="search" placeholder={t('Begriff suchen …')} bind:value={search} aria-label={t('Glossar durchsuchen')} />
		</div>
		<select class="select" bind:value={langcode} onchange={onLang} aria-label={t('Sprache')}>
			{#each languages as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
			{#if !languages.some((l) => l.code === langcode)}<option value={langcode}>{langcode}</option>{/if}
		</select>
	</div>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
	{:else if shown.length === 0}
		<p class="empty">{terms.length === 0 ? t('Für diese Sprache gibt es noch keine Begriffe.') : t('Nichts gefunden.')}</p>
	{:else}
		<ul class="list">
			{#each shown as term (term.id)}
				<li class="glass-card item">
					<div class="main">
						<div class="pair">
							<span class="src">{term.source_word}</span>
							<span class="arrow" aria-hidden="true">→</span>
							<span class="pref">{term.preferred_word}</span>
						</div>
						{#if term.word_forms.length}
							<p class="forms">{t('Weitere Formen:')} {term.word_forms.join(', ')}</p>
						{/if}
						{#if term.explanation}<p class="expl">{term.explanation}</p>{/if}
					</div>
					{#if canEdit}
						<div class="acts">
							{#if confirmDel === term.id}
								<button class="btn btn-primary" onclick={() => remove(term.id)}>{t('Löschen')}</button>
								<button class="btn btn-ghost btn-icon" onclick={() => (confirmDel = null)} aria-label={t('Abbrechen')}>
									<X class="icon" strokeWidth={1.5} />
								</button>
							{:else}
								<button class="btn btn-ghost btn-icon" onclick={() => openForm(term)} aria-label={t('Bearbeiten')} title={t('Bearbeiten')}>
									<Pencil class="icon" strokeWidth={1.5} />
								</button>
								<button class="btn btn-ghost btn-icon" onclick={() => (confirmDel = term.id)} aria-label={t('Löschen')} title={t('Löschen')}>
									<Trash2 class="icon" strokeWidth={1.5} />
								</button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<dialog bind:this={dlg} class="glass-menu dlg" aria-labelledby="g-h">
	<form class="form" onsubmit={submit}>
		<div class="top">
			<h3 id="g-h">{editId === null ? t('Begriff hinzufügen') : t('Begriff bearbeiten')}</h3>
			<button type="button" class="btn btn-ghost btn-icon" onclick={() => dlg?.close()} aria-label={t('Schließen')}>
				<X class="icon" strokeWidth={1.5} />
			</button>
		</div>
		<div class="field">
			<label class="label" for="g-src">{t('Originalbegriff (Englisch)')}</label>
			<input id="g-src" class="input" bind:value={fSource} required />
		</div>
		<div class="field">
			<label class="label" for="g-pref">{t('Bevorzugte Übersetzung (')}{langcode})</label>
			<input id="g-pref" class="input" bind:value={fPreferred} required />
		</div>
		<div class="field">
			<label class="label" for="g-forms">{t('Weitere Formen (durch Komma getrennt)')}</label>
			<input id="g-forms" class="input" bind:value={fForms} placeholder={t('z. B. Plural, Schreibvarianten')} />
		</div>
		<div class="field">
			<label class="label" for="g-ex">{t('Erklärung (optional)')}</label>
			<textarea id="g-ex" class="input" rows="3" bind:value={fExplain}></textarea>
		</div>
		{#if formError}<p class="msg err" role="alert">{formError}</p>{/if}
		<div class="actions">
			<button type="button" class="btn btn-glass" onclick={() => dlg?.close()}>{t('Abbrechen')}</button>
			<button class="btn btn-primary" disabled={saving || !fSource.trim() || !fPreferred.trim()}>
				{saving ? t('Speichern …') : t('Speichern')}
			</button>
		</div>
	</form>
</dialog>

<style>
	.page {
		max-width: 860px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.note {
		margin-top: 0.4rem;
		font-size: 0.85rem;
		color: var(--text-muted);
		max-width: 38rem;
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
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}
	.item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 1rem 1.25rem;
		content-visibility: auto;
		contain-intrinsic-size: auto 80px;
	}
	.main {
		min-width: 0;
		display: grid;
		gap: 0.25rem;
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: baseline;
		overflow-wrap: anywhere;
	}
	.src {
		font-weight: 600;
		color: var(--text-primary);
	}
	.arrow {
		color: var(--text-muted);
	}
	.pref {
		color: var(--accent-primary);
		font-weight: 600;
	}
	.forms,
	.expl {
		font-size: 0.88rem;
		color: var(--text-secondary);
	}
	.acts {
		display: flex;
		gap: 0.25rem;
		flex: none;
	}
	.sk {
		height: 240px;
	}
	.empty {
		text-align: center;
		padding: 2rem 0;
	}
	.msg {
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
		font-size: 0.9rem;
	}
	.err {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
		border: 1px solid rgba(248, 113, 113, 0.3);
	}
	.dlg {
		width: min(30rem, calc(100vw - 2rem));
		padding: 0;
		color: var(--text-primary);
		background: rgba(30, 24, 20, 0.72);
	}
	.dlg::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}
	.form {
		padding: 1.5rem;
		display: grid;
		gap: 1rem;
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.field {
		display: grid;
		gap: 0.25rem;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
	}
</style>
