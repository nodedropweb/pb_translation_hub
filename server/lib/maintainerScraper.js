'use strict';

/**
 * Holt die Maintainer aller Projekte über die Schnittstelle von drupal.org (/drupalorg-api/project-maintainers) (für pb_store, siehe STORE_DATA.md).
 *
 * Regeln:
 *  - Höflich: strikt nacheinander, mindestens 10 Sekunden zwischen zwei Abrufen (Crawl-delay der robots.txt),
 *    ehrlicher User-Agent, Wiederholung mit Wartezeit bei 5xx und Zeitüberschreitung.
 *  - Nur bei Bedarf: Eine Seite wird nur gelesen, wenn es noch keinen Eintrag gibt, sich das Projekt geändert hat
 *    (`changed` von drupal.org) oder der Eintrag älter als MAX_AGE_DAYS ist. Alle Projekte sind gleich wichtig, egal
 *    wie viele Installs sie haben: Noch nie gelesene zuerst; unter ihnen Projekte der letzten 30 Tage (damit ein neues Projekt nicht hinter dem Rückstau wartet),
 *    danach die mit den meisten Installs.
 *  - Wird der Hub gebremst oder gesperrt (HTTP 429/403), hört er sofort auf zu fragen und wartet mit wachsender Pause
 *    (15 Minuten, dann doppelt so lang, höchstens 6 Stunden). Ein Erfolg setzt die Pause zurück.
 *  - Von Hand gepflegte Maintainer eines Projekts werden nie angefasst: Solche Projekte werden übersprungen.
 *    Personen, die von Hand angelegt oder geschützt sind, werden nicht überschrieben.
 *  - Nur Verweise: Name, Profil-Adresse, Bild-Adresse. Keine Bild-Kopien. Die Schnittstelle liefert alle Maintainer samt Benutzernummer
 *    (uid, in store_people.uid); den echten Namen und das Bild gibt es nur im Profil, das nur für neue Personen gelesen wird.
 *  - Läuft von selbst nach den Einstellungen im Store-Bereich (Läufe, lib/scrapeSettings.js, lib/scrapeScheduler.js); ein Admin kann zusätzlich von Hand starten.
 */

const { parseMaintainersJson, parseProfilePage, displayNameFrom, slugFromUser, pictureFromUser } = require('./maintainerParser');

/** Schnittstelle von drupal.org (Projekt drupalorg, DrupalOrgController::projectMaintainers): Maintainer eines Projekts als JSON. */
const API_URL = 'https://www.drupal.org/drupalorg-api/project-maintainers';
const USER_URL = 'https://www.drupal.org/api-d7/user.json';
const { refreshPerson, PROFILE_URL, STALE_DAYS } = require('./profileRefresh');
const MIN_DELAY_MS = 10000;
const MAX_AGE_DAYS = 90;
/** Die Frist wird je Projekt um 0 bis 20 Tage verlängert (aus dem Namen, ohne Zufall), damit nicht alle am selben Tag wieder fällig werden. */
const AGE_SPREAD_DAYS = 21;
/**
 * Höchstens so viele Projekte pro 24 Stunden erneut lesen (Änderung, Alter, Wiederholung). Noch nie gelesene Projekte zählen nicht
 * zur Grenze, kosten aber Platz in ihr. Ein Ausschlag (z. B. viele geänderte Projekte an einem Tag) wird so über Tage abgearbeitet.
 * 0 oder weniger: keine Grenze. Einstellbar mit MAINTAINER_DAILY_CAP.
 */
const DAILY_CAP = process.env.MAINTAINER_DAILY_CAP === undefined ? 1500 : Number(process.env.MAINTAINER_DAILY_CAP) || 0;
const DEFAULT_BATCH = 200;
const BLOCK_PAUSE_MIN_MS = 15 * 60 * 1000;
const BLOCK_PAUSE_MAX_MS = 6 * 60 * 60 * 1000;

/** Abbruch (AbortSignal oder axios-Cancel). Ohne axios zu laden, damit die Tests ohne Abhängigkeiten laufen. */
const isCancel = (err) => !!err && (err.code === 'ERR_CANCELED' || err.name === 'CanceledError' || err.name === 'AbortError');

let running = false;
let lastRun = null;
/** Fortschritt des laufenden Laufs (null, wenn keiner läuft). */
let progress = null;
let stopController = null;
/** Pause nach einer Sperre (null, wenn keine): { until: ISO, reason, count }. */
let pause = null;

