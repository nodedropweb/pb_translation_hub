import { t } from '#lib/i18n.svelte.js';
/**
 * Rechtschreib-/Grammatikprüfung (LanguageTool) für ein bearbeitbares Textfeld.
 *
 * Als Svelte-Action auf den Container des Editors gesetzt:
 *  - baut aus dem DOM den Text samt Markup (Code und Bilder werden nicht geprüft),
 *  - fragt den Hub (der leitet an den LanguageTool-Container weiter),
 *  - markiert Fundstellen per CSS Custom Highlight API (ändert den Text nicht),
 *  - zeigt bei Klick auf eine Markierung die Vorschläge, ein Klick ersetzt den Text.
 */
import { api } from '#lib/api/client.js';

export interface LtParams {
	langcode: string;
	/** Kleingeschriebene Wörter, die nie als Rechtschreibfehler gelten (Eigennamen, Glossar …). */
	known: Set<string>;
	/** Wird nach jeder Prüfung mit der Zahl der Hinweise aufgerufen. */
	onresult?: (r: { spelling: number; grammar: number; checking: boolean; supported: boolean }) => void;
}

interface Match {
	offset: number;
	length: number;
	kind: 'spelling' | 'grammar' | 'style';
	message: string;
	shortMessage: string;
	ruleId?: string;
	replacements: string[];
}
interface Seg {
	start: number;
	end: number;
	node: Text | null;
}

const DEBOUNCE_MS = 1500;
const IGNORE_KEY = 'pb-lt-ignore';
const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

// ── Highlights je Name über alle Editoren der Seite zusammenführen ─────────────
const painted = new Map<HTMLElement, { spell: Range[]; gram: Range[] }>();
function repaint() {
	if (!supported) return;
	const spell: Range[] = [];
	const gram: Range[] = [];
	for (const v of painted.values()) {
		spell.push(...v.spell);
		gram.push(...v.gram);
	}
	if (spell.length) CSS.highlights.set('lt-spell', new Highlight(...spell));
	else CSS.highlights.delete('lt-spell');
	if (gram.length) CSS.highlights.set('lt-gram', new Highlight(...gram));
	else CSS.highlights.delete('lt-gram');
}

// ── Persönliche Ignorierliste (pro Sprache, nur in diesem Browser) ────────────
function loadIgnored(lang: string): Set<string> {
	try {
		const all = JSON.parse(localStorage.getItem(IGNORE_KEY) ?? '{}') as Record<string, string[]>;
		return new Set(all[lang] ?? []);
	} catch {
		return new Set();
	}
}
function saveIgnored(lang: string, set: Set<string>) {
	try {
		const all = JSON.parse(localStorage.getItem(IGNORE_KEY) ?? '{}') as Record<string, string[]>;
		all[lang] = [...set];
		localStorage.setItem(IGNORE_KEY, JSON.stringify(all));
	} catch {
		/* ignorieren */
	}
}

const BLOCKS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE']);

/** Text + Markup aus dem Editor-DOM; `segs` ordnet Textbereiche den DOM-Textknoten zu. */
function buildAnnotation(root: HTMLElement) {
	const annotation: { text?: string; markup?: string; interpretAs?: string }[] = [];
	const segs: Seg[] = [];
	let pos = 0;
	let lastBlock: Element | null = null;

	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
		const value = n.nodeValue ?? '';
		if (!value) continue;
		const el = n.parentElement;
		if (!el) continue;
		// Roh-HTML-Blöcke (Bilder, Tabellen, Code-Blöcke) und Code: nicht prüfen
		const skip = !!el.closest('.raw-html, code, pre');
		const block = el.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote');
		if (block && block !== lastBlock && BLOCKS.has(block.tagName)) {
			// Absatzgrenze: im Text als Leerzeile sichtbar, im Offset-Raum eigenes Markup
			if (lastBlock) {
				annotation.push({ markup: '\n', interpretAs: '\n\n' });
				segs.push({ start: pos, end: pos + 1, node: null });
				pos += 1;
			}
			lastBlock = block;
		}
		if (skip) {
			annotation.push({ markup: value });
			segs.push({ start: pos, end: pos + value.length, node: null });
		} else {
			annotation.push({ text: value });
			segs.push({ start: pos, end: pos + value.length, node: n });
		}
		pos += value.length;
	}
	return { annotation, segs };
}

