/**
 * Regelbasierte Prüfungen für freigegebene Übersetzungen (Audit, Stufe 1 — ohne KI, nur lesend).
 *
 * Geprüft wird:
 *  - title     Titel (= Modulname) muss dem englischen Original entsprechen
 *  - modules   Modulnamen aus dem Original (Links auf /project/<name>, <code>-Maschinennamen) müssen
 *              unverändert in der Übersetzung stehen
 *  - links     Alle Link-Ziele des Originals müssen in der Übersetzung erhalten sein
 *  - glossary  Kommt ein Glossar-Begriff im Original vor, sollte die bevorzugte Übersetzung vorkommen
 *
 * Alles hier sind reine Funktionen (ohne Datenbank), damit sie sich einfach testen lassen.
 * Die Treffer sind Hinweise zur Prüfung durch Menschen, keine Urteile.
 */

const { checkComplete, wrapRawCode, checkSource } = require('./completeness');
const { analyze: analyzeMarkup, fixMarkup } = require('./codeMarkup');
const { analyzeStructure } = require('./htmlStructure');
const { effortOf } = require('./auditCase');

/** Glossar-Begriffe, die das Audit nie prüft (klein geschrieben). */
const AUDIT_IGNORED_TERMS = new Set(['core']);

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&nbsp;': ' ' };

