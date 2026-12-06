'use strict';

/**
 * HTML-Filter des Servers für alles, was gespeichert oder ausgeliefert wird (Positivliste).
 * Beschreibungen dürfen formatieren, verlinken und Bilder zeigen; Skripte, Rahmen, Formulare, Stile,
 * Ereignis-Attribute und gefährliche Adressen werden entfernt.
 */

const sanitizeHtml = require('sanitize-html');
const { Parser } = require('htmlparser2');
const { wrapRawCode } = require('./completeness');

const TAGS = [
  'p', 'br', 'hr', 'wbr', 'a', 'img', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'small', 'big', 'mark',
  'code', 'pre', 'tt', 'kbd', 'samp', 'var', 'blockquote', 'q', 'cite', 'abbr', 'acronym', 'dfn', 'address', 'time',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'div', 'span', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'figure', 'figcaption',
  'details', 'summary', 'center', 'font', 'drupal-media', 'picture', 'source', 'video', 'audio', 'track',
];
const ALLOWED = new Set(TAGS);

const OPTIONS = {
  allowedTags: TAGS,
  allowedAttributes: {
    '*': ['class', 'id', 'title', 'lang', 'dir', 'align', 'role', 'tabindex', 'spellcheck', 'aria-*', 'data-*'],
    a: ['href', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    video: ['src', 'poster', 'controls', 'width', 'height', 'muted', 'loop', 'preload'], audio: ['src', 'controls', 'preload'],
    source: ['src', 'type', 'media'], track: ['src', 'kind', 'srclang', 'label'],
    table: ['border', 'cellpadding', 'cellspacing', 'width', 'summary', 'bgcolor'],
    tr: ['bgcolor', 'valign'],
    td: ['colspan', 'rowspan', 'headers', 'width', 'height', 'valign', 'bgcolor'],
    th: ['colspan', 'rowspan', 'headers', 'width', 'height', 'valign', 'scope', 'bgcolor'],
    col: ['span', 'width'], colgroup: ['span', 'width'],
    ol: ['start', 'type', 'reversed'], ul: ['type'], li: ['value', 'type'],
    blockquote: ['cite'], q: ['cite'], time: ['datetime'], font: ['color', 'face', 'size'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'ftp', 'irc', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowedSchemesAppliedToAttributes: ['href', 'src', 'cite', 'poster'],
  allowProtocolRelative: true,
  disallowedTagsMode: 'discard',
};

// Ein Element samt Attributen; Anführungszeichen dürfen ">" enthalten.
const ANY_TAG = /<\/?([a-zA-Z][^\s/<>]*)(?:\s(?:"[^"]*"|'[^']*'|[^'"<>])*)?\/?>/g;
const FRAME = /<iframe\b[^<>]*?\bsrc\s*=\s*(?:"((?:https?:)?\/\/[^"<>]+)"|'((?:https?:)?\/\/[^'<>]+)')[^<>]*>([\s\S]*?)<\/iframe>/gi;

/**
 * Nichts soll still verschwinden: Eingebettete Rahmen werden zu Verweisen, jedes andere nicht erlaubte Element bleibt
 * als LESBARER TEXT stehen. Modulbeschreibungen nennen oft Elemente als Beispiel ("<script>", "<your_theme>"); würden
 * sie entfernt, fehlte danach Text. Die Sicherheit stellt anschließend der Filter her, nicht dieser Schritt.
 */
function showAsText(html) {
  return html
    .replace(FRAME, (m, a, b, inner) => `<a href="${a || b}">${a || b}</a>${inner}`)
    .replace(ANY_TAG, (m, name) => (ALLOWED.has(name.toLowerCase()) ? m : m.replace(/</g, '&lt;').replace(/>/g, '&gt;')));
}

/** Beschreibung oder Kurzbeschreibung filtern. Roher PHP-Code wird vorher in einen Code-Block gerettet. */
function cleanHtml(html) {
  const input = String(html ?? '');
  if (!input) return '';
  return sanitizeHtml(showAsText(wrapRawCode(input)), OPTIONS);
}

/** Reintext (Titel, Alt-Texte): Elemente entfernen, sonst Zeichen für Zeichen lassen. */
function cleanText(text) {
  let out = String(text ?? '');
  let before;
  do { before = out; out = out.replace(/<\/?[a-z!?][^<>]*>/gi, ''); } while (out !== before);
  return out.replace(/[<>]/g, '').trim();
}

/** Alt-Texte: { id: text } */
function cleanAlts(alts) {
  if (!alts || typeof alts !== 'object' || Array.isArray(alts)) return {};
  const out = {};
  for (const [k, v] of Object.entries(alts)) if (typeof v === 'string') out[String(k).slice(0, 64)] = cleanText(v).slice(0, 500);
  return out;
}

const DANGEROUS_TAGS = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'select', 'textarea', 'meta', 'base', 'link', 'svg', 'math', 'template', 'noscript']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background']);

/** Enthält bereits gespeicherter Text etwas Gefährliches? (Für die Auslieferung älterer Bestände.) */
function hasUnsafeHtml(html) {
  let unsafe = false;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (DANGEROUS_TAGS.has(name)) unsafe = true;
      for (const [key, value] of Object.entries(attrs)) {
        if (key.startsWith('on') || key === 'srcdoc') unsafe = true;
        if (URL_ATTRS.has(key)) {
          // Browser ignorieren Steuer- und Leerzeichen im Schema.
          const url = String(value).replace(/[\u0000- ]+/g, '').toLowerCase();
          if (/^(javascript|vbscript|data):/.test(url) && !url.startsWith('data:image/')) unsafe = true;
        }
      }
    },
  }, { decodeEntities: true });
  parser.write(String(html ?? ''));
  parser.end();
  return unsafe;
}

module.exports = { cleanHtml, cleanText, cleanAlts, hasUnsafeHtml, OPTIONS };
