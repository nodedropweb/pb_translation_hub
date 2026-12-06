/**
 * Lexical exportiert HTML mit viel Beiwerk (dir, class, style="white-space…",
 * <b><strong>). Das hier macht daraus das schlichte HTML, das Drupal erwartet.
 */
export function cleanExportedHtml(html: string): string {
	const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
	const body = doc.body;
	const unwrap = (el: Element) => el.replaceWith(...Array.from(el.childNodes));

	// Rohe Blöcke (Bilder, Tabellen …) nicht anfassen
	const isRaw = (el: Element) => !!el.closest('table, pre, figure, details, dl, video, iframe');

	for (const el of Array.from(body.querySelectorAll('*'))) {
		if (isRaw(el)) continue;
		// Lexical verpackt jedes Textstück in <span style="white-space: pre-wrap;">
		if (el.tagName === 'SPAN' && !el.getAttribute('class') && /^\s*white-space:\s*pre-wrap;?\s*$/.test(el.getAttribute('style') ?? '')) {
			unwrap(el);
			continue;
		}
		if (el.tagName === 'IMG' || el.tagName === 'HR') continue;
		for (const a of ['dir', 'class', 'style', 'value']) el.removeAttribute(a);
		if (el.tagName === 'A') el.removeAttribute('rel');
	}
	// <b><strong>x</strong></b> → <strong>x</strong>, ebenso <i><em>
	for (const el of Array.from(body.querySelectorAll('b, i'))) {
		if (isRaw(el)) continue;
		const inner = el.firstElementChild;
		if (el.children.length === 1 && inner && el.textContent === inner.textContent && ['STRONG', 'EM'].includes(inner.tagName)) unwrap(el);
		else {
			const n = doc.createElement(el.tagName === 'B' ? 'strong' : 'em');
			n.append(...Array.from(el.childNodes));
			el.replaceWith(n);
		}
	}
	// leere Absätze mit nur <br> entfernen
	for (const p of Array.from(body.querySelectorAll('p'))) {
		if (p.innerHTML.trim() === '<br>') p.remove();
	}
	return body.innerHTML.replace(/<\/(p|ul|ol|h[1-6]|blockquote|li)>(?=<)/g, '</$1>\n').trim();
}