const delayFrom = (ms) => Math.max(Number(ms) || MIN_DELAY_MS, MIN_DELAY_MS);

/** Echte Abrufe: JSON der Maintainer-Schnittstelle und des Profils (getHtml bleibt für Seitenabrufe). 404 gibt null zurück. */
function createHttpDeps() {
  const axios = require('axios');
  const { USER_AGENT, sleep } = require('./drupalApi');
  const get = async (url, params, accept, signal) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const res = await axios.get(url, {
          params, signal, timeout: 20000, maxRedirects: 3,
          headers: { 'User-Agent': USER_AGENT, Accept: accept },
          responseType: 'text', transformResponse: (d) => d,
        });
        return res.data;
      } catch (err) {
        if (isCancel(err)) throw err;
        const status = err.response && err.response.status;
        if (status === 404) return null;
        if (status === 429 || status === 403) {
          const wait = Number(err.response && err.response.headers && err.response.headers['retry-after']);
          const blocked = new Error(`drupal.org answered ${status}`);
          blocked.blocked = true;
          blocked.retryAfterMs = Number.isFinite(wait) && wait > 0 ? wait * 1000 : 0;
          throw blocked;
        }
        const retry = (status >= 500 && status < 600) || ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET'].includes(err.code);
        if (!retry || attempt >= 3) throw err;
        const header = Number(err.response && err.response.headers && err.response.headers['retry-after']);
        await sleep(Number.isFinite(header) && header > 0 ? Math.min(header * 1000, 120000) : 15000 * 2 ** attempt, signal);
      }
    }
  };
  return {
    getHtml: (url, signal) => get(url, undefined, 'text/html', signal),
    getJson: async (url, params, signal) => {
      const body = await get(url, params, 'application/json', signal);
      try { return body ? JSON.parse(body) : null; } catch (e) { return null; }
    },
    sleep,
    delayMs: delayFrom(process.env.STORE_SCRAPE_DELAY_MS),
  };
}

/**
 * Alle Projekte des Hubs, nicht nur die mit Install-Messung: Ein neues Projekt ist genauso wichtig wie ein beliebtes.
 * Die Messung dient nur zur Reihenfolge. Parameter: minInstalls (zweimal), maxAgeDays.
 */
// Beliebte Projekte ohne Vermerk kommen vor den neuen der letzten 30 Tage: sonst wartet ein beliebtes Projekt, solange ständig neue nachkommen.
const POPULAR_INSTALLS = 1000;

const CANDIDATE_SELECT = `SELECT p.machine_name, COALESCE(s.installs, 0) AS installs, (l.machine_name IS NULL) AS is_new,
            JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.changed')) AS node_changed,
            JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.drupal_internal__nid')) AS nid
     FROM projects p
     LEFT JOIN project_install_snapshots s ON s.machine_name = p.machine_name
       AND s.day = (SELECT MAX(day) FROM project_install_snapshots)
     LEFT JOIN store_scrape_log l ON l.machine_name = p.machine_name AND l.kind = 'maintainers'
     WHERE (? = 0 OR COALESCE(s.installs, 0) >= ?)
       AND NOT EXISTS (SELECT 1 FROM store_project_people pp WHERE pp.machine_name = p.machine_name AND pp.source = 'manual')
       AND (
         l.machine_name IS NULL
         OR (l.status = 'failed' AND l.scraped_at < DATE_SUB(NOW(), INTERVAL 1 DAY))
         OR (l.status = 'empty' AND l.scraped_at < DATE_SUB(NOW(), INTERVAL 7 DAY))
         OR (l.status <> 'failed' AND (NOT (l.node_changed <=> JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.changed')))
                                       OR l.scraped_at < DATE_SUB(NOW(), INTERVAL (? + CRC32(p.machine_name) % ${AGE_SPREAD_DAYS}) DAY)))
       )`;

/**
 * Welche Projekte sind dran? Beliebteste zuerst. Siehe Kopfkommentar für die Regeln.
 * @returns {Promise<{machine_name: string, installs: number, node_changed: string|null}[]>}
 */
