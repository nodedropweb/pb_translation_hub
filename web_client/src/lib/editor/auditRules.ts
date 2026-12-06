import { t } from '#lib/i18n.svelte.js';
import type { AuditFinding } from '#lib/api/types.js';
import type { MarkRule } from './auditMarks.js';

/** Wie der Server (lib/audit.js → normUrl): Link-Ziele ohne drupal.org-Präfix, Anker und Parameter vergleichbar machen. */
export function normUrl(u: string): string {
	return u
		.replace(/&amp;/g, '&')
		.trim()
		.replace(/^https?:\/\//i, '')
		.replace(/^www\./i, '')
		.replace(/^drupal\.org/i, '')
		.replace(/[?#].*$/, '')
		.replace(/\/+$/, '')
		.toLowerCase();
}

const fold = (s: string) =>
	s.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss');

function sourceUrls(srcHtml: string): Set<string> {
	const out = new Set<string>();
	const doc = new DOMParser().parseFromString(srcHtml, 'text/html');
	for (const a of doc.querySelectorAll('a[href]')) out.add(normUrl(a.getAttribute('href') ?? ''));
	return out;
}

export interface AuditRuleSet {
	src: MarkRule[];
	tr: MarkRule[];
}

export const CHECK_LABEL: Record<string, string> = {
	title: t('Titel'),
	modules: t('Modulnamen'),
	links: t('Links'),
	glossary: t('Glossar'),
	complete: t('Unvollständig')
};

/** Markierungsregeln für Original (src) und Editor (tr) aus den Treffern eines Moduls. */
export function buildRules(findings: AuditFinding[], srcHtml: string): AuditRuleSet {
	const src: MarkRule[] = [];
	const tr: MarkRule[] = [];
	const srcUrls = sourceUrls(srcHtml);

	for (const f of findings) {
		if (f.check === 'links' && f.items?.length) {
			const lost = new Set(f.items);
			src.push({
				kind: 'el',
				selector: 'a[href]',
				id: 'links',
				test: (el) => lost.has(normUrl(el.getAttribute('href') ?? '')),
				tip: t('Dieser Link fehlt in der Übersetzung oder wurde dort verändert.')
			});
			tr.push({
				kind: 'el',
				selector: 'a[href]',
				id: 'links',
				test: (el) => {
					const u = normUrl(el.getAttribute('href') ?? '');
					return !!u && !u.startsWith('#') && !u.startsWith('mailto:') && !srcUrls.has(u);
				},
				tip: t('Dieses Link-Ziel kommt im Original nicht vor. Erwartet wird zum Beispiel: {items}', { items: f.items[0] })
			});
		}

		if (f.check === 'modules' && f.items?.length) {
			for (const name of f.items) {
				src.push({
					kind: 'el',
					selector: 'a, code',
					id: `modules:${name}`,
					test: (el) => (el.textContent ?? '').trim() === name,
					tip: t('Der Modulname „{name}“ fehlt unverändert in der Übersetzung.', { name })
				});
				tr.push({
					kind: 'el',
					selector: 'a, code',
					id: `modules:${name}`,
					test: (el) => {
						const t = (el.textContent ?? '').trim();
						return t !== name && fold(t) === fold(name);
					},
					tip: t('Modulnamen bleiben unverändert: hier muss „{name}“ stehen.', { name })
				});
			}
		}

		if (f.check === 'glossary' && f.term && f.preferred) {
			const id = `glossary:${f.term}`;
			src.push({
				kind: 'text',
				id,
				words: [f.term, ...(f.forms ?? [])],
				tip: t('Glossar: „{term}“ soll mit „{preferred}“ übersetzt werden – in der Übersetzung nicht gefunden.', { term: f.term, preferred: f.preferred })
			});
			tr.push({
				kind: 'text',
				id,
				words: [f.term],
				tip: t('Glossar: Hier steht noch „{term}“. Gewünscht ist „{preferred}“.', { term: f.term, preferred: f.preferred })
			});
		}

		if (f.check === 'complete' && (f.srcPre ?? 0) >= 1 && (f.trPre ?? 0) < (f.srcPre ?? 0) * 0.7) {
			src.push({
				kind: 'el',
				selector: 'pre',
				id: 'complete',
				test: () => true,
				tip: t('Code-Block im Original. Die Übersetzung hat {tr} von {src} Code-Blöcken – prüfen, ob er fehlt.', { tr: f.trPre ?? 0, src: f.srcPre ?? 0 })
			});
		}
	}
	return { src, tr };
}
