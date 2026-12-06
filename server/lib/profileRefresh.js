'use strict';

/**
 * Hält Name und Profilbild der Personen aktuell. drupal.org vergibt für ein neues Bild einen neuen Dateinamen, die
 * alte Adresse läuft dann ins Leere; die Maintainer-Schnittstelle liefert kein Bild. Deshalb wird die öffentliche
 * Profilseite gezielt je Person neu gelesen (ein Abruf), nie ganz drupal.org:
 *   1. gemeldete Personen zuerst (ein Modul meldet ein Bild, das nicht lädt),
 *   2. dann reihum die, deren Profil am längsten nicht gelesen wurde (höchstens DAILY_LIMIT je 24 Stunden).
 * Außerdem liest der Maintainer-Lauf Profile mit, die älter als STALE_DAYS sind, und Reviewer können eine Person von
 * Hand auffrischen. Von Hand gepflegte oder geschützte Personen werden nie angefasst. Liefert drupal.org keine
 * erkennbare Profilseite (Sperre, Fehlerseite), bleiben die gespeicherten Werte.
 */

const { parseProfilePage } = require('./maintainerParser');

const MIN_DELAY_MS = 10000;
const STALE_DAYS = 30;
const DAILY_LIMIT = 200;
/** So viele unlesbare Seiten in Folge beenden den Lauf (z. B. eine Prüfseite gegen Bots). */
const MAX_UNREADABLE = 3;

const PROFILE_URL = (slug) => `https://www.drupal.org/u/${encodeURIComponent(slug)}`;
const delayFrom = (ms) => Math.max(Number(ms) || MIN_DELAY_MS, MIN_DELAY_MS);

let running = false;

const markChecked = (db, username) => db.execute(
  'UPDATE store_people SET profile_checked_at = NOW(), refresh_requested_at = NULL, updated_at = updated_at WHERE username = ?', [username]);

/**
 * Liest das Profil einer Person und übernimmt Name und Bild.
 * @param {{username: string, uid?: number|null, display_name?: string}} person
 * @returns {Promise<'updated'|'unchanged'|'unreadable'|'gone'>} wirft bei Netzfehlern und Sperren (err.blocked)
 */
async function refreshPerson(db, deps, person, signal) {
  const page = await deps.getHtml(PROFILE_URL(person.username), signal);
  if (page === null) {
    await markChecked(db, person.username);
    return 'gone';
  }
  const parsed = parseProfilePage(page, person);
  if (!(parsed.name || parsed.picture_url || /id="page-title"/.test(page))) {
    // Nichts überschreiben; als geprüft vermerken, damit die Reihe weiterläuft.
    await markChecked(db, person.username);
    return 'unreadable';
  }
  const [res] = await db.execute(
    `UPDATE store_people SET picture_url = ?, display_name = COALESCE(?, display_name)
     WHERE username = ? AND source = 'scraped' AND locked = 0
       AND (NOT (picture_url <=> ?) OR (? IS NOT NULL AND BINARY display_name <> BINARY ?))`,
    [parsed.picture_url, parsed.name, person.username, parsed.picture_url, parsed.name, parsed.name]);
  await markChecked(db, person.username);
  return res && res.affectedRows ? 'updated' : 'unchanged';
}

/** Wer ist dran? Gemeldete zuerst, dann die ältesten, soweit das Tagesmaß reicht. */
async function selectDue(db, limit) {
  const n = Math.min(Math.max(parseInt(limit, 10) || 0, 0), 1000);
  if (!n) return [];
  const [[today]] = await db.execute('SELECT COUNT(*) AS n FROM store_people WHERE profile_checked_at > DATE_SUB(NOW(), INTERVAL 1 DAY)');
  const rotation = Math.max(DAILY_LIMIT - Number((today && today.n) || 0), 0);
  const [requested] = await db.execute(
    `SELECT username, uid FROM store_people WHERE source = 'scraped' AND locked = 0 AND refresh_requested_at IS NOT NULL
     ORDER BY refresh_requested_at LIMIT ${n}`);
  const rest = Math.min(n - requested.length, rotation);
  if (rest <= 0) return requested;
  const [oldest] = await db.execute(
    `SELECT username, uid FROM store_people WHERE source = 'scraped' AND locked = 0 AND refresh_requested_at IS NULL
       AND (profile_checked_at IS NULL OR profile_checked_at < DATE_SUB(NOW(), INTERVAL 7 DAY))
     ORDER BY profile_checked_at LIMIT ${rest}`);
  return [...requested, ...oldest];
}

/**
 * Ein Durchgang, nacheinander mit der üblichen Pause. Läuft höchstens einmal gleichzeitig.
 * @param {object} options { limit, signal, shouldContinue: async () => null | Grund zum Aufhören }
 */
async function runProfileRefresh(db, deps, options = {}) {
  if (running) return { skipped: true };
  running = true;
  const result = { checked: 0, updated: 0, unreadable: 0, failed: 0, blocked: 0, stopped: null };
  try {
    const delay = delayFrom(deps.delayMs);
    let unreadable = 0;
    for (const person of await selectDue(db, options.limit || 50)) {
      const reason = options.shouldContinue ? await options.shouldContinue() : null;
      if (reason) { result.stopped = reason; break; }
      await deps.sleep(delay, options.signal);
      try {
        const outcome = await refreshPerson(db, deps, person, options.signal);
        result.checked += 1;
        if (outcome === 'updated') result.updated += 1;
        unreadable = outcome === 'unreadable' ? unreadable + 1 : 0;
        if (outcome === 'unreadable') result.unreadable += 1;
        if (unreadable >= MAX_UNREADABLE) { result.stopped = 'unreadable'; break; }
      } catch (err) {
        if (err && err.blocked) { result.blocked += 1; result.stopped = 'blocked'; break; }
        result.failed += 1;
        // Nicht ewig an derselben Person hängen bleiben.
        await markChecked(db, person.username);
      }
    }
    return result;
  } finally {
    running = false;
  }
}

/**
 * Meldung "dieses Bild lädt nicht": merkt die Person zum bevorzugten Lesen vor. Nur wenn die gemeldete Adresse die
 * gespeicherte ist und das Profil nicht in den letzten 24 Stunden gelesen wurde.
 */
async function reportBrokenPicture(db, username, pictureUrl) {
  const [res] = await db.execute(
    `UPDATE store_people SET refresh_requested_at = NOW(), updated_at = updated_at
     WHERE username = ? AND picture_url = ? AND source = 'scraped' AND locked = 0 AND refresh_requested_at IS NULL
       AND (profile_checked_at IS NULL OR profile_checked_at < DATE_SUB(NOW(), INTERVAL 1 DAY))`,
    [username, pictureUrl]);
  return !!(res && res.affectedRows);
}

module.exports = {
  refreshPerson, selectDue, runProfileRefresh, reportBrokenPicture, isRunning: () => running, PROFILE_URL, STALE_DAYS, DAILY_LIMIT, MIN_DELAY_MS,
};
