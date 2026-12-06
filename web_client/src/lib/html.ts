/** HTML-Hilfen für den Übersetzungs-Editor (Port der Funktionen aus dem alten Client). */

const BLOCKS =
	'(?:div|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|pre|h[1-6]|hr|figure|figcaption|aside|section|article|header|footer|nav)';

/**
 * Macht aus Fließtext / einem einzigen Absatz mehrere <p>-Absätze (wie wpautop):
 * - schon mehrere <p> → unverändert
 * - Leerzeilen → Absatzgrenzen
 * - sonst: an Satzenden trennen (~260 Zeichen pro Absatz)
 */
export function autop(text: string): string {
	if (!text.trim()) return text;
	const pCount = (text.match(/<p[\s>]/gi) ?? []).length;
	if (pCount > 1) return text;

	let plain = text;
	if (pCount === 1) {
		plain = plain
			.replace(/<p[^>]*>/gi, '')
			.replace(/<\/p>/gi, ' ')
			.replace(/<br\s*\/?>/gi, '\n')
			.trim();
	}
	plain = plain.replace(/\r\n|\r/g, '\n').trim().replace(/\n{3,}/g, '\n\n');

	if (plain.includes('\n\n')) {
		plain = plain.replace(new RegExp(`(</?${BLOCKS}[^>]*>)`, 'gi'), '\n$1\n');
		plain = plain.replace(/\n{2,}/g, '\n\n').trim();
		const out: string[] = [];
		for (const chunk of plain.split(/\n\s*\n/)) {
			const t = chunk.trim();
			if (!t) continue;
			out.push(new RegExp(`^<${BLOCKS}`, 'i').test(t) ? t : `<p>${t.replace(/\n/g, '<br>\n')}</p>`);
		}
		return out.join('\n');
	}

	const normalized = plain.replace(/\n/g, ' ').replace(/ {2,}/g, ' ').trim();
	const sentences = normalized.split(/(?<=[.!?])\s+(?=[A-ZÄÖÜÀ-ɏ])/);
	if (sentences.length <= 1) return `<p>${normalized}</p>`;

	const SOFT_LIMIT = 260;
	const paragraphs: string[] = [];
	let acc = '';
	for (const s of sentences) {
		const sentence = s.trim();
		if (!sentence) continue;
		if (!acc) acc = sentence;
		else if (acc.length >= SOFT_LIMIT) {
			paragraphs.push(acc);
			acc = sentence;
		} else acc += ' ' + sentence;
	}
	if (acc) paragraphs.push(acc);
	return paragraphs.map((p) => `<p>${p}</p>`).join('\n');
}

/**
 * Räumt typische KI-/DeepL-Artefakte auf: maskierte Schließ-Tags (`<\/p>`),
 * übrig gebliebene `<\n`, verwaiste Backslashes am Zeilenende, mehrfache Leerzeilen.
 */
export function tidy(text: string): string {
	const bs = '\\';
	return text
		.split('<' + bs + '/')
		.join('</')
		.split('<' + bs + 'n')
		.join('')
		.replace(/<\\[ \t]*(\r\n|\r|\n)/g, '$1')
		.replace(/<\\[ \t]*$/gm, '')
		.replace(/\n{3,}/g, '\n\n');
}

export interface EditResult {
	value: string;
	selStart: number;
	selEnd: number;
}

/** Umschließt die Auswahl mit Tags (oder fügt ein leeres Paar ein). */
export function wrapSelection(value: string, start: number, end: number, open: string, close: string): EditResult {
	const sel = value.slice(start, end);
	const next = value.slice(0, start) + open + sel + close + value.slice(end);
	return { value: next, selStart: start + open.length, selEnd: start + open.length + sel.length };
}

/** Macht aus der Auswahl (zeilenweise) eine Liste. */
export function toList(value: string, start: number, end: number, tag: 'ul' | 'ol'): EditResult {
	const sel = value.slice(start, end);
	const lines = sel.split('\n').map((l) => l.trim()).filter(Boolean);
	const items = (lines.length ? lines : ['']).map((l) => `\t<li>${l}</li>`).join('\n');
	const block = `<${tag}>\n${items}\n</${tag}>`;
	return { value: value.slice(0, start) + block + value.slice(end), selStart: start, selEnd: start + block.length };
}

/** Link um die Auswahl legen; ohne Auswahl mit Platzhaltertext. */
export function toLink(value: string, start: number, end: number, href: string): EditResult {
	const sel = value.slice(start, end) || 'Link';
	const open = `<a href="${href.replace(/"/g, '&quot;')}">`;
	const block = open + sel + '</a>';
	return {
		value: value.slice(0, start) + block + value.slice(end),
		selStart: start + open.length,
		selEnd: start + open.length + sel.length
	};
}
