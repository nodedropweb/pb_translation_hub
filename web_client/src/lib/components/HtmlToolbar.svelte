<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { Heading2, Heading3, Bold, Italic, Link as LinkIcon, List, ListOrdered, Quote, Code, Wand2, Pilcrow } from '@lucide/svelte';
	import { autop, tidy, wrapSelection, toList, toLink, type EditResult } from '#lib/html.js';

	interface Props {
		/** Das Textfeld, das bearbeitet wird. */
		target: HTMLTextAreaElement | undefined;
		value: string;
		onchange: (v: string) => void;
		disabled?: boolean;
	}
	let { target, value, onchange, disabled = false }: Props = $props();

	function apply(fn: (v: string, s: number, e: number) => EditResult) {
		if (!target) return;
		const r = fn(value, target.selectionStart, target.selectionEnd);
		onchange(r.value);
		// Auswahl nach dem Re-Render wiederherstellen
		queueMicrotask(() => {
			target?.focus();
			target?.setSelectionRange(r.selStart, r.selEnd);
		});
	}

	const wrap = (open: string, close: string) => () => apply((v, s, e) => wrapSelection(v, s, e, open, close));

	function link() {
		const href = prompt('Link-Adresse (URL):', 'https://');
		if (href && /^(https?:\/\/|\/|#|mailto:)/i.test(href.trim())) apply((v, s, e) => toLink(v, s, e, href.trim()));
	}

	const tools = [
		{ id: 'h2', label: t('Überschrift 2'), icon: Heading2, run: wrap('<h3>', '</h3>') },
		{ id: 'h3', label: t('Überschrift 3'), icon: Heading3, run: wrap('<h4>', '</h4>') },
		{ id: 'b', label: t('Fett'), icon: Bold, run: wrap('<strong>', '</strong>') },
		{ id: 'i', label: t('Kursiv'), icon: Italic, run: wrap('<em>', '</em>') },
		{ id: 'a', label: 'Link', icon: LinkIcon, run: link },
		{ id: 'ul', label: t('Aufzählung'), icon: List, run: () => apply((v, s, e) => toList(v, s, e, 'ul')) },
		{ id: 'ol', label: t('Nummerierte Liste'), icon: ListOrdered, run: () => apply((v, s, e) => toList(v, s, e, 'ol')) },
		{ id: 'q', label: t('Zitat'), icon: Quote, run: wrap('<blockquote>\n', '\n</blockquote>') },
		{ id: 'c', label: 'Code', icon: Code, run: wrap('<code>', '</code>') }
	];
</script>

<div class="tb" role="toolbar" aria-label={t('HTML formatieren')}>
	{#each tools as t (t.id)}
		<button type="button" class="tool" onclick={t.run} {disabled} aria-label={t.label} title={t.label}>
			<t.icon class="icon-sm" strokeWidth={1.5} />
		</button>
	{/each}
	<span class="sep" aria-hidden="true"></span>
	<button type="button" class="tool txt" onclick={() => onchange(autop(value))} {disabled} title={t('Fließtext in Absätze aufteilen')}>
		<Pilcrow class="icon-sm" strokeWidth={1.5} /> {t('Absätze')}
	</button>
	<button type="button" class="tool txt" onclick={() => onchange(tidy(value))} {disabled} title={t('KI-Artefakte entfernen (z. B. </p>)')}>
		<Wand2 class="icon-sm" strokeWidth={1.5} /> {t('Aufräumen')}
	</button>
</div>

<style>
	.tb {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.2rem;
		padding: 0.25rem;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		width: fit-content;
		max-width: 100%;
	}
	.tool {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		min-width: 36px;
		height: 36px;
		padding: 0 0.5rem;
		border: 0;
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-secondary);
		font: 500 0.82rem var(--font-body);
		cursor: pointer;
		transition: background 0.15s, color 0.15s;
	}
	.tool.txt {
		padding: 0 0.8rem;
	}
	.tool:hover:not(:disabled) {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.tool:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.sep {
		width: 1px;
		height: 20px;
		background: var(--glass-border);
		margin: 0 0.2rem;
	}
</style>
