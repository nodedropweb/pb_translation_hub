'use strict';

/**
 * Wöchentliche Messung der Install-Zahlen von drupal.org (für "Hot" im Modul-Store).
 *
 * drupal.org veröffentlicht die Nutzungszahlen als Wochenwerte (Stand Sonntag, erst einige Tage später,
 * siehe https://www.drupal.org/node/329620). Täglich zu messen brächte also nur denselben Wert sieben Mal.
 * Gemessen wird deshalb, wenn die letzte Messung mindestens MIN_DAYS_BETWEEN Tage alt ist.
 *
 * Höflich wie der Sync: strikt nacheinander, Pause zwischen den Seiten, Wiederholung bei 429/5xx
 * und ehrlicher User-Agent (lib/drupalApi.js). Dünne Abfrage: nur zwei Felder je Projekt.
 */

const { parseIndexPage } = require('./trending');

const INDEX_URL = 'https://www.drupal.org/jsonapi/index/project_modules';
const PAGE_SIZE = 50;
const KEEP_DAYS = 120;
const MIN_DAYS_BETWEEN = 7;
const MAX_PAGES = 400; // Sicherung gegen Endlosschleifen: 20 000 Projekte

let running = false;

const today = () => new Date().toISOString().slice(0, 10);

/** Gibt es eine Messung, die jünger als MIN_DAYS_BETWEEN Tage ist? */
async function hasRecentSnapshot(db, day) {
  const [rows] = await db.execute(
    'SELECT 1 FROM project_install_snapshots WHERE day > DATE_SUB(?, INTERVAL ? DAY) LIMIT 1',
    [day, MIN_DAYS_BETWEEN],
  );
  return rows.length > 0;
}

/**
 * Misst jetzt. Läuft höchstens einmal gleichzeitig.
 * @param {object} db         mysql2-Pool
 * @param {object} deps       { drupalGet, sleep, delayMs }
 * @param {object} [options]  { minInstalls = 20, signal }
 * @returns {Promise<{ skipped?: true, day?: string, projects?: number, pages?: number }>}
 */
async function runSnapshot(db, deps, options = {}) {
  if (running) return { skipped: true };
  running = true;
  const { drupalGet, sleep, delayMs } = deps;
  const { minInstalls = 20, signal } = options;
  const day = today();
  try {
    let offset = 0;
    let pages = 0;
    let total = 0;
    for (; pages < MAX_PAGES; pages += 1) {
      const res = await drupalGet(INDEX_URL, {
        'filter[status]': 1,
        sort: '-active_installs_total',
        'page[limit]': PAGE_SIZE,
        'page[offset]': offset,
        'fields[node--project_module]': 'field_project_machine_name,field_active_installs_total',
      }, { signal });
      const { items, count } = parseIndexPage(res.data);
      const wanted = items.filter((i) => i.installs >= minInstalls);
      if (wanted.length) {
        const placeholders = wanted.map(() => '(?, ?, ?)').join(', ');
        await db.execute(
          `INSERT INTO project_install_snapshots (machine_name, day, installs) VALUES ${placeholders}
           ON DUPLICATE KEY UPDATE installs = VALUES(installs)`,
          wanted.flatMap((i) => [i.machine_name, day, i.installs]),
        );
        total += wanted.length;
      }
      // Sortiert nach Installs: sobald ein Eintrag unter der Grenze liegt, folgt nichts Neues mehr.
      if (count < PAGE_SIZE || wanted.length < items.length) { pages += 1; break; }
      offset += PAGE_SIZE;
      await sleep(delayMs, signal);
    }
    await db.execute('DELETE FROM project_install_snapshots WHERE day < DATE_SUB(?, INTERVAL ? DAY)', [day, KEEP_DAYS]);
    return { day, projects: total, pages };
  } finally {
    running = false;
  }
}

/**
 * Startet die wöchentliche Messung: kurz nach dem Start und danach alle 6 Stunden wird geprüft,
 * ob die letzte Messung mindestens 7 Tage alt ist (oder fehlt). Wenn ja, wird gemessen.
 */
function startScheduler(db, deps, log = console) {
  const check = async () => {
    try {
      if (await hasRecentSnapshot(db, today())) return;
      log.log('[Snapshots] Messung der Install-Zahlen startet');
      const result = await runSnapshot(db, deps);
      if (!result.skipped) log.log(`[Snapshots] ${result.projects} Projekte in ${result.pages} Seiten gemessen (${result.day})`);
    } catch (err) {
      log.error('[Snapshots] Messung fehlgeschlagen:', err.message);
    }
  };
  setTimeout(check, 3 * 60 * 1000).unref();
  setInterval(check, 6 * 60 * 60 * 1000).unref();
}

module.exports = { runSnapshot, startScheduler, hasRecentSnapshot, isRunning: () => running };