async function selectCandidates(db, options = {}) {
  const { limit = DEFAULT_BATCH, minInstalls = 0, maxAgeDays = MAX_AGE_DAYS, names = [] } = options;
  const n = Math.min(Math.max(parseInt(limit, 10) || DEFAULT_BATCH, 1), 1000);
  if (names.length) {
    // Gezielt diese Projekte lesen, auch wenn sie schon vermerkt sind (z. B. nach einer Korrektur im Scanner).
    // Von Hand gepflegte Maintainer bleiben auch hier unberührt.
    const wanted = [...new Set(names.filter((x) => /^[a-z][a-z0-9_]{0,63}$/.test(x)))].slice(0, 50);
    if (!wanted.length) return [];
    const [picked] = await db.execute(
      `SELECT p.machine_name, COALESCE(s.installs, 0) AS installs,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.changed')) AS node_changed,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.drupal_internal__nid')) AS nid
         FROM projects p
         LEFT JOIN project_install_snapshots s ON s.machine_name = p.machine_name AND s.day = (SELECT MAX(day) FROM project_install_snapshots)
        WHERE p.machine_name IN (${wanted.map(() => '?').join(',')})
          AND NOT EXISTS (SELECT 1 FROM store_project_people pp WHERE pp.machine_name = p.machine_name AND pp.source = 'manual')
        ORDER BY COALESCE(s.installs, 0) DESC`, wanted);
    return picked.map((r) => ({ machine_name: r.machine_name, installs: Number(r.installs) || 0, node_changed: r.node_changed || null, nid: Number(r.nid) || null }));
  }
  const [rows] = await db.execute(
    `${CANDIDATE_SELECT}
     ORDER BY (l.machine_name IS NULL AND COALESCE(s.installs, 0) >= ${POPULAR_INSTALLS}) DESC, (l.machine_name IS NULL) DESC, COALESCE(STR_TO_DATE(LEFT(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.created')), 10), '%Y-%m-%d') >= DATE_SUB(CURDATE(), INTERVAL 30 DAY), 0) DESC, COALESCE(s.installs, 0) DESC, p.machine_name ASC LIMIT ${n}`,
    [Number(minInstalls) || 0, Number(minInstalls) || 0, Number(maxAgeDays) || MAX_AGE_DAYS],
  );
  // Tagesgrenze: nie gelesene Projekte stehen vorn und bleiben alle drin, von den übrigen nur so viele, wie die Grenze noch zulässt.
  let renewals = Number.isFinite(options.renewLimit) ? Math.max(options.renewLimit, 0) : Infinity;
  const kept = rows.filter((r) => Number(r.is_new) === 1 || r.is_new === true || renewals-- > 0);
  return kept.map((r) => ({ machine_name: r.machine_name, installs: Number(r.installs) || 0, node_changed: r.node_changed || null, nid: Number(r.nid) || null }));
}

/**
 * Wie viele Projekte dürfen heute noch erneut gelesen werden? Gezählt wird jede Lesung der letzten 24 Stunden.
 * @returns {Promise<number>} Infinity ohne Grenze
 */
async function renewBudget(db, cap = DAILY_CAP) {
  if (!(cap > 0)) return Infinity;
  const [[row]] = await db.execute("SELECT COUNT(*) AS n FROM store_scrape_log WHERE kind = 'maintainers' AND scraped_at > DATE_SUB(NOW(), INTERVAL 1 DAY)");
  return Math.max(cap - (Number(row.n) || 0), 0);
}

/**
 * Wie viele Projekte sind insgesamt dran (für die Anzeige)? Mit `renewLimit` nur so viele erneute Lesungen, wie die Tagesgrenze
 * zulässt (für die Frage "gibt es jetzt Arbeit?"); nie gelesene zählen immer.
 */
async function countCandidates(db, { minInstalls = 0, maxAgeDays = MAX_AGE_DAYS, renewLimit = Infinity } = {}) {
  const params = [Number(minInstalls) || 0, Number(minInstalls) || 0, Number(maxAgeDays) || MAX_AGE_DAYS];
  if (!Number.isFinite(renewLimit)) {
    const [[row]] = await db.execute(`SELECT COUNT(*) AS n FROM (${CANDIDATE_SELECT}) c`, params);
    return Number(row.n) || 0;
  }
  const [[row]] = await db.execute(`SELECT COUNT(*) AS n, COALESCE(SUM(c.is_new), 0) AS fresh FROM (${CANDIDATE_SELECT}) c`, params);
  const total = Number(row.n) || 0;
  const fresh = Math.min(Number(row.fresh) || 0, total);
  return fresh + Math.min(total - fresh, Math.max(renewLimit, 0));
}

async function writeLog(db, candidate, status, count) {
  await db.execute(
    `INSERT INTO store_scrape_log (machine_name, kind, scraped_at, node_changed, status, people_count)
     VALUES (?, 'maintainers', NOW(), ?, ?, ?)
     ON DUPLICATE KEY UPDATE scraped_at = NOW(), node_changed = VALUES(node_changed), status = VALUES(status), people_count = VALUES(people_count)`,
    [candidate.machine_name, candidate.node_changed, status, count],
  );
}

