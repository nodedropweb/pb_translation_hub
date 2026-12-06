'use strict';

/**
 * Liest, welche Projekte ein Modul benötigt (für pb_store: "Erweiterungen zu diesem Modul").
 *
 * Quelle: die öffentlichen Composer-Metadaten von packages.drupal.org, je Modul eine kleine JSON-Datei. drupal.org füllt
 * "require" auch bei Projekten ohne eigene composer.json aus den Abhängigkeiten der info.yml. Gelesen wird nacheinander mit
 * Pause; jedes Modul wird nach RECHECK_DAYS erneut gelesen. Wird der Hub gebremst (429/403), endet der Lauf.
 * Ein benötigtes Paket, das kein Projekt ist (Untermodul), wird einmal nachgeschlagen und seinem Projekt zugeordnet.
 */

const ORIGIN = 'https://packages.drupal.org/files/packages/8/p2/drupal/';
const NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
/**
 * Dieselbe Regel für SQL (mit utf8mb4_bin, sonst gilt "a" = "A"): Einträge im Index, deren Name kein Composer-Paket sein kann (Sandbox-Projekte
 * heißen nach ihrer Knotennummer, dazu einige mit Leerzeichen, Großbuchstaben oder Unterstrich am Anfang), gibt es bei
 * packages.drupal.org nicht. Sie werden weder gelesen noch gezählt: sonst blieben sie für immer "offen".
 */
const NAME_SQL = `m.machine_name COLLATE utf8mb4_bin REGEXP '${NAME_RE.source}'`;
const RECHECK_DAYS = 14;
/** Pause zwischen zwei Paketdateien; RELEASE_DELAY_MS stellt sie um, nie unter 100. */
const DELAY_MS = Math.max(Number(process.env.RELEASE_DELAY_MS) || 300, 100);
const MAX_FAILURES = 10;
const CHANGES = 'https://packages.drupal.org/8/metadata/changes.json';
const CHANGE_FEED = 'packages_changes';
const CHANGE_MAX = 1000;

/** Composer-Kurzform "composer/2.0" auflösen: jeder Eintrag nennt nur, was sich zum vorigen geändert hat. */
function expandVersions(list) {
  const out = [];
  let current = {};
  for (const entry of Array.isArray(list) ? list : []) {
    current = { ...current, ...entry };
    for (const [key, value] of Object.entries(entry || {})) if (value === '__unset') delete current[key];
    out.push(current);
  }
  return out;
}

const isStable = (version) => !/(?:-|\.)(?:dev|alpha|beta|rc)\d*$/i.test(String(version || ''));

/** "drupal/search_api" → "search_api"; Core und Fremdpakete → null. */
function projectOf(packageName) {
  const m = /^drupal\/([a-z0-9_]+)$/.exec(String(packageName || ''));
  if (!m || m[1] === 'drupal' || m[1] === 'core' || !NAME_RE.test(m[1])) return null;
  return m[1];
}

/**
 * Aus einer Paketdatei: Version des neuesten stabilen Releases (sonst des neuesten) und die benötigten Projekte.
 * null, wenn die Datei das Paket nicht nennt.
 */
function parsePackage(json, name) {
  const versions = expandVersions(json && json.packages && json.packages[`drupal/${name}`]);
  if (!versions.length) return null;
  const chosen = versions.find((v) => isStable(v.version)) || versions[0];
  const requires = Object.keys(chosen.require && typeof chosen.require === 'object' ? chosen.require : {})
    .map(projectOf)
    .filter((p) => p && p !== name);
  // Wann das neueste Release kam, auch eine Vorabversion.
  const stamps = versions.map((v) => Number(v.extra && v.extra.drupal && v.extra.drupal.datestamp) || 0);
  const released = Math.max(0, ...stamps) || null;
  return { version: String(chosen.version || '').slice(0, 40), requires: [...new Set(requires)].sort(), released };
}

