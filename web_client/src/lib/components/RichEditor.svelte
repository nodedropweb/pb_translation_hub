<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	/**
	 * Visueller Editor (svelte-lexical) für HTML-Texte. Ein- und Ausgabe ist HTML.
	 * Bilder, Tabellen und Code-Blöcke bleiben unverändert erhalten (RawHtmlNode).
	 */
	import { Composer, ContentEditable, RichTextPlugin, HistoryPlugin, ListPlugin, LinkPlugin } from 'svelte-lexical';
	import { HeadingNode, QuoteNode } from '@lexical/rich-text';
	import { ListNode, ListItemNode } from '@lexical/list';
	import { LinkNode } from '@lexical/link';
	import RichBridge from './RichBridge.svelte';
	import { RawHtmlNode } from '../editor/RawHtmlNode.js';
	import { glossaryHighlight } from '../editor/glossaryHighlight.js';
	import { languageTool } from '../editor/languageTool.js';
	import { auditMarks, type MarkRule } from '../editor/auditMarks.js';

	interface Props {
		value: string;
		onchange: (v: string) => void;
		disabled?: boolean;
		minHeight?: string;
		label?: string;
		/** Glossar-Begriffe (Zielsprache), die im Text hervorgehoben werden. */
		terms?: string[];
		/** Sprachcode für die Rechtschreibprüfung; ohne Angabe wird nicht geprüft. */
		langcode?: string;
		/** Kleingeschriebene Wörter, die nie als Rechtschreibfehler gelten. */
		known?: Set<string>;
		onlt?: (r: { spelling: number; grammar: number; checking: boolean; supported: boolean }) => void;
		/** Der Text ließ sich nicht in den visuellen Editor laden. */
		onfail?: () => void;
		/** Audit-Markierungen (Fundstellen mit Erklärung beim Mouseover). */
		auditRules?: MarkRule[];
	}
	let { value, onchange, disabled = false, minHeight = '12rem', label = 'Text', terms = [], langcode = '', known = new Set<string>(), onlt, onfail, auditRules = [] }: Props = $props();

	const initialConfig = {
		namespace: 'pb-review',
		nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, RawHtmlNode],
		theme: {
			paragraph: 'rt-p',
			text: { bold: 'rt-b', italic: 'rt-i', underline: 'rt-u', code: 'rt-code' }
		},
		onError: (e: Error) => console.error(t('Editor-Fehler'), e)
	};
	// Links im Editor nicht anklickbar machen (Klick = Cursor setzen)
	const validateUrl = (u: string) => /^(https?:\/\/|\/|#|mailto:)/i.test(u.trim());
</script>

<Composer {initialConfig}>
	<RichBridge {value} {onchange} {disabled} {onfail} />
	<div
		class="rich-wrap"
		style:min-height={minHeight}
		use:glossaryHighlight={{ words: terms, name: 'gl-tr' }}
		use:languageTool={{ langcode, known, onresult: onlt }}
			use:auditMarks={{ rules: auditRules, name: 'au-tr' }}
	>
		<ContentEditable className="rich prose" ariaLabel={label} spellCheck={true} />
		<RichTextPlugin />
		<HistoryPlugin />
		<ListPlugin />
		<LinkPlugin {validateUrl} />
	</div>
</Composer>

<style>
	.rich-wrap {
		position: relative;
		min-width: 0;
		max-width: 100%;
		overflow-wrap: anywhere;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
		padding: 0.9rem 1.1rem;
		transition: border-color 0.2s, background 0.2s;
	}
	.rich-wrap:focus-within {
		border-color: var(--glass-border-hover);
		background: var(--glass-bg-hover);
	}
	/* Gleiche Typografie wie das Original links (die .prose-Stile der Seite gelten hier nicht) */
	.rich-wrap :global(.rich) {
		color: var(--text-primary);
		line-height: 1.7;
	}
	.rich-wrap :global(.rich p) {
		margin: 0 0 0.9em;
	}
	.rich-wrap :global(.rich h3),
	.rich-wrap :global(.rich h4) {
		margin: 1.2em 0 0.5em;
		font-weight: 700;
		line-height: 1.3;
	}
	.rich-wrap :global(.rich h3) {
		font-size: 1.15rem;
	}
	.rich-wrap :global(.rich h4) {
		font-size: 1rem;
	}
	.rich-wrap :global(.rich ul),
	.rich-wrap :global(.rich ol) {
		margin: 0 0 0.9em;
		padding-left: 1.4rem;
	}
	.rich-wrap :global(.rich li) {
		margin: 0.25em 0;
	}
	.rich-wrap :global(.rich blockquote) {
		margin: 0 0 0.9em;
		padding: 0.1rem 0 0.1rem 1rem;
		border-left: 3px solid var(--glass-border-hover);
		color: var(--text-secondary);
	}
	.rich-wrap :global(.rich) {
		outline: none;
		min-height: inherit;
		caret-color: var(--text-primary);
	}
	.rich-wrap :global(.rich > :first-child) {
		margin-top: 0;
	}
	.rich-wrap :global(.rich > :last-child) {
		margin-bottom: 0;
	}
	.rich-wrap :global(.rt-b) {
		font-weight: 700;
	}
	.rich-wrap :global(.rt-i) {
		font-style: italic;
	}
	.rich-wrap :global(.rt-u) {
		text-decoration: underline;
	}
	.rich-wrap :global(.rt-code) {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.9em;
		background: var(--glass-bg-hover);
		padding: 0.1em 0.35em;
		border-radius: 6px;
	}
	.rich-wrap :global(.raw-html) {
		margin: 0.6rem 0;
		padding: 0.4rem;
		border: 1px dashed var(--glass-border);
		border-radius: var(--radius-sm);
		overflow-x: auto;
		cursor: default;
	}
	.rich-wrap :global(.raw-html.inline) {
		display: inline-block;
		margin: 0 0.2rem;
		padding: 0.1rem;
		vertical-align: middle;
	}
	.rich-wrap :global(.raw-html.inline.wide) {
		display: block;
		margin: 0.5rem 0;
		padding: 0.4rem;
	}
	.rich-wrap :global(.raw-html img) {
		max-width: 100%;
		height: auto;
	}
	.rich-wrap :global(.rich a) {
		color: var(--accent-primary);
		text-decoration: underline;
		cursor: text;
	}
</style>
