'use strict';

/**
 * Einstellungen der automatischen Läufe (Maintainer, Organisationen, Themes, Release-Daten) und die Frage "darf jetzt
 * gelaufen werden?". Reihenfolge und Gleichzeitigkeit regelt lib/runControl.js.
 * Gespeichert in store_scrape_settings (Migration 023), änderbar im Store-Bereich unter "Läufe". Die reinen Funktionen
 * (validate, allowedNow) kommen ohne Datenbank aus und sind in tests/scrapeSettings.test.js geprüft.
 */

const KINDS = ['maintainers', 'organizations', 'themes', 'releases'];
const MIN_DELAY_SECONDS = 10;
const MAX_DELAY_SECONDS = 3600;
const DEFAULT_TIMEZONE = 'Europe/Berlin';
const MAX_WINDOWS = 14;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Vorgaben, wenn es noch keine Zeile gibt. Die alten Umgebungsvariablen gelten als Rückfall für "an/aus". */
function defaults(kind, env = process.env) {
  const switchedOff = (value) => String(value || '').toLowerCase() === 'off';
  const off = {
    maintainers: env.STORE_MAINTAINER_SCRAPE === '0',
    organizations: env.STORE_ORG_SCAN === '0',
    themes: switchedOff(env.THEME_SYNC),
    releases: switchedOff(env.DEPENDENCY_SCAN),
  }[kind];
  const batch = Math.min(Math.max(parseInt(env.STORE_SCRAPE_BATCH, 10) || 200, 1), 1000);
  return { kind, enabled: !off, mode: 'always', windows: [], timezone: DEFAULT_TIMEZONE, delay_seconds: MIN_DELAY_SECONDS, batch };
}

const isTimezone = (tz) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return typeof tz === 'string' && tz.length > 0; } catch (e) { return false; }
};

/**
 * Prüft Eingaben und gibt saubere Werte zurück oder wirft einen Error mit verständlicher Meldung (Englisch, wird im Client übersetzt).
 */
