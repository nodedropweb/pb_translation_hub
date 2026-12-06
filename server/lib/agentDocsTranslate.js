'use strict';

/**
 * Übersetzung der Stichwörter und Anwendungsfälle eines Moduls (store_module_docs) in eine Sprache.
 *
 * Die Quelltexte sind englisch und von KI erzeugt (Drupal-AI/agent-module-documentation). Die Übersetzung läuft mit
 * Gemini und dem Schlüssel eines Benutzers (scripts/translate-agent-docs.js) und landet in store_module_docs_i18n
 * mit source = 'ai'. Von Hand gesetzte Texte (source = 'human') bleiben unberührt.
 * Die Funktionen hier sind rein oder bekommen Datenbank und Gemini-Aufruf übergeben, damit sie sich ohne beides testen lassen.
 */

const MAX_ITEM = 300;

/** Glossar-Einträge, deren Quellwort im Text vorkommt (ganzes Wort, ohne Groß-/Kleinschreibung), höchstens 40. */
function matchGlossary(glossary, texts) {
  const plain = texts.join(' ');
  return (glossary || []).filter((t) => t.source && t.preferred
    && new RegExp(`(?<![\\p{L}\\p{N}_])${t.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(plain)).slice(0, 40);
}

/** Der Prompt: eine JSON-Antwort mit denselben Listen, gleich lang und in gleicher Reihenfolge. */
/**
 * Anrede: neutral, ohne direkte Ansprache (so rät es auch die Richtlinie der deutschen Übersetzung, localize.drupal.de, Kapitel 04).
 * Für Deutsch mit Beispielen, weil gerade dort "Bearbeiten Sie ..." naheliegt.
 */
const ADDRESS_RULE = {
  de: 'Address the reader in a neutral way and do NOT use "Sie" or "du" (also no "Ihr/Ihre/dein"). Prefer the infinitive, a noun phrase or a plain statement, e.g. "Inhalte nach Rolle bearbeiten" or "Bilder werden automatisch verkleinert" instead of "Bearbeiten Sie Inhalte ..." or "Sie können Inhalte ... bearbeiten". Use no gendered terms where a neutral word exists.',
};
const addressRule = (lang) => ADDRESS_RULE[String(lang || '').toLowerCase().split(/[-_]/)[0]]
  || 'Avoid addressing the reader directly; prefer the infinitive, a noun phrase or a plain statement. Where the language cannot avoid it, use the polite form.';

function buildPrompt({ langName, lang = '', keywords, useCases, glossary = [] }) {
  const terms = matchGlossary(glossary, [...keywords, ...useCases]);
  const glossaryText = terms.length
    ? `\nGLOSSARY — translate these terms exactly as given, in every occurrence:\n${terms.map((t) => `- ${t.source} => ${t.preferred}`).join('\n')}\n`
    : '';
  return `You translate short texts about a Drupal module into ${langName}. The source is English.
RULES — follow them exactly:
1. Answer with ONE JSON object and nothing else: {"keywords": [...], "use_cases": [...]}.
2. "keywords" has exactly ${keywords.length} strings and "use_cases" exactly ${useCases.length} strings, in the same order as the input. Never merge, split, add or drop an item.
3. Module names, machine names, hook names, file names, paths, URLs, tokens like [node:title] and everything inside backticks stay unchanged.
4. Keywords are search words: give the word people in that language would type, short and in lower case (keep proper names and acronyms such as SEO, RSS, API as they are).
5. Use cases are short sentences that say what you can do with the module. Keep the meaning and the length, no explanations. ${addressRule(lang)}
${glossaryText}
INPUT:
${JSON.stringify({ keywords, use_cases: useCases })}`;
}

/**
 * Die Antwort von Gemini prüfen. Gibt { keywords, useCases } zurück oder wirft einen Fehler mit lesbarer Meldung
 * (falsches JSON, falsche Anzahl, leere oder zu lange Texte): nichts Halbes wird gespeichert.
 */
function parseResponse(text, expectedKeywords, expectedCases) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, ''));
  } catch (e) {
    throw new Error('Antwort ist kein JSON');
  }
  const list = (v, n, label) => {
    if (!Array.isArray(v) || v.length !== n) throw new Error(`${label}: erwartet ${n} Einträge, bekommen ${Array.isArray(v) ? v.length : 'keine Liste'}`);
    return v.map((x) => {
      const s = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '';
      if (!s) throw new Error(`${label}: leerer Eintrag`);
      return s.slice(0, MAX_ITEM);
    });
  };
  return { keywords: list(data && data.keywords, expectedKeywords, 'keywords'), useCases: list(data && data.use_cases, expectedCases, 'use_cases') };
}

/**
 * Ein Modul übersetzen und speichern.
 * @param {object} db   mysql2-Pool
 * @param {object} opts { name, lang, langName, call(prompt) → Text, glossary?, userId? }
 * @returns {Promise<'translated'|'skipped-human'|'no-docs'>}
 */
async function translateDoc(db, { name, lang, langName, call, glossary = [], userId = null }) {
  const [rows] = await db.execute('SELECT use_cases, keywords FROM store_module_docs WHERE machine_name = ?', [name]);
  if (!rows.length) return 'no-docs';
  const [have] = await db.execute('SELECT source FROM store_module_docs_i18n WHERE machine_name = ? AND lang = ?', [name, lang]);
  if (have.length && have[0].source === 'human') return 'skipped-human';
  const useCases = JSON.parse(rows[0].use_cases || '[]');
  const keywords = JSON.parse(rows[0].keywords || '[]');
  if (!useCases.length) return 'no-docs';
  const out = parseResponse(await call(buildPrompt({ langName, lang, keywords, useCases, glossary })), keywords.length, useCases.length);
  await db.execute(
    `REPLACE INTO store_module_docs_i18n (machine_name, lang, keywords, use_cases, source, translated_by, translated_at)
     VALUES (?, ?, ?, ?, 'ai', ?, NOW())`,
    [name, lang, JSON.stringify(out.keywords), JSON.stringify(out.useCases), userId]);
  return 'translated';
}

module.exports = { matchGlossary, buildPrompt, parseResponse, translateDoc };
