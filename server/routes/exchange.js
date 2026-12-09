'use strict';

/** Datenabgleich zwischen Hubs (lib/dataExchange.js): öffentliches Datenpaket und Einstellungen für Admins. */

const express = require('express');
const fs = require('fs-extra');
const path = require('path');
const exchange = require('../lib/dataExchange');
const { limiter } = require('../lib/limits');

module.exports = (ctx) => {
  const { db, authenticateToken, isAdmin, DATA_DIR, TRANSLATIONS_DIR } = ctx;
  const router = express.Router();
  const admin = [authenticateToken, isAdmin];
  const { outDir, last } = exchange.dirs(DATA_DIR);
  const fail = (res, tag, err) => { console.error(`[exchange] ${tag}:`, err); res.status(500).json({ error: 'Database error' }); };
  // Die Dateien sind groß: je Adresse begrenzen.
  const slow = limiter(120, async () => null, 3600 * 1000);

  async function published(res) {
    const manifest = (await exchange.getSettings(db)).publish ? await exchange.readManifest(outDir) : null;
    if (!manifest) res.status(404).json({ error: 'Dieser Hub stellt kein Datenpaket bereit.' });
    return manifest;
  }

  router.get('/exchange/manifest', async (req, res) => {
    try {
      const manifest = await published(res);
      if (manifest) res.set('Cache-Control', 'no-cache').json(manifest);
    } catch (err) { fail(res, 'GET manifest', err); }
  });

  router.get('/exchange/files/:file', slow, async (req, res) => {
    try {
      const manifest = await published(res);
      if (!manifest) return;
      const entry = manifest.files.find((f) => f.file === req.params.file);
      if (!entry) return res.status(404).json({ error: 'Not found' });
      res.set('Content-Type', 'application/gzip');
      res.sendFile(path.resolve(outDir, entry.file), (err) => { if (err && !res.headersSent) res.status(404).end(); });
    } catch (err) { fail(res, 'GET file', err); }
  });

  async function overview() {
    const manifest = await exchange.readManifest(outDir);
    return {
      settings: await exchange.getSettings(db),
      package: manifest ? { created: manifest.created, bytes: manifest.files.reduce((sum, f) => sum + f.bytes, 0) } : null,
      status: exchange.status(),
      last: await fs.readJson(last).catch(() => null),
    };
  }

  router.get('/admin/exchange', ...admin, async (req, res) => {
    try { res.set('Cache-Control', 'no-store').json(await overview()); } catch (err) { fail(res, 'GET settings', err); }
  });

  router.put('/admin/exchange', ...admin, async (req, res) => {
    try {
      const before = await exchange.getSettings(db);
      let next;
      try { next = await exchange.saveSettings(db, req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
      if (next.publish && !before.publish) exchange.build(db, outDir).catch((e) => console.error('[Abgleich] Datenpaket:', e.message));
      res.json(await overview());
    } catch (err) { fail(res, 'PUT settings', err); }
  });

  router.post('/admin/exchange/run', ...admin, async (req, res) => {
    try {
      if (exchange.status().running) return res.status(409).json({ error: 'Der Abgleich läuft schon.' });
      exchange.run(db, { dataDir: DATA_DIR, translationsDir: TRANSLATIONS_DIR }).catch((e) => console.error('[Abgleich]', e.message));
      res.status(202).json({ success: true });
    } catch (err) { fail(res, 'POST run', err); }
  });

  return router;
};
