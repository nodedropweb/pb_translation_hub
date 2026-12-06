'use strict';

/**
 * Themes für den Store (pb_store). Drei Quellen, jede in ihrem Takt:
 *
 * 1. Projektliste von drupal.org (/jsonapi/index/project_modules, auf Themes gefiltert): Titel, Beschreibung, Logo, Bilder,
 *    Sicherheitsabdeckung, Pflegestand. Der Abgleich der Module holt Themes nicht mit, deshalb dieser eigene, tägliche Lauf.
 * 2. Zahl der Websites: aus den Projektlisten von api-d7, wöchentlich (orgScraper.js, runThemeUsage).
 * 3. Neuestes Release und passende Drupal-Versionen: packages.drupal.org, im selben Takt wie die Abhängigkeiten der Module
 *    (dependencyScraper.js), damit dort nie zwei Läufe nebeneinander abrufen.
 *
 * Reine Funktionen und Datenbankzugriff getrennt, damit sich die Logik mit `node --test` prüfen lässt.
 */

const storeSearch = require('./storeSearch');
const dependencies = require('./dependencyScraper');
const storeOrgs = require('./storeOrgs');

const TYPE = 'node--project_theme';
const NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
const PAGE_SIZE = 50;
const SYNC_EVERY_HOURS = 24;
const MAX_PAGES = 400;
const SYNCED = 'themes_synced';
/** Keine Obergrenze ("`>=10`"). */
const OPEN = 99999999;
const OLDEST = 8000000;
const RECHECK_DAYS = dependencies.RECHECK_DAYS;
const DELAY_MS = dependencies.DELAY_MS;
const MAX_FAILURES = 10;
const SORTS = ['popular', 'new', 'az', 'updated'];

// --- Projektliste ---------------------------------------------------------------------------------------------------

/** Aus einem Eintrag der Projektliste die Zeile für store_themes. null, wenn es kein Theme mit Releases ist. */
function buildThemeRow(node, sets = null) {
  const a = (node && node.attributes) || {};
  const name = a.field_project_machine_name;
  if (!node || node.type !== TYPE || typeof name !== 'string' || !NAME_RE.test(name)) return null;
  if (a.status === false || a.field_project_has_releases === false) return null;
  const body = a.body || {};
  return {
    machine_name: name,
    title: String(a.title || name).slice(0, 255),
    summary: storeSearch.htmlToText(typeof body.summary === 'string' ? body.summary : '', 1000),
    body_text: storeSearch.htmlToText(body.value || '', 4000),
    covered: a.field_security_advisory_coverage === 'covered' ? 1 : 0,
    revoked: a.field_security_advisory_coverage === 'revoked' ? 1 : 0,
    maintained: sets ? Number(sets.maintained.has(storeSearch.relId(node, 'field_maintenance_status'))) : null,
    active: sets ? Number(sets.active.has(storeSearch.relId(node, 'field_development_status'))) : null,
    created: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(String(a.created || '')) ? String(a.created).slice(0, 19).replace('T', ' ') : null,
  };
}

async function upsertTheme(db, row, seenAt) {
  await db.execute(
    `INSERT INTO store_themes (machine_name, title, summary, body_text, covered, revoked, maintained, active, created, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE title = VALUES(title), summary = VALUES(summary), body_text = VALUES(body_text), covered = VALUES(covered),
       revoked = VALUES(revoked), maintained = COALESCE(VALUES(maintained), maintained), active = COALESCE(VALUES(active), active),
       created = VALUES(created), seen_at = VALUES(seen_at)`,
    [row.machine_name, row.title, row.summary, row.body_text, row.covered, row.revoked, row.maintained, row.active, row.created, seenAt]);
}

let syncing = false;
let lastSync = null;

/**
 * Liest alle Themes der Projektliste, Seite für Seite hinter dem zuletzt gelesenen Kurznamen.
 * deps: { getPage(query) → JSON:API-Antwort, savePage(data, included) (schreibt projects wie der Abgleich),
 *         filterSets(), pause(), busy() }. Antwort: { pages, themes, removed, stopped }.
 * Themes, die ein vollständiger Lauf nicht mehr sieht, verschwinden aus dem Store (nicht aus projects).
 */
