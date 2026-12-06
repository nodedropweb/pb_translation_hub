'use strict';

/**
 * Schutz gegen verkürzte KI-Übersetzungen.
 *
 * 1. Code-Blöcke (<pre>) werden vor dem Senden durch Platzhalter ersetzt und danach unverändert
 *    wieder eingesetzt – die KI kann sie weder kürzen noch weglassen.
 * 2. Nach der Übersetzung wird geprüft, ob Struktur und Umfang zum Original passen.
 */

const PRE_RE = /<pre\b[\s\S]*?<\/pre>/gi;

/** Ersetzt jeden <pre>-Block durch <pre data-keep="N"></pre>. */
function protectPre(html) {
  const blocks = [];
  const out = String(html ?? '').replace(PRE_RE, (m) => {
    blocks.push(m);
    return `<pre data-keep="${blocks.length - 1}"></pre>`;
  });
  return { html: out, blocks };
}

/** Setzt die Originalblöcke wieder ein. `missing` = Nummern, die die KI verloren hat. */
function restorePre(html, blocks) {
  const seen = new Set();
  let out = String(html ?? '').replace(
    /<pre\b[^>]*data-keep=["']?(\d+)["']?[^>]*>\s*(?:<code[^>]*>\s*<\/code>\s*)?<\/pre>|<pre\b[^>]*data-keep=["']?(\d+)["']?[^>]*\/>/gi,
    (m, a, b) => {
      const i = Number(a ?? b);
      if (!blocks[i] || seen.has(i)) return '';
      seen.add(i);
      return blocks[i];
    }
  );
  const missing = blocks.map((_, i) => i).filter((i) => !seen.has(i));
  return { html: out, missing };
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Viele Quelltexte enthalten PHP-Code OHNE <pre> (roh im Text, mit „<?php … ?>“). Der Browser deutet das als
 * kaputtes Tag, und die KI setzt den Code zu Recht in einen Code-Block. Damit Quelle und Übersetzung gleich
 * behandelt werden (Code-Blöcke zählen nie als Fließtext), wird roher PHP-Code VOR dem Übersetzen und Prüfen in einen
 * sauberen <pre><code>-Block verwandelt (HTML-escaped). Bereits vorhandene <pre>/<code>-Blöcke bleiben unberührt.
 */
const RAW_PHP_RE = /<\?php[\s\S]*?(?:\?>|$)/gi;
function wrapRawCode(html) {
  return String(html ?? '')
    .split(/(<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>)/i)
    .map((seg, i) => (i % 2 ? seg : seg.replace(RAW_PHP_RE, (m) => `<pre><code>${escapeHtml(m.trim())}</code></pre>`)))
    .join('');
}

/**
 * Zweisprachige Quelltexte („English … ------ Español …“): Die KI übersetzt zu Recht nur eine Hälfte, die Übersetzung
 * ist dann deutlich kürzer als das Original. Für die Längenprüfung zählt deshalb nur der Teil vor der Trennzeile –
 * aber nur, wenn die beiden Hälften ähnlich lang sind (also wirklich dieselbe Aussage in zwei Sprachen).
 */
function checkSource(html) {
  const s = String(html ?? '');
  const m = /\n[ \t]*[-=_*]{4,}[ \t]*(?:\r?\n|$)/.exec(s);
  if (!m) return s;
  const a = plainLen(s.slice(0, m.index));
  const b = plainLen(s.slice(m.index + m[0].length));
  return a >= 200 && b >= 200 && b / a > 0.5 && b / a < 2 ? s.slice(0, m.index) : s;
}

const count = (html, re) => (String(html ?? '').match(re) || []).length;

/**
 * Zählt nur Elemente mit Inhalt. Quelltexte haben oft kaputtes HTML („<h2>Titel<h2/>“, ein überzähliges <table>),
 * die KI repariert das zu Recht. Leere Hüllen zählen deshalb weder im Original noch in der Übersetzung.
 * `endRe` = ab hier gehört der Text nicht mehr zum Element.
 */
function countFilled(html, openRe, endRe) {
  const s = String(html ?? '').replace(/<!--[\s\S]*?-->/g, ' ');
  let n = 0;
  for (const m of s.matchAll(openRe)) {
    if (m[0].endsWith('/>')) continue;
    const rest = s.slice(m.index + m[0].length);
    const end = rest.search(endRe);
    const inner = end < 0 ? rest : rest.slice(0, end);
    if (/<img\b/i.test(inner) || inner.replace(/<[^>]*>|&nbsp;|&#160;/g, ' ').trim()) n++;
  }
  return n;
}
const plainLen = (html) =>
  String(html ?? '')
    .replace(PRE_RE, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim().length;

/**
 * Prüft Quelle gegen Übersetzung (beide mit bereits wieder eingesetzten Code-Blöcken).
 * Gibt { ok, reasons[] } zurück. Deutsch/Französisch sind meist länger als Englisch – deshalb
 * reicht schon eine Untergrenze von 60 % des Fließtexts, um Zusammenfassungen zu erkennen.
 */
function checkComplete(srcHtml, trHtml, missingPre = []) {
  const reasons = [];
  if (missingPre.length) reasons.push(`${missingPre.length} Code-Block/Blöcke fehlen`);

  const sLen = plainLen(srcHtml);
  const tLen = plainLen(trHtml);
  if (sLen >= 600 && tLen < sLen * 0.6) {
    reasons.push(`Text nur ${Math.round((tLen / sLen) * 100)} % so lang wie das Original`);
  }

  const struct = [
    ['Listenpunkte', /<li\b/gi, 5],
    ['Überschriften', /<h[2-6]\b[^>]*>/gi, 4, /<\/?h[1-6]\b|<(?:p|div|ul|ol|table|pre|blockquote)\b/i],
    ['Tabellen', /<table\b[^>]*>/gi, 1, /<\/?table\b/i],
    ['Bilder', /<img\b/gi, 1],
    ['Absätze', /<p\b/gi, 8]
  ];
  for (const [label, re, min, endRe] of struct) {
    let s = count(srcHtml, re);
    let t = count(trHtml, re);
    if (s < min || t >= s * 0.7) continue;
    if (endRe) {
      // Zweite Meinung: Fehlt auch dann etwas, wenn leere Hüllen nicht mitzählen?
      s = countFilled(srcHtml, re, endRe);
      t = countFilled(trHtml, re, endRe);
    }
    if (s >= min && t < s * 0.7) reasons.push(`${label}: ${t} statt ${s}`);
  }
  return { ok: reasons.length === 0, reasons };
}

/** Zusatz für jeden Prompt, auch für eigene Vorlagen der Benutzer. */
const COMPLETENESS_NOTE = `
=== COMPLETENESS (mandatory) ===
Translate EVERYTHING. Never summarize, shorten, merge or skip any sentence, list item, heading, table or section. The output must have the same structure as the source: the same number of paragraphs, list items and headings.
Elements like <pre data-keep="0"></pre> are placeholders for code blocks. Copy every one of them exactly as given, in the same position. Do not translate, fill in or remove them.
`;

module.exports = { protectPre, restorePre, checkComplete, COMPLETENESS_NOTE, wrapRawCode, checkSource };
