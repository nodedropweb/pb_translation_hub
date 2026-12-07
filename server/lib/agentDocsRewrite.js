'use strict';

/**
 * Schreibt deutsche Anwendungsfälle ohne direkte Anrede um ("Suchen Sie Module." → "Module suchen."). Neu übersetzt wird
 * nichts: Die KI bekommt den vorhandenen Satz und stellt nur die Anrede um. Jede Antwort wird geprüft; was die Prüfung
 * nicht besteht (Anrede noch da, Code verändert, leer, zu lang), bleibt wie es war.
 */
const { findAddress, codeSpans } = require('./germanStyle');

const MAX_ITEM = 300;

function buildRewritePrompt(sentences) {
  return `You edit German sentences from a Drupal user interface so that they no longer address the reader.
RULES — follow them exactly:
1. Answer with ONE JSON object and nothing else: {"sentences": [...]} with exactly ${sentences.length} strings in the same order.
2. Remove every direct address: no "Sie", "Ihnen", "Ihr/Ihre", "du", "dein". Prefer the infinitive at the end ("Module nach Kategorie filtern."), otherwise a noun phrase or a plain statement.
3. Change as little as possible. Keep the meaning, every fact, the terminology and the punctuation at the end. Do not translate anew and do not add explanations.
4. Everything inside backticks, module names, file names, paths, URLs and tokens stay exactly as they are.
5. Use German typographic quotes „…“ for quoted terms.

INPUT:
${JSON.stringify({ sentences })}`;
}

/** Je Eingabesatz der neue Satz oder null, wenn der Vorschlag die Prüfung nicht besteht. */
function parseRewrite(text, originals) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, ''));
  } catch (e) {
    throw new Error('Antwort ist kein JSON');
  }
  const list = data && data.sentences;
  if (!Array.isArray(list) || list.length !== originals.length) {
    throw new Error(`sentences: erwartet ${originals.length} Einträge, bekommen ${Array.isArray(list) ? list.length : 'keine Liste'}`);
  }
  return originals.map((old, i) => {
    const s = typeof list[i] === 'string' ? list[i].replace(/\s+/g, ' ').trim() : '';
    if (!s || s.length > MAX_ITEM || findAddress(s).length) return null;
    if (JSON.stringify(codeSpans(s).sort()) !== JSON.stringify(codeSpans(old).sort())) return null;
    return s;
  });
}

/** Nur die Sätze mit Anrede an die KI geben; gibt je Satz den Vorschlag oder null zurück. */
async function suggestRewrites(sentences, call) {
  const at = sentences.map((s, i) => (findAddress(s).length ? i : -1)).filter((i) => i >= 0);
  const out = sentences.map(() => null);
  if (!at.length) return out;
  const originals = at.map((i) => sentences[i]);
  const next = parseRewrite(await call(buildRewritePrompt(originals)), originals);
  at.forEach((i, n) => { out[i] = next[n]; });
  return out;
}

/**
 * Ein Modul umschreiben und speichern. Von Hand gesetzte Texte bleiben unberührt, die Herkunft bleibt 'ai'
 * (das Ergebnis ist ungeprüft).
 * @returns {Promise<'translated'|'skipped-human'|'no-docs'|'unchanged'>}
 */
async function rewriteDoc(db, { name, lang, call, userId = null }) {
  const [rows] = await db.execute('SELECT use_cases, source FROM store_module_docs_i18n WHERE machine_name = ? AND lang = ?', [name, lang]);
  if (!rows.length) return 'no-docs';
  if (rows[0].source === 'human') return 'skipped-human';
  const cases = JSON.parse(rows[0].use_cases || '[]');
  const next = await suggestRewrites(cases, call);
  if (!next.some(Boolean)) {
    if (cases.some((c) => findAddress(c).length)) throw new Error('kein Vorschlag hat die Prüfung bestanden');
    return 'unchanged';
  }
  await db.execute(
    "UPDATE store_module_docs_i18n SET use_cases = ?, translated_by = ?, translated_at = NOW() WHERE machine_name = ? AND lang = ? AND source = 'ai'",
    [JSON.stringify(cases.map((c, i) => next[i] || c)), userId, name, lang]);
  return 'translated';
}

module.exports = { buildRewritePrompt, parseRewrite, suggestRewrites, rewriteDoc };
