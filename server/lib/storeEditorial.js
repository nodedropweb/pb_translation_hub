'use strict';

/**
 * Prüft und bereinigt die redaktionellen Daten des Stores (Empfehlungen, Kategorietexte).
 * Reine Funktionen ohne Datenbank, damit sie mit `node --test` geprüft werden können.
 */

const MACHINE_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const LANGCODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_PICKS = 12;

const isMachineName = (v) => typeof v === 'string' && MACHINE_NAME.test(v);
const isLangcode = (v) => typeof v === 'string' && LANGCODE.test(v);
const isUuid = (v) => typeof v === 'string' && UUID.test(v);

/** Gibt die URL zurück, wenn sie https ist und höchstens 500 Zeichen hat, sonst null. */
function safeHttpsUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch (e) {
    return null;
  }
}

const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * Bereinigt die Liste der Empfehlungen.
 * Eingabe: [{ machine_name, banner_url?, active?, texts: { en: {headline, text}, de: {...} } }]
 * @returns {{ ok: true, picks: object[] } | { ok: false, error: string }}
 */
function normalizePicks(input) {
  if (!Array.isArray(input)) return { ok: false, error: 'picks must be a list' };
  if (input.length > MAX_PICKS) return { ok: false, error: `at most ${MAX_PICKS} picks` };
  const seen = new Set();
  const picks = [];
  for (const [index, raw] of input.entries()) {
    const name = raw && raw.machine_name;
    if (!isMachineName(name)) return { ok: false, error: `invalid machine_name at position ${index + 1}` };
    if (seen.has(name)) return { ok: false, error: `duplicate machine_name: ${name}` };
    seen.add(name);
    let banner = null;
    if (raw.banner_url !== undefined && raw.banner_url !== null && raw.banner_url !== '') {
      banner = safeHttpsUrl(raw.banner_url);
      if (banner === null) return { ok: false, error: `banner_url of ${name} must be an https URL` };
    }
    const texts = {};
    for (const [lang, t] of Object.entries(raw.texts || {})) {
      if (!isLangcode(lang)) return { ok: false, error: `invalid langcode for ${name}: ${lang}` };
      const headline = clean(t && t.headline, 190);
      const text = clean(t && t.text, 500);
      if (headline || text) texts[lang] = { headline, text };
    }
    picks.push({ machine_name: name, position: index, banner_url: banner, active: raw.active === false ? 0 : 1, texts });
  }
  return { ok: true, picks };
}

/**
 * Bereinigt Kategorietexte einer Sprache: { uuid: "Beschreibung" }. Leere Texte bedeuten "löschen".
 * @returns {{ ok: true, langcode: string, texts: Object<string,string> } | { ok: false, error: string }}
 */
function normalizeCategoryTexts(langcode, input) {
  if (!isLangcode(langcode)) return { ok: false, error: 'invalid langcode' };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'texts must be an object' };
  const texts = {};
  for (const [uuid, value] of Object.entries(input)) {
    if (!isUuid(uuid)) return { ok: false, error: `invalid category uuid: ${uuid}` };
    texts[uuid] = clean(value, 500);
  }
  return { ok: true, langcode, texts };
}

/**
 * Wählt je Empfehlung die Texte der Sprache, sonst den englischen Ausgangstext.
 * @param {object[]} rows  Zeilen: { machine_name, banner_url, langcode, headline, text }
 */
function pickTextsFor(rows, langcode) {
  const byName = new Map();
  for (const row of rows) {
    const entry = byName.get(row.machine_name) || { machine_name: row.machine_name, banner: row.banner_url || null, texts: {} };
    if (row.langcode) entry.texts[row.langcode] = { headline: row.headline || '', text: row.text || '' };
    byName.set(row.machine_name, entry);
  }
  return [...byName.values()].map((entry) => {
    const chosen = entry.texts[langcode] || {};
    const base = entry.texts.en || {};
    return {
      machine_name: entry.machine_name,
      headline: chosen.headline || base.headline || '',
      text: chosen.text || base.text || '',
      banner: entry.banner,
    };
  });
}

module.exports = { normalizePicks, normalizeCategoryTexts, pickTextsFor, isMachineName, isLangcode, isUuid, safeHttpsUrl, MAX_PICKS };