async function syncThemes(db, deps) {
  if (syncing) return { skipped: true };
  syncing = true;
  const result = { pages: 0, themes: 0, removed: 0, stopped: null };
  try {
    const [[{ now }]] = await db.execute('SELECT NOW() AS now');
    const sets = deps.filterSets ? await deps.filterSets() : null;
    let cursor = '';
    for (;;) {
      // Nie neben dem Abgleich der Module bei drupal.org abrufen.
      while (deps.busy && deps.busy()) await deps.pause(30000);
      const why = deps.shouldContinue ? await deps.shouldContinue() : null; // z. B. ausgeschaltet oder von Hand gestoppt
      if (why) { result.stopped = why; break; }
      const query = {
        'filter[status]': 1,
        'filter[type]': 'project_theme',
        sort: 'machine_name',
        'page[limit]': PAGE_SIZE,
        include: 'field_maintenance_status,field_development_status,field_project_images',
      };
      if (cursor) {
        query['filter[waterfall][condition][path]'] = 'machine_name';
        query['filter[waterfall][condition][operator]'] = '>';
        query['filter[waterfall][condition][value]'] = cursor;
      }
      const json = await deps.getPage(query);
      if (!json || !Array.isArray(json.data)) throw new Error('drupal.org: unerwartete Antwort');
      // Nur Themes: Ignoriert drupal.org den Filter, wird nichts Fremdes geschrieben.
      const page = json.data.filter((n) => n && n.type === TYPE && n.attributes && typeof n.attributes.field_project_machine_name === 'string');
      if (!json.data.length) break;
      if (!page.length) throw new Error('drupal.org: die Liste enthält keine Themes');
      await deps.savePage(page, json.included || []);
      for (const node of page) {
        const row = buildThemeRow(node, sets);
        if (!row) continue;
        await upsertTheme(db, row, now);
        result.themes += 1;
      }
      result.pages += 1;
      const next = page[page.length - 1].attributes.field_project_machine_name;
      if (next === cursor) throw new Error(`Der Lauf bleibt bei "${cursor}" stehen`);
      cursor = next;
      if (result.pages >= MAX_PAGES) { result.stopped = 'page limit'; break; }
      await deps.pause();
    }
    if (!result.stopped && result.themes) {
      const [[{ gone, total }]] = await db.execute('SELECT SUM(seen_at < ?) AS gone, COUNT(*) AS total FROM store_themes', [now]);
      // Schutz vor einer halben Antwort: Nie mehr als ein Zehntel auf einmal entfernen.
      if (Number(gone) > 0 && Number(gone) <= Number(total) / 10) {
        const [del] = await db.execute('DELETE FROM store_themes WHERE seen_at < ?', [now]);
        result.removed = del.affectedRows || 0;
      } else if (Number(gone) > 0) {
        result.stopped = 'too many gone';
      }
      await db.execute('REPLACE INTO store_scan_state (name, value) VALUES (?, ?)', [SYNCED, String(Date.now())]);
    }
    // Geänderte Themes sind eben neu geschrieben worden, ohne ihre Versionen.
    if (result.themes) await applyCore(db);
    return result;
  } finally {
    lastSync = { at: new Date().toISOString(), ...result };
    syncing = false;
  }
}

// --- Releases -------------------------------------------------------------------------------------------------------

/** "11", "11.1" oder "11.1.2" → Zahl XXYYYZZZ; fehlende Stellen werden mit `fill` aufgefüllt. */
function toNumber(parts, fill) {
  const [major, minor = fill, patch = fill] = parts;
  return major * 1000000 + Math.min(minor, 999) * 1000 + Math.min(patch, 999);
}

/** Grenzen eines Teils ohne "||", z. B. ">=10.3 <12" oder "^11.2". null, wenn er nichts Lesbares enthält. */
function partBounds(part) {
  let min = 0;
  let max = OPEN;
  let seen = false;
  const joined = part.replace(/(>=|<=|!=|[<>=^~])\s+/g, '$1');
  for (const token of joined.split(/[\s,]+/).filter(Boolean)) {
    const m = /^(>=|<=|!=|[<>=^~])?v?(\d{1,2})(?:\.(\d{1,3}|[x*]))?(?:\.(\d{1,3}|[x*]))?(?:[-@][a-z0-9.]+)?$/i.exec(token);
    if (!m) {
      if (token === '*') { seen = true; continue; }
      return null;
    }
    const op = m[1] || '';
    if (op === '!=') continue;
    const nums = [m[2], m[3], m[4]].filter((v) => v !== undefined && !/^[x*]$/i.test(v)).map(Number);
    let lo = 0;
    let hi = OPEN;
    if (op === '^') { lo = toNumber(nums, 0); hi = toNumber([nums[0]], 999); }
    else if (op === '~') { lo = toNumber(nums, 0); hi = toNumber(nums.slice(0, Math.max(nums.length - 1, 1)), 999); }
    else if (op === '>=') lo = toNumber(nums, 0);
    else if (op === '>') lo = toNumber(nums, 999) + 1;
    else if (op === '<=') hi = toNumber(nums, 999);
    else if (op === '<') hi = toNumber(nums, 0) - 1;
    else { lo = toNumber(nums, 0); hi = toNumber(nums, 999); }
    min = Math.max(min, lo);
    max = Math.min(max, hi);
    seen = true;
  }
  return seen && min <= max ? [min, max] : null;
}

