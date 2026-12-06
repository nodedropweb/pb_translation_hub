<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	/**
	 * Wird innerhalb des Lexical-Composers eingebunden: Werkzeugleiste plus
	 * Abgleich HTML <-> Editor. Gibt nur bei echten Benutzer-Änderungen HTML aus,
	 * damit ein bloßes Öffnen den gespeicherten Text nie umformatiert.
	 */
	import { getContext, onMount, untrack } from 'svelte';
	import {
		$getRoot as getRoot,
		$createParagraphNode as createParagraphNode,
		$getSelection as getSelection,
		$isRangeSelection as isRangeSelection,
		$isElementNode as isElementNode,
		FORMAT_TEXT_COMMAND,
		UNDO_COMMAND,
		REDO_COMMAND,
		CAN_UNDO_COMMAND,
		CAN_REDO_COMMAND,
		COMMAND_PRIORITY_LOW,
		HISTORY_MERGE_TAG,
		type LexicalEditor
	} from 'lexical';
	import { $generateNodesFromDOM as generateNodesFromDOM, $generateHtmlFromNodes as generateHtmlFromNodes } from '@lexical/html';
	import { $createHeadingNode as createHeadingNode, $createQuoteNode as createQuoteNode, $isHeadingNode as isHeadingNode, $isQuoteNode as isQuoteNode } from '@lexical/rich-text';
	import { $setBlocksType as setBlocksType } from '@lexical/selection';
	import {
		INSERT_ORDERED_LIST_COMMAND,
		INSERT_UNORDERED_LIST_COMMAND,
		REMOVE_LIST_COMMAND,
		$isListNode as isListNode
	} from '@lexical/list';
	import { TOGGLE_LINK_COMMAND, $isLinkNode as isLinkNode } from '@lexical/link';
	import { $findMatchingParent as findMatchingParent, mergeRegister } from '@lexical/utils';
	import { Heading3, Heading4, Bold, Italic, Link as LinkIcon, List, ListOrdered, Quote, Code, Undo2, Redo2, Pilcrow, Underline } from '@lucide/svelte';
	import { cleanExportedHtml } from '../editor/cleanHtml.js';
	import { isRawHtmlNode } from '../editor/RawHtmlNode.js';

	interface Props {
		value: string;
		onchange: (v: string) => void;
		disabled?: boolean;
		/** Der Text konnte nicht in den Editor geladen werden (Editor bleibt dann gesperrt und leer). */
		onfail?: () => void;
	}
	let { value, onchange, disabled = false, onfail }: Props = $props();

	let failed = $state(false);

	const editor = getContext<LexicalEditor>('editor');

	let lastEmitted: string | null = null;
	let active = $state({ bold: false, italic: false, underline: false, code: false, link: false, block: 'p' });
	let canUndo = $state(false);
	let canRedo = $state(false);

	function load(html: string) {
		let ok = false;
		editor.update(
			() => {
				const root = getRoot();
				root.clear();
				const doc = new DOMParser().parseFromString(html || '', 'text/html');
				// Block-Elemente, die in anderen Elementen stecken (z. B. <pre> in <li>), bringen Lexicals
				// Import zum Absturz. Vor dem Import durch einen Inline-Platzhalter ersetzen; die Originale
				// werden von RawHtmlNode unverändert gehalten und beim Export wieder ausgegeben.
				for (const el of Array.from(doc.body.querySelectorAll('pre, table, figure, iframe, video, details, dl, hr'))) {
					if (!doc.body.contains(el) || el.parentElement === doc.body) continue;
					const ph = doc.createElement('pb-raw');
					ph.setAttribute('data-html', el.outerHTML);
					el.replaceWith(ph);
				}
				const nodes = generateNodesFromDOM(editor, doc);
				// Lose Inline-Knoten (Text, Bilder) direkt unter der Wurzel in Absätze packen
				let para = null as ReturnType<typeof createParagraphNode> | null;
				for (const n of nodes) {
					if (isElementNode(n) && !n.isInline()) {
						para = null;
						root.append(n);
					} else if (isRawHtmlNode(n) && !n.isInline()) {
						para = null;
						root.append(n);
					} else {
						if (!para) {
							para = createParagraphNode();
							root.append(para);
						}
						para.append(n);
					}
				}
				if (!root.getFirstChild()) root.append(createParagraphNode());
				ok = true;
			},
			{ tag: HISTORY_MERGE_TAG, discrete: true }
		);
		if (!ok) {
			// Der Import ist gescheitert (Lexical hat den Fehler geschluckt). Nichts überschreiben lassen:
			// Editor sperren und der Seite Bescheid geben, damit sie die HTML-Ansicht zeigt.
			failed = true;
			editor.setEditable(false);
			onfail?.();
		} else if (failed) {
			failed = false;
			editor.setEditable(!disabled);
		}
	}

	// Von außen geänderter Text (KI-Vorschlag, Zurücksetzen …) → Editor neu laden
	$effect(() => {
		const v = value;
		untrack(() => {
			if (v !== lastEmitted) {
				load(v);
				lastEmitted = v;
			}
		});
	});

	$effect(() => {
		editor.setEditable(!disabled && !failed);
	});

	onMount(() =>
		mergeRegister(
			editor.registerUpdateListener(({ editorState, dirtyElements, dirtyLeaves, tags }) => {
				editorState.read(() => {
					const sel = getSelection();
					if (isRangeSelection(sel)) {
						const anchor = sel.anchor.getNode();
						const top = anchor.getKey() === 'root' ? anchor : anchor.getTopLevelElementOrThrow();
						const parentLink = findMatchingParent(anchor, isLinkNode);
						let block = 'p';
						if (isHeadingNode(top)) block = top.getTag();
						else if (isQuoteNode(top)) block = 'quote';
						else if (isListNode(top)) block = top.getListType() === 'number' ? 'ol' : 'ul';
						active = {
							bold: sel.hasFormat('bold'),
							italic: sel.hasFormat('italic'),
							underline: sel.hasFormat('underline'),
							code: sel.hasFormat('code'),
							link: !!parentLink || isLinkNode(anchor),
							block
						};
					}
				});
				if (tags.has(HISTORY_MERGE_TAG)) return;
				if (dirtyElements.size === 0 && dirtyLeaves.size === 0) return;
				const html = editorState.read(() => cleanExportedHtml(generateHtmlFromNodes(editor)));
				if (html === lastEmitted) return;
				lastEmitted = html;
				onchange(html);
			}),
			editor.registerCommand(CAN_UNDO_COMMAND, (p: boolean) => ((canUndo = p), false), COMMAND_PRIORITY_LOW),
			editor.registerCommand(CAN_REDO_COMMAND, (p: boolean) => ((canRedo = p), false), COMMAND_PRIORITY_LOW)
		)
	);

	function block(kind: 'p' | 'h3' | 'h4' | 'quote') {
		if (kind !== 'p' && active.block === kind) kind = 'p';
		if (isListLike()) editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
		editor.update(() => {
			const sel = getSelection();
			if (!isRangeSelection(sel)) return;
			setBlocksType(sel, () => (kind === 'p' ? createParagraphNode() : kind === 'quote' ? createQuoteNode() : createHeadingNode(kind)));
		});
		editor.focus();
	}
	const isListLike = () => active.block === 'ul' || active.block === 'ol';

	function list(kind: 'ul' | 'ol') {
		editor.dispatchCommand(active.block === kind ? REMOVE_LIST_COMMAND : kind === 'ul' ? INSERT_UNORDERED_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND, undefined);
		editor.focus();
	}
	function link() {
		if (active.link) {
			editor.dispatchCommand(TOGGLE_LINK_COMMAND, null);
			return;
		}
		const href = prompt('Link-Adresse (URL):', 'https://');
		if (href && /^(https?:\/\/|\/|#|mailto:)/i.test(href.trim())) editor.dispatchCommand(TOGGLE_LINK_COMMAND, href.trim());
	}
	const fmt = (f: 'bold' | 'italic' | 'underline' | 'code') => {
		editor.dispatchCommand(FORMAT_TEXT_COMMAND, f);
		editor.focus();
	};
</script>

<div class="tb" role="toolbar" aria-label={t('Text formatieren')}>
	<button type="button" class="tool" onclick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)} disabled={disabled || !canUndo} title={t('Rückgängig')} aria-label={t('Rückgängig')}><Undo2 class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" onclick={() => editor.dispatchCommand(REDO_COMMAND, undefined)} disabled={disabled || !canRedo} title={t('Wiederholen')} aria-label={t('Wiederholen')}><Redo2 class="icon-sm" strokeWidth={1.5} /></button>
	<span class="sep" aria-hidden="true"></span>
	<button type="button" class="tool" class:on={active.block === 'p'} onclick={() => block('p')} {disabled} title={t('Absatz')} aria-label={t('Absatz')}><Pilcrow class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.block === 'h3'} onclick={() => block('h3')} {disabled} title={t('Überschrift 2')} aria-label={t('Überschrift 2')}><Heading3 class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.block === 'h4'} onclick={() => block('h4')} {disabled} title={t('Überschrift 3')} aria-label={t('Überschrift 3')}><Heading4 class="icon-sm" strokeWidth={1.5} /></button>
	<span class="sep" aria-hidden="true"></span>
	<button type="button" class="tool" class:on={active.bold} onclick={() => fmt('bold')} {disabled} title={t('Fett (Strg+B)')} aria-label={t('Fett')}><Bold class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.italic} onclick={() => fmt('italic')} {disabled} title={t('Kursiv (Strg+I)')} aria-label={t('Kursiv')}><Italic class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.underline} onclick={() => fmt('underline')} {disabled} title={t('Unterstrichen (Strg+U)')} aria-label={t('Unterstrichen')}><Underline class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.code} onclick={() => fmt('code')} {disabled} title={t('Code')} aria-label={t('Code')}><Code class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.link} onclick={link} {disabled} title={active.link ? t('Link entfernen') : t('Link einfügen')} aria-label={t('Link')}><LinkIcon class="icon-sm" strokeWidth={1.5} /></button>
	<span class="sep" aria-hidden="true"></span>
	<button type="button" class="tool" class:on={active.block === 'ul'} onclick={() => list('ul')} {disabled} title={t('Aufzählung')} aria-label={t('Aufzählung')}><List class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.block === 'ol'} onclick={() => list('ol')} {disabled} title={t('Nummerierte Liste')} aria-label={t('Nummerierte Liste')}><ListOrdered class="icon-sm" strokeWidth={1.5} /></button>
	<button type="button" class="tool" class:on={active.block === 'quote'} onclick={() => block('quote')} {disabled} title={t('Zitat')} aria-label={t('Zitat')}><Quote class="icon-sm" strokeWidth={1.5} /></button>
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
		margin-bottom: 0.5rem;
	}
	.tool {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 36px;
		height: 36px;
		padding: 0 0.5rem;
		border: 0;
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
		transition: background 0.15s, color 0.15s;
	}
	.tool:hover:not(:disabled) {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.tool.on {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
		box-shadow: var(--glass-specular);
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
