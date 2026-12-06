const express = require('express');
const { drupalGet } = require('../lib/drupalApi');
const { isLangcode, canEditLanguage } = require('../lib/security');
const { cleanText } = require('../lib/sanitizeContent');
const path = require('path');
const fs = require('fs-extra');

const CATEGORIES_API = 'https://www.drupal.org/jsonapi/taxonomy_term/module_categories';

// Storage filename for category UUID→name translations.
// Uses underscore prefix so it can never collide with a Drupal module
// machine name (which would be stored as plain "categories.json").
const CAT_FILENAME = '_categories.json';

/**
 * Resolves the path to the category translations file for a given language.
 * Falls back to the legacy 'categories.json' if the new file doesn't exist yet
 * AND the legacy file looks like a UUID→name map (i.e. has no 'machine_name' key).
 */
async function catTransPath(translationsDir, langcode) {
  if (!isLangcode(langcode)) throw Object.assign(new Error('Invalid language code'), { status: 400 });
  const newPath = path.join(translationsDir, langcode, CAT_FILENAME);
  if (await fs.pathExists(newPath)) return newPath;

  // Legacy fallback: migrate old categories.json if it holds UUID→name data.
  const legacyPath = path.join(translationsDir, langcode, 'categories.json');
  if (await fs.pathExists(legacyPath)) {
    try {
      const data = await fs.readJson(legacyPath);
      if (typeof data === 'object' && data !== null && !('machine_name' in data)) {
        // Looks like a valid UUID→name map — migrate it.
        await fs.writeJson(newPath, data, { spaces: 4 });
        console.log(`[categories] Migrated legacy categories.json → ${CAT_FILENAME} for ${langcode}`);
        return newPath;
      }
    } catch (_) { /* ignore corrupt file */ }
  }

  return newPath; // return the new path even if it doesn't exist yet
}

