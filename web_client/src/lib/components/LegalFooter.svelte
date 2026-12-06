<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { t } from '#lib/i18n.svelte.js';
	import { legal } from '#lib/state/legal.svelte.js';

	onMount(() => void legal.load());
</script>

{#if legal.pages.length}
	<footer>
		<nav aria-label={t('Rechtliches')}>
			{#each legal.pages as slug (slug)}
				<a href={`/legal/${slug}`} aria-current={page.url.pathname === `/legal/${slug}` ? 'page' : undefined}>
					{slug === 'imprint' ? t('Impressum') : t('Datenschutz')}
				</a>
			{/each}
		</nav>
	</footer>
{/if}

<style>
	footer {
		min-height: var(--footer-height);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0.5rem 1rem;
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.25rem 1.5rem;
	}
	a {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		color: var(--text-secondary);
		font-size: 0.85rem;
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
	a:hover,
	a[aria-current='page'] {
		color: var(--text-primary);
	}
</style>
