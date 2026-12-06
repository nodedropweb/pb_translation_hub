/**
 * Markiert die Stellen, die der Audit bemängelt – im Original (links) und im Editor (rechts) –
 * und zeigt beim Darüberfahren mit der Maus eine Erklärung. Ändert das DOM nicht
 * (CSS Custom Highlight API, wie beim Glossar); die Markierung folgt dem Text live, auch beim Tippen.
 *
 * Stile: ::highlight(au-src) / ::highlight(au-tr) in tokens.css.
 */

/** Eine Markierungsregel: entweder Wörter im Fließtext oder Elemente (Link, Code …), die ein Prädikat erfüllt. */
export type MarkRule =
	| { kind: 'text'; words: string[]; tip: string; id?: string }
	| { kind: 'el'; selector: string; test: (el: Element) => boolean; tip: string; id?: string };

export interface MarkParams {
	rules: MarkRule[];
	name: 'au-src' | 'au-tr';
}

interface Hit {
	range: Range;
	tip: string;
	id?: string;
}

const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const registry = new Map<string, Map<HTMLElement, Hit[]>>();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compute(root: HTMLElement, rules: MarkRule[]): Hit[] {
	const hits: Hit[] = [];
	for (const rule of rules) {
		if (rule.kind === 'el') {
			for (const el of root.querySelectorAll(rule.selector)) {
				if (!rule.test(el)) continue;
				const r = new Range();
				r.selectNodeContents(el);
				if (!r.collapsed) hits.push({ range: r, tip: rule.tip, id: rule.id });
			}
			continue;
		}
		const words = [...new Set(rule.words.map((w) => w.trim()).filter((w) => w.length > 1))].sort((a, b) => b.length - a.length);
		if (!words.length) continue;
		const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			// Roh-HTML-Blöcke im Editor und Code nicht als Fließtext durchsuchen
			if ((n.parentElement as Element | null)?.closest('pre')) continue;
			const text = n.nodeValue ?? '';
			re.lastIndex = 0;
			for (let m = re.exec(text); m; m = re.exec(text)) {
				const r = new Range();
				r.setStart(n, m.index);
				r.setEnd(n, m.index + m[0].length);
				hits.push({ range: r, tip: rule.tip, id: rule.id });
			}
		}
	}
	return hits;
}

function repaint(name: string) {
	if (!supported) return;
	const ranges: Range[] = [];
	for (const hits of registry.get(name)?.values() ?? []) for (const h of hits) ranges.push(h.range);
	if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
	else CSS.highlights.delete(name);
}

/** Springt zur ersten Markierung (optional einer bestimmten Regel-ID) und lässt sie kurz aufleuchten. */
export function revealMark(name: 'au-src' | 'au-tr', id?: string): boolean {
	for (const hits of registry.get(name)?.values() ?? []) {
		const h = hits.find((x) => !id || x.id === id);
		if (!h) continue;
		const el = h.range.startContainer instanceof Element ? h.range.startContainer : h.range.startContainer.parentElement;
		el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
		if (supported) {
			const flash = new Highlight(h.range);
			CSS.highlights.set('au-flash', flash);
			setTimeout(() => CSS.highlights.delete('au-flash'), 1400);
		}
		return true;
	}
	return false;
}

function pointToPos(x: number, y: number): { node: Node; offset: number } | null {
	const d = document as Document & {
		caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
	};
	if (d.caretRangeFromPoint) {
		const r = d.caretRangeFromPoint(x, y);
		return r ? { node: r.startContainer, offset: r.startOffset } : null;
	}
	const p = d.caretPositionFromPoint?.(x, y);
	return p ? { node: p.offsetNode, offset: p.offset } : null;
}

let tipEl: HTMLDivElement | null = null;
function hideTip() {
	tipEl?.remove();
	tipEl = null;
}
function showTip(text: string, x: number, y: number) {
	if (!tipEl) {
		tipEl = document.createElement('div');
		tipEl.className = 'au-tip';
		tipEl.setAttribute('role', 'tooltip');
		document.body.append(tipEl);
	}
	if (tipEl.textContent !== text) tipEl.textContent = text;
	const w = tipEl.offsetWidth;
	tipEl.style.left = `${Math.min(Math.max(8, x + 12), window.innerWidth - w - 8)}px`;
	tipEl.style.top = `${Math.min(y + 18, window.innerHeight - tipEl.offsetHeight - 8)}px`;
}

/** Svelte-Action: markiert die Treffer der Regeln innerhalb des Elements und erklärt sie beim Mouseover. */
export function auditMarks(node: HTMLElement, params: MarkParams) {
	let p = params;
	let frame = 0;
	let hits: Hit[] = [];

	const paint = () => {
		hits = compute(node, p.rules);
		if (!registry.has(p.name)) registry.set(p.name, new Map());
		if (hits.length) registry.get(p.name)!.set(node, hits);
		else registry.get(p.name)!.delete(node);
		repaint(p.name);
	};
	const schedule = () => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(paint);
	};

	function onMove(e: MouseEvent) {
		if (!hits.length) return hideTip();
		const pos = pointToPos(e.clientX, e.clientY);
		if (!pos) return hideTip();
		const hit = hits.find((h) => {
			try {
				return h.range.isPointInRange(pos.node, pos.offset);
			} catch {
				return false;
			}
		});
		if (!hit) return hideTip();
		// Der Zeiger muss wirklich über dem Text stehen (nicht in leerer Fläche daneben)
		const box = hit.range.getBoundingClientRect();
		if (e.clientY < box.top - 2 || e.clientY > box.bottom + 2) return hideTip();
		showTip(hit.tip, e.clientX, e.clientY);
	}

	const mo = new MutationObserver(schedule);
	mo.observe(node, { childList: true, characterData: true, subtree: true });
	node.addEventListener('mousemove', onMove);
	node.addEventListener('mouseleave', hideTip);
	node.addEventListener('mousedown', hideTip);
	paint();

	return {
		update(next: MarkParams) {
			registry.get(p.name)?.delete(node);
			repaint(p.name);
			p = next;
			schedule();
		},
		destroy() {
			mo.disconnect();
			cancelAnimationFrame(frame);
			node.removeEventListener('mousemove', onMove);
			node.removeEventListener('mouseleave', hideTip);
			node.removeEventListener('mousedown', hideTip);
			hideTip();
			registry.get(p.name)?.delete(node);
			repaint(p.name);
		}
	};
}
