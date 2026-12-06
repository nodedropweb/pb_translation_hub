/**
 * routes/storeRatings.js — Bewertungen von Modulen (pb_store, siehe STORE_DATA.md)
 *
 * Öffentlich (vom Modul auf den Seiten):
 *   POST /store/ratings                       — { machine_name, stars: 1-5, site_id: <zufällige UUID v4 der Seite> }
 *   (Der Durchschnitt steht im Bündel von GET /store/projects, siehe routes/storeData.js.)
 * Reviewer und Admins:
 *   GET  /admin/store/ratings?machine_name=&hidden=&limit=   — letzte Stimmen und Zahlen
 *   POST /admin/store/ratings/hide                           — { machine_name, site_hash, hidden } einzelne Stimme aus-/einblenden
 *   POST /admin/store/ratings/hide-site                      — { site_hash, hidden } alle Stimmen einer Seite aus-/einblenden
 *
 * Datensparsamkeit: keine IP, keine Adresse. Von der Kennung der Seite wird nur der SHA-256 gespeichert.
 * Missbrauchsschutz: höchstens 60 Stimmen je Seite, 120 je Adresse und 5000 insgesamt je Stunde, Durchschnitt erst ab 5 Stimmen,
 * Stimmen lassen sich ausblenden. Eine Seite mit erfundenen Kennungen lässt sich damit nicht ganz verhindern, aber bremsen.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const { normalizeRating, siteHash, isSiteId, MIN_VOTES } = require('../lib/storeRatings');
const { isMachineName } = require('../lib/storeEditorial');

module.exports = (ctx) => {
  const { db, authenticateToken, isReviewerOrAdmin } = ctx;
  const router = express.Router();
  const editor = [authenticateToken, isReviewerOrAdmin];
  const fail = (res, tag, err) => { console.error(`[storeRatings] ${tag}:`, err); res.status(500).json({ error: 'Database error' }); };

  const common = { windowMs: 60 * 60 * 1000, standardHeaders: true, legacyHeaders: false, validate: false };
  const perSite = rateLimit({
    ...common, limit: 60,
    keyGenerator: (req) => (isSiteId(req.body && req.body.site_id) ? siteHash(req.body.site_id) : 'invalid'),
    message: { error: 'Too many ratings from this site. Please try again later.' },
  });
  // Je Adresse, damit erfundene Kennungen die Gesamtgrenze nicht allein ausschöpfen.
  const perAddress = rateLimit({ ...common, validate: true, limit: 120, message: { error: 'Too many ratings from this address. Please try again later.' } });
  const overall = rateLimit({ ...common, limit: 5000, keyGenerator: () => 'all', message: { error: 'Too many ratings right now. Please try again later.' } });

  router.post('/store/ratings', perAddress, perSite, overall, async (req, res) => {
    const r = normalizeRating(req.body);
    if (!r.ok) return res.status(400).json({ error: r.error });
    const { machine_name: name, stars, site_hash: hash } = r.rating;
    try {
      const [[known]] = await db.execute('SELECT COUNT(*) AS n FROM projects WHERE machine_name = ?', [name]);
      if (!known.n) return res.status(404).json({ error: 'Unknown project' });
      // Eine Stimme je Seite und Modul. Eine Änderung ersetzt die Sterne, ein "hidden" von Reviewern bleibt bestehen.
      await db.execute(
        'INSERT INTO store_ratings (machine_name, site_hash, stars) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE stars = VALUES(stars)',
        [name, hash, stars]);
      res.set('Cache-Control', 'no-store').json({ ok: true });
    } catch (err) { fail(res, 'POST rating', err); }
  });

  router.get('/admin/store/ratings', ...editor, async (req, res) => {
    const name = String(req.query.machine_name || '').trim();
    if (name && !isMachineName(name)) return res.status(400).json({ error: 'invalid machine_name' });
    const hiddenOnly = req.query.hidden === '1';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    try {
      const where = ['1=1'];
      const params = [];
      if (name) { where.push('machine_name = ?'); params.push(name); }
      if (hiddenOnly) where.push('hidden = 1');
      const [rows] = await db.execute(
        `SELECT machine_name, site_hash, stars, hidden, updated_at FROM store_ratings WHERE ${where.join(' AND ')}
         ORDER BY updated_at DESC LIMIT ${limit}`, params);
      const [[totals]] = await db.execute(
        'SELECT COUNT(*) AS total, COALESCE(SUM(hidden), 0) AS hidden, COUNT(DISTINCT site_hash) AS sites, COUNT(DISTINCT machine_name) AS modules FROM store_ratings');
      const [perModule] = await db.execute(
        `SELECT machine_name, COUNT(*) AS votes, AVG(stars) AS average FROM store_ratings WHERE hidden = 0
         GROUP BY machine_name ORDER BY votes DESC, machine_name LIMIT 20`);
      res.json({
        min_votes: MIN_VOTES,
        totals: { votes: Number(totals.total), hidden: Number(totals.hidden), sites: Number(totals.sites), modules: Number(totals.modules) },
        top: perModule.map((m) => ({ machine_name: m.machine_name, votes: Number(m.votes), average: Math.round(Number(m.average) * 10) / 10 })),
        ratings: rows.map((r) => ({ machine_name: r.machine_name, site_hash: r.site_hash, site: r.site_hash.slice(0, 8), stars: r.stars, hidden: !!r.hidden, updated_at: r.updated_at })),
      });
    } catch (err) { fail(res, 'GET ratings', err); }
  });

  router.post('/admin/store/ratings/hide', ...editor, async (req, res) => {
    const { machine_name: name, site_hash: hash, hidden } = req.body || {};
    if (!isMachineName(name) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return res.status(400).json({ error: 'invalid input' });
    try {
      const [r] = await db.execute('UPDATE store_ratings SET hidden = ? WHERE machine_name = ? AND site_hash = ?', [hidden ? 1 : 0, name, hash]);
      if (!r.affectedRows) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (err) { fail(res, 'hide rating', err); }
  });

  router.post('/admin/store/ratings/hide-site', ...editor, async (req, res) => {
    const { site_hash: hash, hidden } = req.body || {};
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return res.status(400).json({ error: 'invalid input' });
    try {
      const [r] = await db.execute('UPDATE store_ratings SET hidden = ? WHERE site_hash = ?', [hidden ? 1 : 0, hash]);
      res.json({ ok: true, affected: r.affectedRows });
    } catch (err) { fail(res, 'hide site', err); }
  });

  return router;
};
