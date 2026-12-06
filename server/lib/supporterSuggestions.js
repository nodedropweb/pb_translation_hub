'use strict';

/**
 * Sucht im englischen Beschreibungstext eines Projekts nach Listen von Unterstützern (Sponsoren).
 *
 * Es gibt dafür kein Feld in der drupal.org-Schnittstelle, aber viele Projekte nennen sie im Text, z. B.
 *   <h3>Past sponsors</h3><ul><li>Mediacurrent</li>…</ul>
 *   The project has been sponsored by <ul><li><a href="http://drunomics.com">drunomics</a></li>…</ul>
 * Das Ergebnis sind nur VORSCHLÄGE für Redakteure: Die Formulierungen sind frei, "Past sponsors" lässt sich nicht
 * sicher von heutigen unterscheiden. Es wird nichts abgerufen, nichts gespeichert. Reine Funktion.
 */

const MARKER = /^(?:(?:past|former|previous|current|our|project)\s+)?(?:sponsors?|sponsoring|supporters?|supporting organi[sz]ations?|(?:sponsored|supported|funded)\s+by)\b/i;
const MAX_ITEMS = 15;
const MAX_WORDS = 8;
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'", '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#0?39);/g, (m) => ENTITIES[m] ?? m);
const text = (s) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function httpsUrl(href) {
  if (typeof href !== 'string') return null;
  const url = href.trim().replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\/[^\s"'<>]+$/i.test(url)) return null;
  // Verweise auf drupal.org (Benutzer, Projekte) sind keine Webseite der Organisation.
  if (/^https:\/\/(?:www\.|new\.)?drupal\.org(?:\/|$)/i.test(url)) return null;
  return url;
}

function itemOf(li) {
  const name = text(li).split(/\s+[-–—]\s+|\s*[,(:]\s*/)[0].trim();
  if (!name || name.length > 80 || name.split(' ').length > MAX_WORDS) return null;
  if (/^(you|your company|this could be you|become|contact|donate|more)\b/i.test(name)) return null;
  const href = /<a\s[^>]*href\s*=\s*"([^"]*)"/i.exec(li);
  return { name, url: href ? httpsUrl(decode(href[1])) : null };
}

/**
 * @param {string} html  Beschreibungstext (HTML)
 * @returns {{name: string, url: string|null, context: 'current'|'past', marker: string}[]}
 */
function suggestSupporters(html) {
  if (typeof html !== 'string' || html === '') return [];
  const found = new Map();
  // Eine Überschrift oder ein kurzer Absatz mit dem Stichwort, danach (fast) direkt eine Liste.
  const blocks = html.matchAll(/<(h[2-6]|p|strong|b)\b[^>]*>((?:(?!<\/\1>)[\s\S]){0,120}?)<\/\1>\s*(?:<p\b[^>]*>[^<]{0,160}<\/p>\s*)?(<(?:ul|ol)\b[\s\S]*?<\/(?:ul|ol)>)/gi);
  for (const m of blocks) {
    const label = text(m[2]);
    if (label.length > 90 || !MARKER.test(label)) continue;
    pushItems(found, label, m[3]);
  }
  // Satz endet auf "… sponsored by" und die Liste folgt gleich danach (der Satz steht im selben Absatz).
  const inline = html.matchAll(/((?:sponsored|supported|funded)\s+by)\s*:?\s*(?:<\/\w+>)?\s*(<(?:ul|ol)\b[\s\S]*?<\/(?:ul|ol)>)/gi);
  for (const m of inline) pushItems(found, m[1], m[2]);
  return [...found.values()].slice(0, MAX_ITEMS);
}

function pushItems(found, label, list) {
  const context = /\b(past|former|previous)\b/i.test(label) ? 'past' : 'current';
  for (const li of list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const item = itemOf(li[1]);
    if (!item) continue;
    const key = item.name.toLowerCase();
    if (!found.has(key)) found.set(key, { ...item, context, marker: label.slice(0, 60) });
  }
}

module.exports = { suggestSupporters };
