const express = require('express');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const { drupalGet } = require('../lib/drupalApi');
const { isAdminUser, isReviewer, isLangcode, isMachineName } = require('../lib/security');
const { cleanHtml, cleanText, cleanAlts } = require('../lib/sanitizeContent');

// Constant-time comparison for the debug shared secret — a plain !== leaks
// timing information proportional to how many leading characters match.
function timingSafeEqualStrings(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Liest eine JSON-Datei tolerant. Eine einzelne beschädigte Datei (z. B. durch
 * einen abgebrochenen oder doppelten Schreibvorgang: gültiges JSON gefolgt von
 * Restmüll) darf nicht den kompletten Import abbrechen.
 * Rückgabe: { data, recovered } oder null, wenn nichts zu retten ist.
 */
async function readJsonTolerant(file) {
  const raw = await fs.readFile(file, 'utf8');
  try {
    return { data: JSON.parse(raw), recovered: false };
  } catch (_) { /* weiter mit Rettungsversuch */ }

  // Erstes vollständiges Top-Level-Objekt per Klammerzählung (string-bewusst) suchen.
  let depth = 0, inStr = false, esc = false, start = -1;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') { if (depth === 0) start = i; depth++; }
    else if (c === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        try {
          return { data: JSON.parse(raw.slice(start, i + 1)), recovered: true };
        } catch (_) { return null; }
      }
    }
  }
  return null;
}

const DETAIL_API = 'https://www.drupal.org/jsonapi/node/project_module';
const DRUPAL_API_TIMEOUT = 15000; // ms — avoid hanging indefinitely on a stalled drupal.org response

