'use strict';

/**
 * Automatische Empfehlungen für den Slider des Stores: jeden Tag 5 bis 10 zufällige Module aus den vorhandenen.
 *
 *  - Der Zufall ist an das Datum (in der Zeitzone des Hubs) und einen Zähler gebunden: Die Auswahl bleibt den ganzen Tag gleich, auch nach
 *    einem Neustart, und wechselt um Mitternacht. "Neu würfeln" erhöht den Zähler.
 *  - Es kommen nur Module in Frage, die für Drupal 11 oder 12 taugen, deren Sicherheitsabdeckung nicht entzogen ist, die eine Zusammenfassung
 *    haben, nicht versteckt oder ignoriert sind und mindestens `min_installs` Installs haben.
 *  - Je Kategorie höchstens zwei, damit der Slider abwechslungsreich bleibt.
 *  - Von Hand gesetzte Empfehlungen haben immer Vorrang; die automatischen füllen nur bis zur gewünschten Gesamtzahl auf.
 * Die reine Auswahl (choose, mergeAuto, ...) kommt ohne Datenbank aus und ist in tests/autoPicks.test.js geprüft.
 */

const TIMEZONE = 'Europe/Berlin';
const MAX_PER_CATEGORY = 2;
const POOL_LIMIT = 8000;
const COUNT_MIN = 1;
const COUNT_MAX = 10;

/** FNV-1a: aus einem Text eine Zahl für den Zufallsgenerator. */
function seedFrom(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Kleiner Zufallsgenerator (mulberry32): gleiche Zahl, gleiche Folge. */
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Das heutige Datum (JJJJ-MM-TT) in der Zeitzone. */
function dayKey(now = new Date(), timezone = TIMEZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * Wählt `count` Module aus dem Vorrat. Reihenfolge des Vorrats egal: Er wird erst sortiert, dann mit dem Zufall des Tages gemischt.
 * @param {{machine_name: string, cat?: string|null}[]} pool
 * @returns {string[]}
 */
function choose(pool, { count, seed, exclude = [] }) {
  const skip = new Set(exclude);
  const rows = pool.filter((r) => r && typeof r.machine_name === 'string' && !skip.has(r.machine_name))
    .sort((a, b) => (a.machine_name < b.machine_name ? -1 : a.machine_name > b.machine_name ? 1 : 0));
  const rng = rngFrom(seedFrom(seed));
  for (let i = rows.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  const perCat = new Map();
  const out = [];
  for (const r of rows) {
    if (out.length >= count) break;
    const cat = r.cat || '';
    if (cat && (perCat.get(cat) || 0) >= MAX_PER_CATEGORY) continue;
    perCat.set(cat, (perCat.get(cat) || 0) + 1);
    out.push(r.machine_name);
  }
  // Reicht die Vielfalt nicht (kleiner Vorrat), mit dem Rest auffüllen.
  if (out.length < count) for (const r of rows) { if (out.length >= count) break; if (!out.includes(r.machine_name)) out.push(r.machine_name); }
  return out;
}

/** Hängt automatische Empfehlungen hinter die von Hand gesetzten (im Format der Slider-Antwort). */
function mergeAuto(manual, autoNames) {
  const have = new Set(manual.map((p) => p.machine_name));
  return [...manual, ...autoNames.filter((n) => !have.has(n)).map((machine_name) => ({ machine_name, headline: '', text: '', banner: null, auto: true }))];
}

function validate(input) {
  const i = input || {};
  const count = Number(i.pick_count === undefined ? 7 : i.pick_count);
  if (!Number.isInteger(count) || count < COUNT_MIN || count > COUNT_MAX) throw new Error(`The number of picks must be between ${COUNT_MIN} and ${COUNT_MAX}`);
  const min = Number(i.min_installs === undefined ? 300 : i.min_installs);
  if (!Number.isInteger(min) || min < 0 || min > 1000000) throw new Error('The minimum installs must be between 0 and 1,000,000');
  return { auto_enabled: i.auto_enabled === undefined ? true : !!i.auto_enabled, pick_count: count, min_installs: min };
}

async function getSettings(db) {
  const [rows] = await db.execute('SELECT auto_enabled, pick_count, min_installs, reroll FROM store_pick_settings WHERE id = 1');
  if (!rows.length) return { auto_enabled: true, pick_count: 7, min_installs: 300, reroll: 0 };
  const r = rows[0];
  return { auto_enabled: !!Number(r.auto_enabled), pick_count: Number(r.pick_count) || 7, min_installs: Number(r.min_installs) || 0, reroll: Number(r.reroll) || 0 };
}

async function saveSettings(db, input, userId = null) {
  const s = validate(input);
  await db.execute(
    `INSERT INTO store_pick_settings (id, auto_enabled, pick_count, min_installs, updated_by) VALUES (1, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE auto_enabled = VALUES(auto_enabled), pick_count = VALUES(pick_count), min_installs = VALUES(min_installs), updated_by = VALUES(updated_by)`,
    [s.auto_enabled ? 1 : 0, s.pick_count, s.min_installs, userId],
  );
  return s;
}

/** "Neu würfeln": heute eine andere Auswahl. */
async function reroll(db) {
  await db.execute('INSERT INTO store_pick_settings (id, reroll) VALUES (1, 1) ON DUPLICATE KEY UPDATE reroll = reroll + 1');
}

/** Alle Module, die in Frage kommen (mit ihrer ersten Kategorie). Die Suchtabellen haben eine andere Sortierung: daher COLLATE. */
async function poolRows(db, minInstalls) {
  const [rows] = await db.execute(
    `SELECT m.machine_name, m.installs,
            (SELECT MIN(c.category_uuid) FROM store_search_categories c WHERE c.machine_name = m.machine_name) AS cat
       FROM store_search_meta m
       JOIN store_search_text t ON t.machine_name = m.machine_name AND t.lang = 'en'
      WHERE m.revoked = 0 AND m.semver_max >= 11000000 AND m.installs >= ?
        AND COALESCE(TRIM(t.summary), '') <> ''
        AND NOT EXISTS (SELECT 1 FROM store_project_meta pm WHERE pm.machine_name COLLATE utf8mb4_unicode_ci = m.machine_name AND pm.hidden = 1)
        AND NOT EXISTS (SELECT 1 FROM ignored_projects ig WHERE ig.machine_name COLLATE utf8mb4_unicode_ci = m.machine_name)
      ORDER BY m.machine_name LIMIT ${POOL_LIMIT}`,
    [minInstalls],
  );
  return rows;
}

/**
 * Die automatischen Empfehlungen von heute (Kurznamen). `manualNames`: schon von Hand gesetzte, sie zählen mit und kommen nicht doppelt vor.
 * @returns {Promise<string[]>}
 */
async function todaysAuto(db, { manualNames = [], now = new Date() } = {}) {
  const s = await getSettings(db);
  const need = s.pick_count - manualNames.length;
  if (!s.auto_enabled || need <= 0) return [];
  const pool = await poolRows(db, s.min_installs);
  return choose(pool, { count: need, seed: `${dayKey(now)}|${s.reroll}`, exclude: manualNames });
}

module.exports = { seedFrom, rngFrom, dayKey, choose, mergeAuto, validate, getSettings, saveSettings, reroll, poolRows, todaysAuto, MAX_PER_CATEGORY };
