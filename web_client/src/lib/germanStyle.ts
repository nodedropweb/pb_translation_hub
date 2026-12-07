/**
 * Direkte Anrede in deutschen Texten finden (Richtlinie der deutschen Übersetzung, localize.drupal.de, Kapitel 04).
 * Dieselben Regeln wie im Server (server/lib/germanStyle.js); Code in Backticks zählt nicht.
 */
const WORDS = 'Sie|Ihnen|Ihr|Ihre|Ihrem|Ihren|Ihrer|Ihres|[Dd]u|[Dd]ir|[Dd]ich|[Dd]ein|[Dd]eine|[Dd]einem|[Dd]einen|[Dd]einer|[Dd]eines';
const SPLIT = new RegExp(`(\`[^\`]*\`)|(?<![\\p{L}\\p{N}_])(${WORDS})(?![\\p{L}\\p{N}_])`, 'gu');

export type Part = { text: string; hit: boolean };

/** Der Text in Stücken; `hit` markiert die Wörter der Anrede. */
export function addressParts(text: string): Part[] {
	const parts: Part[] = [];
	let last = 0;
	for (const m of text.matchAll(SPLIT)) {
		if (!m[2]) continue;
		parts.push({ text: text.slice(last, m.index), hit: false }, { text: m[2], hit: true });
		last = m.index + m[2].length;
	}
	parts.push({ text: text.slice(last), hit: false });
	return parts;
}

export const hasAddress = (text: string): boolean => addressParts(text).some((p) => p.hit);
