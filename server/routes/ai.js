const express = require('express');
const axios = require('axios');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const { decryptSecret } = require('../lib/secretCrypto');
const { getModelInfo, geminiRequest, estimateCost } = require('../lib/aiModels');
const { protectPre, restorePre, checkComplete, COMPLETENESS_NOTE, wrapRawCode, checkSource } = require('../lib/completeness');
const { normalizeCodeBlocks } = require('../lib/codeBlocks');
const { lostLinks, addedLinks, unwrapLinks } = require('../lib/audit');
const { isLangcode, isMachineName, canEditLanguage, overwriteProblem } = require('../lib/security');
const { cleanHtml, cleanAlts } = require('../lib/sanitizeContent');
const { preserveVersion } = require('../lib/history');

module.exports = (ctx) => {
  const {
    db,
    authenticateToken,
    TRANSLATIONS_DIR
  } = ctx;
  const router = express.Router();

  // ── Shared helpers ──────────────────────────────────────────────────────────

  /**
   * Build a human-readable target language name from a langcode.
   */
  function targetLangName(langcode) {
    const map = {
      de: 'German', fr: 'French', es: 'Spanish', nl: 'Dutch',
      it: 'Italian', pl: 'Polish', cs: 'Czech', sk: 'Slovak',
      hu: 'Hungarian', ro: 'Romanian', sv: 'Swedish', da: 'Danish',
      fi: 'Finnish', nb: 'Norwegian', el: 'Greek', tr: 'Turkish',
      ru: 'Russian', uk: 'Ukrainian', bg: 'Bulgarian',
      'pt-pt': 'Portuguese (Portugal)', 'pt-br': 'Portuguese (Brazil)',
      'zh-hans': 'Simplified Chinese', 'zh-hant': 'Traditional Chinese',
      ja: 'Japanese', ko: 'Korean',
    };
    return map[langcode] || langcode;
  }

  const DEFAULT_PROMPT = `You translate Drupal Project Browser module descriptions to {{langcode}}.
You receive two source blocks: a short SUMMARY and a longer DESCRIPTION (both HTML).

OUTPUT RULES — follow them exactly:
1. Output ONLY the translation. No preface, no comments, no explanations (NO "Here is the translation").
2. Output VALID HTML, never Markdown. Do NOT use #, ##, ###, **, *, -, or backticks, and do NOT wrap the output in code fences. Convert any structure into real HTML tags.
3. Allowed tags only: <p> <br> <strong> <em> <a href> <ul> <li> <ol> <blockquote> <code> <pre> <h3> <h4> <h5> <h6> <img>. Use <h3>–<h6> for sub-headings (never <h1> or <h2>).
4. Do NOT output field labels. Never write "Summary", "Zusammenfassung", "Description", "Main Description", "Hauptbeschreibung", "Body" or any translation of them — they are NOT part of the text, only delimiters below.
5. Keep every <a href="..."> and <img src="..."> URL unchanged. Module names, package names and technical identifiers stay in English.
6. Output the translated SUMMARY first, then a line containing only --- , then the translated DESCRIPTION.
7. If a GLOSSARY block is given below, translate every listed term exactly as specified, in every occurrence and in every inflected form that fits the sentence. Never output the glossary itself.
{{glossary}}
=== SOURCE SUMMARY ===
{{summary}}

=== SOURCE DESCRIPTION ===
{{body}}`;

  /**
   * Call Google Gemini and return the raw text response.
   */
  async function callGemini(apiKey, promptText) {
    const { url, config } = geminiRequest(apiKey, 'generateContent');
    const res = await axios.post(url, {
      contents: [{ parts: [{ text: promptText }] }]
    }, config);
    return res.data.candidates[0].content.parts[0].text;
  }

  // ── Glossar ────────────────────────────────────────────────────────────────
  // Nur Gemini: Passende Glossar-Begriffe werden in den Prompt eingefügt. (DeepLs eigene
  // Glossar-Schnittstelle braucht ein kostenpflichtiges Abo und wird bewusst nicht genutzt.)

  // Gemessen: Standard-Prompt ≈ 270 Token pro Modul (ohne Quelltext und Glossar) — Aufrundung auf 300.
  // + ca. 110 Token für den Vollständigkeits-Zusatz (COMPLETENESS_NOTE) → 420.
  const PROMPT_OVERHEAD_TOKENS = 420;
  const GLOSSARY_MAX_TERMS = 40;
  const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /** Alle Glossar-Einträge der Zielsprache laden (einmal pro Anfrage). */
  async function loadGlossary(langcode) {
    try {
      const [rows] = await db.execute(
        'SELECT source_word, preferred_word, word_forms, explanation FROM glossary_terms WHERE lang_code = ?',
        [langcode]
      );
      return rows.map((r) => ({
        source: oneLine(r.source_word, 120),
        preferred: oneLine(r.preferred_word, 120),
        forms: String(r.word_forms || '').split(',').map((f) => oneLine(f, 120)).filter(Boolean),
        explanation: oneLine(r.explanation, 240),
      })).filter((t) => t.source && t.preferred);
    } catch (e) {
      console.error('[AI] Glossar konnte nicht geladen werden:', e.message);
      return [];
    }
  }

  /** Nur Begriffe, die im Quelltext tatsächlich vorkommen (ganzes Wort, ohne Groß-/Kleinschreibung). */
  function matchGlossary(glossary, ...texts) {
    if (!glossary.length) return [];
    const plain = texts.join(' ').replace(/<[^>]*>/g, ' ');
    const hits = glossary.filter((t) =>
      [t.source, ...t.forms].some((w) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(w)}(?![\\p{L}\\p{N}_])`, 'iu').test(plain))
    );
    return hits.slice(0, GLOSSARY_MAX_TERMS);
  }

  function glossaryBlock(terms) {
    if (!terms.length) return '';
    const lines = terms.map((t) => {
      const also = t.forms.length ? ` (also: ${t.forms.join(', ')})` : '';
      const note = t.explanation ? ` — note: ${t.explanation}` : '';
      return `- "${t.source}"${also} → "${t.preferred}"${note}`;
    });
    return `\n=== GLOSSARY (binding term translations) ===\n${lines.join('\n')}\n`;
  }

  /**
   * Prompt aus Vorlage bauen. Ersetzung per Funktion, damit "$&"/"$1" im Quelltext nicht als
   * Ersetzungsmuster gedeutet werden. Hat eine eigene Vorlage keinen {{glossary}}-Platzhalter,
   * wird der Block vor den Quelltexten bzw. am Ende angehängt.
   */
  function buildPrompt(template, langcode, summarySrc, bodySrc, terms) {
    const block = glossaryBlock(terms);
    let t = template;
    if (t.includes('{{glossary}}')) t = t.split('{{glossary}}').join(block);
    else if (block) t = t + '\n' + block;
    return t
      .replace(/{{langcode}}/g, () => targetLangName(langcode))
      .replace(/{{summary}}/g, () => summarySrc)
      .replace(/{{body}}/g, () => bodySrc);
  }

  /**
   * Quell-Alt-Texte der Screenshots eines Projekts: { bildId: 'English alt' } (nur nicht-leere).
   */
  function sourceAlts(project) {
    const out = {};
    for (const s of project?.meta?.screenshot_urls || []) {
      if (s?.id && typeof s.alt === 'string' && s.alt.trim()) out[s.id] = s.alt.trim();
    }
    return out;
  }

  /**
   * Übersetzt die Screenshot-Alt-Texte mit Gemini (ein kleiner Zusatzaufruf, nur wenn Alt-Texte
   * existieren). Fehler sind nicht fatal: dann bleiben die Alt-Texte einfach leer.
   */
  async function translateAltsGemini(apiKey, langcode, alts) {
    const ids = Object.keys(alts);
    if (ids.length === 0) return {};
    try {
      const prompt =
        `Translate these image alt texts to ${targetLangName(langcode)}. ` +
        `Return ONLY a JSON array of strings, same length and order, no code fences, no comments. ` +
        `Keep module names and technical identifiers in English.\n` +
        JSON.stringify(ids.map((id) => alts[id]));
      const raw = await callGemini(apiKey, prompt);
      const json = raw.replace(/^```[a-z]*\s*|\s*```$/gi, '').trim();
      const arr = JSON.parse(json);
      if (!Array.isArray(arr) || arr.length !== ids.length) return {};
      const out = {};
      ids.forEach((id, i) => {
        if (typeof arr[i] === 'string' && arr[i].trim()) out[id] = arr[i].trim();
      });
      return out;
    } catch (e) {
      console.error('[AI] Alt-Text-Übersetzung fehlgeschlagen:', e.message);
      return {};
    }
  }

  /**
   * Parse the "summary --- body" format returned by both AI backends.
   */
  /**
   * Teilt die KI-Antwort in Kurzbeschreibung und Beschreibung.
   * Getrennt wird NUR an der ersten Zeile, die ausschließlich „---“ enthält; alles danach gehört
   * zur Beschreibung (früher wurde bei jedem „---“ geteilt und nur das Stück dazwischen gespeichert).
   * Fehlt die Trennzeile und das Original hat keine Kurzbeschreibung, ist der ganze Text die
   * Beschreibung (früher landete er komplett in der Kurzbeschreibung, die Beschreibung blieb leer).
   */
  function parseSummaryBody(aiText, hasSummary = true) {
    const cleaned = aiText
      .replace(/^(Hier ist die Übersetzung|Hier sind die übersetzten|Übersetzung:|Hier ist die).*?\n+/gi, '')
      .trim();
    const m = /(^|\n)[ \t]*-{3,}[ \t]*(\n|$)/.exec(cleaned);
    if (m) {
      const a = cleaned.slice(0, m.index).trim();
      const b = cleaned.slice(m.index + m[0].length).trim();
      // Hat das Original keine Kurzbeschreibung, gehört auch das Stück VOR der Trennzeile zur Beschreibung
      // (die KI macht gern den ersten Absatz zur „Kurzbeschreibung“, dann wirkt die Beschreibung zu kurz).
      if (!hasSummary) return { summary: '', body: [a, b].filter(Boolean).join('\n\n') };
      return { summary: a, body: b };
    }
    // Keine Trennzeile
    return hasSummary ? { summary: cleaned, body: '' } : { summary: '', body: cleaned };
  }

  // ── AI output sanitisation ────────────────────────────────────────────────
  // Defense-in-depth: even with a strict prompt the model occasionally returns
  // Markdown or echoes field labels ("Zusammenfassung:", "Main Description:").
  // Drupal Project Browser only renders HTML, so we normalise here before saving.

  // Field labels that must never appear in the stored text (EN + DE).
  const FIELD_LABELS =
    '(?:Zusammenfassung|Kurzbeschreibung|Summary|Hauptbeschreibung|Main Description|Beschreibung|Description|Body)';

  function looksLikeHtml(s) {
    return /<(?:p|div|ul|ol|li|h[1-6]|strong|em|b|i|a|br|pre|code|blockquote|img|span)\b/i.test(s);
  }

  // Inline Markdown → HTML (bold before italic; links and inline code).
  function inlineMd(s) {
    return s
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/(\*\*|__)(.+?)\1/g, '<strong>$2</strong>')
      .replace(/(^|[^*_])([*_])(?!\s)(.+?)(?<!\s)\2(?![*_])/g, '$1<em>$3</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  // Block-level Markdown (and plain text) → HTML.
  function mdToHtml(md) {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let para = [];
    let list = null; // 'ul' | 'ol'
    const flushPara = () => {
      if (para.length) { out.push('<p>' + inlineMd(para.join(' ').trim()) + '</p>'); para = []; }
    };
    const flushList = () => { if (list) { out.push('</' + list + '>'); list = null; } };

    for (const raw of lines) {
      const line = raw.trim();
      if (line === '') { flushPara(); flushList(); continue; }
      let m;
      if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
        flushPara(); flushList();
        let lvl = m[1].length;
        if (lvl < 3) lvl = 3;       // never emit <h1>/<h2> in module bodies
        if (lvl > 6) lvl = 6;
        out.push(`<h${lvl}>` + inlineMd(m[2].trim()) + `</h${lvl}>`);
      } else if ((m = line.match(/^[-*+]\s+(.*)$/))) {
        flushPara();
        if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul'; }
        out.push('<li>' + inlineMd(m[1].trim()) + '</li>');
      } else if ((m = line.match(/^\d+\.\s+(.*)$/))) {
        flushPara();
        if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol'; }
        out.push('<li>' + inlineMd(m[1].trim()) + '</li>');
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara(); flushList();
    return out.join('\n');
  }

  function sanitizeAiHtml(text) {
    if (!text) return '';
    let t = String(text).trim();
    // strip surrounding code fences (```html … ```)
    t = t.replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
    // strip leading field-label lines and inline "Label:" prefixes (repeatedly)
    const labelLine = new RegExp(
      '^[ \\t]*(?:#{1,6}[ \\t]*)?(?:\\*\\*|__)?[ \\t]*' + FIELD_LABELS +
      '[ \\t]*:?[ \\t]*(?:\\*\\*|__)?[ \\t]*\\n+', 'i');
    const labelInline = new RegExp(
      '^[ \\t]*(?:\\*\\*|__)?[ \\t]*' + FIELD_LABELS +
      '[ \\t]*:[ \\t]*(?:\\*\\*|__)?[ \\t]*', 'i');
    let prev;
    do { prev = t; t = t.replace(labelLine, '').replace(labelInline, '').trim(); } while (t !== prev);
    // Convert to HTML only when the model did not already return HTML.
    if (!looksLikeHtml(t)) t = mdToHtml(t);
    return t.trim();
  }

  /**
   * Persist a completed translation to the DB + JSON file.
   */
  async function saveTranslation(db, TRANSLATIONS_DIR, {
    machine_name, langcode, title,
    translatedSummary, translatedBody,
    summarySrc, bodySrc, userId, suggestionType, screenshotAlts = {},
  }) {
    const sourceHash = crypto
      .createHash('md5')
      .update(title + summarySrc + bodySrc)
      .digest('hex');

    // Alles, was gespeichert wird, läuft durch den HTML-Filter.
    translatedSummary = cleanHtml(translatedSummary);
    translatedBody = cleanHtml(translatedBody);
    screenshotAlts = cleanAlts(screenshotAlts);

    // Vorhandene Übersetzung nicht stillschweigend überschreiben: die alte Fassung wandert in den Verlauf.
    await preserveVersion(db, { machineName: machine_name, langcode, userId });

    await db.execute(`
      INSERT INTO translations
        (machine_name, langcode, title, summary, body, screenshot_alts, source_hash, is_reviewed)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0)
      ON DUPLICATE KEY UPDATE
        title=VALUES(title), summary=VALUES(summary), body=VALUES(body),
        screenshot_alts=VALUES(screenshot_alts),
        source_hash=VALUES(source_hash), is_reviewed=0
    `, [machine_name, langcode, title, translatedSummary, translatedBody, JSON.stringify(screenshotAlts), sourceHash]);

    await db.execute(`
      INSERT INTO translation_suggestions
        (machine_name, langcode, title, summary, body, source_hash, user_id, suggestion_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [machine_name, langcode, title, translatedSummary, translatedBody, sourceHash, userId, suggestionType]);

    await fs.ensureDir(path.join(TRANSLATIONS_DIR, langcode));
    await fs.writeJson(
      path.join(TRANSLATIONS_DIR, langcode, `${machine_name}.json`),
      {
        machine_name, title,
        body: { value: translatedBody, summary: translatedSummary },
        screenshot_alts: screenshotAlts, reviewed: false,
        source_hash: sourceHash,
        updated: Math.floor(Date.now() / 1000),
      },
      { spaces: 2 },
    );
  }

  // ── Stale machine names list ─────────────────────────────────────────────────

  router.get('/ai/stale-machine-names', authenticateToken, async (req, res) => {
    const { langcode = 'de' } = req.query;
    try {
      const [rows] = await db.execute(
        `SELECT t.machine_name FROM translations t
         JOIN projects p ON t.machine_name = p.machine_name
         WHERE t.langcode = ?
           AND t.source_hash IS NOT NULL AND t.source_hash != ''
           AND MD5(CONCAT(
             IFNULL(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.title')), ''),
             IFNULL(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')), 'null'), ''),
             IFNULL(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')), '')
           )) != t.source_hash
           AND t.machine_name NOT IN (SELECT machine_name FROM ignored_projects)
         ORDER BY t.machine_name`,
        [langcode]
      );
      res.json({ machineNames: rows.map(r => r.machine_name) });
    } catch (error) {
      console.error('[AI] stale-machine-names error:', error);
      res.status(500).json({ error: 'Failed to fetch stale machine names.' });
    }
  });

  /** Hinweis an die KI mit Zahl und Namen der Überschriften des Originals (ab 3 Überschriften), sonst leer. */
  function headingsNote(html) {
    const heads = [...String(html ?? '').matchAll(/<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
      .map((m) => m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (heads.length < 3) return '';
    return `\nThe source description has exactly ${heads.length} headings: ${heads.map((h) => `"${h}"`).join(', ')}. ` +
      `Your answer MUST contain exactly ${heads.length} headings (<h3>), translated, in the same order, each followed by its own content. Never merge sections or drop a heading.\n`;
  }

  /**
   * Übersetzt EIN Modul mit Gemini und speichert es (DB + Datei, „im Review“).
   * Gemeinsame Logik für den direkten Weg (translate-bulk) und die Hintergrund-Warteschlange.
   * Gibt null zurück, wenn das Modul nicht in der Datenbank steht; wirft bei Fehlern (axios-Fehler
   * behalten ihr `response`, damit Aufrufer 429/403 erkennen können).
   */
  async function translateOne({ apiKey, promptTemplate, glossary, machine_name, langcode, userId, actor }) {
    if (!isLangcode(langcode) || !isMachineName(machine_name)) throw new Error('Ungültige Sprache oder ungültiger Modulname.');
    // Freigegebene, aktuelle Übersetzungen überschreibt nur, wer sie auch freigeben darf.
    const problem = await overwriteProblem(db, actor, langcode, machine_name);
    if (problem) throw new Error(problem);
    const [pRows] = await db.execute('SELECT data, title FROM projects WHERE machine_name = ?', [machine_name]);
    if (pRows.length === 0) return null;

    const project    = JSON.parse(pRows[0].data);
    const title      = project.attributes.title || pRows[0].title;
    const summarySrc = project.attributes.body?.summary || '';
    const bodySrc    = project.attributes.body?.value   || '';

    const terms = matchGlossary(glossary, summarySrc, bodySrc);
    if (terms.length) console.log(`[AI] Glossar: ${terms.length} Begriffe für ${machine_name}`);

    // Roher PHP-Code (ohne <pre>) wird zuerst zu einem sauberen Code-Block, dann werden alle Code-Blöcke vor der KI
    // versteckt (Platzhalter statt Original). So werden Quelle und Übersetzung bei der Prüfung gleich behandelt.
    // <code> mit rohem HTML wird zuerst maskiert und mehrzeilig zu einem Block: sonst sieht die KI Markup und lässt
    // Teile weg. Der Quell-Hash wird weiter aus dem unveränderten Original gebildet.
    const summaryFixed = wrapRawCode(normalizeCodeBlocks(summarySrc));
    const bodyFixed    = wrapRawCode(normalizeCodeBlocks(bodySrc));
    const protSummary = protectPre(summaryFixed);
    const protBody    = protectPre(bodyFixed);
    const basePrompt = buildPrompt(promptTemplate, langcode, protSummary.html, protBody.html, terms);

    // Texte mit mehreren Überschriften: Die KI lässt gern die Überschriften kurzer Abschnitte weg und zieht deren Inhalt in
    // den Nachbarabschnitt. Ein Hinweis mit den Überschriften des Originals (Zahl und Namen) verhindert das zuverlässig.
    const structureNote = headingsNote(bodyFixed);

    let translatedSummary = '';
    let translatedBody = '';
    let lastReasons = [];
    const sourceText = summarySrc + '\n' + bodyFixed;
    // Bis zu 3 Versuche: Die KI lässt manchmal Bilder oder Teile weg; ein weiterer Versuch kostet Bruchteile eines Cents
    for (let attempt = 1; attempt <= 3; attempt++) {
      // Zweiter Versuch: ausdrücklicher Hinweis, was beim ersten fehlte
      const retryNote = attempt === 1 ? '' :
        `\nYour previous answer was incomplete (${lastReasons.join('; ')}). Translate the COMPLETE text this time, keep every placeholder. ` +
        `Keep every <a href="…"> link of the source with exactly the same URL (only the link text is translated; module names stay in English).\n`;
      const rawText = await callGemini(apiKey, basePrompt + COMPLETENESS_NOTE + structureNote + retryNote);
      const parsed = parseSummaryBody(rawText, !!summarySrc.trim());
      const rs = restorePre(sanitizeAiHtml(parsed.summary), protSummary.blocks);
      const rb = restorePre(sanitizeAiHtml(parsed.body), protBody.blocks);
      translatedSummary = rs.html;
      translatedBody = rb.html;

      const chk = checkComplete(checkSource(bodyFixed), translatedBody, rb.missing);
      if (!summarySrc.trim() || translatedSummary.trim()) {
        if (chk.ok) {
          // Verlorene Links: in den ersten Versuchen ein Grund zu wiederholen (mit der Liste der fehlenden Ziele im
          // Hinweis an die KI). Im letzten Versuch wird trotzdem gespeichert – der Rest der Übersetzung ist in Ordnung,
          // das Audit meldet die fehlenden Links dann zur Handarbeit.
          const lostL = lostLinks(summarySrc + '\n' + bodyFixed, translatedSummary + '\n' + translatedBody);
          if (lostL.length && attempt < 3) {
            lastReasons = [`${lostL.length} link(s) missing: ${lostL.slice(0, 6).join(', ')}`];
            console.warn(`[AI] ${machine_name}: Links fehlen (Versuch ${attempt}): ${lostL.slice(0, 6).join(', ')}`);
            continue;
          }
          if (lostL.length) console.warn(`[AI] ${machine_name}: ${lostL.length} Link(s) fehlen weiterhin, wird trotzdem gespeichert (Audit meldet sie).`);
          // Fremde Adressen, die das Original nicht nennt: erneut versuchen, notfalls entfernen.
          const addedL = addedLinks(sourceText, translatedSummary + '\n' + translatedBody);
          if (addedL.length && attempt < 3) {
            lastReasons = [`it added ${addedL.length} link(s) that are not in the source: ${addedL.slice(0, 6).join(', ')}`];
            console.warn(`[AI] ${machine_name}: fremde Links (Versuch ${attempt}): ${addedL.slice(0, 6).join(', ')}`);
            continue;
          }
          if (addedL.length) {
            console.warn(`[AI] ${machine_name}: ${addedL.length} fremde(r) Link(s) entfernt.`);
            translatedSummary = unwrapLinks(translatedSummary, addedL);
            translatedBody = unwrapLinks(translatedBody, addedL);
          }
          lastReasons = [];
          break;
        }
      } else {
        chk.reasons.push('Kurzbeschreibung fehlt');
      }
      lastReasons = chk.reasons.length ? chk.reasons : ['Kurzbeschreibung fehlt'];
      console.warn(`[AI] ${machine_name}: Übersetzung unvollständig (Versuch ${attempt}): ${lastReasons.join('; ')}`);
    }
    // Auch nach dem zweiten Versuch unvollständig → nichts speichern, Fehler melden
    if (lastReasons.length) {
      throw new Error(`Übersetzung unvollständig: ${lastReasons.join('; ')}`);
    }

    const screenshotAlts = await translateAltsGemini(apiKey, langcode, sourceAlts(project));

    await saveTranslation(db, TRANSLATIONS_DIR, {
      machine_name, langcode, title,
      translatedSummary, translatedBody,
      summarySrc, bodySrc,
      userId,
      suggestionType: 'ai',
      screenshotAlts,
    });

    console.log(`[AI] Translated: ${machine_name} (${langcode})`);
    return { machine_name };
  }

  // ── Bulk translation (Gemini) ────────────────────────────────────────────────

  router.post('/ai/translate-bulk', authenticateToken, async (req, res) => {
    const { machineNames, langcode } = req.body;
    if (!Array.isArray(machineNames)) return res.status(400).json({ error: 'Invalid machine names' });
    if (!canEditLanguage(req.user, langcode)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });

    try {
      const [uRows] = await db.execute(
        'SELECT google_ai_key, ai_batch_limit, ai_prompt FROM users WHERE id = ?',
        [req.user.id]
      );
      const user = uRows[0];
      if (user) user.google_ai_key = decryptSecret(user.google_ai_key);

      if (!user || !user.google_ai_key) {
        return res.status(400).json({ error: 'Missing Google AI Key in your profile.' });
      }

      const limit = Math.min(machineNames.length, user.ai_batch_limit || 10);
      const projectsToTranslate = machineNames.slice(0, limit);
      const results = [];
      const promptTemplate = user.ai_prompt || DEFAULT_PROMPT;
      const glossary = await loadGlossary(langcode);

      console.log(`[AI] Starting bulk translation for user ${req.user.username} (${projectsToTranslate.length} projects)`);

      for (const machine_name of projectsToTranslate) {
        try {
          const r = await translateOne({
            apiKey: user.google_ai_key, promptTemplate, glossary, machine_name, langcode, userId: req.user.id, actor: req.user,
          });
          if (!r) continue; // Modul nicht in der Datenbank → wie bisher übersprungen
          results.push({ machine_name, success: true });
        } catch (err) {
          let humanError = err.message;
          if (err.response) {
            const msg = err.response.data?.error?.message || JSON.stringify(err.response.data);
            console.error(`[AI] Gemini Error (${err.response.status}) for ${machine_name}:`, msg);
            humanError = `Gemini ${err.response.status}: ${msg}`;
          } else {
            console.error(`[AI] Failed to translate ${machine_name}:`, err.message);
          }
          results.push({ machine_name, success: false, error: humanError });
        }
      }

      const successCount = results.filter(r => r.success).length;
      console.log(`[AI] Bulk finished. Success: ${successCount}/${results.length}`);
      const status = successCount === 0 && results.length > 0 ? 422 : 200;
      res.status(status).json({ results, count: successCount });
    } catch (error) {
      console.error('Bulk AI Translation error:', error);
      res.status(500).json({ error: 'Bulk AI Translation process failed.' });
    }
  });

  // Aktives Modell + Preise — damit der Kosten-Dialog nie veraltete, im Client
  // fest eingebaute Preise anzeigt, wenn das Modell gewechselt wird.
  router.get('/ai/model-info', authenticateToken, (req, res) => {
    res.json(getModelInfo());
  });

  // Pre-calculate token count and safety cost estimate for bulk translation
  router.post('/ai/estimate-cost', authenticateToken, async (req, res) => {
    const { machineNames, langcode } = req.body;
    if (!Array.isArray(machineNames)) return res.status(400).json({ error: 'Invalid machine names' });

    try {
      const [uRows] = await db.execute('SELECT google_ai_key, ai_prompt FROM users WHERE id = ?', [req.user.id]);
      const user = uRows[0];
      if (user) user.google_ai_key = decryptSecret(user.google_ai_key);

      if (!user || !user.google_ai_key) {
        return res.status(400).json({ error: 'Missing Google AI Key.' });
      }

      const { url: COUNT_URL, config: COUNT_CONFIG } = geminiRequest(user.google_ai_key, 'countTokens');

      const userPromptTemplate = user.ai_prompt || DEFAULT_PROMPT;
      const glossary = await loadGlossary(langcode);
      let totalTokens = 0;
      let glossaryHits = 0;      // Summe der passenden Glossar-Begriffe über alle Module
      let glossaryChars = 0;     // damit die Ausgabe-Schätzung den Glossar-Block nicht als Quelltext zählt

      // Große Mengen: nur eine gleichmäßig verteilte Stichprobe zählen lassen (jeder Aufruf kostet
      // Zeit, der Proxy bricht nach ~60 s ab) und hochrechnen. Ergebnis wird als „Schätzung“ markiert.
      const SAMPLE_MAX = 30;
      const sampled = machineNames.length > SAMPLE_MAX;
      const names = sampled
        ? Array.from({ length: SAMPLE_MAX }, (_, i) => machineNames[Math.floor((i * machineNames.length) / SAMPLE_MAX)])
        : machineNames;

      for (const machine_name of names) {
        const [pRows] = await db.execute('SELECT data FROM projects WHERE machine_name = ?', [machine_name]);
        if (pRows.length === 0) continue;

        const project = JSON.parse(pRows[0].data);
        const summarySrc = project.attributes.body?.summary || '';
        const bodySrc = project.attributes.body?.value || '';

        const terms = matchGlossary(glossary, summarySrc, bodySrc);
        glossaryHits += terms.length;
        glossaryChars += glossaryBlock(terms).length;
        const promptText = buildPrompt(userPromptTemplate, langcode, summarySrc, bodySrc, terms);

        try {
          const countRes = await axios.post(COUNT_URL, {
            contents: [{ parts: [{ text: promptText }] }]
          }, COUNT_CONFIG);
          totalTokens += countRes.data.totalTokens || 0;
        } catch (err) {
          console.error(`[AI] Token count failed for ${machine_name}:`, err.message);
        }
      }

      if (sampled) {
        const factor = machineNames.length / names.length;
        totalTokens = Math.round(totalTokens * factor);
        glossaryHits = Math.round(glossaryHits * factor);
        glossaryChars = Math.round(glossaryChars * factor);
      }

      // Preise kommen aus lib/aiModels.js (Modell/Preise konfigurierbar per .env).
      const est = estimateCost(totalTokens, PROMPT_OVERHEAD_TOKENS * machineNames.length + Math.ceil(glossaryChars / 3.5));
      res.json({
        sampled,
        totalTokens,
        glossaryTerms: glossaryHits,
        estimatedOutputTokens: est.outputTokens,
        // Feldname bleibt für ältere Clients erhalten; null = Preis unbekannt.
        estimatedCost: est.cost === null ? null : est.cost.toFixed(4),
        model: est.info.model,
        modelLabel: est.info.label,
        pricing: est.info.pricing,
        pricingKnown: est.info.pricingKnown,
      });
    } catch (error) {
      console.error('AI Cost Estimation error:', error);
      res.status(500).json({ error: 'Estimation failed.' });
    }
  });

  // Translate a single project with the DeepL API
  router.post('/ai/deepl-translate', authenticateToken, async (req, res) => {
    const { machineName, langcode } = req.body;
    if (!machineName || !langcode) {
      return res.status(400).json({ error: 'machineName and langcode sind erforderlich.' });
    }
    if (!isLangcode(langcode) || !isMachineName(machineName)) return res.status(400).json({ error: 'Ungültige Sprache oder ungültiger Modulname.' });
    if (!canEditLanguage(req.user, langcode)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });

    try {
      const problem = await overwriteProblem(db, req.user, langcode, machineName);
      if (problem) return res.status(403).json({ error: problem });

      const [uRows] = await db.execute('SELECT deepl_api_key FROM users WHERE id = ?', [req.user.id]);
      const user = uRows[0];
      if (user) user.deepl_api_key = decryptSecret(user.deepl_api_key);

      if (!user || !user.deepl_api_key) {
        return res.status(400).json({ error: 'Kein DeepL API-Key im Profil hinterlegt.' });
      }

      const apiKey = user.deepl_api_key;
      // Free keys end with :fx → use free endpoint
      const apiBase = apiKey.endsWith(':fx')
        ? 'https://api-free.deepl.com'
        : 'https://api.deepl.com';

      // Fetch English source data
      const [pRows] = await db.execute('SELECT data, title FROM projects WHERE machine_name = ?', [machineName]);
      if (pRows.length === 0) {
        return res.status(404).json({ error: 'Projekt nicht gefunden.' });
      }

      const project   = JSON.parse(pRows[0].data);
      const title     = project.attributes.title || pRows[0].title;
      const summarySrc = project.attributes.body?.summary || '';
      const bodySrc    = project.attributes.body?.value   || '';

      // Map internal langcodes → DeepL target_lang codes
      const langMap = {
        'de': 'DE', 'fr': 'FR', 'es': 'ES', 'nl': 'NL',
        'it': 'IT', 'pl': 'PL', 'cs': 'CS', 'sk': 'SK',
        'hu': 'HU', 'ro': 'RO', 'sv': 'SV', 'da': 'DA',
        'fi': 'FI', 'nb': 'NB', 'el': 'EL', 'tr': 'TR',
        'pt-pt': 'PT-PT', 'pt-br': 'PT-BR',
        'zh-hans': 'ZH-HANS', 'zh-hant': 'ZH-HANT',
        'ja': 'JA', 'ko': 'KO', 'uk': 'UK', 'ru': 'RU', 'bg': 'BG',
      };
      const targetLang = langMap[langcode] || langcode.toUpperCase();

      // Build the list of non-empty texts (preserves index mapping)
      const textsToTranslate = [];
      // Wie bei Gemini: Code maskiert und in Blöcken an DeepL; der Quell-Hash bleibt der des Originals.
      const summaryShown = normalizeCodeBlocks(summarySrc);
      const bodyShown    = normalizeCodeBlocks(bodySrc);
      if (summarySrc.trim()) textsToTranslate.push(summaryShown);
      if (bodySrc.trim())    textsToTranslate.push(bodyShown);
      // Screenshot-Alt-Texte im selben Aufruf mitübersetzen (kurze Texte, kaum Kontingent)
      const altSrc = sourceAlts(project);
      const altIds = Object.keys(altSrc);
      altIds.forEach((id) => textsToTranslate.push(altSrc[id]));

      let translatedSummary = summaryShown;
      let translatedBody    = bodyShown;
      const screenshotAlts  = {};

      if (textsToTranslate.length > 0) {
        const deeplRes = await axios.post(
          `${apiBase}/v2/translate`,
          {
            text:         textsToTranslate,
            source_lang:  'EN',
            target_lang:  targetLang,
            tag_handling: 'html',
          },
          {
            headers: {
              'Authorization': `DeepL-Auth-Key ${apiKey}`,
              'Content-Type':  'application/json',
              'User-Agent':    'PBTranslationHub/1.0',
            },
          }
        );

        const translations = deeplRes.data.translations;
        let idx = 0;
        if (summarySrc.trim()) translatedSummary = translations[idx++]?.text || summaryShown;
        if (bodySrc.trim())    translatedBody    = translations[idx++]?.text || bodyShown;
        for (const id of altIds) {
          const t = translations[idx++]?.text;
          if (t && t.trim()) screenshotAlts[id] = t.trim();
        }
      }

      // Filtern und fremde Adressen entfernen, bevor gespeichert wird.
      const added = addedLinks(summarySrc + '\n' + bodySrc, translatedSummary + '\n' + translatedBody);
      translatedSummary = cleanHtml(unwrapLinks(translatedSummary, added));
      translatedBody = cleanHtml(unwrapLinks(translatedBody, added));
      const alts = cleanAlts(screenshotAlts);

      const sourceStr  = title + summarySrc + bodySrc;
      const sourceHash = crypto.createHash('md5').update(sourceStr).digest('hex');

      const translationData = {
        machine_name:    machineName,
        title,
        body:            { value: translatedBody, summary: translatedSummary },
        screenshot_alts: alts,
        reviewed:        false,
        source_hash:     sourceHash,
        updated:         Math.floor(Date.now() / 1000),
      };

      await preserveVersion(db, { machineName, langcode, userId: req.user.id });

      await db.execute(`
        INSERT INTO translations (machine_name, langcode, title, summary, body, screenshot_alts, source_hash, is_reviewed)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
        ON DUPLICATE KEY UPDATE
          title=VALUES(title),
          summary=VALUES(summary),
          body=VALUES(body),
          screenshot_alts=VALUES(screenshot_alts),
          source_hash=VALUES(source_hash),
          is_reviewed=0
      `, [machineName, langcode, title, translatedSummary, translatedBody, JSON.stringify(alts), sourceHash]);

      await db.execute(`
        INSERT INTO translation_suggestions (machine_name, langcode, title, summary, body, source_hash, user_id, suggestion_type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [machineName, langcode, title, translatedSummary, translatedBody, sourceHash, req.user.id, 'deepl']);

      await fs.ensureDir(path.join(TRANSLATIONS_DIR, langcode));
      await fs.writeJson(
        path.join(TRANSLATIONS_DIR, langcode, `${machineName}.json`),
        translationData,
        { spaces: 2 }
      );

      console.log(`[DeepL] Translated: ${machineName} → ${targetLang}`);
      res.json({ success: true, machine_name: machineName });

    } catch (error) {
      if (error.response) {
        const status  = error.response.status;
        const message = error.response.data?.message || JSON.stringify(error.response.data);
        console.error(`[DeepL] API Error (${status}):`, message);
        // 403 = invalid key, 456 = quota exceeded
        if (status === 403) return res.status(400).json({ error: 'Ungültiger DeepL API-Key.' });
        if (status === 456) return res.status(402).json({ error: 'DeepL Kontingent erschöpft.' });
        return res.status(502).json({ error: `DeepL API Fehler (${status}): ${message}` });
      }
      console.error('[DeepL] Translation error:', error.message);
      res.status(500).json({ error: 'DeepL Übersetzung fehlgeschlagen.' });
    }
  });

  // ── DeepL usage & quota ─────────────────────────────────────────────────────

  router.get('/ai/deepl-usage', authenticateToken, async (req, res) => {
    try {
      const [uRows] = await db.execute('SELECT deepl_api_key FROM users WHERE id = ?', [req.user.id]);
      const user = uRows[0];
      if (user) user.deepl_api_key = decryptSecret(user.deepl_api_key);

      if (!user || !user.deepl_api_key) {
        return res.status(400).json({ error: 'Kein DeepL API-Key im Profil hinterlegt.' });
      }

      const apiKey = user.deepl_api_key;
      const apiBase = apiKey.endsWith(':fx')
        ? 'https://api-free.deepl.com'
        : 'https://api.deepl.com';

      const usageRes = await axios.get(`${apiBase}/v2/usage`, {
        headers: {
          'Authorization': `DeepL-Auth-Key ${apiKey}`,
          'User-Agent': 'PBTranslationHub/1.0',
        },
      });

      res.json(usageRes.data);
    } catch (error) {
      if (error.response) {
        const status = error.response.status;
        if (status === 403) return res.status(400).json({ error: 'Ungültiger DeepL API-Key.' });
        return res.status(502).json({ error: `DeepL API Fehler (${status})` });
      }
      console.error('[DeepL] Usage error:', error.message);
      res.status(500).json({ error: 'Konnte DeepL-Nutzung nicht abrufen.' });
    }
  });

  // Hintergrund-Warteschlange (läuft auf dem Server weiter, auch ohne offenen Browser)
  router.use(require('./aiQueue')(ctx, { translateOne, loadGlossary, DEFAULT_PROMPT }));

  return router;
};
