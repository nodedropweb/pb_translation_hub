<script lang="ts">
	import { page } from '$app/state';
	import { i18n, t } from '#lib/i18n.svelte.js';
	import LangSwitch from '#lib/components/LangSwitch.svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import { sanitizeHtml } from '#lib/sanitize.js';

	type Doc = { page: string; lang: 'de' | 'en'; title: string; html: string; updated_at: string };

	let doc = $state<Doc | null>(null);
	let missing = $state(false);
	let failed = $state(false);

	const slug = $derived(page.params.page === 'imprint' ? 'imprint' : page.params.page === 'privacy' ? 'privacy' : null);
	const name = $derived(slug === 'imprint' ? t('Impressum') : t('Datenschutz'));
	const updated = $derived(doc ? new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'long' }).format(new Date(doc.updated_at)) : '');

	$effect(() => {
		const wanted = slug;
		const lang = i18n.locale;
		missing = !wanted;
		failed = false;
		if (!wanted) return;
		const abort = new AbortController();
		api
			.get<Doc>(`/legal/${wanted}`, { query: { lang }, signal: abort.signal })
			.then((d) => (doc = d))
			.catch((e) => {
				if (abort.signal.aborted) return;
				doc = null;
				if (e instanceof ApiError && e.status === 404) missing = true;
				else failed = true;
			});
		return () => abort.abort();
	});
</script>

<svelte:head><title>{doc?.title ?? name} · {t('PB Translation Hub')}</title></svelte:head>

<div class="page">
	{#if !auth.user}
		<div class="top">
			<a class="btn btn-ghost" href="/login">{t('Zur Anmeldung')}</a>
			<LangSwitch />
		</div>
	{/if}

	{#if missing}
		<article class="glass-card doc"><h1>{t('Diese Seite gibt es nicht.')}</h1></article>
	{:else if failed}
		<article class="glass-card doc"><p role="alert">{t('Server nicht erreichbar. Bitte später erneut versuchen.')}</p></article>
	{:else if doc && doc.page === slug}
		<article class="glass-card doc" lang={doc.lang}>
			<h1>{doc.title}</h1>
			{#if doc.lang !== i18n.locale}
				<p class="note" lang={i18n.locale}>{doc.lang === 'de' ? t('Diese Seite gibt es nur auf Deutsch.') : t('Diese Seite gibt es nur auf Englisch.')}</p>
			{/if}
			<!-- Gefiltert vom Server und noch einmal hier. -->
			<div class="text">{@html sanitizeHtml(doc.html)}</div>
			<p class="stamp" lang={i18n.locale}>{t('Stand: {datum}', { datum: updated })}</p>
		</article>
	{:else}
		<div class="skeleton sk" aria-busy="true"></div>
	{/if}
</div>

<style>
	.page {
		max-width: 780px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 1rem;
		display: grid;
		gap: 1rem;
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
	}
	.doc {
		padding: clamp(1.25rem, 4vw, 2.5rem);
		border-radius: var(--radius-xl);
		overflow-wrap: anywhere;
	}
	h1 {
		font-size: clamp(1.6rem, 5vw, 2.2rem);
		margin-bottom: 1rem;
	}
	.text :global(h2) {
		font-size: 1.25rem;
		margin: 1.8rem 0 0.6rem;
	}
	.text :global(h3) {
		font-size: 1.05rem;
		margin: 1.2rem 0 0.4rem;
	}
	.text :global(p),
	.text :global(ul),
	.text :global(ol) {
		margin: 0 0 0.8rem;
		line-height: 1.65;
	}
	.text :global(ul),
	.text :global(ol) {
		padding-left: 1.3rem;
	}
	.text :global(a) {
		text-decoration: underline;
		color: inherit;
	}
	.text :global(table) {
		display: block;
		overflow-x: auto;
		border-collapse: collapse;
	}
	.text :global(td),
	.text :global(th) {
		border: 1px solid var(--glass-border);
		padding: 0.4rem 0.6rem;
		vertical-align: top;
	}
	.note,
	.stamp {
		color: var(--text-muted);
		font-size: 0.85rem;
	}
	.stamp {
		margin-top: 1.5rem;
	}
	.sk {
		height: 20rem;
	}
</style>
