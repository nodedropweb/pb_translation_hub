<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { diffWords } from '#lib/diff.js';

	interface Props {
		/** Bisherige Fassung */
		before: string;
		/** Neue Fassung */
		after: string;
		beforeLabel?: string;
		afterLabel?: string;
	}
	let { before, after, beforeLabel = t('Vorher'), afterLabel = t('Jetzt') }: Props = $props();

	const ops = $derived(diffWords(before, after));
	const changed = $derived(ops.some((o) => o.type !== 'same'));
	const added = $derived(ops.filter((o) => o.type === 'add').length);
	const removed = $derived(ops.filter((o) => o.type === 'del').length);
</script>

<div class="diff">
	<p class="legend">
		<span class="k del">{beforeLabel}</span> → <span class="k add">{afterLabel}</span>
		{#if changed}<span class="count">· {added} {t('Abschnitte neu,')} {removed} {t('entfernt')}</span>{/if}
	</p>
	{#if !changed}
		<p class="none">{t('Keine Unterschiede.')}</p>
	{:else}
		<pre class="body">{#each ops as o, i (i)}{#if o.type === 'same'}{o.text}{:else if o.type === 'add'}<ins>{o.text}</ins>{:else}<del>{o.text}</del>{/if}{/each}</pre>
	{/if}
</div>

<style>
	.diff {
		display: grid;
		gap: 0.5rem;
	}
	.legend {
		font-size: 0.82rem;
		color: var(--text-muted);
	}
	.k {
		padding: 0.05rem 0.5rem;
		border-radius: var(--radius-pill);
		font-weight: 500;
	}
	.k.add {
		background: rgba(74, 222, 128, 0.18);
		color: var(--status-released);
	}
	.k.del {
		background: rgba(248, 113, 113, 0.18);
		color: var(--status-missing);
	}
	.none {
		padding: 1rem;
		color: var(--text-muted);
	}
	.body {
		margin: 0;
		padding: 1rem 1.25rem;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font: 400 0.88rem/1.65 var(--font-mono);
		color: var(--text-primary);
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
		max-height: 32rem;
		overflow: auto;
	}
	ins {
		background: rgba(74, 222, 128, 0.2);
		text-decoration: none;
		border-radius: 3px;
	}
	del {
		background: rgba(248, 113, 113, 0.2);
		color: var(--text-secondary);
		text-decoration: line-through;
		border-radius: 3px;
	}
</style>
