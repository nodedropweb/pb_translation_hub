'use strict';

/**
 * Rechtliche Seiten des Hubs (Impressum, Datenschutzerklärung) in mehreren Sprachen.
 *
 * Der Text darf HTML sein (etwa aus einem Generator) oder einfacher Text: Leerzeilen trennen Absätze, "## " und
 * "### " machen Überschriften, Zeilen mit "- " eine Liste. Ausgeliefert wird immer gefiltertes HTML. Platzhalter der
 * Vorlagen ([[Name]]) verhindern das Veröffentlichen, damit keine halbe Seite online geht.
 */

const PAGES = ['imprint', 'privacy'];
const LANGS = ['de', 'en'];
const TITLE_MAX = 200;
const BODY_MAX = 200000;
const BLOCK_TAG = /<\/?(p|h[1-6]|ul|ol|li|div|table|br|section|article|blockquote|dl)\b[^>]*>/i;

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Adressen und E-Mail-Adressen im einfachen Text werden Links. */
const linkify = (s) => s
  .replace(/\bhttps?:\/\/[^\s<]*[^\s<.,;:)\]]/g, (u) => `<a href="${u}">${u}</a>`)
  .replace(/(^|[\s(])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (m, before, mail) => `${before}<a href="mailto:${mail}">${mail}</a>`);

/** Einfacher Text → HTML. Nur für Eingaben ohne eigene Block-Elemente. */
function textToHtml(text) {
  const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  const out = [];
  for (const block of blocks) {
    let paragraph = [];
    let list = [];
    const flush = () => {
      if (paragraph.length) out.push(`<p>${paragraph.join('<br>')}</p>`);
      if (list.length) out.push(`<ul>${list.map((li) => `<li>${li}</li>`).join('')}</ul>`);
      paragraph = [];
      list = [];
    };
    for (const raw of block.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const heading = /^(#{2,3})\s+(.*)$/.exec(line);
      if (heading) {
        flush();
        out.push(`<h${heading[1].length}>${linkify(escapeHtml(heading[2]))}</h${heading[1].length}>`);
      } else if (line.startsWith('- ')) {
        if (paragraph.length) flush();
        list.push(linkify(escapeHtml(line.slice(2))));
      } else {
        if (list.length) flush();
        paragraph.push(linkify(escapeHtml(line)));
      }
    }
    flush();
  }
  return out.join('\n');
}

/** Gefiltertes HTML für die Anzeige; `clean` ist der HTML-Filter des Servers. */
function renderBody(body, clean = require('./sanitizeContent').cleanHtml) {
  const text = String(body || '');
  return clean(BLOCK_TAG.test(text) ? text : textToHtml(text));
}

/** Noch nicht ausgefüllte Platzhalter der Vorlagen, z. B. "[[Anschrift]]". */
const placeholders = (text) => [...new Set(String(text || '').match(/\[\[[^\]\n]{0,120}\]\]/g) || [])];

/** Prüft eine Eingabe des Administrators; `error` ist null, wenn sie gespeichert werden darf. */
function checkInput({ page, lang, title, body, published }) {
  if (!PAGES.includes(page) || !LANGS.includes(lang)) return { error: 'Unbekannte Seite oder Sprache.' };
  if (typeof title !== 'string' || typeof body !== 'string') return { error: 'Titel und Text fehlen.' };
  if (title.length > TITLE_MAX || body.length > BODY_MAX) return { error: 'Titel oder Text ist zu lang.' };
  const publish = published === true || published === 1 || published === '1';
  if (publish && (!title.trim() || !body.trim())) return { error: 'Zum Veröffentlichen braucht es Titel und Text.' };
  const open = publish ? placeholders(`${title}\n${body}`) : [];
  if (open.length) return { error: `Zum Veröffentlichen bitte erst alle Platzhalter ausfüllen: ${open.slice(0, 5).join(', ')}` };
  return { error: null, value: { page, lang, title: title.trim(), body, published: publish ? 1 : 0 } };
}

/** Von den veröffentlichten Fassungen einer Seite die gewünschte Sprache, sonst Englisch, sonst die vorhandene. */
function pickLanguage(rows, lang) {
  return rows.find((r) => r.lang === lang) || rows.find((r) => r.lang === 'en') || rows[0] || null;
}

module.exports = { PAGES, LANGS, textToHtml, renderBody, placeholders, checkInput, pickLanguage };
