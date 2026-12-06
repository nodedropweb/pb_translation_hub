'use strict';

/**
 * Web-Push für den Tagesbericht (Android-Chrome, Desktop-Browser; iPhone nur als zum Home-Bildschirm hinzugefügte App).
 * Die VAPID-Schlüssel werden beim ersten Gebrauch erzeugt und in der Datenbank gespeichert. Die Bibliothek `web-push` wird erst beim Senden
 * geladen und lässt sich in Tests ersetzen (Parameter `webpush`).
 */

const crypto = require('node:crypto');
const settings = require('./scrapeSettings');

const SUBJECT = 'https://pb.drupaltutorials.de';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const REPORT_URL = '/store?tab=scrape';

const hash = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex');
const lib = () => require('web-push');

async function ensureKeys(db, webpush = lib()) {
  const [rows] = await db.execute('SELECT public_key, private_key FROM store_push_keys WHERE id = 1');
  if (rows.length) return { publicKey: rows[0].public_key, privateKey: rows[0].private_key };
  const k = webpush.generateVAPIDKeys();
  await db.execute('INSERT IGNORE INTO store_push_keys (id, public_key, private_key) VALUES (1, ?, ?)', [k.publicKey, k.privateKey]);
  const [again] = await db.execute('SELECT public_key, private_key FROM store_push_keys WHERE id = 1');
  return { publicKey: again[0].public_key, privateKey: again[0].private_key };
}

/** Eine Anmeldung prüfen und speichern (ein Gerät, ein Browser). Wirft bei ungültigen Eingaben. */
async function addSubscription(db, userId, sub, label) {
  const endpoint = sub && sub.endpoint;
  const p256dh = sub && sub.keys && sub.keys.p256dh;
  const auth = sub && sub.keys && sub.keys.auth;
  if (typeof endpoint !== 'string' || !/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) {
    throw new Error('Invalid push subscription');
  }
  await db.execute(
    `INSERT INTO store_push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth, label, fail_count) VALUES (?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth), label = VALUES(label), fail_count = 0`,
    [userId, hash(endpoint), endpoint, p256dh, auth, label ? String(label).slice(0, 120) : null],
  );
}

async function removeSubscription(db, endpoint) {
  if (typeof endpoint !== 'string') return;
  await db.execute('DELETE FROM store_push_subscriptions WHERE endpoint_hash = ?', [hash(endpoint)]);
}

async function listSubscriptions(db, userId) {
  const [rows] = await db.execute('SELECT id, label, created_at, last_ok_at, fail_count, endpoint_hash FROM store_push_subscriptions WHERE user_id = ? ORDER BY id', [userId]);
  return rows;
}

/** An alle angemeldeten Geräte senden. Geräte, die es nicht mehr gibt (404/410), werden entfernt. */
async function sendToAll(db, payload, webpush) {
  const [subs] = await db.execute('SELECT id, endpoint, p256dh, auth FROM store_push_subscriptions');
  const result = { sent: 0, failed: 0, removed: 0, devices: subs.length };
  if (!subs.length) return result;
  const wp = webpush || lib();
  const keys = await ensureKeys(db, wp);
  wp.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
  // renotify: Eine neue Nachricht mit demselben Kennzeichen (tag) ersetzt die alte und meldet sich trotzdem (Ton, Vibration). Ohne das
  // blieb eine zweite Nachricht stumm, wenn die erste noch in der Leiste stand.
  const body = JSON.stringify({ title: payload.title, body: payload.body, url: payload.url || REPORT_URL, tag: payload.tag || 'pb-report', renotify: true });
  for (const s of subs) {
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 12 * 3600, urgency: 'high' });
      await db.execute('UPDATE store_push_subscriptions SET last_ok_at = NOW(), fail_count = 0 WHERE id = ?', [s.id]);
      result.sent += 1;
    } catch (err) {
      if (err && (err.statusCode === 404 || err.statusCode === 410)) {
        await db.execute('DELETE FROM store_push_subscriptions WHERE id = ?', [s.id]);
        result.removed += 1;
      } else {
        await db.execute('UPDATE store_push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?', [s.id]);
        result.failed += 1;
      }
    }
  }
  return result;
}