/** Eine Composer-Angabe wie "^10.3 || ^11" → [kleinste, größte] Core-Version, sonst null. */
function coreBounds(constraint) {
  if (typeof constraint !== 'string' || !constraint.trim()) return null;
  const parts = constraint.split(/\|\|?/).map((p) => partBounds(p.trim())).filter(Boolean);
  if (!parts.length) return null;
  return [Math.min(...parts.map((p) => p[0])), Math.max(...parts.map((p) => p[1]))];
}

/**
 * Aus einer Paketdatei: Version des neuesten stabilen Releases, Datum des neuesten und die Drupal-Versionen, mit denen
 * mindestens ein stabiles Release läuft (so zählt drupal.org auch bei Modulen). null, wenn die Datei das Paket nicht nennt.
 */
function releaseInfo(json, name) {
  const parsed = dependencies.parsePackage(json, name);
  if (!parsed) return null;
  // Nur stabile Releases zählen (so installiert Composer standardmäßig): Eine Beta, die "^11" nennt, macht ein Theme noch nicht zu
  // einem für Drupal 11 (Beispiel: danland, einzige Version für 10 und 11 ist 1.2.0-beta1).
  const bounds = dependencies.expandVersions(json.packages[`drupal/${name}`])
    .filter((v) => dependencies.isStable(v.version))
    .map((v) => coreBounds(v.require && v.require['drupal/core']))
    .filter(Boolean);
  return {
    version: parsed.version,
    released: parsed.released,
    // packages.drupal.org/8 kennt nur Releases ab Drupal 8: eine offene Untergrenze beginnt dort.
    semver_min: bounds.length ? Math.max(OLDEST, Math.min(...bounds.map((b) => b[0]))) : 0,
    semver_max: bounds.length ? Math.max(...bounds.map((b) => b[1])) : 0,
  };
}

async function storeRelease(db, name, info) {
  await db.execute(
    `INSERT INTO store_theme_releases (machine_name, version, status, semver_min, semver_max, released_at, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE version = VALUES(version), status = VALUES(status), semver_min = VALUES(semver_min),
       semver_max = VALUES(semver_max), released_at = VALUES(released_at), checked_at = NOW()`,
    [name, info ? info.version : '', info ? 'ok' : 'none', info ? info.semver_min : 0, info ? info.semver_max : 0, (info && info.released) || null]);
}

/**
 * Trägt die Drupal-Versionen der Themes in `projects` ein: Die Projektliste nennt sie bei Themes nicht, sie kommen aus den
 * Paketdaten. Damit wirkt der Versionsfilter der Redaktion auch bei Themes. Schreibt nur, wo sich etwas geändert hat (der
 * tägliche Abgleich überschreibt geänderte Einträge, deshalb nach jedem Lauf).
 * @returns {Promise<number>} Zahl der geänderten Projekte
 */
async function applyCore(db) {
  const [r] = await db.execute(
    `UPDATE projects p
       JOIN store_theme_releases r ON r.machine_name = CONVERT(p.machine_name USING utf8mb4) COLLATE utf8mb4_unicode_ci
        SET p.data = JSON_SET(p.data, '$.attributes.field_core_semver_minimum', r.semver_min, '$.attributes.field_core_semver_maximum', r.semver_max)
      WHERE p.project_type = 'node--project_theme' AND r.status = 'ok' AND r.semver_max > 0 AND (p.semver_min <> r.semver_min OR p.semver_max <> r.semver_max)`);
  return r.affectedRows || 0;
}

let reading = false;

/**
 * Liest die Paketdateien: zuerst nie gelesene Themes (meistgenutzte zuerst), dann die mit dem ältesten Stand.
 * `only` beschränkt auf diese Namen (Änderungsdienst) und liest sie unabhängig vom Alter.
 * deps: { fetchPackage(name), delayMs }. Antwort: { checked, failed, more, stopped }.
 */