function decode(s) {
  return String(s ?? '').replace(/&(?:amp|lt|gt|quot|#0?39|nbsp);/g, (m) => ENTITIES[m] ?? m);
}

function stripHtml(html) {
  return decode(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Umlaute/ß vereinheitlichen, damit „Absatz“ ↔ „Absätze“ über einen Wortstamm vergleichbar ist. */
function fold(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss');
}

/** Link-Ziele ohne drupal.org-Präfix/Ankerrauschen vergleichbar machen. */
function normUrl(u) {
  return decode(u).trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^drupal\.org/i, '')
    .replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

function extractLinks(html) {
  const out = [];
  // Die Adresse endet an Anführungszeichen, Leerraum, „>“ oder einem verirrten &quot; – so liest der Audit auch kaputtes
  // Quell-HTML (fehlendes schließendes Anführungszeichen, `href=…>` ohne Anführungszeichen) richtig statt halbe Seiten
  // als „Link-Ziel“ zu verwenden.
  const re = /<a\b[^>]*?\bhref\s*=\s*["']?((?:(?!&quot;|&#0?34;)[^"'\s>])+)[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html ?? '')))) out.push({ href: m[1], text: stripHtml(m[2]) });
  return out;
}

/**
 * Link-Ziele des Originals, die in der Übersetzung fehlen (normalisiert, siehe normUrl). Gemeinsam genutzt von der
 * Audit-Prüfung „Links“ und der Übersetzung (dort für den gezielten Wiederholungshinweis an die KI).
 */
function lostLinks(srcHtml, trHtml) {
  const have = new Set(extractLinks(trHtml).map((l) => normUrl(l.href)));
  // Nur echte Link-Ziele: Adresse (http/https) oder Pfad („/…“) ohne Leerzeichen, Klammern oder typografische Anführungszeichen.
  // Kaputtes Quell-HTML liefert sonst „<a“, „[text](url)“, „”https://…”“ oder abgeschnittene Reste als „Link“.
  const validTarget = (raw) => {
    const u = decode(raw).trim();
    return /^(?:https?:\/\/[^\s<>"'“”‘’()[\]]{4,}|\/[^\s<>"'“”‘’()[\]]*)$/i.test(u) && !/^https?:\/\/[^/]{0,8}$/i.test(u);
  };
  const want = [...new Set(extractLinks(srcHtml).filter((l) => validTarget(l.href)).map((l) => normUrl(l.href)))].filter(
    (h) => h && !h.startsWith('#') && !h.startsWith('mailto:') && !h.startsWith('javascript:')
  );
  // Ein Ziel gilt auch dann als erhalten, wenn die Übersetzung eine Adresse hat, die mit ihm beginnt oder deren Anfang
  // es ist (die KI repariert abgeschnittene/verunstaltete Quell-Adressen oder lässt einen Parameter weg).
  const haveList = [...have].filter((x) => x.length >= 12);
  const near = (h) => h.length >= 12 && haveList.some((x) => x.startsWith(h) || h.startsWith(x));
  return want.filter((h) => !have.has(h) && !near(h));
}

/** Alle Adressen, auf die ein Text verweist oder von denen er lädt (href und src). */
function targetsOf(html) {
  const out = [];
  const re = /<(?:a|img)\b[^>]*?\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let m;
  while ((m = re.exec(String(html ?? '')))) out.push(decode(m[1] ?? m[2] ?? m[3] ?? '').trim());
  return out;
}

/** Rechnername eines Ziels; Pfade ("/project/x") gehören zu drupal.org. null für Anker und Unlesbares. */
function hostOf(target) {
  const t = String(target).replace(/[\u0000-\u0020]+/g, '');
  if (!t || t.startsWith('#')) return null;
  const mail = /^mailto:[^@]*@([^?#]+)/i.exec(t);
  if (mail) return `mailto:${mail[1].toLowerCase()}`;
  try {
    return new URL(t, 'https://drupal.org/').hostname.replace(/^www\./, '').toLowerCase() || t.toLowerCase();
  } catch (e) {
    return t.toLowerCase();
  }
}

/**
 * Verweise und Bilder der Übersetzung, die zu einem Rechner führen, den das Original nirgends nennt. So fällt auf,
 * wenn ein manipulierter Quelltext die KI dazu bringt, fremde Adressen einzubauen. Adressen, die im Original nur als
 * Text stehen, gelten als genannt.
 */
function addedLinks(srcHtml, trHtml) {
  const known = new Set(['drupal.org']);
  for (const t of targetsOf(srcHtml)) known.add(hostOf(t));
  const plain = decode(String(srcHtml ?? ''));
  for (const m of plain.matchAll(/(?:https?:\/\/|www\.)[^\s"'<>()]+/gi)) {
    // Satzzeichen am Ende gehören nicht zur Adresse.
    const found = m[0].replace(/[.,;:!?\]]+$/, '');
    known.add(hostOf(/^www\./i.test(found) ? `https://${found}` : found));
  }
  for (const m of plain.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)) known.add(`mailto:${m[1].toLowerCase()}`);
  return [...new Set(targetsOf(trHtml).filter((t) => {
    const host = hostOf(t);
    return host !== null && !known.has(host) && !host.endsWith('.drupal.org');
  }))];
}

/** Entfernt die genannten Verweise (der Linktext bleibt) und Bilder. */
function unwrapLinks(html, targets) {
  if (!targets.length) return String(html ?? '');
  const bad = new Set(targets);
  const hit = (tag) => targetsOf(tag).some((t) => bad.has(t));
  return String(html ?? '')
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (m, text) => (hit(m.slice(0, m.indexOf('>') + 1)) ? text : m))
    .replace(/<img\b[^>]*>/gi, (m) => (hit(m) ? '' : m));
}

function extractCodeTokens(html) {
  const out = [];
  const re = /<code[^>]*>([\s\S]*?)<\/code>/gi;
  let m;
  while ((m = re.exec(String(html ?? '')))) out.push(stripHtml(m[1]));
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function termMatches(plainText, words) {
  return words.some((w) => w && new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(w)}(?![\\p{L}\\p{N}_])`, 'iu').test(plainText));
}

/** Ist die bevorzugte Übersetzung (oder ihr Wortstamm) in der Übersetzung enthalten? */
function preferredPresent(trPlain, preferred) {
  const text = fold(trPlain);
  const words = fold(preferred).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  if (!words.length) return true;
  return words.every((w) => {
    const stem = w.length <= 4 ? w : w.slice(0, Math.max(4, w.length - 2));
    return text.includes(stem);
  });
}

/**
 * Prüft eine Übersetzung.
 * @param {object} i  { machine_name, srcTitle, srcSummary, srcBody, trTitle, trSummary, trBody }
 * @param {object} ctx { machineNames:Set<string>, glossary:[{source,preferred,forms[],explanation}], checks:Set<string> }
 * @returns {Array<{check:string,severity:'high'|'medium'|'low',detail:string}>}
 */
function auditOne(i, ctx) {
  const findings = [];
  // Noch nicht freigegebene Übersetzungen (i.reviewed === false) prüfen wir nur auf Vollständigkeit.
  const on = (c) => ctx.checks.has(c) && (i.reviewed !== false || c === 'complete');
  const srcHtml = `${i.srcSummary ?? ''}\n${i.srcBody ?? ''}`;
  const trHtml = `${i.trSummary ?? ''}\n${i.trBody ?? ''}`;
  const trPlain = stripHtml(trHtml);
  const srcPlain = stripHtml(srcHtml);

  // 1) Titel
  if (on('title')) {
    const a = norm(i.trTitle);
    const b = norm(i.srcTitle);
    if (a !== b) {
      // kind: empty | case | other-module | translated
      //  - translated:   Titel wurde (ein)gedeutscht/verändert → Original wiederherstellen ist eindeutig richtig
      //  - other-module: der Titel ist der Originaltitel eines ANDEREN Projekts → vermutlich falsche Zuordnung,
      //                  hier hilft nur Einzelprüfung (nicht blind zurücksetzen)
      if (!a) {
        findings.push({ check: 'title', kind: 'empty', severity: 'low', detail: `Übersetzter Titel ist leer — im Project Browser erscheint der Originaltitel „${b}“` });
      } else if (a.toLowerCase() === b.toLowerCase()) {
        findings.push({ check: 'title', kind: 'case', severity: 'low', detail: `Groß-/Kleinschreibung weicht ab: „${a}“ statt „${b}“` });
      } else if (ctx.titleSet?.has(a.toLowerCase())) {
        findings.push({ check: 'title', kind: 'other-module', severity: 'high', detail: `Titel „${a}“ ist der Titel eines anderen Moduls (Original hier: „${b}“) — Zuordnung der Übersetzung prüfen` });
      } else {
        findings.push({ check: 'title', kind: 'translated', severity: 'high', detail: `Titel wurde eingedeutscht/verändert: „${a}“ statt „${b}“` });
      }
    }
  }

  // 2) Modulnamen
  if (on('modules')) {
    const candidates = new Set();
    for (const l of extractLinks(srcHtml)) {
      const m = /^(?:https?:\/\/(?:www\.)?drupal\.org)?\/project\/([a-z0-9_]+)\/?$/i.exec(l.href.trim());
      if (!m || !l.text) continue;
      const known = ctx.titles?.get(m[1].toLowerCase());
      const t = l.text.toLowerCase();
      // Nur echte Modulnamen: Linktext = Projekttitel oder Maschinenname (nicht „submit an issue“ o. ä.)
      // Der Projekttitel zählt nur, wenn er wie ein Modulname aussieht (ein Wort bzw. snake_case). Mehrwortige
      // Titel („AI Agents“, „MCP server“) sind meist beschreibende Begriffe, die man sinnvoll übersetzt – das waren
      // fast alle Fehlalarme dieser Prüfung.
      if (t === m[1].toLowerCase() || (known && t === known.toLowerCase() && /^[A-Za-z0-9_.-]+$/.test(l.text.trim()))) candidates.add(l.text);
    }
    // Auch ein <code>-Wort, das zufällig ein Modulname ist (string, value, settings, expression …), ist meist
    // gewöhnlicher Code. Gemeint ist ein Modul nur bei snake_case (mit „_“) oder wenn der Quelltext es als
    // /project/-Link nennt.
    const linkedProjects = new Set(extractLinks(srcHtml).map((l) => /\/project\/([a-z0-9_]+)\/?$/i.exec(l.href.trim())?.[1]?.toLowerCase()).filter(Boolean));
    for (const c of extractCodeTokens(srcHtml)) {
      if (/^[a-z][a-z0-9_]{2,}$/.test(c) && ctx.machineNames.has(c) && (c.includes('_') || linkedProjects.has(c))) candidates.add(c);
    }
    candidates.delete(i.srcTitle); // den eigenen Namen deckt die Titelprüfung ab
    const missing = [...candidates].filter((c) => !trHtml.includes(c) && !trPlain.includes(c));
    if (missing.length) {
      findings.push({
        check: 'modules',
        items: missing.slice(0, 20),
        severity: 'medium',
        detail: `Modulname${missing.length > 1 ? 'n' : ''} fehlt unverändert in der Übersetzung: ${missing.slice(0, 6).map((m) => `„${m}“`).join(', ')}${missing.length > 6 ? ' …' : ''}`
      });
    }
  }

  // 3) Link-Ziele
  if (on('links')) {
    const lost = lostLinks(srcHtml, trHtml);
    if (lost.length) {
      findings.push({
        check: 'links',
        items: lost.slice(0, 20), // normalisierte Link-Ziele (siehe normUrl), für die Markierung im Review-Editor
        severity: 'medium',
        detail: `${lost.length} Link${lost.length > 1 ? 's' : ''} aus dem Original fehl${lost.length > 1 ? 'en' : 't'} oder wurde${lost.length > 1 ? 'n' : ''} verändert: ${lost.slice(0, 3).join(', ')}${lost.length > 3 ? ' …' : ''}`
      });
    }
  }

  // 3b) Neu hinzugekommene Ziele (fremde Rechner, die das Original nicht nennt)
  if (on('links')) {
    const added = addedLinks(srcHtml, trHtml);
    if (added.length) {
      findings.push({
        check: 'links',
        kind: 'added',
        items: added.slice(0, 20),
        severity: 'high',
        detail: `Neue Adresse${added.length > 1 ? 'n' : ''} in der Übersetzung, die das Original nicht nennt: ${added.slice(0, 3).join(', ')}${added.length > 3 ? ' …' : ''}`
      });
    }
  }

  // 5) Vollständigkeit: wurde bei der Übersetzung gekürzt / wurden Code-Beispiele weggelassen?
  if (on('complete') && (i.srcBody || i.srcSummary) && (i.trBody || i.trSummary)) {
    // Roher PHP-Code im Quelltext (ohne <pre>) zählt nicht als Fließtext, zweisprachige Quellen nur zur Hälfte –
    // genauso wie beim Übersetzen, sonst gibt es Fehlalarme „Text nur 31 % so lang“.
    const chk = checkComplete(checkSource(wrapRawCode(i.srcBody ?? '')), i.trBody ?? '', []);
    // Code-Blöcke zählen wir hier direkt (checkComplete kennt sie nur über Platzhalter)
    const sPre = (String(i.srcBody ?? '').match(/<pre\b/gi) || []).length;
    const tPre = (String(i.trBody ?? '').match(/<pre\b/gi) || []).length;
    const reasons = [...chk.reasons];
    if (sPre >= 1 && tPre < sPre * 0.7) reasons.unshift(`Code-Blöcke: ${tPre} statt ${sPre}`);
    if (reasons.length) {
      findings.push({
        check: 'complete',
        items: reasons,
        srcPre: sPre,
        trPre: tPre,
        severity: sPre && tPre === 0 ? 'high' : 'medium',
        detail: `Übersetzung wirkt unvollständig: ${reasons.join('; ')}`
      });
    }
  }

  // 6) Code und Befehle im richtigen Tag (<code>/<pre>), siehe lib/codeMarkup.js
  if (on('markup') && i.srcBody && i.trBody) {
    const m = analyzeMarkup(i.srcBody, i.trBody);
    const fixable = m.untagged.length + m.preChanged.length + (m.raw ? 1 : 0);
    if (fixable || m.missing.length) {
      const parts = [];
      if (m.untagged.length) parts.push(`${m.untagged.length} Ausdruck${m.untagged.length > 1 ? 'e stehen' : ' steht'} ohne <code>: ${m.untagged.slice(0, 3).map((t) => `„${t}“`).join(', ')}${m.untagged.length > 3 ? ' …' : ''}`);
      if (m.preChanged.length) parts.push(`${m.preChanged.length} Code-Block${m.preChanged.length > 1 ? 'e weichen' : ' weicht'} vom Original ab`);
      if (m.raw) parts.push('PHP-Code steht roh im Text (ohne <pre>)');
      if (m.missing.length) parts.push(`${m.missing.length} Code-Ausdruck${m.missing.length > 1 ? 'e fehlen' : ' fehlt'} ganz: ${m.missing.slice(0, 3).map((t) => `„${t}“`).join(', ')}${m.missing.length > 3 ? ' …' : ''}`);
      findings.push({
        check: 'markup',
        items: [...m.untagged, ...m.missing].slice(0, 20),
        fixable: fixable > 0,
        // Zahl der Stellen, die die Korrektur ändern würde (für die Sammel-Vorschau)
        changes: fixable > 0 ? fixMarkup(i.srcBody, i.trBody).changes : 0,
        severity: m.preChanged.length || m.missing.length ? 'high' : 'medium',
        detail: `Code/Befehle nicht wie im Original ausgezeichnet: ${parts.join('; ')}`,
      });
    }
  }

  // 7) HTML-Struktur der Übersetzung (offene/überzählige Tags), nur wenn das Original heil ist
  if (on('structure') && i.srcBody && i.trBody) {
    const st = analyzeStructure(i.srcBody, i.trBody);
    if (st) {
      const count = (k) => st.issues.filter((x) => x.kind === k).length;
      const parts = [];
      if (count('unclosed') + count('nesting')) parts.push(`${count('unclosed') + count('nesting')} nicht geschlossene${count('unclosed') + count('nesting') > 1 ? '' : 's'} Tag${count('unclosed') + count('nesting') > 1 ? 's' : ''} (${[...new Set(st.issues.filter((x) => x.kind !== 'stray').map((x) => x.tag))].slice(0, 4).join(', ')})`);
      if (count('stray')) parts.push(`${count('stray')} überzählige${count('stray') > 1 ? '' : 's'} Ende-Tag${count('stray') > 1 ? 's' : ''} (${[...new Set(st.issues.filter((x) => x.kind === 'stray').map((x) => x.tag))].slice(0, 4).join(', ')})`);
      findings.push({ check: 'structure', fixable: true, items: st.issues.slice(0, 20).map((x) => `${x.kind}:${x.tag}`), severity: 'medium', detail: `HTML-Struktur der Übersetzung ist fehlerhaft: ${parts.join('; ')}` });
    }
  }

  // 4) Glossar
  if (on('glossary') && ctx.glossary?.length) {
    const wrong = [];
    for (const t of ctx.glossary) {
      // „Core“ (Drupal Core) bleibt in den Texten bewusst oft unübersetzt: Das Audit prüft es nicht
      // (2.600+ Fehlalarme). Das Glossar selbst und der KI-Prompt bleiben davon unberührt.
      if (AUDIT_IGNORED_TERMS.has(t.source.trim().toLowerCase())) continue;
      if (!termMatches(srcPlain, [t.source, ...t.forms])) continue;
      if (!preferredPresent(trPlain, t.preferred)) wrong.push(t);
    }
    for (const t of wrong.slice(0, 5)) {
      findings.push({
        check: 'glossary',
        term: t.source,
        preferred: t.preferred,
        forms: t.forms,
        severity: 'medium',
        detail: `Glossar: „${t.source}“ sollte „${t.preferred}“ heißen — in der Übersetzung nicht gefunden`
      });
    }
  }

  for (const f of findings) f.effort = effortOf(f);
  return findings;
}

// ── Zuordnung: Gehört der übersetzte Inhalt wirklich zu diesem Modul? ────────────────────────────
//
// Hintergrund: Im Audit tauchen Übersetzungen auf, deren Titel der Titel eines ANDEREN Moduls ist.
// Dahinter stecken zwei Fälle:
//   'other'      der ganze Inhalt gehört zum anderen Modul (falsche Kopie unter diesem Modulnamen)
//   'title-only' der Inhalt passt zu diesem Modul, nur der Titel stammt von einem anderen
//   'unclear'    die Merkmale reichen nicht für ein Urteil (→ optional KI-Prüfung)
//
// Verglichen werden sprachneutrale Merkmale, die eine Übersetzung unverändert übernimmt:
// Link-Ziele und „technische Token“ (Akronyme, snake_case, CamelCase, Wörter mit Ziffern).

function urlSet(html) {
  const out = new Set();
  const re = /href\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(String(html ?? '')))) {
    const u = normUrl(m[1]);
    if (u && !u.startsWith('#') && !u.startsWith('mailto:')) out.add(u);
  }
  return out;
}

function techTokenSet(html) {
  const text = stripHtml(html);
  const out = new Set();
  for (const t of text.match(/[A-Za-z][A-Za-z0-9_]{3,}/g) || []) {
    if (/[A-Z].*[A-Z]|[_0-9]|^[A-Z][a-z]+[A-Z]/.test(t)) out.add(t.toLowerCase());
  }
  return out;
}

/** Anteil von `a`, der in `b` vorkommt (null, wenn `a` leer ist). */
function share(a, b) {
  if (!a.size) return null;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / a.size;
}

/** Wie gut passt die Übersetzung zu einem Quelltext? 0..1, null = keine Merkmale vorhanden. */
function featureScore(srcHtml, trUrls, trTokens) {
  const a = share(urlSet(srcHtml), trUrls);
  const b = share(techTokenSet(srcHtml), trTokens);
  const wa = a === null ? 0 : 2; // Link-Ziele sind das stärkere Signal
  const wb = b === null ? 0 : 1;
  if (!wa && !wb) return null;
  return ((a ?? 0) * wa + (b ?? 0) * wb) / (wa + wb);
}

/**
 * @param {string} srcHtmlM    Quelltext (Kurzbeschreibung + Beschreibung) dieses Moduls
 * @param {string} trHtml      gespeicherte Übersetzung (Kurzbeschreibung + Beschreibung)
 * @param {string[]} srcHtmlOs Quelltexte der Module, deren Titel die Übersetzung trägt
 * @returns {{assign:'other'|'title-only'|'unclear', scM:number|null, scO:number|null, bestOIndex:number}}
 */
function classifyAssignment(srcHtmlM, trHtml, srcHtmlOs) {
  const tU = urlSet(trHtml);
  const tT = techTokenSet(trHtml);
  const scM = featureScore(srcHtmlM, tU, tT);
  let scO = null;
  let bestOIndex = -1;
  srcHtmlOs.forEach((o, i) => {
    const f = featureScore(o, tU, tT);
    if (f !== null && (scO === null || f > scO)) { scO = f; bestOIndex = i; }
  });

  let assign = 'unclear';
  if (scO !== null && scO >= 0.5 && (scM === null || scO >= scM + 0.25)) assign = 'other';
  else if (scM !== null && scM >= 0.6 && (scO === null || scM >= scO + 0.25)) assign = 'title-only';
  return { assign, scM, scO, bestOIndex };
}

module.exports = {
  auditOne, stripHtml, extractLinks, extractCodeTokens, preferredPresent, fold, normUrl, lostLinks, addedLinks, unwrapLinks,
  classifyAssignment
};
