<script lang="ts">
	import { onMount } from 'svelte';
	import { i18n, t } from '#lib/i18n.svelte.js';
	import { api, ApiError } from '#lib/api/client.js';
	import { legal, type LegalSlug } from '#lib/state/legal.svelte.js';
	import { legalTemplates, type LegalLang } from '#lib/legalTemplates.js';
	import { sanitizeHtml } from '#lib/sanitize.js';

	type Text = { title: string; body: string; published: boolean; updated_at?: string };
	const PAGES: LegalSlug[] = ['imprint', 'privacy'];
	const LANGS: { code: LegalLang; name: string }[] = [
		{ code: 'de', name: 'Deutsch' },
		{ code: 'en', name: 'English' }
	];

	let slug = $state<LegalSlug>('imprint');
	let lang = $state<LegalLang>('de');
	let saved = $state<Record<string, Text>>({});
	let drafts = $state<Record<string, Text>>({});
	let loaded = $state(false);
	let busy = $state(false);
	let error = $state('');
	let message = $state('');
	let preview = $state('');
	let confirmTemplate = $state(false);

	const key = $derived(`${slug}:${lang}`);
	const current = $derived(drafts[key]);
	const open = $derived([...new Set(`${current?.title ?? ''}\n${current?.body ?? ''}`.match(/\[\[[^\]\n]{0,120}\]\]/g) ?? [])]);
	const changed = $derived(!!current && JSON.stringify(current) !== JSON.stringify(saved[key] ?? empty()));
	function empty(): Text {
		return { title: '', body: '', published: false };
	}
	const label = (p: LegalSlug) => (p === 'imprint' ? t('Impressum') : t('Datenschutz'));

	function state_of(p: LegalSlug, l: LegalLang): string {
		const s = saved[`${p}:${l}`];
		if (!s || (!s.title && !s.body)) return t('fehlt');
		return s.published ? t('veröffentlicht') : t('Entwurf');
	}

	async function load() {
		try {
			const r = await api.get<{ texts: (Text & { page: LegalSlug; lang: LegalLang })[] }>('/admin/legal');
			const next: Record<string, Text> = {};
			for (const p of PAGES) for (const l of LANGS) next[`${p}:${l.code}`] = empty();
			for (const x of r.texts) next[`${x.page}:${x.lang}`] = { title: x.title, body: x.body, published: x.published };
			saved = next;
			drafts = structuredClone(next);
			loaded = true;
		} catch {
			error = t('Die Texte konnten nicht geladen werden.');
		}
	}
	onMount(load);

	function choose(p: LegalSlug, l: LegalLang) {
		slug = p;
		lang = l;
		error = message = preview = '';
		confirmTemplate = false;
	}

	function useTemplate() {
		// Ein vorhandener Text wird nicht ohne Rückfrage ersetzt.
		if (current.body.trim() && !confirmTemplate) {
			confirmTemplate = true;
			return;
		}
		const template = legalTemplates[slug][lang];
		drafts[key] = { title: template.title, body: template.body, published: false };
		confirmTemplate = false;
		message = t('Vorlage eingefügt. Bitte alle Angaben in [[doppelten Klammern]] ausfüllen und den Text prüfen.');
	}

	async function save() {
		busy = true;
		error = message = '';
		const target = key;
		const value = $state.snapshot(current) as Text;
		try {
			const r = await api.put<{ published: boolean; preview: string }>(`/admin/legal/${slug}/${lang}`, value);
			saved[target] = { ...value, title: value.title.trim() };
			drafts[target] = { ...saved[target] };
			preview = r.preview;
			message = r.published ? t('Gespeichert und veröffentlicht.') : t('Als Entwurf gespeichert; öffentlich ist diese Fassung nicht zu sehen.');
			await legal.load(true);
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Speichern fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}
</script>

<section class="glass-card block" aria-labelledby="legal-h">
	<h3 id="legal-h">{t('Impressum und Datenschutz')}</h3>
	<p class="muted">{t('Veröffentlichte Seiten erscheinen in der Fußzeile und auf der Anmeldeseite. Fehlt eine Sprache, sehen Besucher die englische oder die vorhandene Fassung.')}</p>

	{#if loaded}
		<div class="picker" role="group" aria-label={t('Seite und Sprache')}>
			{#each PAGES as p (p)}
				{#each LANGS as l (l.code)}
					<button type="button" class="pick" class:on={slug === p && lang === l.code} aria-pressed={slug === p && lang === l.code} onclick={() => choose(p, l.code)}>
						<span>{label(p)} · {l.name}</span>
						<small>{state_of(p, l.code)}</small>
					</button>
				{/each}
			{/each}
		</div>

		<div class="field">
			<label class="label" for="legal-title">{t('Überschrift')}</label>
			<input id="legal-title" class="input" {lang} maxlength="200" bind:value={drafts[key].title} />
		</div>
		<div class="field">
			<label class="label" for="legal-body">{t('Text')}</label>
			<textarea id="legal-body" class="input area" {lang} rows="18" aria-describedby="legal-help" bind:value={drafts[key].body}></textarea>
			<p id="legal-help" class="muted">{t('HTML oder einfacher Text: Leerzeilen trennen Absätze, „## “ macht eine Überschrift, „- “ eine Liste.')}</p>
		</div>

		{#if open.length}
			<p class="msg warn" role="status">{t('Noch auszufüllen ({n}):', { n: open.length })} {open.slice(0, 6).join(', ')}{open.length > 6 ? ' …' : ''}</p>
		{/if}

		<label class="check">
			<input type="checkbox" bind:checked={drafts[key].published} />
			<span>{t('Veröffentlichen')}</span>
		</label>

		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		{#if message}<p class="msg ok" role="status">{message}</p>{/if}

		<div class="acts">
			<button type="button" class="btn btn-primary" onclick={save} disabled={busy || !changed}>{busy ? t('Senden …') : t('Speichern')}</button>
			<button type="button" class="btn btn-glass" onclick={useTemplate}>{confirmTemplate ? t('Text wirklich ersetzen') : t('Vorlage einfügen')}</button>
			{#if confirmTemplate}<button type="button" class="btn btn-ghost" onclick={() => (confirmTemplate = false)}>{t('Abbrechen')}</button>{/if}
			{#if saved[key]?.published}<a class="btn btn-ghost" href={`/legal/${slug}`} target="_blank" rel="noopener">{t('Seite ansehen')}</a>{/if}
		</div>
		<p class="muted">{t('Die Vorlagen beschreiben, was dieser Hub verarbeitet. Sie sind ein Entwurf und keine Rechtsberatung: Bitte prüfen lassen.')}</p>

		{#if preview}
			<details class="preview">
				<summary>{t('Vorschau')}</summary>
				<div {lang}>{@html sanitizeHtml(preview)}</div>
			</details>
		{/if}
	{:else if error}
		<p class="msg err" role="alert">{error}</p>
	{:else}
		<div class="skeleton sk" lang={i18n.locale}></div>
	{/if}
</section>

<style>
	.block {
		display: grid;
		gap: 0.9rem;
	}
	.picker {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
		gap: 0.5rem;
	}
	.pick {
		display: grid;
		gap: 0.15rem;
		text-align: left;
		padding: 0.6rem 0.9rem;
		min-height: 44px;
		border-radius: var(--radius-md);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		color: var(--text-primary);
		font: 500 0.9rem var(--font-body);
		cursor: pointer;
	}
	.pick.on {
		border-color: var(--accent-primary);
		box-shadow: inset 0 0 0 1px var(--accent-primary);
	}
	.pick small {
		color: var(--text-muted);
	}
	.field {
		display: grid;
		gap: 0.25rem;
	}
	.area {
		width: 100%;
		resize: vertical;
		line-height: 1.5;
		font-family: var(--font-body);
		padding-block: 0.7rem;
		border-radius: var(--radius-md);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 32px;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.85rem;
	}
	.msg {
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}
	.err {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
	}
	.ok {
		color: var(--status-released);
		background: rgba(74, 222, 128, 0.08);
	}
	.warn {
		color: var(--status-review);
		background: rgba(251, 191, 36, 0.08);
	}
	.preview div {
		margin-top: 0.8rem;
		overflow-wrap: anywhere;
	}
	.preview div :global(h2) {
		font-size: 1.15rem;
		margin: 1.2rem 0 0.4rem;
	}
	.preview div :global(p),
	.preview div :global(ul) {
		margin: 0 0 0.7rem;
	}
	.preview div :global(ul) {
		padding-left: 1.3rem;
	}
	.sk {
		height: 14rem;
	}
</style>