// ── Einstellungen des Berichts ───────────────────────────────────────────────
const DEFAULT_REPORT = { enabled: false, send_time: '08:00', timezone: 'Europe/Berlin', lang: 'de' };

async function getReportSettings(db) {
  const [rows] = await db.execute("SELECT enabled, send_time, timezone, lang, DATE_FORMAT(last_sent_date, '%Y-%m-%d') AS last_sent_date FROM store_report_settings WHERE id = 1");
  if (!rows.length) return { ...DEFAULT_REPORT, last_sent_date: null };
  const r = rows[0];
  return { enabled: !!Number(r.enabled), send_time: r.send_time, timezone: r.timezone, lang: r.lang === 'en' ? 'en' : 'de', last_sent_date: r.last_sent_date ? String(r.last_sent_date) : null };
}

function validateReportSettings(input) {
  const i = input || {};
  const send_time = i.send_time === undefined ? DEFAULT_REPORT.send_time : String(i.send_time);
  if (!TIME.test(send_time)) throw new Error('Time must look like 08:00');
  const timezone = i.timezone === undefined || i.timezone === '' ? DEFAULT_REPORT.timezone : String(i.timezone);
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch (e) { throw new Error('Unknown time zone'); }
  const lang = i.lang === 'en' ? 'en' : 'de';
  return { enabled: !!i.enabled, send_time, timezone, lang };
}

async function saveReportSettings(db, input, userId = null, now = new Date()) {
  const s = validateReportSettings(input);
  // Wer die Uhrzeit auf einen Zeitpunkt später am heutigen Tag stellt, erwartet den Bericht dann auch heute. Dafür darf "heute schon
  // gesendet" nicht mehr gelten: Ohne das musste man das Datum von Hand zurücksetzen. Liegt die neue Zeit schon hinter uns, bleibt es dabei.
  if (s.enabled && s.send_time > localDateTime(now, s.timezone).time) {
    await db.execute('UPDATE store_report_settings SET last_sent_date = NULL WHERE id = 1');
  }
  await db.execute(
    `INSERT INTO store_report_settings (id, enabled, send_time, timezone, lang, updated_by) VALUES (1, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), send_time = VALUES(send_time), timezone = VALUES(timezone), lang = VALUES(lang), updated_by = VALUES(updated_by)`,
    [s.enabled ? 1 : 0, s.send_time, s.timezone, s.lang, userId],
  );
  return s;
}

/** Datum (JJJJ-MM-TT) und Uhrzeit (HH:MM) in der Zeitzone. */
function localDateTime(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
}

/** Ist der Bericht heute fällig (an, Uhrzeit erreicht, heute noch nicht gesendet)? */
function reportDue(s, now = new Date()) {
  if (!s.enabled) return false;
  const l = localDateTime(now, s.timezone);
  return l.time >= s.send_time && s.last_sent_date !== l.date;
}

/** Wird jede Minute aufgerufen: sendet den Bericht, wenn er fällig ist, und merkt sich das Datum. */
async function tickReport(db, deps = {}) {
  const s = await getReportSettings(db);
  const now = deps.now || new Date();
  if (!reportDue(s, now)) return { due: false };
  const report = await (deps.buildReport || require('./dailyReport').buildReport)(db);
  const text = (deps.notificationText || require('./dailyReport').notificationText)(report, s.lang);
  // Datum zuerst merken: ein Fehler beim Senden soll nicht jede Minute einen neuen Versuch auslösen.
  await db.execute('UPDATE store_report_settings SET last_sent_date = ? WHERE id = 1', [localDateTime(now, s.timezone).date]);
  const result = await sendToAll(db, text, deps.webpush);
  return { due: true, ...result };
}

module.exports = { ensureKeys, addSubscription, removeSubscription, listSubscriptions, sendToAll, getReportSettings, saveReportSettings, validateReportSettings, reportDue, tickReport, localDateTime, hash, REPORT_URL };
