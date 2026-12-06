'use strict';

/**
 * Anwendungsfälle und Stichwörter aus Drupal-AI/agent-module-documentation (MIT, Marcus Johansson).
 *
 * Aufbau des Repositories: modules/<zwei Buchstaben>/<kurzname>/<major.minor.x>/{usage.md, data.json}.
 * usage.md hat drei Teile, getrennt durch eine Zeile "---": Kurzfassung, ausführliche Fassung, Anwendungsfälle
 * (eine Zeile je Fall, mit "- "). data.json führt unter anderem "keywords" und "categories".
 * Dieses Modul liest nur und gibt Daten zurück; das Schreiben macht importDir().
 */
const storeTopics = require('./storeTopics');
const path = require('path');

const NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
// Versionslinien heißen "2.2.x", "3.x" oder (alt) "8.x-1.x".
const VERSION_RES = [/^(\d+)\.(\d+)\.x$/, /^(\d+)\.x$/, /^8\.x-(\d+)\.x$/];
const MAX_USE_CASES = 40;
const MAX_KEYWORDS = 30;

/** "2.2.x" → 2002, "3.x" → 3000, "8.x-1.x" → 999 für den Vergleich (die neueste Versionslinie gewinnt); -1 wenn unbekannt. */
function versionRank(dir) {
  let m = VERSION_RES[0].exec(dir);
  if (m) return Number(m[1]) * 1000 + Number(m[2]);
  m = VERSION_RES[1].exec(dir);
  if (m) return Number(m[1]) * 1000;
  m = VERSION_RES[2].exec(dir);
  return m ? Number(m[1]) * 1000 - 1 : -1;
}

/** Die neueste Versionslinie aus einer Liste von Ordnernamen; null, wenn keine passt. */
function pickVersion(dirs) {
  const ok = dirs.filter((d) => versionRank(d) >= 0).sort((a, b) => versionRank(b) - versionRank(a));
  return ok.length ? ok[0] : null;
}

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * usage.md in Kurzfassung, ausführliche Fassung und Anwendungsfälle zerlegen.
 * @returns {{short: string, long: string, useCases: string[]}|null} null, wenn nichts Brauchbares darin steht.
 */
function parseUsage(markdown) {
  const parts = String(markdown ?? '').replace(/\r\n/g, '\n').split(/\n---\n/);
  const short = clean(parts[0], 1000);
  const long = clean(parts[1] ?? '', 6000);
  const useCases = (parts[2] ?? '').split('\n')
    .map((l) => /^\s*[-*]\s+(.*)$/.exec(l))
    .filter(Boolean)
    .map((m) => clean(m[1], 300))
    .filter((s) => s.length >= 8)
    .slice(0, MAX_USE_CASES);
  if (!short && !useCases.length) return null;
  return { short, long, useCases };
}