async function runThemeReleases(db, deps, { limit = 500, only = null, shouldContinue = null } = {}) {
  if (reading) return { skipped: true };
  reading = true;
  const result = { checked: 0, failed: 0, more: false, stopped: null };
  let failuresInARow = 0;
  try {
    const count = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 5000);
    if (only && !only.length) return result;
    const where = only
      ? `t.machine_name IN (${only.map(() => '?').join(',')})`
      : `r.machine_name IS NULL OR r.checked_at < DATE_SUB(NOW(), INTERVAL ${RECHECK_DAYS} DAY)`;
    const [due] = await db.execute(
      `SELECT t.machine_name FROM store_themes t
         LEFT JOIN store_theme_releases r ON r.machine_name = t.machine_name
         LEFT JOIN store_theme_usage u ON u.machine_name = t.machine_name
        WHERE ${where}
        ORDER BY r.checked_at IS NOT NULL, r.checked_at, u.installs DESC, t.machine_name LIMIT ${count}`, only || []);
    for (const { machine_name: name } of due) {
      const why = shouldContinue ? await shouldContinue() : null;
      if (why) { result.stopped = why; break; }
      try {
        await storeRelease(db, name, releaseInfo(await deps.fetchPackage(name), name));
        result.checked += 1;
        failuresInARow = 0;
      } catch (err) {
        result.failed += 1;
        failuresInARow += 1;
        if (err.status === 429 || err.status === 403) { result.stopped = 'blocked'; break; }
        // Der alte Stand bleibt; nur der Zeitpunkt rückt weiter, damit der Lauf nicht an diesem Theme hängt.
        await db.execute("INSERT INTO store_theme_releases (machine_name, status, checked_at) VALUES (?, 'failed', NOW()) ON DUPLICATE KEY UPDATE checked_at = NOW()", [name]);
        if (failuresInARow >= MAX_FAILURES) { result.stopped = 'errors'; break; }
      }
      await new Promise((resolve) => setTimeout(resolve, deps.delayMs ?? DELAY_MS));
    }
    result.more = !only && !result.stopped && due.length === count;
    if (result.checked) await applyCore(db);
    return result;
  } finally {
    reading = false;
  }
}

// --- Suche und Karten -----------------------------------------------------------------------------------------------

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');
/** Regulärer Ausdruck für "Wortanfang"; die Wörter aus parseQuery bestehen nur aus Buchstaben und Ziffern. */
const wordStart = (word) => `\\b${word}`;

/**
 * Themes, deren Übersetzung in `lang` das Wort enthält. Die Übersetzungen haben eine andere Sortierfolge als die Tabellen des
 * Stores: Umgestellt wird ihre Seite, damit der Schlüssel von store_themes nutzbar bleibt.
 */
async function translatedNames(db, lang, like, start) {
  const [rows] = await db.execute(
    `SELECT t.machine_name FROM translations tr
       JOIN store_themes t ON t.machine_name = tr.machine_name COLLATE utf8mb4_unicode_ci
      WHERE tr.langcode = ? AND (tr.title LIKE ? OR tr.summary REGEXP ? OR tr.body REGEXP ?)`, [lang, like, start, start]);
  return rows.map((r) => r.machine_name);
}

const FROM = `FROM store_themes t
  LEFT JOIN store_theme_usage u ON u.machine_name = t.machine_name
  LEFT JOIN store_theme_releases r ON r.machine_name = t.machine_name`;

/**
 * Liste oder Suche, nach `sort` (popular, new, az, updated). Mit Suchwort ist "popular" der Rang: genauer Name,
 * Titelanfang, Titel oder Kurzname, Zusammenfassung, Text; bei gleichem Rang die meistgenutzten zuerst. Alle Wörter
 * müssen vorkommen, auf Englisch oder in der Übersetzung `lang`. Themes ohne bekanntes Release fehlen, sobald `core`
 * gefragt ist.
 * @returns {{total: number, results: {machine_name: string, installs: number, released?: number}[]}}
 */
