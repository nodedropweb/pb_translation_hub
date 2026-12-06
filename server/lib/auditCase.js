'use strict';

/**
 * Bausteine für die Fall-Ansicht des Audits: Aufwandsklasse eines Treffers und „Vorher/Nachher“-Ausschnitte.
 * Reine Funktionen ohne Netz und Datenbank.
 */

/** auto = Server kennt die Korrektur · decide = Mensch wählt · manual = Mensch bearbeitet im Editor */
function effortOf(f) {
  switch (f.check) {
    case 'title': return f.kind === 'other-module' ? 'decide' : 'auto';
    case 'markup': return f.fixable ? 'auto' : 'manual';
    case 'structure': return 'auto';
    case 'complete': return 'decide';
    case 'glossary': return 'decide';
    default: return 'manual'; // links, modules
  }
}

const TOKEN_RE = /<[^>]*>|[^\s<]+|\s+/g;
const MAX_TOKENS = 4000;

/** Zerlegt HTML in Tags, Wörter und Leerraum. */
const tokens = (s) => String(s ?? '').match(TOKEN_RE) || [];
/** Grobere Einheit für große Texte: ganze Zeilen. */
const lines = (s) => String(s ?? '').match(/[^\n]*\n|[^\n]+$/g) || [];

/**
 * Wortweiser Vergleich (LCS). Gibt zusammenhängende Änderungen mit etwas Umgebung zurück:
 * [{ before: '…', after: '…' }] – als Klartext des HTML-Quelltexts (nicht gerendert), damit Tags sichtbar sind.
 */
function diffSnippets(beforeHtml, afterHtml, { context = 6, max = 40 } = {}) {
  let a = tokens(beforeHtml);
  let b = tokens(afterHtml);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    // Große Texte: erst Zeile für Zeile vergleichen und nur die geänderten Zeilen zeigen.
    a = lines(beforeHtml);
    b = lines(afterHtml);
    context = 1;
    if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) return fallbackSnippet(beforeHtml, afterHtml);
  }
  // gemeinsamen Anfang und Ende abschneiden, dann LCS nur im Rest
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length; let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const A = a.slice(start, endA); const B = b.slice(start, endB);
  const n = A.length; const m = B.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = A[i] === B[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  // Reihenfolge der Operationen: ' ' gleich, '-' nur vorher, '+' nur nachher
  const ops = [];
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; }
    else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) { ops.push(['+', B[j]]); j++; }
    else { ops.push(['-', A[i]]); i++; }
  }
  const head = a.slice(Math.max(start - context, 0), start);
  const tail = a.slice(endA, endA + context);
  const full = [...head.map((t) => [' ', t]), ...ops, ...tail.map((t) => [' ', t])];
  // Änderungsgruppen mit Umgebung bilden
  const groups = [];
  let cur = null; let quiet = 0;
  for (const [op, t] of full) {
    if (op === ' ') {
      if (cur) { cur.before += t; cur.after += t; quiet++; if (quiet > context * 2) { groups.push(cur); cur = null; } }
      else { groups.push({ before: '', after: '', pre: true }); groups.pop(); }
    } else {
      if (!cur) cur = { before: '', after: '' };
      quiet = 0;
      if (op === '-') cur.before += t; else cur.after += t;
    }
  }
  if (cur) groups.push(cur);
  const cut = (t) => (t.length > 700 ? `${t.slice(0, 700)} …` : t);
  return groups.slice(0, max).map((g) => ({ before: cut(g.before.trim()), after: cut(g.after.trim()) }));
}

function fallbackSnippet(before, after) {
  return [{ before: String(before).slice(0, 300), after: String(after).slice(0, 300) }];
}

module.exports = { effortOf, diffSnippets };
