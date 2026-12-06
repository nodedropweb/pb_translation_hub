'use strict';

/**
 * Prüfen, Zusammenbauen und Bewerten der Projekt-Metadaten des Stores (siehe STORE_DATA.md).
 * Reine Funktionen ohne Datenbank, damit sie mit `node --test` geprüft werden können.
 *
 * Sprachunabhängig: Personen, Organisationen, Links, Bild-URLs, Lizenz. Je Sprache nur der Kurztext (tagline).
 */

const { isMachineName, isLangcode, safeHttpsUrl } = require('./storeEditorial');

// Benutzernamen auf drupal.org dürfen Buchstaben aller Sprachen enthalten (z. B. "gábor-hojtsy"), nicht nur a bis z.
const USERNAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,98}$/u;
const URL_FIELDS = ['logo_url', 'banner_url', 'homepage_url', 'docs_url', 'issues_url', 'source_url', 'donate_url', 'demo_url'];
const MAX_PEOPLE = 40;
const MAX_ORGS = 20;

/** Die Datenbank liefert JSON-Spalten als Text. Gibt immer ein Objekt zurück. */
function parseSources(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const isUsername = (v) => typeof v === 'string' && USERNAME.test(v);

/** Leere Eingabe bedeutet "kein Wert". Sonst muss es eine https-URL sein. */
function optionalUrl(value, label) {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const url = safeHttpsUrl(value);
  return url ? { ok: true, value: url } : { ok: false, error: `${label} must be an https URL` };
}

/** Eine Person. Der Benutzername ist der drupal.org-Name im URL-Format (dave-reid), der Anzeigename ist frei. */
function normalizePerson(input) {
  const p = input || {};
  const username = typeof p.username === 'string' ? p.username.trim().toLowerCase() : '';
  if (!isUsername(username)) return { ok: false, error: 'invalid username' };
  const display = clean(p.display_name, 190);
  if (!display) return { ok: false, error: 'display_name is required' };
  const profile = optionalUrl(p.profile_url, 'profile_url');
  if (!profile.ok) return profile;
  const picture = optionalUrl(p.picture_url, 'picture_url');
  if (!picture.ok) return picture;
  return { ok: true, person: { username, display_name: display, profile_url: profile.value, picture_url: picture.value, locked: p.locked ? 1 : 0 } };
}

/** Eine Organisation (Unterstützer). */
function normalizeOrg(input) {
  const o = input || {};
  const name = clean(o.name, 190);
  if (!name) return { ok: false, error: 'name is required' };
  const url = optionalUrl(o.url, 'url');
  if (!url.ok) return url;
  const logo = optionalUrl(o.logo_url, 'logo_url');
  if (!logo.ok) return logo;
  return { ok: true, org: { name, url: url.value, logo_url: logo.value, locked: o.locked ? 1 : 0 } };
}

/**
 * Die Eingabe für ein ganzes Projekt:
 * { meta: {logo_url, banner_url, license, ..., hidden}, maintainers: [username], supporters: [orgId], taglines: {lang: text} }
 * Nicht mitgeschickte Teile bleiben unberührt (undefined).
 */
function normalizeProjectEdit(machineName, input) {
  if (!isMachineName(machineName)) return { ok: false, error: 'invalid machine_name' };
  const body = input || {};
  const result = { machine_name: machineName };

  if (body.meta !== undefined) {
    const meta = {};
    for (const field of URL_FIELDS) {
      const r = optionalUrl(body.meta && body.meta[field], field);
      if (!r.ok) return r;
      meta[field] = r.value;
    }
    meta.license = clean(body.meta && body.meta.license, 190) || null;
    meta.hidden = body.meta && body.meta.hidden ? 1 : 0;
    result.meta = meta;
  }
  if (body.maintainers !== undefined) {
    if (!Array.isArray(body.maintainers) || body.maintainers.length > MAX_PEOPLE) return { ok: false, error: `maintainers must be a list of at most ${MAX_PEOPLE}` };
    const names = body.maintainers.map((u) => (typeof u === 'string' ? u.trim().toLowerCase() : ''));
    if (!names.every(isUsername)) return { ok: false, error: 'invalid username in maintainers' };
    if (new Set(names).size !== names.length) return { ok: false, error: 'duplicate maintainer' };
    result.maintainers = names;
  }
  if (body.supporters !== undefined) {
    if (!Array.isArray(body.supporters) || body.supporters.length > MAX_ORGS) return { ok: false, error: `supporters must be a list of at most ${MAX_ORGS}` };
    if (!body.supporters.every((id) => Number.isInteger(id) && id > 0)) return { ok: false, error: 'invalid organization id' };
    if (new Set(body.supporters).size !== body.supporters.length) return { ok: false, error: 'duplicate supporter' };
    result.supporters = body.supporters;
  }
  if (body.taglines !== undefined) {
    if (!body.taglines || typeof body.taglines !== 'object' || Array.isArray(body.taglines)) return { ok: false, error: 'taglines must be an object' };
    const taglines = {};
    for (const [lang, text] of Object.entries(body.taglines)) {
      if (!isLangcode(lang)) return { ok: false, error: `invalid langcode: ${lang}` };
      taglines[lang] = clean(text, 300); // leer = löschen
    }
    result.taglines = taglines;
  }
  return { ok: true, edit: result };
}

/**
 * Setzt das öffentliche Bündel eines Projekts zusammen.
 * @param {object} data { meta, people: [{username, display_name, profile_url, picture_url}], orgs: [...], texts: {lang: tagline} }
 */
function buildBundle(machineName, data, langcode) {
  const meta = data.meta || {};
  const sources = parseSources(meta.field_sources);
  const texts = data.texts || {};
  const out = { machine_name: machineName, hidden: !!meta.hidden };
  for (const field of ['license', ...URL_FIELDS]) out[field] = meta[field] || null;
  out.maintainers = (data.people || []).map((p) => ({
    username: p.username, name: p.display_name, profile_url: p.profile_url || null, picture_url: p.picture_url || null,
  }));
  out.supporters = (data.orgs || []).map((o) => ({
    id: o.id,
    name: o.name,
    url: o.url || null,
    logo_url: o.logo_url || null,
    description: o.description || null,
    headquarters: o.headquarters || null,
    homepage_url: o.homepage_url || null,
  }));
  out.tagline = texts[langcode] || texts.en || '';
  out.tagline_language = texts[langcode] ? langcode : (texts.en ? 'en' : null);
  out.sources = sources;
  // Zahl der Stimmen und, ab genug Stimmen, der Durchschnitt (siehe lib/storeRatings.js)
  out.rating = data.rating || null;
  return out;
}

/**
 * Bewertet die Beliebtesten: Was fehlt noch?
 * @param {{machine_name:string, installs:number, has_summary:boolean, people:number, has_tagline:boolean}[]} rows
 * @returns {{ rows: object[], totals: {projects:number, complete:number, missing: Object<string,number>} }}
 */
function classifyCoverage(rows) {
  const missing = { maintainers: 0, tagline: 0 };
  const bump = (g) => { missing[g] = (missing[g] || 0) + 1; };
  let complete = 0;
  const out = rows.map((r) => {
    const gaps = [];
    if (!r.people) gaps.push('maintainers');
    // Ein Kurztext fehlt nur, wenn drupal.org keinen hat und im Hub auch keiner gepflegt ist.
    if (!r.has_summary && !r.has_tagline) gaps.push('tagline');
    // Übersetzte Zusammenfassung im Hub fehlt (die englische kommt von drupal.org und wird hier nicht geprüft).
    for (const lang of r.summary_langs_missing || []) gaps.push(`summary:${lang}`);
    gaps.forEach(bump);
    if (!gaps.length) complete += 1;
    return { machine_name: r.machine_name, installs: r.installs, gaps };
  });
  return { rows: out, totals: { projects: rows.length, complete, missing } };
}

module.exports = {
  normalizePerson, normalizeOrg, normalizeProjectEdit, buildBundle, classifyCoverage, isUsername, parseSources, URL_FIELDS,
};