/**
 * Liest ein Projekt und schreibt die Verweise. Wirft nicht bei Netzfehlern, sondern protokolliert "failed".
 * @returns {Promise<{status: 'ok'|'empty'|'failed', people: number, requests: number}>}
 */
async function processProject(db, deps, candidate, signal) {
  const { getJson, getHtml, sleep, delayMs } = deps;
  let requests = 1;
  let sawBlock = 0;
  let json;
  try {
    json = candidate.nid ? await getJson(API_URL, { nid: candidate.nid }, signal) : null;
  } catch (err) {
    if (isCancel(err)) throw err;
    // Gebremst oder gesperrt: nichts vermerken, das Projekt bleibt dran, der Lauf pausiert.
    if (err.blocked) return { status: 'blocked', people: 0, requests, retryAfterMs: err.retryAfterMs || 0 };
    await writeLog(db, candidate, 'failed', 0);
    return { status: 'failed', people: 0, requests };
  }
  const people = parseMaintainersJson(json);
  if (!people.length) {
    // Kein Projekt, nicht erreichbar oder die Antwort sieht anders aus: vorhandene Verweise bleiben, der Lauf wird vermerkt.
    await writeLog(db, candidate, 'empty', 0);
    return { status: 'empty', people: 0, requests };
  }

  const marks = people.map(() => '?').join(', ');
  const [existing] = await db.execute(
    `SELECT username, source, locked, (profile_checked_at IS NULL OR profile_checked_at < DATE_SUB(NOW(), INTERVAL ${STALE_DAYS} DAY)) AS stale
     FROM store_people WHERE username IN (${marks})`, people.map((p) => p.username));
  const known = new Map(existing.map((r) => [r.username, r]));

  for (const person of people) {
    if (known.has(person.username)) {
      // Schon bekannt: die Benutzernummer vermerken. Ein lange nicht gelesenes, automatisch angelegtes Profil wird
      // mitgelesen (neues Bild); von Hand gepflegte und geschützte Personen bleiben unberührt.
      await db.execute('UPDATE store_people SET uid = ? WHERE username = ? AND (uid IS NULL OR uid <> ?)', [person.uid, person.username, person.uid]);
      const row = known.get(person.username);
      if (Number(row.stale) === 1 && row.source === 'scraped' && !Number(row.locked) && !sawBlock) {
        try {
          await sleep(delayMs, signal);
          requests += 1;
          await refreshPerson(db, deps, person, signal);
        } catch (err) {
          if (isCancel(err)) throw err;
          if (err.blocked) sawBlock = Math.max(sawBlock, err.retryAfterMs || 1);
        }
      }
      continue;
    }
    // Neue Person: die öffentliche Profilseite einmal lesen (Name und Bild; die Maintainer-Schnittstelle liefert kein Bild).
    // Gibt es die Seite unter der erwarteten Kennung nicht, hilft api-d7/user.json (Name, genaue Kennung).
    let name = person.account_name;
    let picture = null;
    let profile = null;
    try {
      await sleep(delayMs, signal);
      requests += 1;
      const page = await getHtml(PROFILE_URL(person.username), signal);
      const parsed = parseProfilePage(page, person);
      if (page && (parsed.name || parsed.picture_url || /id="page-title"/.test(page))) {
        name = parsed.name || person.account_name;
        picture = parsed.picture_url;
      } else {
        await sleep(delayMs, signal);
        requests += 1;
        profile = await getJson(USER_URL, { name: person.account_name }, signal);
        name = displayNameFrom(profile, person.account_name);
        picture = pictureFromUser(profile);
      }
    } catch (err) {
      if (isCancel(err)) throw err;
      if (err.blocked) sawBlock = Math.max(sawBlock, err.retryAfterMs || 1);
    }
    const exact = slugFromUser(profile);
    if (exact && exact !== person.username) {
      // Die Kennung weicht von der erwarteten ab (Sonderzeichen): die von drupal.org gilt.
      person.username = exact;
      person.profile_url = `https://www.drupal.org/u/${encodeURIComponent(exact)}`;
      const [again] = await db.execute('SELECT username FROM store_people WHERE username = ?', [exact]);
      if (again.length) {
        await db.execute('UPDATE store_people SET uid = ? WHERE username = ? AND (uid IS NULL OR uid <> ?)', [person.uid, exact, person.uid]);
        continue;
      }
    }
    await db.execute(
      "INSERT IGNORE INTO store_people (username, uid, display_name, profile_url, picture_url, source, locked, profile_checked_at) VALUES (?, ?, ?, ?, ?, 'scraped', 0, NOW())",
      [person.username, person.uid, name, person.profile_url, picture],
    );
  }

  await db.execute("DELETE FROM store_project_people WHERE machine_name = ? AND source = 'scraped'", [candidate.machine_name]);
  for (const [i, person] of [...new Map(people.map((p) => [p.username, p])).values()].entries()) {
    await db.execute(
      "INSERT IGNORE INTO store_project_people (machine_name, username, position, source) VALUES (?, ?, ?, 'scraped')",
      [candidate.machine_name, person.username, i],
    );
  }
  await writeLog(db, candidate, 'ok', people.length);
  return { status: 'ok', people: people.length, requests, ...(sawBlock ? { blockedAfter: true, retryAfterMs: sawBlock > 1 ? sawBlock : 0 } : {}) };
}