/** Was sich bei packages.drupal.org seit `since` geändert hat: { actions, timestamp }. */
async function fetchChanges(since, { fetch: get = fetch, userAgent } = {}) {
  const res = await get(`${CHANGES}?since=${encodeURIComponent(since)}`, { headers: { 'User-Agent': userAgent || 'PBTranslationHub' }, signal: AbortSignal.timeout(40000) });
  if (!res.ok) throw Object.assign(new Error(`packages.drupal.org: ${res.status}`), { status: res.status });
  return res.json();
}

/** Der Zeitpunkt in der Zählweise des Änderungsdienstes (Zehntausendstel Sekunden). */
const feedTime = (ms) => String(Math.floor(ms / 1000) * 10000);

/** Holt eine Paketdatei. 404 → null (keine Releases); alles andere wirft mit `status`. */
async function fetchPackage(name, { fetch: get = fetch, userAgent } = {}) {
  const res = await get(`${ORIGIN}${name}.json`, { headers: { 'User-Agent': userAgent || 'PBTranslationHub' }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404) return null;
  if (!res.ok) throw Object.assign(new Error(`packages.drupal.org: ${res.status}`), { status: res.status });
  return res.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let running = false;
/** Warum der letzte Lauf vorzeitig endete ('blocked' | 'errors'), sonst null. */
let halted = null;

/** Merkt sich, was die Paketdatei eines Moduls sagt; Antwort: 'ok' oder 'none' (keine Releases). */
async function storeModule(db, name, parsed) {
  await db.execute('DELETE FROM store_module_requires WHERE machine_name = ?', [name]);
  for (const target of parsed ? parsed.requires : []) {
    await db.execute('INSERT IGNORE INTO store_module_requires (machine_name, requires_name) VALUES (?, ?)', [name, target]);
  }
  const status = parsed ? 'ok' : 'none';
  await db.execute('INSERT INTO store_dependency_state (machine_name, version, status, released_at, checked_at) VALUES (?, ?, ?, ?, NOW()) '
    + 'ON DUPLICATE KEY UPDATE version = VALUES(version), status = VALUES(status), released_at = VALUES(released_at), checked_at = NOW()',
    [name, parsed ? parsed.version : '', status, (parsed && parsed.released) || null]);
  return status;
}

/**
 * Liest die Module neu, die packages.drupal.org seit dem letzten Mal als geändert meldet (neue Releases).
 * deps: { fetchPackage(name), fetchChanges(since), delayMs, now() }. Antwort: { checked, failed, stopped }.
 * Der gemerkte Stand rückt erst weiter, wenn alles gelesen ist; ein "resync" heißt: zu lange her, der große Lauf holt es nach.
 */
async function runChangeFeed(db, deps) {
  if (running) return { skipped: true };
  running = true;
  const result = { checked: 0, failed: 0, stopped: null };
  const remember = (value) => db.execute('REPLACE INTO store_scan_state (name, value) VALUES (?, ?)', [CHANGE_FEED, String(value)]);
  try {
    const [[cursor]] = await db.execute('SELECT value FROM store_scan_state WHERE name = ?', [CHANGE_FEED]);
    if (!cursor) {
      await remember(feedTime(deps.now ? deps.now() : Date.now()));
      return result;
    }
    const feed = await deps.fetchChanges(cursor.value);
    const actions = Array.isArray(feed && feed.actions) ? feed.actions : [];
    if (!feed || !feed.timestamp) return { ...result, stopped: 'no answer' };
    if (actions.some((a) => a.type === 'resync')) {
      await remember(feed.timestamp);
      return { ...result, stopped: 'resync' };
    }
    const changed = [...new Set(actions.filter((a) => a.type === 'update').map((a) => projectOf(a.package)).filter(Boolean))];
    const known = [];
    for (let i = 0; i < changed.length; i += 500) {
      const part = changed.slice(i, i + 500);
      const [rows] = await db.execute(`SELECT machine_name FROM store_search_meta WHERE machine_name IN (${part.map(() => '?').join(',')})`, part);
      known.push(...rows.map((r) => r.machine_name));
    }
    // Was kein Modul im Index ist, kann ein Theme sein.
    if (deps.otherChanged) {
      const modules = new Set(known);
      await deps.otherChanged(changed.filter((name) => !modules.has(name)).slice(0, CHANGE_MAX));
    }
    for (const name of known.slice(0, CHANGE_MAX)) {
      try {
        await storeModule(db, name, parsePackage(await deps.fetchPackage(name), name));
        result.checked += 1;
      } catch (err) {
        result.failed += 1;
        if (err.status === 429 || err.status === 403) return { ...result, stopped: 'blocked' };
        if (result.failed >= MAX_FAILURES) return { ...result, stopped: 'errors' };
      }
      await sleep(deps.delayMs ?? DELAY_MS);
    }
    await remember(feed.timestamp);
    return result;
  } finally {
    running = false;
  }
}

/**
 * Ein Lauf: zuerst nie gelesene Module (meistgenutzte zuerst), dann die mit dem ältesten Stand.
 * deps: { fetchPackage(name), delayMs }. Antwort: { checked, ok, none, failed, aliases, stopped }.
 */
async function runDependencyScan(db, deps, { limit = 500, maxMs = 60 * 60 * 1000, shouldContinue = null } = {}) {
  if (running) return { skipped: true };
  running = true;
  const started = Date.now();
  const result = { checked: 0, ok: 0, none: 0, failed: 0, aliases: 0, stopped: null };
  const pause = () => sleep(deps.delayMs ?? DELAY_MS);
  let failuresInARow = 0;
  try {
    const count = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 20000);
    const [due] = await db.execute(
      `SELECT m.machine_name FROM store_search_meta m
         LEFT JOIN store_dependency_state s ON s.machine_name = m.machine_name COLLATE utf8mb4_unicode_ci
        WHERE (s.machine_name IS NULL OR s.checked_at < DATE_SUB(NOW(), INTERVAL ${RECHECK_DAYS} DAY)) AND ${NAME_SQL}
        ORDER BY s.checked_at IS NOT NULL, s.checked_at, m.installs DESC LIMIT ${count}`);
    for (const { machine_name: name } of due) {
      if (Date.now() - started > maxMs) { result.stopped = 'time limit'; break; }
      if (!NAME_RE.test(name)) continue;
      const why = shouldContinue ? await shouldContinue() : null;
      if (why) { result.stopped = why; break; }
      let parsed = null;
      try {
        parsed = parsePackage(await deps.fetchPackage(name), name);
        failuresInARow = 0;
      } catch (err) {
        result.failed += 1;
        failuresInARow += 1;
        if (err.status === 429 || err.status === 403) { result.stopped = 'blocked'; break; }
        // Der alte Stand bleibt; nur der Zeitpunkt rückt weiter, damit der Lauf nicht an diesem Modul hängt.
        await db.execute("INSERT INTO store_dependency_state (machine_name, status, checked_at) VALUES (?, 'failed', NOW()) ON DUPLICATE KEY UPDATE status = 'failed', checked_at = NOW()", [name]);
        if (failuresInARow >= MAX_FAILURES) { result.stopped = 'errors'; break; }
        await pause();
        continue;
      }
      const status = await storeModule(db, name, parsed);
      result.checked += 1;
      result[status] += 1;
      await pause();
    }
    if (!result.stopped || result.stopped === 'time limit') result.aliases = await resolveAliases(db, deps, started + maxMs);
    return result;
  } finally {
    halted = result.stopped === 'blocked' || result.stopped === 'errors' ? result.stopped : null;
    running = false;
  }
}

/**
 * Zahlen für die Fortschrittsanzeige. Offen ist, was nie gelesen wurde oder mehr als einen Tag überfällig ist (der Lauf kommt
 * täglich). `recent` Module in `span` Sekunden aus der letzten Viertelstunde ergeben das Tempo.
 */
async function scanNumbers(db) {
  const [[all]] = await db.execute(
    `SELECT COUNT(*) AS total, SUM(s.checked_at >= DATE_SUB(NOW(), INTERVAL ${RECHECK_DAYS + 1} DAY)) AS done
       FROM store_search_meta m
       LEFT JOIN store_dependency_state s ON s.machine_name = m.machine_name COLLATE utf8mb4_unicode_ci
      WHERE ${NAME_SQL}`);
  const [[themes]] = await db.execute(
    `SELECT COUNT(*) AS total, SUM(r.checked_at >= DATE_SUB(NOW(), INTERVAL ${RECHECK_DAYS + 1} DAY)) AS done
       FROM store_themes t LEFT JOIN store_theme_releases r ON r.machine_name = t.machine_name`);
  const [[last]] = await db.execute(
    `SELECT COUNT(*) AS recent, TIMESTAMPDIFF(SECOND, MIN(checked_at), MAX(checked_at)) AS span
       FROM (SELECT checked_at FROM store_dependency_state UNION ALL SELECT checked_at FROM store_theme_releases) c
      WHERE checked_at > DATE_SUB(NOW(), INTERVAL 15 MINUTE)`);
  const total = (Number(all.total) || 0) + (Number(themes.total) || 0);
  const done = (Number(all.done) || 0) + (Number(themes.done) || 0);
  return { total, done, pending: Math.max(total - done, 0), recent: Number(last.recent) || 0, span: Number(last.span) || 0, running, halted };
}

/** Benötigte Pakete, die kein Modul im Index sind: einmal nachschlagen, zu welchem Projekt sie gehören. */
async function resolveAliases(db, deps, deadline) {
  const [unknown] = await db.execute(
    `SELECT DISTINCT r.requires_name AS name FROM store_module_requires r
       LEFT JOIN store_search_meta m ON m.machine_name = r.requires_name COLLATE utf8mb4_unicode_ci
       LEFT JOIN store_package_aliases a ON a.package_name = r.requires_name
      WHERE m.machine_name IS NULL AND a.package_name IS NULL LIMIT 500`);
  let found = 0;
  for (const { name } of unknown) {
    if (Date.now() > deadline) break;
    let project = '';
    try {
      const parsed = parsePackage(await deps.fetchPackage(name), name);
      // Das Paket eines Untermoduls benötigt genau sein Projekt.
      if (parsed && parsed.requires.length) {
        const [rows] = await db.execute(`SELECT machine_name FROM store_search_meta WHERE machine_name IN (${parsed.requires.map(() => '?').join(',')})`, parsed.requires);
        const candidates = rows.map((r) => r.machine_name);
        project = candidates.find((c) => name.startsWith(`${c}_`)) || (parsed.requires.length === 1 ? candidates[0] || '' : '');
      }
    } catch (err) {
      if (err.status === 429 || err.status === 403) break;
      continue;
    }
    await db.execute('REPLACE INTO store_package_aliases (package_name, project_name, checked_at) VALUES (?, ?, NOW())', [name, project]);
    if (project) found += 1;
    await sleep(deps.delayMs ?? DELAY_MS);
  }
  return found;
}

/** Die Knotennummer eines Projekts auf drupal.org, oder 0, wenn der Hub sie nicht kennt. */
async function projectNid(db, module) {
  const [rows] = await db.execute("SELECT JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.drupal_internal__nid')) AS nid FROM projects WHERE machine_name = ? LIMIT 1", [module]);
  const nid = Number(rows[0] && rows[0].nid);
  return Number.isInteger(nid) && nid > 0 ? nid : 0;
}

/** Die Arten von Erweiterungen, auf die sich die Liste beschränken lässt. */
const KINDS = ['requires', 'ecosystem'];

/**
 * Module, die zum Projekt gehören, meistgenutzte zuerst: Sie benötigen es (auch über eines seiner Untermodule), oder ihre
 * Betreuer haben sie ihm zugeordnet (store_project_ecosystem). Je Treffer sagen `requires` und `ecosystem`, was zutrifft;
 * `counts` nennt die Zahl je Art. Mit `kind` nur eine Art, die Antwort nennt sie dann.
 * Gefiltert wie die Liste des Stores: Sicherheitsabdeckung nicht entzogen, optional Core-Version.
 */
async function extensionsOf(db, { module, core = 0, limit = 24, offset = 0, kind = '' } = {}) {
  const none = { total: 0, results: [] };
  if (!NAME_RE.test(String(module || ''))) return none;
  limit = Math.min(Math.max(parseInt(limit, 10) || 24, 1), 50);
  offset = Math.max(parseInt(offset, 10) || 0, 0);
  const only = KINDS.includes(kind) ? kind : '';
  const coreNum = Number(core) || 0;
  const coreFilter = coreNum > 0 ? ' AND m.semver_min <= ? AND m.semver_max >= ?' : '';
  const nid = await projectNid(db, module);
  const needs = `EXISTS (SELECT 1 FROM store_module_requires r
                   WHERE r.machine_name = m.machine_name COLLATE utf8mb4_unicode_ci
                     AND (r.requires_name = ? OR r.requires_name IN (SELECT a.package_name FROM store_package_aliases a WHERE a.project_name = ?)))`;
  const listed = 'EXISTS (SELECT 1 FROM store_project_ecosystem e WHERE e.machine_name = m.machine_name COLLATE utf8mb4_unicode_ci AND e.target_nid = ?)';
  const cores = coreNum > 0 ? [coreNum, coreNum] : [];
  const from = (condition) => `FROM store_search_meta m
    WHERE m.revoked = 0 AND m.machine_name <> ?
      AND ${condition}${coreFilter}`;
  const [[c]] = await db.execute(
    `SELECT COUNT(*) AS n, SUM(${needs}) AS needs, SUM(${listed}) AS listed ${from(`(${needs} OR ${listed})`)}`,
    [module, module, nid, module, module, module, nid, ...cores]);
  const counts = { all: Number(c.n) || 0, requires: Number(c.needs) || 0, ecosystem: Number(c.listed) || 0 };
  const total = only ? counts[only] : counts.all;
  const answer = { total, counts, ...(only ? { kind: only } : {}) };
  if (!total) return { ...answer, results: [] };
  const condition = { requires: needs, ecosystem: listed }[only] || `(${needs} OR ${listed})`;
  const conditionValues = { requires: [module, module], ecosystem: [nid] }[only] || [module, module, nid];
  const [rows] = await db.execute(
    `SELECT m.machine_name, m.installs, ${needs} AS needs, ${listed} AS listed ${from(condition)} ORDER BY m.installs DESC, m.machine_name ASC LIMIT ${limit} OFFSET ${offset}`,
    [module, module, nid, module, ...conditionValues, ...cores]);
  return {
    ...answer,
    results: rows.map((r) => ({ machine_name: r.machine_name, installs: Number(r.installs) || 0, requires: !!Number(r.needs), ecosystem: !!Number(r.listed) })),
  };
}

/** Wartet ein Modul darauf, gelesen zu werden (nie gelesen oder älter als RECHECK_DAYS)? */
async function hasDue(db) {
  const [rows] = await db.execute(
    `SELECT 1 FROM store_search_meta m
       LEFT JOIN store_dependency_state s ON s.machine_name = m.machine_name COLLATE utf8mb4_unicode_ci
      WHERE (s.machine_name IS NULL OR s.checked_at < DATE_SUB(NOW(), INTERVAL ${RECHECK_DAYS} DAY)) AND ${NAME_SQL} LIMIT 1`);
  return rows.length > 0;
}

module.exports = { isStable, expandVersions, parsePackage, projectOf, fetchPackage, fetchChanges, feedTime, runChangeFeed, runDependencyScan, scanNumbers, resolveAliases, extensionsOf, hasDue, RECHECK_DAYS, DELAY_MS };