module.exports = (ctx) => {
  const {
    db,
    authenticateToken,
    syncStatus,
    syncProjects,
    stopSync,
    recordSyncEvents,
    DATA_DIR,
    METADATA_DIR,
    TRANSLATIONS_DIR,
    fixDrupalUrl
  } = ctx;
  const router = express.Router();
  const adminOnly = (req, res, next) => (isAdminUser(req.user) ? next() : res.status(403).json({ error: 'Admin access required' }));
  const reviewerOnly = (req, res, next) => (isReviewer(req.user) ? next() : res.status(403).json({ error: 'Nur Reviewer und Admins können ein Modul nachladen.' }));

  // Debug middleware
  const requireDebugKey = (req, res, next) => {
    const debugKey = process.env.PB_DEBUG_KEY;
    if (!debugKey) return res.status(403).json({ error: 'Debug endpoint not enabled on this server.' });
    const provided = req.headers['x-pb-debug-key'];
    if (!provided || !timingSafeEqualStrings(provided, debugKey)) {
      return res.status(403).json({ error: 'Invalid or missing debug key.' });
    }
    next();
  };

  // Inspect a module: compare DB state with live Drupal.org data
  router.get('/debug/sync/inspect/:machine_name', requireDebugKey, async (req, res) => {
    const { machine_name } = req.params;
    try {
      const [rows] = await db.execute('SELECT machine_name, title, changed, data FROM projects WHERE machine_name = ?', [machine_name]);
      const dbRow = rows[0] || null;

      const response = await drupalGet(DETAIL_API, { 'filter[field_project_machine_name]': machine_name }, { timeout: DRUPAL_API_TIMEOUT, maxRetries: 2 });
      const item = response.data.data?.[0] || null;

      res.json({
        machine_name,
        db: dbRow ? {
          title: dbRow.title,
          changed: dbRow.changed,
          body_length: (() => { try { const d = JSON.parse(dbRow.data); return (d.attributes?.body?.value || '').length; } catch { return 0; } })(),
          body_summary: (() => { try { const d = JSON.parse(dbRow.data); const b = d.attributes?.body?.value || ''; return b.substring(0, 200); } catch { return ''; } })(),
        } : null,
        drupal_org: item ? {
          title: item.attributes.title,
          changed: item.attributes.changed,
          body_length: (item.attributes.body?.value || '').length,
          body_summary: (item.attributes.body?.value || '').substring(0, 200),
        } : null,
      });
    } catch (error) {
      console.error('[debug sync]', error.message);
      res.status(500).json({ error: 'Request failed' });
    }
  });

  // Force-sync a single module from Drupal.org into DB
  router.post('/debug/sync/force/:machine_name', requireDebugKey, async (req, res) => {
    const { machine_name } = req.params;
    try {
      const query = {
        'filter[field_project_machine_name]': machine_name,
        'include': 'field_module_categories,field_maintenance_status,field_development_status,uid,field_project_images',
      };
      if (!/^[a-z0-9_]{1,128}$/.test(machine_name)) return res.status(400).json({ error: 'Invalid module name' });
      const response = await drupalGet(DETAIL_API, query, { timeout: DRUPAL_API_TIMEOUT, maxRetries: 2 });
      const item = response.data.data?.[0];
      const included = response.data.included || [];

      if (!item) return res.status(404).json({ error: 'Module not found on Drupal.org' });

      const fileMap = {};
      included.forEach(inc => {
        if (inc.type === 'file--file') fileMap[inc.id] = inc.attributes.uri.url;
      });

      if (item.relationships?.field_project_images?.data) {
        item.meta = item.meta || {};
        item.meta.screenshot_urls = item.relationships.field_project_images.data.map(img => ({
          id: img.id, url: fixDrupalUrl(fileMap[img.id]), alt: img.meta?.alt || ''
        })).filter(img => img.url);
      }

      await recordSyncEvents(machine_name, item);
      await fs.writeJson(path.join(METADATA_DIR, `${machine_name}.json`), item);
      await db.execute(
        'INSERT INTO projects (machine_name, title, data, changed) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE title=VALUES(title), data=VALUES(data), changed=VALUES(changed)',
        [machine_name, item.attributes.title || machine_name, JSON.stringify(item), item.attributes.changed || null]
      );

      res.json({
        success: true,
        machine_name,
        title: item.attributes.title,
        changed: item.attributes.changed,
        body_length: (item.attributes.body?.value || '').length,
      });
    } catch (error) {
      console.error('[debug sync]', error.message);
      res.status(500).json({ error: 'Request failed' });
    }
  });

  // Run quick sync for a specific time window and return detailed log
  router.post('/debug/sync/quick', requireDebugKey, async (req, res) => {
    const { days = 7 } = req.body;
    const since = Math.floor((Date.now() - (days * 24 * 60 * 60 * 1000)) / 1000);
    const log = [];
    let page = 0;
    let totalFetched = 0;

    try {
      while (true) {
        const query = {
          'filter[status]': 1,
          'filter[changed][condition][path]': 'changed',
          'filter[changed][condition][operator]': '>',
          'filter[changed][condition][value]': since,
          'sort': '-changed',
          'page[limit]': 50,
          'page[offset]': page * 50,
        };

        const response = await drupalGet(DETAIL_API, query, { timeout: DRUPAL_API_TIMEOUT, maxRetries: 2 });
        const data = response.data.data || [];
        if (page === 0) log.push({ totalOnDrupalOrg: response.data.meta?.count });

        if (data.length === 0) break;

        for (const item of data) {
          const mn = item.attributes.field_project_machine_name;
          if (!mn) continue;
          await recordSyncEvents(mn, item);
          await fs.writeJson(path.join(METADATA_DIR, `${mn}.json`), item);
          await db.execute(
            'INSERT INTO projects (machine_name, title, data, changed) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE title=VALUES(title), data=VALUES(data), changed=VALUES(changed)',
            [mn, item.attributes.title || mn, JSON.stringify(item), item.attributes.changed || null]
          );
          log.push({ machine_name: mn, changed: item.attributes.changed, body_length: (item.attributes.body?.value || '').length });
          totalFetched++;
        }
        page++;
        await new Promise(r => setTimeout(r, 1000));
      }
      res.json({ success: true, since_unix: since, since_date: new Date(since * 1000).toISOString(), pages: page, totalFetched, log });
    } catch (error) {
      console.error('[debug sync]', error.message);
      res.status(500).json({ error: 'Request failed', log, pages: page, totalFetched });
    }
  });

  // Sync a single project details by machine name
  router.post('/sync/project/:machine_name', authenticateToken, reviewerOnly, async (req, res) => {
    // Eingabe wie auf drupal.org: der Teil hinter /project/ (z. B. "dcgi"). Nur Kleinbuchstaben, Ziffern, Unterstrich.
    const machine_name = String(req.params.machine_name || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{1,128}$/.test(machine_name)) {
      return res.status(400).json({ error: 'Ungültiger Projektname. Erlaubt sind Kleinbuchstaben, Ziffern und Unterstriche (z. B. „dcgi“).' });
    }
    try {
      const [knownRows] = await db.execute('SELECT 1 AS x FROM projects WHERE machine_name = ?', [machine_name]);
      const known = knownRows[0];
      const query = {
        'filter[field_project_machine_name]': machine_name,
        'include': 'field_module_categories,field_maintenance_status,field_development_status,uid,field_project_images',
      };

      const response = await drupalGet(DETAIL_API, query, { timeout: DRUPAL_API_TIMEOUT });
      const item = response.data.data[0];
      const included = response.data.included || [];

      if (!item) return res.status(404).json({ error: 'Kein Modul-Projekt mit diesem Namen auf drupal.org (andere Projektarten wie Theme, Rezept oder Distribution sind über die Modul-Schnittstelle nicht abrufbar).' });

      const fileMap = {};
      included.forEach(inc => {
        if (inc.type === 'file--file') fileMap[inc.id] = inc.attributes.uri.url;
      });

      if (item.relationships?.field_project_images?.data) {
        item.meta = item.meta || {};
        item.meta.screenshot_urls = item.relationships.field_project_images.data.map(img => ({
          id: img.id,
          url: fixDrupalUrl(fileMap[img.id]),
          alt: img.meta?.alt || ''
        })).filter(img => img.url);
      }

      await recordSyncEvents(machine_name, item);
      await fs.writeJson(path.join(METADATA_DIR, `${machine_name}.json`), item);
      await db.execute(
        'INSERT INTO projects (machine_name, title, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE title=VALUES(title), data=VALUES(data)',
        [machine_name, item.attributes.title || machine_name, JSON.stringify(item)]
      );

      // Kompatibilität zurückmelden: Ohne Versionsangabe zeigt der Project Browser das Modul nie an.
      const [cvRows] = await db.execute('SELECT semver_min, semver_max FROM projects WHERE machine_name = ?', [machine_name]);
      const cv = cvRows[0];
      res.json({
        success: true,
        title: item.attributes.title,
        machine_name,
        already_known: !!known,
        semver_min: Number(cv?.semver_min || 0),
        semver_max: Number(cv?.semver_max || 0),
      });
    } catch (error) {
      console.error('Failed to sync single project:', error);
      res.status(500).json({ error: 'Failed to sync project' });
    }
  });

  // Get current sync status
  router.get('/sync/status', (req, res) => res.json(syncStatus));

  // Start background sync
  router.post('/sync/start', authenticateToken, adminOnly, async (req, res) => {
    if (syncStatus.active) {
      // Ehrlich melden statt Erfolg vorzutäuschen (Client ignoriert success:false).
      return res.json({ success: false, reason: 'already_running' });
    }
    syncProjects(); // läuft im Hintergrund weiter
    res.json({ success: true });
  });

  // Stop background sync
  router.post('/sync/stop', authenticateToken, adminOnly, (req, res) => {
    stopSync();
    res.json({ success: true });
  });

  // Sync translations from local JSON backup files to the DB
  router.post('/sync/translations', authenticateToken, adminOnly, async (req, res) => {
    try {
      const langcodes = await fs.readdir(TRANSLATIONS_DIR);
      let synced = 0;
      const skipped = [];   // nicht lesbare Dateien (werden gemeldet, nicht importiert)
      const recovered = []; // Dateien, bei denen nur das erste JSON-Objekt gerettet wurde
      for (const langcode of langcodes) {
        const langPath = path.join(TRANSLATIONS_DIR, langcode);
        const stat = await fs.stat(langPath);
        if (!stat.isDirectory()) continue;

        const files = await fs.readdir(langPath);
        for (const file of files) {
          if (!file.endsWith('.json')) continue;
          const machine_name = file.replace('.json', '');
          const parsed = await readJsonTolerant(path.join(langPath, file));
          if (!parsed) {
            skipped.push(`${langcode}/${file}`);
            console.warn(`[sync/translations] übersprungen (unlesbar): ${langcode}/${file}`);
            continue;
          }
          if (parsed.recovered) {
            recovered.push(`${langcode}/${file}`);
            console.warn(`[sync/translations] repariert gelesen (Müll nach JSON): ${langcode}/${file}`);
          }
          const data = parsed.data;

          if (!isMachineName(machine_name) || !isLangcode(langcode)) { skipped.push(`${langcode}/${file}`); continue; }
          const title = cleanText(data.title);
          let summary = '';
          let body = '';
          if (typeof data.body === 'object' && data.body !== null) {
            summary = data.body.summary || '';
            body = data.body.value || '';
          } else {
            summary = data.summary || '';
            body = data.body || '';
          }
          
          summary = cleanHtml(summary);
          body = cleanHtml(body);
          const screenshot_alts = JSON.stringify(cleanAlts(data.screenshot_alts));
          const source_hash = data.source_hash || '';
          const is_reviewed_file = data.is_reviewed === true ? 1 : 0;

          await db.execute(`
            INSERT INTO translations (machine_name, langcode, title, summary, body, screenshot_alts, source_hash, is_reviewed)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              title=VALUES(title),
              summary=VALUES(summary),
              body=VALUES(body),
              screenshot_alts=VALUES(screenshot_alts),
              source_hash=VALUES(source_hash),
              is_reviewed=GREATEST(VALUES(is_reviewed), is_reviewed)
          `, [machine_name, langcode, title, summary, body, screenshot_alts, source_hash, is_reviewed_file]);
          synced++;
        }
      }
      res.json({ success: true, count: synced, skipped, recovered });
    } catch (error) {
      console.error('Translation sync error:', error);
      res.status(500).json({ error: 'Failed to sync translations' });
    }
  });

  // Start quick sync (for recently changed modules)
  router.post('/sync/quick', authenticateToken, adminOnly, (req, res) => {
    if (syncStatus.active) {
      return res.json({ success: false, reason: 'already_running' });
    }
    const days = Math.min(Math.max(Number(req.body?.days) || 7, 1), 3650);
    const since = Math.floor((Date.now() - (days * 24 * 60 * 60 * 1000)) / 1000);
    syncProjects(since); // läuft im Hintergrund weiter
    res.json({ success: true, since_unix: since });
  });

  // Sync priority list of modules from static JSON file
  router.post('/sync/priority', authenticateToken, adminOnly, async (req, res) => {
    const priorityFile = path.join(DATA_DIR, 'drupal11_projects.json');
    if (!await fs.pathExists(priorityFile)) {
      return res.status(404).json({ error: 'Priority list file not found' });
    }

    try {
      console.log(`[${new Date().toISOString()}] Starting priority sync from ${priorityFile}`);
      let machineNames = await fs.readJson(priorityFile);
      if (!Array.isArray(machineNames)) {
        throw new Error('JSON content is not an array');
      }
      
      machineNames = [...new Set(machineNames)];
      
      await db.execute("DELETE FROM priority_projects WHERE list_name = 'drupal11'");
      
      const batchSize = 500;
      for (let i = 0; i < machineNames.length; i += batchSize) {
        const batch = machineNames.slice(i, i + batchSize).map(name => [name, 'drupal11']);
        await db.query('INSERT IGNORE INTO priority_projects (machine_name, list_name) VALUES ?', [batch]);
      }
      
      res.json({ success: true, count: machineNames.length });
    } catch (error) {
      console.error('Priority sync error:', error);
      res.status(500).json({ error: 'Failed to sync priority list' });
    }
  });

  return router;
};
