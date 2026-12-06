'use strict';

/**
 * Prüft die Tag-Struktur einer Übersetzung (offene, überzählige oder falsch verschachtelte Tags) und repariert sie.
 *
 * Es ist bewusst KEIN allgemeines „HTML Tidy": Der Text wird nicht umformatiert, es werden keine Tags entfernt oder
 * hinzugefügt außer den fehlenden/überzähligen Ende-Tags. Gemeldet wird nur, was die Übersetzung gegenüber einem
 * heilen Original verschlechtert (ist schon das Original kaputt, ist das keine Schuld der Übersetzung).
 * Reine Funktionen ohne Netz und Datenbank.
 */

const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'col']);
// Ende-Tag darf in HTML fehlen
const OPTIONAL_END = new Set(['p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'option']);
const TAG_RE = /<(\/?)([a-z][a-z0-9]*)\b[^>]*?(\/?)>/gi;

/** @returns {{kind: 'unclosed'|'stray'|'nesting', tag: string}[]} */
function structureIssues(html) {
  const issues = [];
  const stack = [];
  for (const m of String(html ?? '').matchAll(TAG_RE)) {
    const name = m[2].toLowerCase();
    if (m[3] || VOID.has(name)) continue;
    if (!m[1]) { stack.push(name); continue; }
    if (stack[stack.length - 1] === name) { stack.pop(); continue; }
    const at = stack.lastIndexOf(name);
    if (at === -1) { issues.push({ kind: 'stray', tag: name }); continue; }
    // Zwischen dem Ende-Tag und seinem Anfang sind Tags offen geblieben.
    for (const open of stack.splice(at + 1)) if (!OPTIONAL_END.has(open)) issues.push({ kind: 'nesting', tag: open });
    stack.pop();
  }
  for (const open of stack) if (!OPTIONAL_END.has(open)) issues.push({ kind: 'unclosed', tag: open });
  return issues;
}

/** Repariert die Struktur: fehlende Ende-Tags ergänzen, überzählige entfernen. Alles andere bleibt Zeichen für Zeichen. */
function repairStructure(html) {
  const src = String(html ?? '');
  let out = '';
  let last = 0;
  const stack = [];
  const closing = (names) => names.reverse().filter((n) => !OPTIONAL_END.has(n)).map((n) => `</${n}>`).join('');
  for (const m of src.matchAll(TAG_RE)) {
    const name = m[2].toLowerCase();
    out += src.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[3] || VOID.has(name)) { out += m[0]; continue; }
    if (!m[1]) { stack.push(name); out += m[0]; continue; }
    if (stack[stack.length - 1] === name) { stack.pop(); out += m[0]; continue; }
    const at = stack.lastIndexOf(name);
    if (at === -1) continue; // überzähliges Ende-Tag: weglassen
    out += closing(stack.splice(at + 1)) + m[0];
    stack.pop();
  }
  out += src.slice(last) + closing(stack.splice(0));
  return out;
}

/**
 * Treffer nur, wenn die Übersetzung Strukturfehler hat, das Original aber nicht.
 * @returns {{issues: {kind: string, tag: string}[]}|null}
 */
function analyzeStructure(srcHtml, trHtml) {
  const issues = structureIssues(trHtml);
  if (!issues.length) return null;
  if (structureIssues(srcHtml).length) return null;
  return { issues };
}

module.exports = { structureIssues, repairStructure, analyzeStructure };