async function search(db, { q = '', lang = 'en', core = 0, sort = 'popular', limit = 24, offset = 0, flags = {}, org = '' } = {}) {
  limit = Math.min(Math.max(parseInt(limit, 10) || 24, 1), 50);
  offset = Math.max(parseInt(offset, 10) || 0, 0);
  const { words } = storeSearch.parseQuery(q);
  if (String(q).trim() && !words.length) return { total: 0, results: [] };
  const filters = ['t.revoked = 0'];
  const params = [];
  for (const col of storeSearch.FILTER_COLUMNS) if (flags[col]) filters.push(`t.${col} = 1`);
  // Nur die Themes, die eine Unterstützer-Organisation angibt (?org=<Nummer>); ohne Treffer bleibt die Liste leer.
  if (org) {
    const names = await storeOrgs.moduleNames(db, org);
    if (!names.length) return { total: 0, results: [] };
    filters.push(`t.machine_name IN (${names.map(() => '?').join(',')})`);
    params.push(...names);
  }
  const coreNum = Number(core) || 0;
  if (coreNum > 0) { filters.push('r.semver_min <= ? AND r.semver_max >= ?'); params.push(coreNum, coreNum); }
  const translated = words.length && lang !== 'en';
  for (const word of words) {
    // In Titel und Kurzname zählt das Wort überall, in den Texten nur als Wortanfang ("gin" findet nicht "login").
    const like = `%${escapeLike(word)}%`;
    const start = wordStart(word);
    const anywhere = ['t.title LIKE ?', 't.machine_name LIKE ?', 't.summary REGEXP ?', 't.body_text REGEXP ?'];
    params.push(like, like, start, start);
    const names = translated ? await translatedNames(db, lang, like, start) : [];
    if (names.length) {
      anywhere.push(`t.machine_name IN (${names.map(() => '?').join(',')})`);
      params.push(...names);
    }
    filters.push(`(${anywhere.join(' OR ')})`);
  }
  const where = filters.join(' AND ');
  const [[{ n }]] = await db.execute(`SELECT COUNT(*) AS n ${FROM} WHERE ${where}`, params);
  if (!Number(n)) return { total: 0, results: [] };
  const orderParams = [];
  // Solange die Zahl der Websites fehlt, entscheidet das neueste Release (sonst wäre "beliebt" das Alphabet).
  const popular = 'COALESCE(u.installs, 0) DESC, r.released_at DESC, t.machine_name ASC';
  let order = {
    popular,
    new: `t.created IS NULL, t.created DESC, ${popular}`,
    az: 't.title ASC, t.machine_name ASC',
    updated: `r.released_at DESC, ${popular}`,
  }[SORTS.includes(sort) ? sort : 'popular'];
  // Mit Suchwort gilt "beliebt" als Rang; eine ausdrücklich gewählte andere Reihenfolge bleibt.
  if (words.length && (sort === 'popular' || !SORTS.includes(sort))) {
    const phrase = words.join(' ');
    const title = escapeLike(phrase);
    const rank = `CASE
      WHEN t.machine_name = ? OR t.title = ? THEN 0
      WHEN t.title LIKE ? THEN 1
      WHEN ${words.map(() => '(t.title LIKE ? OR t.machine_name LIKE ?)').join(' AND ')} THEN 2
      WHEN ${words.map(() => 't.summary REGEXP ?').join(' AND ')} THEN 3
      ELSE 4 END`;
    orderParams.push(words.join('_'), phrase, `${title}%`);
    for (const word of words) orderParams.push(`%${escapeLike(word)}%`, `%${escapeLike(word)}%`);
    for (const word of words) orderParams.push(wordStart(word));
    order = `${rank}, ${popular}`;
  }
  const [rows] = await db.execute(
    `SELECT t.machine_name, u.installs, r.released_at ${FROM} WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
    [...params, ...orderParams]);
  return {
    total: Number(n),
    results: rows.map((row) => ({
      machine_name: row.machine_name,
      installs: Number(row.installs) || 0,
      ...(row.released_at ? { released: Number(row.released_at) } : {}),
    })),
  };
}

/**
 * Bilder eines Themes: Themes nutzen das Bilderfeld von drupal.org nicht, ihre Ansichten stehen in der Beschreibung.
 * Nur Bilder von drupal.org selbst (wie beim Anzeigen der Beschreibung), höchstens vier, ohne Doppelte.
 */
function picturesOf(node) {
  const listed = (((node && node.meta) || {}).screenshot_urls || []).filter((s) => s && /^https:\/\//.test(String(s.url)));
  const body = String(((((node && node.attributes) || {}).body) || {}).value || '');
  const inText = [...body.matchAll(/<img\b[^>]*>/gi)].map(([tag]) => {
    const src = /\ssrc\s*=\s*"([^"]+)"|\ssrc\s*=\s*'([^']+)'/i.exec(tag);
    const alt = /\salt\s*=\s*"([^"]*)"/i.exec(tag);
    let url = src ? (src[1] || src[2]).replace(/&amp;/g, '&') : '';
    if (/^\/(?!\/)/.test(url)) url = `https://www.drupal.org${url}`;
    return /^https:\/\/(?:www\.)?drupal\.org\/files\//.test(url) ? { url, alt: storeSearch.htmlToText(alt ? alt[1] : '', 200) } : null;
  }).filter(Boolean);
  const seen = new Set();
  return [...listed, ...inText]
    .filter((s) => !seen.has(s.url) && seen.add(s.url))
    .slice(0, 4)
    .map((s) => ({ url: s.url, alt: String(s.alt || '') }));
}

