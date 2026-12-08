'use strict';

/**
 * Massenübersetzung der Anwendungsfälle (store_module_docs → store_module_docs_i18n) als Hintergrundauftrag.
 *
 * Es läuft höchstens ein Auftrag zugleich im Server. Er nutzt den Google-AI-Schlüssel dessen, der ihn startet (jeder
 * Benutzer zahlt mit seinem eigenen Schlüssel), arbeitet bis zu fünf Module gleichzeitig ab und lässt sich anhalten. Fertige
 * Module bleiben gespeichert; ein neuer Start macht dort weiter, wo der letzte aufgehört hat (Fertiges wird übersprungen).
 * Bei ungültigem Schlüssel oder erreichtem Limit (401, 403, 429) hält der Auftrag von selbst an.
 * Dieselbe Auswahl und Schätzung nutzt scripts/translate-agent-docs.js.
 */
const { translateDoc } = require('./agentDocsTranslate');
const { rewriteDoc } = require('./agentDocsRewrite');
const { addressSql } = require('./germanStyle');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAUSE_MS = 300;
const PARALLEL = 5;
const MAX_ERRORS_KEPT = 20;

/** Sprachname auf Englisch für den Prompt ("de" → "German"). */
const languageName = (lang) => new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) || lang;

/**
 * Die Module, die übersetzt werden sollen: die beliebtesten mit Doku, ohne Übersetzung in `lang` (mit redo auch die
 * schon von der KI übersetzten; von Hand gesetzte nie).
 * @returns {Promise<string[]>} Kurznamen
 */
async function listToTranslate(db, { lang, top = 100, names = [], redo = false }) {
  if (names.length) return names;
  const limit = Math.min(Math.max(parseInt(top, 10) || 100, 1), 20000);
  const [rows] = await db.execute(
    `SELECT d.machine_name FROM store_module_docs d
       LEFT JOIN store_search_meta m ON m.machine_name = d.machine_name
       LEFT JOIN store_module_docs_i18n i ON i.machine_name = d.machine_name AND i.lang = ?
      WHERE ${redo ? "(i.machine_name IS NULL OR i.source = 'ai')" : 'i.machine_name IS NULL'}
      ORDER BY COALESCE(m.installs, 0) DESC, d.machine_name LIMIT ${limit}`, [lang]);
  return rows.map((r) => r.machine_name);
}

/** Von der KI übersetzte Module, deren Anwendungsfälle noch eine direkte Anrede enthalten (nur Deutsch), beliebteste zuerst. */
async function listToRewrite(db, { lang, top = 100 }) {
  if (lang !== 'de') return [];
  const limit = Math.min(Math.max(parseInt(top, 10) || 100, 1), 20000);
  const [rows] = await db.execute(
    `SELECT i.machine_name FROM store_module_docs_i18n i
       LEFT JOIN store_search_meta m ON m.machine_name = i.machine_name
      WHERE i.lang = ? AND i.source = 'ai' AND ${addressSql('i.use_cases')}
      ORDER BY COALESCE(m.installs, 0) DESC, i.machine_name LIMIT ${limit}`, [lang]);
  return rows.map((r) => r.machine_name);
}

/** Kostenschätzung fürs Umschreiben: hinein die deutschen Sätze plus Regeln, hinaus etwa dieselben Sätze. */
async function estimateRewrite(db, list, lang) {
  const { estimateCost } = require('./aiModels');
  let chars = 0;
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    const [r] = await db.execute(`SELECT COALESCE(SUM(CHAR_LENGTH(use_cases)), 0) AS c FROM store_module_docs_i18n WHERE lang = ? AND machine_name IN (${part.map(() => '?').join(',')})`, [lang, ...part]);
    chars += Number(r[0].c);
  }
  const est = estimateCost(Math.ceil(chars / 4) + list.length * 220, list.length * 220);
  return { count: list.length, inputTokens: est.inputTokens, outputTokens: est.outputTokens, cost: est.cost, model: est.info && est.info.label };
}