/** Offsets der Antwort → DOM-Range (auch über mehrere Textknoten hinweg). */
function toRange(segs: Seg[], offset: number, length: number): Range | null {
	const end = offset + length;
	let startNode: Text | null = null;
	let startOff = 0;
	let endNode: Text | null = null;
	let endOff = 0;
	for (const s of segs) {
		if (!s.node) continue;
		if (!startNode && offset >= s.start && offset < s.end) {
			startNode = s.node;
			startOff = offset - s.start;
		}
		if (end > s.start && end <= s.end) {
			endNode = s.node;
			endOff = end - s.start;
		}
	}
	if (!startNode || !endNode) return null;
	const r = new Range();
	try {
		r.setStart(startNode, startOff);
		r.setEnd(endNode, endOff);
	} catch {
		return null;
	}
	return r;
}

// ── Vorschlags-Fenster ────────────────────────────────────────────────────────
let pop: HTMLDivElement | null = null;
function closePop() {
	pop?.remove();
	pop = null;
}

export function languageTool(node: HTMLElement, initial: LtParams) {
	let params = initial;
	let status: 'unknown' | 'ok' | 'off' = 'unknown';
	let timer = 0;
	let token = 0;
	let current: { range: Range; match: Match; text: string }[] = [];
	let ignored = loadIgnored(params.langcode);
	let lastText = '';

	const editable = () => node.querySelector<HTMLElement>('[contenteditable="true"], [contenteditable]');
	const report = (spelling: number, grammar: number, checking = false, sup = true) =>
		params.onresult?.({ spelling, grammar, checking, supported: sup });

	async function ensureStatus() {
		if (status !== 'unknown') return status === 'ok';
		try {
			const s = await api.get<{ available: boolean; supported: boolean }>('/languagetool/status', { query: { langcode: params.langcode } });
			status = s.available && s.supported ? 'ok' : 'off';
		} catch {
			status = 'off';
		}
		if (status === 'off') report(0, 0, false, false);
		// Eigene Prüfung aktiv → die des Browsers ausschalten (sonst doppelte rote Linien und anderes Rechtsklick-Menü)
		const ed = editable();
		if (ed) ed.spellcheck = status !== 'ok';
		return status === 'ok';
	}

	async function run() {
		const root = editable();
		if (!root || !supported || !params.langcode) return;
		if (!(await ensureStatus())) return;
		const { annotation, segs } = buildAnnotation(root);
		const full = annotation.map((a) => a.text ?? a.markup ?? '').join('');
		if (!full.trim()) {
			painted.delete(node);
			repaint();
			current = [];
			report(0, 0);
			return;
		}
		if (full === lastText) return;
		const my = ++token;
		report(current.filter((c) => c.match.kind === 'spelling').length, current.filter((c) => c.match.kind !== 'spelling').length, true);
		try {
			const res = await api.post<{ supported: boolean; matches: Match[] }>('/languagetool/check', {
				langcode: params.langcode,
				annotation
			});
			if (my !== token) return; // inzwischen weitergetippt
			lastText = full;
			const spell: Range[] = [];
			const gram: Range[] = [];
			current = [];
			for (const m of res.matches) {
				const word = full.substr(m.offset, m.length);
				const lower = word.toLowerCase();
				if (ignored.has(lower)) continue;
				if (m.kind === 'spelling' && params.known.has(lower)) continue;
				if (m.kind === 'style') continue;
				const range = toRange(segs, m.offset, m.length);
				if (!range) continue;
				current.push({ range, match: m, text: word });
				(m.kind === 'spelling' ? spell : gram).push(range);
			}
			painted.set(node, { spell, gram });
			repaint();
			report(spell.length, gram.length);
		} catch {
			// Prüfdienst nicht erreichbar → still bleiben, Editor funktioniert weiter
			if (my === token) report(0, 0, false, false);
		}
	}

	function schedule() {
		clearTimeout(timer);
		timer = window.setTimeout(run, DEBOUNCE_MS);
	}

	function replace(range: Range, text: string) {
		const root = editable();
		if (!root) return;
		root.focus();
		const sel = getSelection();
		sel?.removeAllRanges();
		sel?.addRange(range);
		document.execCommand('insertText', false, text);
	}

	function hitAt(node: Node | null, offset: number) {
		if (!node) return undefined;
		return current.find((c) => {
			try {
				return c.range.isPointInRange(node, offset);
			} catch {
				return false;
			}
		});
	}

	/** Textposition unter dem Mauszeiger (Chrome/Safari und Firefox). */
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

	/** Linksklick auf eine Markierung → Vorschläge. */
	function onClick() {
		closePop();
		const sel = getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
		const hit = hitAt(sel.anchorNode, sel.anchorOffset);
		if (hit) showPop(hit);
	}

	/** Rechtsklick auf eine Markierung → unser Menü statt dem des Browsers. */
	function onContext(e: MouseEvent) {
		const pos = pointToPos(e.clientX, e.clientY);
		const hit = pos ? hitAt(pos.node, pos.offset) : undefined;
		if (!hit) return; // sonst normales Browser-Menü (Kopieren, Einfügen …)
		e.preventDefault();
		closePop();
		const sel = getSelection();
		sel?.removeAllRanges();
		const c = document.createRange();
		c.setStart(pos!.node, pos!.offset);
		c.collapse(true);
		sel?.addRange(c);
		showPop(hit, { x: e.clientX, y: e.clientY });
	}

	function showPop(hit: { range: Range; match: Match; text: string }, at?: { x: number; y: number }) {
		const rect = hit.range.getBoundingClientRect();
		const div = document.createElement('div');
		div.className = 'lt-pop';
		div.setAttribute('role', 'dialog');
		const title = document.createElement('p');
		title.className = 'lt-msg';
		title.textContent = hit.match.message;
		div.append(title);
		if (hit.match.replacements.length) {
			const row = document.createElement('div');
			row.className = 'lt-repl';
			for (const r of hit.match.replacements) {
				const b = document.createElement('button');
				b.type = 'button';
				b.textContent = r;
				b.addEventListener('mousedown', (ev) => ev.preventDefault());
				b.addEventListener('click', () => {
					closePop();
					replace(hit.range, r);
				});
				row.append(b);
			}
			div.append(row);
		}
		const ign = document.createElement('button');
		ign.type = 'button';
		ign.className = 'lt-ign';
		ign.textContent = hit.match.kind === 'spelling' ? t('Wort ignorieren') : t('Hinweis ausblenden');
		ign.addEventListener('mousedown', (ev) => ev.preventDefault());
		ign.addEventListener('click', () => {
			closePop();
			ignored.add(hit.text.toLowerCase());
			saveIgnored(params.langcode, ignored);
			lastText = '';
			void run();
		});
		div.append(ign);
		document.body.append(div);
		const w = div.offsetWidth;
		const left = at ? at.x : rect.left;
		const top = at ? at.y + 4 : rect.bottom + 6;
		div.style.left = `${Math.min(Math.max(8, left), window.innerWidth - w - 8)}px`;
		div.style.top = `${Math.min(top, window.innerHeight - div.offsetHeight - 8)}px`;
		pop = div;
	}

	const onDocDown = (e: MouseEvent) => {
		if (pop && !pop.contains(e.target as Node)) closePop();
	};
	const onKey = (e: KeyboardEvent) => {
		if (e.key === 'Escape') closePop();
	};

	const mo = new MutationObserver(schedule);
	mo.observe(node, { childList: true, characterData: true, subtree: true });
	node.addEventListener('click', onClick);
	node.addEventListener('contextmenu', onContext);
	document.addEventListener('mousedown', onDocDown, true);
	document.addEventListener('keydown', onKey);
	schedule();

	return {
		update(next: LtParams) {
			const langChanged = next.langcode !== params.langcode;
			params = next;
			if (langChanged) {
				status = 'unknown';
				ignored = loadIgnored(next.langcode);
				lastText = '';
			}
			schedule();
		},
		destroy() {
			clearTimeout(timer);
			mo.disconnect();
			node.removeEventListener('click', onClick);
			node.removeEventListener('contextmenu', onContext);
			const ed = editable();
			if (ed) ed.spellcheck = true;
			document.removeEventListener('mousedown', onDocDown, true);
			document.removeEventListener('keydown', onKey);
			closePop();
			painted.delete(node);
			repaint();
		}
	};
}