/** Daten für die Karten, in derselben Form wie bei den Modulen, dazu die Bilder unter meta.screenshot_urls (picturesOf). */
async function cardItems(db, names) {
  if (!names.length) return {};
  const marks = names.map(() => '?').join(',');
  const [rows] = await db.execute(
    `SELECT t.machine_name, t.title, t.summary, t.body_text, u.installs, r.semver_min, r.semver_max ${FROM}
      WHERE t.machine_name IN (${marks})`, names);
  // Eigene Abfrage: projects hat eine andere Sortierfolge, ein Verbund könnte dessen Schlüssel nicht nutzen.
  const [raw] = await db.execute(`SELECT machine_name, data FROM projects WHERE machine_name IN (${marks})`, names);
  const dataOf = new Map(raw.map((r) => [r.machine_name, r.data]));
  const out = {};
  for (const row of rows) {
    let node = {};
    try {
      const data = dataOf.get(row.machine_name);
      node = (typeof data === 'string' ? JSON.parse(data) : data) || {};
    } catch (e) { node = {}; }
    const a = node.attributes || {};
    const shots = picturesOf(node);
    out[row.machine_name] = {
      type: TYPE,
      id: node.id,
      attributes: {
        title: row.title,
        field_project_machine_name: row.machine_name,
        changed: a.changed,
        drupal_internal__nid: a.drupal_internal__nid,
        field_active_installs_total: Number(row.installs) || 0,
        field_composer_namespace: `drupal/${row.machine_name}`,
        field_logo_url: a.field_logo_url,
        field_core_semver_minimum: Number(row.semver_min) || null,
        field_core_semver_maximum: Number(row.semver_max) || null,
        field_security_advisory_coverage: a.field_security_advisory_coverage,
        body: { value: '', summary: row.summary || String(row.body_text || '').slice(0, 220).trim() },
      },
      meta: { screenshot_urls: shots },
    };
  }
  return out;
}

/** Ist der tägliche Abgleich fällig? */
async function syncDue(db) {
  const [[state]] = await db.execute('SELECT value FROM store_scan_state WHERE name = ?', [SYNCED]);
  return !state || Date.now() - Number(state.value) >= SYNC_EVERY_HOURS * 60 * 60 * 1000;
}

/** Wartet ein Theme darauf, dass seine Releases gelesen werden? */
async function releasesDue(db) {
  const [rows] = await db.execute(
    `SELECT 1 FROM store_themes t LEFT JOIN store_theme_releases r ON r.machine_name = t.machine_name
      WHERE r.machine_name IS NULL OR r.checked_at < DATE_SUB(NOW(), INTERVAL ${RECHECK_DAYS} DAY) LIMIT 1`);
  return rows.length > 0;
}

/** Zahlen für den Store-Bereich: wie viele Themes, mit Releases, mit Zahl der Websites, und wann zuletzt abgeglichen. */
async function counts(db) {
  const [[row]] = await db.execute(
    `SELECT COUNT(*) AS themes, SUM(r.machine_name IS NOT NULL) AS releases, SUM(u.machine_name IS NOT NULL) AS usages ${FROM}`);
  const [[state]] = await db.execute('SELECT value FROM store_scan_state WHERE name = ?', [SYNCED]);
  return {
    themes: Number(row.themes) || 0, releases_read: Number(row.releases) || 0, with_installs: Number(row.usages) || 0,
    synced_at: state ? new Date(Number(state.value)).toISOString() : null,
  };
}

module.exports = {
  buildThemeRow, picturesOf, coreBounds, releaseInfo, storeRelease, applyCore, syncThemes, runThemeReleases, search, cardItems, syncDue, releasesDue, counts,
  status: () => ({ running: syncing, last: lastSync }), OPEN, SORTS,
};