/** Kostenschätzung für eine Liste: Zeichen der Quelle / 4 ≈ Token (siehe lib/aiModels.estimateCost). */
async function estimateFor(db, list) {
  const { estimateCost } = require('./aiModels');
  let chars = 0;
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    const [r] = await db.execute(`SELECT COALESCE(SUM(CHAR_LENGTH(use_cases) + CHAR_LENGTH(keywords)), 0) AS c FROM store_module_docs WHERE machine_name IN (${part.map(() => '?').join(',')})`, part);
    chars += Number(r[0].c);
  }
  const est = estimateCost(Math.ceil(chars / 4) + list.length * 420, 420);
  return { count: list.length, inputTokens: est.inputTokens, outputTokens: est.outputTokens, cost: est.cost, model: est.info && est.info.label };
}

/** Das Glossar der Sprache als [{source, preferred}]. */
async function loadGlossary(db, lang) {
  try {
    const [rows] = await db.execute('SELECT source_word, preferred_word FROM glossary_terms WHERE lang_code = ?', [lang]);
    return rows.map((r) => ({ source: String(r.source_word || '').trim(), preferred: String(r.preferred_word || '').trim() }));
  } catch (e) {
    return [];
  }
}

/** Gemini-Aufruf mit JSON-Antwort. */
function geminiCall(apiKey) {
  const axios = require('axios');
  const { geminiRequest } = require('./aiModels');
  return async (prompt) => {
    const { url, config } = geminiRequest(apiKey, 'generateContent');
    const res = await axios.post(url, { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }, { ...config, timeout: 120000 });
    return res.data.candidates[0].content.parts[0].text;
  };
}

const idle = () => ({ running: false, mode: 'translate', lang: null, userId: null, total: 0, done: 0, translated: 0, skippedHuman: 0, failed: 0, current: null, startedAt: null, finishedAt: null, stopped: false, error: null, errors: [] });
let job = idle();
let stopFlag = false;

const status = () => ({ ...job, errors: [...job.errors] });

/** Hält den laufenden Auftrag nach dem aktuellen Modul an. */
function stop() {
  if (job.running) stopFlag = true;
  return job.running;
}

/**
 * Startet einen Auftrag im Hintergrund. Gibt false zurück, wenn schon einer läuft.
 * @param {object} db mysql2-Pool
 * @param {object} opts { userId, apiKey, lang, list, mode? ('translate' | 'rewrite'), call? (zum Testen) }
 */
function start(db, { userId, apiKey, lang, list, mode = 'translate', call = null }) {
  if (job.running) return false;
  stopFlag = false;
  job = { ...idle(), running: true, mode, lang, userId, total: list.length, startedAt: new Date().toISOString() };
  (async () => {
    try {
      const glossary = await loadGlossary(db, lang);
      const callGemini = call || geminiCall(apiKey);
      const langName = languageName(lang);
      // Mehrere Module gleichzeitig: Die Zeit geht fast ganz fürs Warten auf Gemini drauf. Bei abgelehntem Schlüssel
      // oder erreichtem Limit hören alle auf (job.error).
      let next = 0;
      const worker = async () => {
        while (next < list.length && !job.error) {
          if (stopFlag) { job.stopped = true; return; }
          const name = list[next++];
          job.current = name;
          try {
            const result = mode === 'rewrite'
              ? await rewriteDoc(db, { name, lang, call: callGemini, userId })
              : await translateDoc(db, { name, lang, langName, call: callGemini, glossary, userId });
            if (result === 'translated') job.translated += 1;
            else if (result === 'skipped-human') job.skippedHuman += 1;
          } catch (err) {
            job.failed += 1;
            const code = err.response && err.response.status;
            // Googles Begründung ist hilfreicher als "status code 400".
            const reason = (err.response && err.response.data && err.response.data.error && err.response.data.error.message) || err.message;
            if (job.errors.length < MAX_ERRORS_KEPT) job.errors.push(`${name}: ${reason}`);
            if ([401, 403, 429].includes(code) || (code === 400 && /api key/i.test(reason))) {
              job.error = code === 429 ? 'Das Limit des Google-AI-Schlüssels ist erreicht. Später fortsetzen.' : 'Der Google-AI-Schlüssel wurde abgelehnt.';
              return;
            }
          }
          job.done += 1;
          await sleep(PAUSE_MS);
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
    } catch (err) {
      job.error = err.message;
    } finally {
      job.running = false;
      job.current = null;
      job.finishedAt = new Date().toISOString();
    }
  })();
  return true;
}

module.exports = { languageName, listToTranslate, listToRewrite, estimateRewrite, estimateFor, loadGlossary, geminiCall, start, stop, status };