module.exports = (ctx) => {
  const {
    db,
    authenticateToken,
    isAdmin,
    isReviewerOrAdmin,
    TRANSLATIONS_DIR
  } = ctx;
  const router = express.Router();

  // Autocomplete projects query
  router.get('/autocomplete', authenticateToken, async (req, res) => {
    const { q, langcode = 'de', filter } = req.query;
    if (!q || q.length < 2) return res.json([]);
    try {
      let sql = `
        SELECT p.machine_name, p.title, p.changed as p_changed,
               t.title as t_title, t.updated_at as t_updated_at
        FROM projects p
        LEFT JOIN translations t ON p.machine_name = t.machine_name AND t.langcode = ?
        WHERE (p.machine_name LIKE ? OR p.title LIKE ?)
      `;
      
      const params = [langcode, `%${q}%`, `%${q}%` ];

      if (filter === 'translated') {
        sql += ` AND t.machine_name IS NOT NULL `;
      }

      sql += `
        ORDER BY 
          CASE 
            WHEN p.machine_name = ? THEN 0
            WHEN p.title = ? THEN 0
            WHEN p.machine_name LIKE ? THEN 1
            WHEN p.title LIKE ? THEN 1
            ELSE 2
          END,
          p.machine_name ASC
        LIMIT 10
      `;
      params.push(q, q, `${q}%`, `${q}%`);

      const [rows] = await db.execute(sql, params);
      
      const results = rows.map(r => {
        let status = 'missing';
        if (r.t_updated_at) {
          status = 'translated';
          if (r.p_changed && new Date(r.t_updated_at * 1000) < new Date(r.p_changed * 1000)) {
            status = 'stale';
          }
        }
        return { 
          machine_name: r.machine_name, 
          title: r.t_title || r.title,
          status: status
        };
      });
      
      res.json(results);
    } catch (error) {
      console.error('Autocomplete error:', error);
      res.status(500).json({ error: 'Autocomplete failed' });
    }
  });

  // Die Liste von drupal.org eine Stunde lang merken: Nicht jeder Aufruf soll dort nachfragen.
  let termCache = { at: 0, body: null, pending: null };
  async function categoryTerms() {
    if (termCache.body && Date.now() - termCache.at < 3600000) return termCache.body;
    termCache.pending ||= drupalGet(CATEGORIES_API, { 'sort': 'name', 'filter[status]': 1, 'fields[taxonomy_term--module_categories]': 'name' }, { maxRetries: 2 })
      .then((r) => { termCache = { at: Date.now(), body: r.data, pending: null }; return r.data; })
      .catch((e) => {
        termCache.pending = null;
        if (termCache.body) return termCache.body; // lieber ein alter Stand als gar keiner
        throw e;
      });
    return termCache.pending;
  }

  // Get categories taxonomy terms and local translation overlay
  router.get('/categories', async (req, res) => {
    const { langcode = 'de' } = req.query;
    try {
      const response = { data: structuredClone(await categoryTerms()) };
      const transPath = await catTransPath(TRANSLATIONS_DIR, langcode);
      let trans = {};
      if (await fs.pathExists(transPath)) trans = await fs.readJson(transPath);
      for (let item of response.data.data) {
        item.meta = item.meta || {};
        item.meta.translated_name = trans[item.id] || null;
      }
      res.json(response.data);
    } catch (error) {
      console.error('Fetch categories error:', error);
      res.status(500).json({ error: 'Failed to fetch categories' });
    }
  });

  // Public endpoint: returns the raw UUID→translated-name map for a language.
  // Used by pb_localizer's ProxyManager::syncCategoryTranslations() to build
  // a local cache — avoids the drupal.org round-trip on every request.
  router.get('/categories/names', async (req, res) => {
    const { langcode = 'de' } = req.query;
    if (!isLangcode(langcode)) return res.status(400).json({ error: 'Ungültiger Sprachcode.' });
    const transPath = await catTransPath(TRANSLATIONS_DIR, langcode);
    if (!await fs.pathExists(transPath)) {
      return res.status(404).json({ error: 'No category translations found for this language' });
    }
    try {
      const data = await fs.readJson(transPath);
      res.json(data);
    } catch (error) {
      console.error('Fetch category names error:', error);
      res.status(500).json({ error: 'Failed to read category translations' });
    }
  });

  // Submit category translations
  router.post('/categories/translate', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const { langcode = 'de' } = req.body;
    if (!isLangcode(langcode)) return res.status(400).json({ error: 'Ungültiger Sprachcode.' });
    if (!canEditLanguage(req.user, langcode)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });
    const translations = Object.fromEntries(Object.entries(req.body.translations || {})
      .filter(([k, v]) => /^[A-Za-z0-9_-]{1,64}$/.test(k) && typeof v === 'string').map(([k, v]) => [k, cleanText(v).slice(0, 500)]));
    try {
      const transPath = await catTransPath(TRANSLATIONS_DIR, langcode);
      let existing = {};
      if (await fs.pathExists(transPath)) existing = await fs.readJson(transPath);
      await fs.writeJson(transPath, { ...existing, ...translations }, { spaces: 4 });
      res.json({ success: true });
    } catch (error) {
      console.error('Save category translations error:', error);
      res.status(500).json({ error: 'Failed to save category translations' });
    }
  });

  // Import local categories translations from Drupal cache
  router.post('/categories/import-local', authenticateToken, isAdmin, async (req, res) => {
    const { langcode = 'de' } = req.body;
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(langcode)) {
      return res.status(400).json({ error: 'Invalid langcode' });
    }
    const sourcePath = `/var/www/drupalcms/web/sites/default/files/pb_localizer/${langcode}/categories.json`;
    const targetPath = await catTransPath(TRANSLATIONS_DIR, langcode);
    try {
      if (!await fs.pathExists(sourcePath)) return res.status(404).json({ error: 'Source file not found' });
      const sourceData = await fs.readJson(sourcePath);
      let targetData = {};
      if (await fs.pathExists(targetPath)) targetData = await fs.readJson(targetPath);
      await fs.writeJson(targetPath, { ...targetData, ...sourceData }, { spaces: 4 });
      res.json({ success: true, count: Object.keys(sourceData).length });
    } catch (error) {
      console.error('Import categories error:', error);
      res.status(500).json({ error: 'Failed to import categories' });
    }
  });

  return router;
};
