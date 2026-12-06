import DOMPurify from 'dompurify';

/**
 * HTML-Filter für die Vorschau von Drupal-Beschreibungen (Quelle und Übersetzung) mit DOMPurify.
 * Erlaubt nur harmlose Formatierung. Gespeichert wird, was der Server nach seinem eigenen Filter annimmt.
 */
const ALLOWED_TAGS = [
	'a', 'p', 'br', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 'code', 'pre', 'blockquote',
	'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
	'span', 'div', 'hr', 'sub', 'sup', 'dl', 'dt', 'dd', 'figure', 'figcaption'
];
const ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'width', 'height', 'colspan', 'rowspan'];

let ready = false;
function hooks() {
	if (ready) return;
	ready = true;
	DOMPurify.addHook('afterSanitizeAttributes', (node) => {
		if (node.tagName === 'A') {
			node.setAttribute('target', '_blank');
			node.setAttribute('rel', 'noopener noreferrer nofollow');
		}
		if (node.tagName === 'IMG') {
			node.setAttribute('loading', 'lazy');
			node.setAttribute('referrerpolicy', 'no-referrer');
		}
	});
}

export function sanitizeHtml(html: string): string {
	if (!html) return '';
	hooks();
	return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false });
}
