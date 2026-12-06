/**
 * Hebt Glossar-Begriffe in Texten hervor, ohne das DOM zu verändern
 * (CSS Custom Highlight API). Funktioniert deshalb auch im Editor, ohne den
 * Inhalt oder den Cursor zu stören. Stile: ::highlight(gl-src) / ::highlight(gl-tr).
 */
export interface HlParams {
	words: string[];
	name: 'gl-src' | 'gl-tr';
	/** Wird nur zum Neuzeichnen genutzt (z. B. der HTML-Text). */
	dep?: unknown;
}

const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const roots = new Map<string, Map<Element, string[]>>();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function repaint(name: string) {
	if (!supported) return;
	const reg = roots.get(name);
	const ranges: Range[] = [];
	if (reg) {
		for (const [root, words] of reg) {
			const clean = [...new Set(words.map((w) => w.trim()).filter((w) => w.length > 1))].sort((a, b) => b.length - a.length);
			if (!clean.length) continue;
			const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${clean.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
			const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const text = n.nodeValue ?? '';
				re.lastIndex = 0;
				for (let m = re.exec(text); m; m = re.exec(text)) {
					const r = new Range();
					r.setStart(n, m.index);
					r.setEnd(n, m.index + m[0].length);
					ranges.push(r);
				}
			}
		}
	}
	if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
	else CSS.highlights.delete(name);
}

/** Svelte-Action: markiert die Wörter innerhalb des Elements. */
export function glossaryHighlight(node: HTMLElement, params: HlParams) {
	let p = params;
	let frame = 0;
	const schedule = () => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => repaint(p.name));
	};
	const register = () => {
		if (!roots.has(p.name)) roots.set(p.name, new Map());
		roots.get(p.name)!.set(node, p.words);
		schedule();
	};
	const mo = new MutationObserver(schedule);
	mo.observe(node, { childList: true, characterData: true, subtree: true });
	register();
	return {
		update(next: HlParams) {
			roots.get(p.name)?.delete(node);
			p = next;
			register();
		},
		destroy() {
			mo.disconnect();
			cancelAnimationFrame(frame);
			roots.get(p.name)?.delete(node);
			repaint(p.name);
		}
	};
}
