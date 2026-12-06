'use strict';

/**
 * Prüft, ob Code und Befehle der Übersetzung im richtigen Tag stehen, und korrigiert, was sich sicher korrigieren lässt.
 *
 * Im englischen Original stehen Befehle und Code in <code> (im Fließtext) oder <pre> (Blöcke). Die Übersetzung soll sie
 * genauso auszeichnen. Drei Abweichungen werden erkannt:
 *   untagged   ein Code-Ausdruck des Originals steht in der Übersetzung als normaler Text (ohne <code>)
 *   pre        ein <pre>-Block weicht vom Original ab (der Code darf nie übersetzt werden)
 *   raw        PHP-Code steht roh im Text (ohne <pre>)
 * Korrigiert wird nur, was eindeutig ist: <code> um den Ausdruck setzen, den Original-Block zurückholen (gleiche Anzahl
 * an Blöcken), rohen Code in <pre><code> packen. Fehlt ein Ausdruck ganz oder ändert sich die Zahl der Blöcke, bleibt es
 * ein Hinweis für Menschen. Reine Funktionen ohne Netz und Datenbank.
 */

const { wrapRawCode } = require('./completeness');

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&nbsp;': ' ' };
const decode = (s) => String(s ?? '').replace(/&(?:amp|lt|gt|quot|#0?39|nbsp);/g, (m) => ENTITIES[m] ?? m);
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = (html) => decode(String(html ?? '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PRE_RE = /<pre\b[\s\S]*?<\/pre>/gi;
const CODE_RE = /<code\b[^>]*>([\s\S]*?)<\/code>/gi;
const CLI = /^(?:composer|drush|ddev|lando|vendor\/bin\/\S+|git|npm|yarn|php|curl|cd|sudo|ls|cp|mv|mkdir|chmod|wget)\s/;

/** Sieht der Ausdruck nach Code aus? Gewöhnliche Wörter in <code> sind zu mehrdeutig, um sie zu erzwingen. */
function looksLikeCode(token) {
  if (token.length < 3 || token.length > 120) return false;
  if (CLI.test(token)) return true;
  return /[_\\/:$@=()>.-]/.test(token) || /\d/.test(token) || /[a-z][A-Z]/.test(token);
}

/** <pre>-Blöcke als Rohtext. */
const preBlocks = (html) => String(html ?? '').match(PRE_RE) || [];

/** Inline-<code>-Ausdrücke (nicht in <pre>), eindeutig, nur solche, die nach Code aussehen. */
function codeTokens(html) {
  const outside = String(html ?? '').replace(PRE_RE, ' ');
  const out = new Set();
  for (const m of outside.matchAll(CODE_RE)) {
    const t = plain(m[1]);
    if (looksLikeCode(t)) out.add(t);
  }
  return [...out];
}

/** Zerlegt HTML in Textstücke und markiert, ob sie in <pre>, <code> oder einem Link stehen. */
function textNodes(html) {
  const parts = String(html ?? '').split(/(<[^>]*>)/);
  const nodes = [];
  let pre = 0; let code = 0; let anchor = 0;
  for (const part of parts) {
    if (part.startsWith('<')) {
      const tag = /^<(\/?)([a-z0-9]+)/i.exec(part);
      if (tag) {
        const delta = tag[1] ? -1 : 1;
        const name = tag[2].toLowerCase();
        if (!part.endsWith('/>')) {
          if (name === 'pre') pre = Math.max(pre + delta, 0);
          else if (name === 'code') code = Math.max(code + delta, 0);
          else if (name === 'a') anchor = Math.max(anchor + delta, 0);
        }
      }
      nodes.push({ raw: part, tag: true });
    } else {
      nodes.push({ raw: part, tag: false, tagged: pre > 0 || code > 0, anchor: anchor > 0 });
    }
  }
  return nodes;
}

const boundary = (escaped) => new RegExp(`(?<![\\p{L}\\p{N}_$.\\\\-])${escapeRe(escaped)}(?![\\p{L}\\p{N}_-])`, 'gu');

/**
 * @param {string} srcHtml  englisches Original (Beschreibung)
 * @param {string} trHtml   Übersetzung
 * @returns {{untagged: string[], missing: string[], preChanged: number[], preCount: {src: number, tr: number}, raw: boolean}}
 */
function analyze(srcHtml, trHtml) {
  const tr = String(trHtml ?? '');
  const nodes = textNodes(tr);
  const taggedText = decode(nodes.filter((n) => !n.tag && n.tagged).map((n) => n.raw).join(' '));
  // Linktext zählt nicht: Er lässt sich nicht in <code> setzen, ohne den Link zu verändern.
  const freeNodes = nodes.filter((n) => !n.tag && !n.tagged && !n.anchor);
  const untagged = []; const missing = [];
  for (const token of codeTokens(srcHtml)) {
    if (taggedText.includes(token)) continue;
    const re = boundary(escapeHtml(token));
    if (freeNodes.some((n) => re.test(n.raw) || (re.lastIndex = 0, boundary(token).test(decode(n.raw))))) untagged.push(token);
    else if (!plain(tr).includes(token)) missing.push(token);
  }
  const src = preBlocks(srcHtml); const trPre = preBlocks(tr);
  const preChanged = [];
  if (src.length === trPre.length) src.forEach((b, i) => { if (plain(b) !== plain(trPre[i])) preChanged.push(i); });
  return { untagged, missing, preChanged, preCount: { src: src.length, tr: trPre.length }, raw: wrapRawCode(tr) !== tr };
}

/**
 * Korrigiert die Übersetzung, soweit eindeutig. Gibt den neuen Text und die Zahl der Änderungen zurück.
 */
function fixMarkup(srcHtml, trHtml) {
  let tr = String(trHtml ?? '');
  let changes = 0;
  // 1) Unterschiedliche <pre>-Blöcke: Original zurückholen (nur bei gleicher Anzahl, sonst ist die Zuordnung unklar).
  const src = preBlocks(srcHtml);
  const trPre = preBlocks(tr);
  if (src.length && src.length === trPre.length) {
    let i = 0;
    tr = tr.replace(PRE_RE, (block) => {
      const orig = src[i++];
      if (plain(orig) !== plain(block)) { changes++; return orig; }
      return block;
    });
  }
  // 2) Roher PHP-Code ohne <pre>.
  const wrapped = wrapRawCode(tr);
  if (wrapped !== tr) { tr = wrapped; changes++; }
  // 3) Code-Ausdrücke als normaler Text: in <code> setzen (nicht in Links, nicht in vorhandenem Code).
  const { untagged } = analyze(srcHtml, tr);
  if (untagged.length) {
    const tokens = [...untagged].sort((a, b) => b.length - a.length);
    const nodes = textNodes(tr);
    tr = nodes.map((n) => {
      if (n.tag || n.tagged || n.anchor) return n.raw;
      let text = n.raw;
      for (const token of tokens) {
        for (const form of new Set([escapeHtml(token), token])) {
          text = text.replace(boundary(form), () => { changes++; return `<code>${escapeHtml(decode(form))}</code>`; });
        }
      }
      return text;
    }).join('');
  }
  return { html: tr, changes };
}

module.exports = { analyze, fixMarkup, codeTokens, looksLikeCode };
