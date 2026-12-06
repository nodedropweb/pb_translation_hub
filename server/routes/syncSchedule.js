const express = require('express');

/**
 * Zeitplan für die automatischen Syncs (Uhrzeit in deutscher Zeit, einstellbar in der Oberfläche).
 *
 *   GET /api/sync/schedule   Einstellung + nächste Läufe + letzter Lauf
 *   PUT /api/sync/schedule   { enabled, time: "HH:MM", fullDay: -1 | 0..6 }   (nur Admin)
 *
 * Gespeichert in site_settings ('sync_schedule', JSON). Ein Zeitgeber prüft jede Minute; pro Tag läuft höchstens
 * ein geplanter Sync (Merker 'sync_schedule_last'), auch nach einem Neustart. Verpasst der Server die Uhrzeit
 * (war aus), wird innerhalb von 3 Stunden danach nachgeholt – danach erst wieder am nächsten Tag.
 */
const TZ = 'Europe/Berlin';
const DEFAULTS = { enabled: true, time: '04:00', fullDay: -1 };
const CATCHUP_MIN = 180;
const DAY_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/** Aktuelle Zeit in Deutschland: { date: 'YYYY-MM-DD', minutes: Minuten seit 0 Uhr, dow: 0=So … 6=Sa } */
function berlinNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
  }).formatToParts(now);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: hour * 60 + Number(p.minute),
    dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday),
  };
}

const toMinutes = (t) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(t));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

function normalize(raw) {
  const s = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.enabled = !!s.enabled;
  if (toMinutes(s.time) === null) s.time = DEFAULTS.time;
  const fd = Number(s.fullDay);
  s.fullDay = Number.isInteger(fd) && fd >= -1 && fd <= 6 ? fd : -1;
  return s;
}

/** Nächster Termin als Text in deutscher Zeit, rein über Kalenderrechnung (kein Zeitzonen-Umrechnen nötig). */
function nextRuns(s, now = new Date()) {
  const b = berlinNow(now);
  const at = toMinutes(s.time);
  const [y, mo, d] = b.date.split('-').map(Number);
  const base = Date.UTC(y, mo - 1, d);
  const label = (offsetDays) => {
    const dt = new Date(base + offsetDays * 86400000);
    const dow = dt.getUTCDay();
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    return { date: `${dt.getUTCFullYear()}-${mm}-${dd}`, label: `${DAY_NAMES[dow]} ${dd}.${mm}.`, dow };
  };
  const start = at > b.minutes ? 0 : 1; // heute noch, sonst ab morgen
  const quick = label(start);
  let full = null;
  if (s.fullDay >= 0) {
    for (let i = start; i < start + 8; i++) {
      const l = label(i);
      if (l.dow === s.fullDay) { full = l; break; }
    }
  }
  return { quick: { ...quick, time: s.time }, full: full ? { ...full, time: s.time } : null };
}

module.exports = (ctx) => {
  const { db, authenticateToken, isAdmin, syncStatus, syncProjects, runAutoQuickSync } = ctx;
  const router = express.Router();

  async function readSetting(key) {
    const [rows] = await db.execute('SELECT setting_value FROM site_settings WHERE setting_key = ?', [key]);
    return rows[0]?.setting_value ?? null;
  }
  async function writeSetting(key, value) {
    await db.execute(
      'INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = ?',
      [key, value, value]
    );
  }
  async function load() {
    let raw = null;
    try { raw = JSON.parse(await readSetting('sync_schedule')); } catch { /* Standard */ }
    return normalize(raw);
  }

  async function tick() {
    try {
      const s = await load();
      if (!s.enabled) return;
      const b = berlinNow();
      const at = toMinutes(s.time);
      if (b.minutes < at || b.minutes > at + CATCHUP_MIN) return;
      if ((await readSetting('sync_schedule_last')) === b.date) return;
      if (syncStatus.active) return; // läuft schon etwas – nächste Minute erneut versuchen, bis das Fenster endet
      await writeSetting('sync_schedule_last', b.date);
      const full = s.fullDay === b.dow;
      console.log(`[Zeitplan] ${b.date} ${s.time} – starte ${full ? 'Voll-Sync' : 'Delta-Sync'}.`);
      if (full) await syncProjects();
      else await runAutoQuickSync();
    } catch (e) {
      console.error('[Zeitplan] Fehler:', e.message);
    }
  }
  setInterval(tick, 60 * 1000);

  router.get('/sync/schedule', authenticateToken, async (req, res) => {
    try {
      const s = await load();
      res.json({ ...s, timezone: TZ, next: s.enabled ? nextRuns(s) : null, lastRunDate: await readSetting('sync_schedule_last') });
    } catch (e) {
      console.error('[Zeitplan] Lesen:', e);
      res.status(500).json({ error: 'Zeitplan konnte nicht geladen werden.' });
    }
  });

  router.put('/sync/schedule', authenticateToken, isAdmin, async (req, res) => {
    const b = req.body || {};
    if (toMinutes(b.time) === null) return res.status(400).json({ error: 'Uhrzeit bitte als HH:MM angeben, z. B. 04:00.' });
    const fd = Number(b.fullDay);
    if (!Number.isInteger(fd) || fd < -1 || fd > 6) return res.status(400).json({ error: 'Ungültiger Wochentag.' });
    try {
      const s = normalize({ enabled: !!b.enabled, time: b.time, fullDay: fd });
      await writeSetting('sync_schedule', JSON.stringify(s));
      res.json({ ...s, timezone: TZ, next: s.enabled ? nextRuns(s) : null });
    } catch (e) {
      console.error('[Zeitplan] Speichern:', e);
      res.status(500).json({ error: 'Zeitplan konnte nicht gespeichert werden.' });
    }
  });

  return router;
};
