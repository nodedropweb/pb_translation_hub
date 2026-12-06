'use strict';

/**
 * Macht Codestücke einer Modulbeschreibung darstellbar, ohne dass Inhalt verloren geht.
 *
 * drupal.org liefert die Beschreibung so, wie sie getippt wurde: Code steht oft in <code> ohne <pre>, und HTML oder PHP
 * darin ist nicht maskiert. Browser, Editor und KI lesen das als echtes Markup – Teile verschwinden, Blöcke zerreißen.
 * drupal.org selbst zeigt solchen Code als Text. Diese Funktion stellt das her:
 *   - rohes Markup in <code> wird maskiert (&lt;head&gt;),
 *   - mehrzeiliger Code wird zu <pre><code>…</code></pre> (damit ist er auch vor der KI-Übersetzung geschützt).
 * Einfache Auszeichnungen (em, strong, a …) bleiben, wie sie sind. Die Funktion ist idempotent; gespeicherte Texte
 * werden nicht verändert, sie wird auf dem Weg zur Ausgabe angewendet. Reine Funktion ohne Netz und Datenbank.
 */

// Auszeichnungen, die in <code> gewollt sein können; alles andere ist Code, der gezeigt werden soll.
const FORMATTING = new Set(['a', 'b', 'br', 'em', 'i', 'span', 'strong', 'u', 'mark', 'sub', 'sup']);

const BLOCK_RE = /(<pre\b[^>]*>[\s\S]*?<\/pre>)|<code\b([^>]*)>([\s\S]*?)<\/code>/gi;
const INNER_CODE_RE = /(<code\b[^>]*>)([\s\S]*?)(<\/code>)/gi;
// Beginn von etwas, das ein Browser als Markup liest: Tag, schließendes Tag, Kommentar, Doctype, PHP-Anfang.
const MARKUP_RE = /<(?=[a-z!?/])/i;

const escapeText = (s) =>
  s.replace(/&(?!(?:[a-z][a-z0-9]{1,31}|#\d{1,7}|#x[0-9a-f]{1,6});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Enthält der Inhalt Markup, das nicht bloß eine ausgeglichene Auszeichnung ist? */
function hasRawMarkup(inner) {
  if (!MARKUP_RE.test(inner)) return false;
  const open = {};
  let rest = inner.replace(/<(\/?)([a-z][a-z0-9-]*)(?:\s[^<>]*)?(\/?)>/gi, (tag, close, name, selfClosing) => {
    const key = name.toLowerCase();
    if (!FORMATTING.has(key)) return tag;
    if (key !== 'br' && !selfClosing) open[key] = (open[key] || 0) + (close ? -1 : 1);
    return '';
  });
  rest = MARKUP_RE.test(rest);
  return rest || Object.values(open).some((n) => n !== 0);
}

/** Inhalt ohne die Leerzeilen am Anfang und Ende, Zeilenumbrüche vereinheitlicht. */
const trimLines = (s) => s.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');

function normalizeCodeBlocks(html) {
  if (typeof html !== 'string' || html.indexOf('<') < 0) return html;
  return html.replace(BLOCK_RE, (match, pre, attrs, inner) => {
    if (pre) {
      // Vorhandener Block: nur rohes Markup in seinem <code> maskieren.
      return pre.replace(INNER_CODE_RE, (m, start, body, end) => (hasRawMarkup(body) ? start + escapeText(body) + end : m));
    }
    const raw = hasRawMarkup(inner);
    const body = trimLines(inner);
    if (!body.includes('\n')) return raw ? `<code${attrs}>${escapeText(inner)}</code>` : match;
    // Mehrzeilig: ein <br> neben dem Zeilenumbruch zählt nicht doppelt.
    const text = raw ? escapeText(body) : body.replace(/<br\s*\/?>\n?/gi, '\n');
    return `<pre><code${attrs}>${text}</code></pre>`;
  });
}

/** Beschreibung und Kurzbeschreibung eines Übersetzungs-Objekts ({ value, summary } oder Text). */
function normalizeBody(body) {
  if (typeof body === 'string') return normalizeCodeBlocks(body);
  if (!body || typeof body !== 'object') return body;
  const out = { ...body };
  for (const key of ['value', 'summary']) if (typeof out[key] === 'string') out[key] = normalizeCodeBlocks(out[key]);
  return out;
}

module.exports = { normalizeCodeBlocks, normalizeBody, hasRawMarkup };