/** Stichwörter aus data.json: Text, klein geschrieben, ohne Doppelte, höchstens 30. */
function parseKeywords(json) {
  let data;
  try { data = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { return []; }
  const list = Array.isArray(data && data.keywords) ? data.keywords : [];
  const seen = new Set();
  const out = [];
  for (const k of list) {
    const word = clean(typeof k === 'string' ? k : '', 60).toLowerCase();
    if (word.length < 2 || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

/**
 * Alle Module eines ausgecheckten Repositories lesen (nur die obersten Module, keine Unter-Module).
 * @param {string} root Ordner des Repositories (enthält modules/)
 * @returns {Promise<Array<{machine_name, version, short, long, useCases, keywords}>>}
 */
async function readRepo(root) {
  const fs = require('fs').promises;
  const exists = (f) => fs.access(f).then(() => true, () => false);
  const base = path.join(root, 'modules');
  const out = [];
  for (const bucket of await fs.readdir(base)) {
    const bdir = path.join(base, bucket);
    if (!(await fs.stat(bdir)).isDirectory()) continue;
    for (const name of await fs.readdir(bdir)) {
      if (!NAME_RE.test(name)) continue;
      const mdir = path.join(bdir, name);
      const version = pickVersion(await fs.readdir(mdir));
      if (!version) continue;
      const file = path.join(mdir, version, 'usage.md');
      if (!(await exists(file))) continue;
      const usage = parseUsage(await fs.readFile(file, 'utf8'));
      if (!usage) continue;
      const dataFile = path.join(mdir, version, 'data.json');
      const keywords = (await exists(dataFile)) ? parseKeywords(await fs.readFile(dataFile, 'utf8')) : [];
      out.push({ machine_name: name, version, short: usage.short, long: usage.long, useCases: usage.useCases, keywords });
    }
  }
  return out;
}

/** Text für den Suchindex: Stichwörter und Anwendungsfälle (Englisch; übersetzte Stichwörter kommen dazu). */
function searchText(doc, extraKeywords = []) {
  const parts = [...extraKeywords, ...(doc.keywords || []), ...(doc.useCases || [])];
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** Zeilen in store_module_docs schreiben (in Blöcken, je Block eine Transaktion). Gibt die Zahl geschriebener Module zurück. */
async function importDocs(db, docs, { commit = '' } = {}) {
  let n = 0;
  for (let i = 0; i < docs.length; i += 200) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      for (const d of docs.slice(i, i + 200)) {
        await conn.execute(
          `REPLACE INTO store_module_docs (machine_name, version, short_summary, long_summary, use_cases, keywords, source_commit, imported_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
          [d.machine_name, d.version, d.short, d.long, JSON.stringify(d.useCases), JSON.stringify(d.keywords), String(commit).slice(0, 40)]);
        await storeTopics.store(conn, d.machine_name, d.keywords);
        n += 1;
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
  return n;
}

/** Suchtexte der Module mit Anwendungsfällen laden (alle oder nur `names`): Map machine_name → Text (für den Index). */
async function loadSearchTexts(db, lang = null, names = null) {
  if (names && !names.length) return new Map();
  const where = names ? `WHERE machine_name IN (${names.map(() => '?').join(',')})` : '';
  const [rows] = await db.execute(`SELECT machine_name, use_cases, keywords FROM store_module_docs ${where}`, names || []);
  const trans = new Map();
  if (lang && lang !== 'en') {
    const [t] = await db.execute(`SELECT machine_name, keywords FROM store_module_docs_i18n WHERE lang = ? ${names ? `AND machine_name IN (${names.map(() => '?').join(',')})` : ''}`, [lang, ...(names || [])]);
    for (const r of t) { try { trans.set(r.machine_name, JSON.parse(r.keywords || '[]')); } catch (e) { /* ignorieren */ } }
  }
  const map = new Map();
  for (const r of rows) {
    let useCases = []; let keywords = [];
    try { useCases = JSON.parse(r.use_cases || '[]'); keywords = JSON.parse(r.keywords || '[]'); } catch (e) { /* leer */ }
    map.set(r.machine_name, searchText({ useCases, keywords }, trans.get(r.machine_name) || []));
  }
  return map;
}

/**
 * Von Hand übersetzte Texte prüfen: je Liste genauso viele Einträge wie im Original (so bleiben Anwendungsfall und
 * Übersetzung einander zugeordnet), keine leeren, höchstens 300 bzw. 60 Zeichen.
 * @returns {{keywords: string[], useCases: string[]}} die bereinigten Listen; wirft bei Fehlern einen Error mit lesbarer Meldung.
 */
function validateTranslation(body, expectedKeywords, expectedCases) {
  const list = (v, n, max, label) => {
    if (!Array.isArray(v) || v.length !== n) throw new Error(`${label}: ${n} Einträge erwartet`);
    return v.map((x) => {
      const t = clean(typeof x === 'string' ? x : '', max);
      if (!t) throw new Error(`${label}: leerer Eintrag`);
      return t;
    });
  };
  return { keywords: list(body && body.keywords, expectedKeywords, 60, 'keywords'), useCases: list(body && body.use_cases, expectedCases, 300, 'use_cases') };
}

module.exports = { versionRank, pickVersion, parseUsage, parseKeywords, readRepo, searchText, importDocs, loadSearchTexts, validateTranslation, NAME_RE };
