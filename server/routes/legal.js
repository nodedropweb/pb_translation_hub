'use strict';

const express = require('express');
const legal = require('../lib/legalPages');

/**
 * Impressum und Datenschutzerklärung.
 *
 * Öffentlich: GET /legal (welche Seiten es gibt) und GET /legal/:page?lang=de (eine Seite als gefiltertes HTML).
 * Administratoren: GET /admin/legal und PUT /admin/legal/:page/:lang.
 */
module.exports = (ctx) => {
  const { db, authenticateToken, isAdmin } = ctx;
  const router = express.Router();
  // Immer nachfragen: Eine neu veröffentlichte Seite soll sofort in der Fußzeile stehen.
  const revalidate = (res) => res.set('Cache-Control', 'no-cache');

  router.get('/legal', async (req, res) => {
    try {
      const [rows] = await db.execute('SELECT page, lang FROM legal_pages WHERE published = 1');
      const pages = legal.PAGES.map((page) => ({ page, langs: rows.filter((r) => r.page === page).map((r) => r.lang) })).filter((p) => p.langs.length);
      revalidate(res);
      res.json({ pages });
    } catch (err) {
      console.error('[legal] GET list error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/legal/:page', async (req, res) => {
    const { page } = req.params;
    if (!legal.PAGES.includes(page)) return res.status(404).json({ error: 'Seite nicht gefunden.' });
    try {
      const [rows] = await db.execute('SELECT lang, title, body, updated_at FROM legal_pages WHERE page = ? AND published = 1', [page]);
      const row = legal.pickLanguage(rows, String(req.query.lang || ''));
      if (!row) return res.status(404).json({ error: 'Seite nicht gefunden.' });
      revalidate(res);
      res.json({ page, lang: row.lang, title: row.title, html: legal.renderBody(row.body), updated_at: row.updated_at });
    } catch (err) {
      console.error('[legal] GET page error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/admin/legal', authenticateToken, isAdmin, async (req, res) => {
    try {
      const [rows] = await db.execute('SELECT page, lang, title, body, published, updated_at FROM legal_pages');
      res.set('Cache-Control', 'no-store');
      res.json({ pages: legal.PAGES, langs: legal.LANGS, texts: rows.map((r) => ({ ...r, published: !!r.published })) });
    } catch (err) {
      console.error('[legal] GET admin error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.put('/admin/legal/:page/:lang', authenticateToken, isAdmin, async (req, res) => {
    const { error, value } = legal.checkInput({ ...(req.body || {}), page: req.params.page, lang: req.params.lang });
    if (error) return res.status(400).json({ error });
    try {
      await db.execute(
        `INSERT INTO legal_pages (page, lang, title, body, published, updated_by) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE title = VALUES(title), body = VALUES(body), published = VALUES(published), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP`,
        [value.page, value.lang, value.title, value.body, value.published, req.user.id]);
      res.json({ success: true, published: !!value.published, preview: legal.renderBody(value.body) });
    } catch (err) {
      console.error('[legal] PUT error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  return router;
};