function validate(kind, input) {
  if (!KINDS.includes(kind)) throw new Error('Unknown run');
  const i = input || {};
  const out = defaults(kind, {});
  out.enabled = i.enabled === undefined ? true : !!i.enabled;
  if (i.mode !== undefined && !['always', 'windows'].includes(i.mode)) throw new Error('mode must be always or windows');
  out.mode = i.mode || 'always';
  out.timezone = i.timezone === undefined || i.timezone === '' ? DEFAULT_TIMEZONE : String(i.timezone);
  if (!isTimezone(out.timezone)) throw new Error('Unknown time zone');
  const delay = Number(i.delay_seconds === undefined ? MIN_DELAY_SECONDS : i.delay_seconds);
  if (!Number.isFinite(delay) || delay < MIN_DELAY_SECONDS || delay > MAX_DELAY_SECONDS) throw new Error(`The pause must be between ${MIN_DELAY_SECONDS} and ${MAX_DELAY_SECONDS} seconds`);
  out.delay_seconds = Math.round(delay);
  const batch = Number(i.batch === undefined ? 200 : i.batch);
  if (!Number.isFinite(batch) || batch < 1 || batch > 1000) throw new Error('The batch size must be between 1 and 1000');
  out.batch = Math.round(batch);
  const windows = Array.isArray(i.windows) ? i.windows : [];
  if (windows.length > MAX_WINDOWS) throw new Error(`At most ${MAX_WINDOWS} time windows`);
  out.windows = windows.map((w) => {
    const days = [...new Set((Array.isArray(w && w.days) ? w.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort((a, b) => a - b);
    if (!days.length) throw new Error('Every time window needs at least one day');
    if (!TIME.test(String(w.from)) || !TIME.test(String(w.to))) throw new Error('Times must look like 08:00');
    if (w.from === w.to) throw new Error('A time window must not start and end at the same time');
    return { days, from: String(w.from), to: String(w.to) };
  });
  if (out.mode === 'windows' && !out.windows.length) throw new Error('Add at least one time window or choose "always"');
  return out;
}

/** Wochentag (1 = Montag … 7 = Sonntag) und Minuten seit Mitternacht in der Zeitzone. */
function localParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  const day = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[get('weekday')];
  return { day, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Darf jetzt gelaufen werden? { allowed: true } oder { allowed: false, reason: 'disabled' | 'outside window' }.
 * Fenster über Mitternacht (22:00–06:00) zählen für den Tag, an dem sie beginnen.
 */
function allowedNow(settings, now = new Date()) {
  if (!settings.enabled) return { allowed: false, reason: 'disabled' };
  if (settings.mode !== 'windows') return { allowed: true };
  const { day, minutes } = localParts(now, settings.timezone || DEFAULT_TIMEZONE);
  const yesterday = day === 1 ? 7 : day - 1;
  for (const w of settings.windows || []) {
    const from = toMinutes(w.from);
    const to = toMinutes(w.to);
    if (from < to) {
      if (w.days.includes(day) && minutes >= from && minutes < to) return { allowed: true };
    } else if ((w.days.includes(day) && minutes >= from) || (w.days.includes(yesterday) && minutes < to)) {
      return { allowed: true };
    }
  }
  return { allowed: false, reason: 'outside window' };
}

async function getSettings(db, kind) {
  const [rows] = await db.execute('SELECT * FROM store_scrape_settings WHERE kind = ?', [kind]);
  if (!rows.length) return defaults(kind);
  const r = rows[0];
  let windows = [];
  try { windows = JSON.parse(r.windows || '[]'); } catch (e) { windows = []; }
  return {
    kind, enabled: !!Number(r.enabled), mode: r.mode, windows, timezone: r.timezone || DEFAULT_TIMEZONE,
    delay_seconds: Math.max(Number(r.delay_seconds) || MIN_DELAY_SECONDS, MIN_DELAY_SECONDS), batch: Number(r.batch) || 200,
  };
}

async function saveSettings(db, kind, input, userId = null) {
  const s = validate(kind, input);
  await db.execute(
    `INSERT INTO store_scrape_settings (kind, enabled, mode, windows, timezone, delay_seconds, batch, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), mode = VALUES(mode), windows = VALUES(windows), timezone = VALUES(timezone),
       delay_seconds = VALUES(delay_seconds), batch = VALUES(batch), updated_by = VALUES(updated_by)`,
    [kind, s.enabled ? 1 : 0, s.mode, JSON.stringify(s.windows), s.timezone, s.delay_seconds, s.batch, userId],
  );
  return s;
}

/** Verlauf: ein Eintrag je beendetem Lauf, die letzten 200 bleiben. */
async function recordRun(db, kind, trigger, startedAt, result) {
  await db.execute(
    'INSERT INTO store_scrape_runs (kind, started_at, ended_at, trigger_type, stopped, result) VALUES (?, ?, NOW(), ?, ?, ?)',
    [kind, startedAt, trigger, result && result.stopped ? String(result.stopped).slice(0, 30) : null, JSON.stringify(result || {}).slice(0, 4000)],
  );
  await db.execute('DELETE FROM store_scrape_runs WHERE id <= (SELECT id FROM (SELECT id FROM store_scrape_runs ORDER BY id DESC LIMIT 1 OFFSET 200) x)');
}

async function listRuns(db, limit = 20) {
  const n = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const [rows] = await db.execute(`SELECT id, kind, started_at, ended_at, trigger_type, stopped, result FROM store_scrape_runs ORDER BY id DESC LIMIT ${n}`);
  return rows.map((r) => {
    let result = {};
    try { result = JSON.parse(r.result || '{}'); } catch (e) { /* leer */ }
    return { id: r.id, kind: r.kind, started_at: r.started_at, ended_at: r.ended_at, trigger: r.trigger_type, stopped: r.stopped, result };
  });
}

module.exports = { KINDS, MIN_DELAY_SECONDS, defaults, validate, allowedNow, localParts, getSettings, saveSettings, recordRun, listRuns };
