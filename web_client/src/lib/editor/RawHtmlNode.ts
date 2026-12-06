import { t } from '#lib/i18n.svelte.js';
import {
	DecoratorNode,
	type DOMConversionMap,
	type DOMExportOutput,
	type LexicalNode,
	type NodeKey,
	type SerializedLexicalNode,
	type Spread
} from 'lexical';
import { sanitizeHtml } from '#lib/sanitize.js';

/**
 * Hält HTML, das der Editor nicht selbst bearbeiten kann (Bilder, Tabellen,
 * Code-Blöcke, Trennlinien …), unverändert fest. Es wird angezeigt und beim
 * Speichern 1:1 wieder ausgegeben – so geht beim Bearbeiten nichts verloren.
 * Bearbeiten lässt es sich in der HTML-Ansicht.
 */
export type SerializedRawHtmlNode = Spread<{ html: string; inline: boolean; wide?: boolean }, SerializedLexicalNode>;

export class RawHtmlNode extends DecoratorNode<null> {
	__html: string;
	__inline: boolean;
	/** Block-Element (z. B. <pre>), das in einem Listenpunkt o. Ä. steckt: technisch inline, sieht aus wie ein Block. */
	__wide: boolean;

	// svelte-lexical soll keine Komponente einhängen – wir zeichnen selbst.
	static skipDecorateRender = true;

	static getType(): string {
		return 'raw-html';
	}
	static clone(node: RawHtmlNode): RawHtmlNode {
		return new RawHtmlNode(node.__html, node.__inline, node.__wide, node.__key);
	}
	static importJSON(s: SerializedRawHtmlNode): RawHtmlNode {
		return new RawHtmlNode(s.html, s.inline, !!s.wide);
	}
	static importDOM(): DOMConversionMap {
		const conv = (inline: boolean) => () => ({
			conversion: (el: HTMLElement) => {
				// Steckt der Block z. B. in einem <li>, darf er dort kein Block-Knoten sein
				// (Lexical wirft sonst beim Import und der Editor bleibt leer).
				const parent = el.parentElement;
				const nested = !!parent && !['BODY', 'HTML'].includes(parent.tagName);
				return { node: new RawHtmlNode(el.outerHTML, inline || nested, nested && !inline) };
			},
			priority: 3 as const
		});
		return {
			// Platzhalter für verschachtelte Blöcke (z. B. <pre> in <li>), siehe RichBridge.load()
			'pb-raw': () => ({
				conversion: (el: HTMLElement) => ({ node: new RawHtmlNode(el.getAttribute('data-html') ?? '', true, true) }),
				priority: 3 as const
			}),
			img: conv(true),
			table: conv(false),
			pre: conv(false),
			hr: conv(false),
			figure: conv(false),
			iframe: conv(false),
			video: conv(false),
			details: conv(false),
			dl: conv(false)
		};
	}

	constructor(html: string, inline = false, wide = false, key?: NodeKey) {
		super(key);
		this.__html = html;
		this.__inline = inline;
		this.__wide = wide;
	}
	exportJSON(): SerializedRawHtmlNode {
		return { type: 'raw-html', version: 1, html: this.__html, inline: this.__inline, wide: this.__wide };
	}
	exportDOM(): DOMExportOutput {
		const t = document.createElement('template');
		t.innerHTML = this.__html;
		return { element: (t.content.firstElementChild as HTMLElement) ?? document.createElement('span') };
	}
	createDOM(): HTMLElement {
		const el = document.createElement(this.__inline ? 'span' : 'div');
		el.className = 'raw-html' + (this.__inline ? ' inline' : '') + (this.__wide ? ' wide' : '');
		el.setAttribute('contenteditable', 'false');
		el.title = t('Wird unverändert übernommen – bearbeiten in der HTML-Ansicht');
		el.innerHTML = sanitizeHtml(this.__html);
		return el;
	}
	updateDOM(): boolean {
		return false;
	}
	isInline(): boolean {
		return this.__inline;
	}
	getTextContent(): string {
		return '';
	}
	decorate(): null {
		return null;
	}
}

export function isRawHtmlNode(n: LexicalNode | null | undefined): n is RawHtmlNode {
	return n instanceof RawHtmlNode;
}
