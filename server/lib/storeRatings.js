'use strict';

/**
 * Prüfen und Zusammenfassen der Modul-Bewertungen (siehe STORE_DATA.md). Reine Funktionen ohne Datenbank.
 */

const crypto = require('node:crypto');
const { isMachineName } = require('./storeEditorial');

/** Ab so vielen sichtbaren Stimmen wird der Durchschnitt öffentlich. */
const MIN_VOTES = 5;
const SITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Von der Kennung der Seite wird nur der Hash gespeichert. */
const siteHash = (siteId) => crypto.createHash('sha256').update(String(siteId).toLowerCase()).digest('hex');
const isSiteId = (v) => typeof v === 'string' && SITE_ID.test(v.toLowerCase());

/**
 * @param {{machine_name?: unknown, stars?: unknown, site_id?: unknown}} input
 * @returns {{ok: true, rating: {machine_name: string, stars: number, site_hash: string}} | {ok: false, error: string}}
 */
function normalizeRating(input) {
  const i = input || {};
  if (!isMachineName(i.machine_name)) return { ok: false, error: 'invalid machine_name' };
  if (!Number.isInteger(i.stars) || i.stars < 1 || i.stars > 5) return { ok: false, error: 'stars must be a whole number from 1 to 5' };
  if (!isSiteId(i.site_id)) return { ok: false, error: 'invalid site_id' };
  return { ok: true, rating: { machine_name: i.machine_name, stars: i.stars, site_hash: siteHash(i.site_id) } };
}

/**
 * Macht aus Zeilen { machine_name, count, average } das öffentliche Bild. Unter MIN_VOTES gibt es nur die Zahl der
 * Stimmen, keinen Durchschnitt, damit einzelne Meinungen nichts verzerren.
 * @returns {Object<string, {count: number, average: number|null}>}
 */
function summarize(rows, minVotes = MIN_VOTES) {
  const out = {};
  for (const r of rows) {
    const count = Number(r.count);
    if (!(count > 0)) continue;
    const average = Number(r.average);
    out[r.machine_name] = { count, average: count >= minVotes && Number.isFinite(average) ? Math.round(average * 10) / 10 : null };
  }
  return out;
}

module.exports = { normalizeRating, summarize, siteHash, isSiteId, MIN_VOTES };