/**
 * Ein Lauf. Läuft höchstens einmal gleichzeitig.
 * @param {object} options  { limit, minInstalls, maxAgeDays, maxMs, signal, shouldContinue: async () => null | Grund zum Aufhören }
 */
async function runMaintainerScrape(db, deps, options = {}) {
  if (running) return { skipped: true };
  running = true;
  const started = Date.now();
  const { sleep } = deps;
  const delayMs = delayFrom(deps.delayMs);
  const maxMs = options.maxMs || 4 * 60 * 60 * 1000;
  const result = { projects: 0, ok: 0, empty: 0, failed: 0, blocked: 0, requests: 0, stopped: null };
  stopController = new AbortController();
  const signal = options.signal || stopController.signal;
  let blocks = 0;
  /** Pause nach einer Sperre, wächst mit jeder weiteren in Folge; Retry-After von drupal.org gilt als Untergrenze. */
  const pauseAfterBlock = async (retryAfterMs) => {
    blocks += 1;
    result.blocked += 1;
    const wait = Math.min(Math.max(BLOCK_PAUSE_MIN_MS * 2 ** (blocks - 1), retryAfterMs || 0), BLOCK_PAUSE_MAX_MS);
    pause = { until: new Date(Date.now() + wait).toISOString(), reason: 'drupal.org hat den Hub gebremst (429/403)', count: blocks };
    try { await sleep(wait, signal); } finally { pause = null; }
  };
  try {
    const candidates = await selectCandidates(db, options);
    progress = { total: candidates.length, done: 0, current: null, started_at: new Date(started).toISOString(), stopping: false };
    let i = 0;
    let first = true;
    while (i < candidates.length) {
      const candidate = candidates[i];
      if (signal.aborted) { result.stopped = 'stopped'; break; }
      if (Date.now() - started > maxMs) { result.stopped = 'time limit'; break; }
      const why = options.shouldContinue ? await options.shouldContinue() : null; // z. B. ausgeschaltet oder außerhalb des Zeitfensters
      if (why) { result.stopped = why; break; }
      try {
        if (!first) await sleep(delayMs, signal);
        first = false;
        progress.current = candidate.machine_name;
        const r = await processProject(db, { ...deps, delayMs }, candidate, signal);
        result.requests += r.requests;
        if (r.status === 'blocked') {
          await pauseAfterBlock(r.retryAfterMs);
          continue; // dasselbe Projekt noch einmal
        }
        result.projects += 1;
        result[r.status] += 1;
        progress.done += 1;
        i += 1;
        if (r.blockedAfter) await pauseAfterBlock(r.retryAfterMs); else blocks = 0;
      } catch (err) {
        if (isCancel(err)) { result.stopped = 'stopped'; break; }
        throw err;
      }
    }
    return result;
  } finally {
    running = false;
    progress = null;
    pause = null;
    stopController = null;
    lastRun = { at: new Date().toISOString(), ...result };
  }
}

/** Bricht den laufenden Lauf nach dem aktuellen Abruf ab. */
function requestStop() {
  if (!running || !stopController) return false;
  if (progress) progress.stopping = true;
  stopController.abort();
  return true;
}

module.exports = {
  createHttpDeps, selectCandidates, countCandidates, renewBudget, DAILY_CAP, AGE_SPREAD_DAYS, processProject, runMaintainerScrape,
  isRunning: () => running, pause: () => pause, lastRun: () => lastRun, progress: () => progress, requestStop, MIN_DELAY_MS,
};
