/**
 * routes/store.js — Redaktionelle Daten für das Modul pb_store
 *
 * GET /store/picks?langcode=de            — Öffentlich: Empfehlungen (Slider) mit Texten der Sprache
 * GET /store/category-texts?langcode=de   — Öffentlich: { uuid: Beschreibung }
 * GET /admin/store/picks                  — Reviewer/Admin: alle Empfehlungen mit Texten aller Sprachen
 * PUT /admin/store/picks                  — Reviewer/Admin: ersetzt die ganze Liste
 * PUT /admin/store/category-texts         — Reviewer/Admin: { langcode, texts: { uuid: Beschreibung } }
 * GET /store/trending?days=7&limit=12     — Öffentlich: Projekte mit dem größten Zuwachs an Installs
 * POST /admin/store/snapshot              — Admin: Messung der Install-Zahlen jetzt starten
 * GET /admin/store/docs-translate/status, POST …/estimate | start | stop — Reviewer/Admin: Massenübersetzung der Anwendungsfälle (Hintergrundauftrag, Schlüssel des Startenden)
 * GET /admin/store/docs-list — Reviewer/Admin: Module mit Stand der Übersetzung in einer Sprache (fehlt, KI, von Hand)
 * POST /admin/store/docs-rewrite-suggest — Reviewer/Admin: Sätze ohne direkte Anrede vorschlagen (speichert nichts)
 * GET/PUT /admin/store/docs/:name[/:lang] — Reviewer/Admin: Anwendungsfälle von Hand übersetzen (source = 'human'; die KI überschreibt sie nie)
 * GET  /store/category-counts?core=&covered=&maintained=&active= — Öffentlich: Module je Kategorie, mit denselben Filtern wie die Liste
 * GET  /store/search?q=&lang=&core=&category=&limit=&offset=  — Öffentlich: Suche (Relevanz vor Beliebtheit), siehe lib/storeSearch.js
 * GET  /store/themes?q=&lang=&core=&sort=&limit=&offset=&cards=1 — Öffentlich: Themes (Liste oder Suche), siehe lib/themes.js
 * POST /admin/store/search-rebuild         — Admin: Suchindex jetzt neu aufbauen (läuft im Hintergrund)
 * GET/PUT /admin/store/search-synonyms      — Reviewer/Admin: Synonyme der Suche lesen bzw. komplett ersetzen
 */

const express = require('express');
const { canEditLanguage } = require('../lib/security');
const agentDocs = require('../lib/agentDocs');
const docsJob = require('../lib/agentDocsJob');
const { addressSql } = require('../lib/germanStyle');
const { suggestRewrites } = require('../lib/agentDocsRewrite');
const { decryptSecret } = require('../lib/secretCrypto');
const {
  normalizePicks, normalizeCategoryTexts, pickTextsFor, isLangcode,
} = require('../lib/storeEditorial');
const { rankTrending } = require('../lib/trending');
const snapshots = require('../lib/installSnapshots');
const storeSearch = require('../lib/storeSearch');
const dependencies = require('../lib/dependencyScraper');
const themes = require('../lib/themes');
const storeTopics = require('../lib/storeTopics');
const storeOrgs = require('../lib/storeOrgs');
const autoPicks = require('../lib/autoPicks');

module.exports = (ctx) => {
  const { db, authenticateToken, isAdmin, isReviewerOrAdmin, snapshotDeps } = ctx;
  const router = express.Router();

  // Öffentlich, aber kurz zwischenspeicherbar: ändert sich nur, wenn ein Admin speichert.
  const publicCache = (res) => res.set('Cache-Control', 'public, max-age=300');
  const langOf = (req) => (isLangcode(String(req.query.langcode || 'en')) ? String(req.query.langcode || 'en') : 'en');

  router.get('/store/picks', async (req, res) => {
    try {
      const [rows] = await db.execute(
        `SELECT p.machine_name, p.banner_url, t.langcode, t.headline, t.text
         FROM store_picks p LEFT JOIN store_pick_texts t ON t.machine_name = p.machine_name
         WHERE p.active = 1 ORDER BY p.position ASC, p.machine_name ASC`,
      );
      const manual = pickTextsFor(rows, langOf(req));
      // Die von Hand gesetzten stehen vorn; die automatischen des Tages füllen bis zur gewünschten Zahl auf.
      const auto = await autoPicks.todaysAuto(db, { manualNames: manual.map((p) => p.machine_name) }).catch((e) => { console.error('[store] auto picks error:', e.message); return []; });
      publicCache(res);
      res.json({ picks: autoPicks.mergeAuto(manual, auto) });
    } catch (err) {
      console.error('[store] GET picks error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/store/category-texts', async (req, res) => {
    const lang = langOf(req);
    try {
      const [rows] = await db.execute(
        'SELECT category_uuid, langcode, description FROM store_category_texts WHERE langcode IN (?, ?) AND description <> ""',
        [lang, 'en'],
      );
      const texts = {};
      // Englisch zuerst, die gewählte Sprache überschreibt. Mit ?exact=1 (Pflege-Oberfläche) gibt es keinen
      // englischen Rückfall, sonst sähe man englische Texte als Texte der Sprache.
      if (req.query.exact !== '1') rows.filter((r) => r.langcode === 'en').forEach((r) => { texts[r.category_uuid] = r.description; });
      rows.filter((r) => r.langcode === lang).forEach((r) => { texts[r.category_uuid] = r.description; });
      // Die Pflege-Oberfläche (exact=1) muss nach dem Speichern sofort den neuen Stand sehen, nicht fünf Minuten lang die alte Antwort aus dem Zwischenspeicher des Browsers.
      if (req.query.exact === '1') res.set('Cache-Control', 'no-cache'); else publicCache(res);
      res.json(texts);
    } catch (err) {
      console.error('[store] GET category-texts error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/admin/store/picks', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try {
      const [rows] = await db.execute(
        `SELECT p.machine_name, p.position, p.banner_url, p.active, t.langcode, t.headline, t.text
         FROM store_picks p LEFT JOIN store_pick_texts t ON t.machine_name = p.machine_name
         ORDER BY p.position ASC, p.machine_name ASC`,
      );
      const picks = new Map();
      for (const row of rows) {
        const pick = picks.get(row.machine_name) || {
          machine_name: row.machine_name, banner_url: row.banner_url, active: !!row.active, texts: {},
        };
        if (row.langcode) pick.texts[row.langcode] = { headline: row.headline, text: row.text };
        picks.set(row.machine_name, pick);
      }
      res.json({ picks: [...picks.values()] });
    } catch (err) {
      console.error('[store] GET admin picks error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.put('/admin/store/picks', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const result = normalizePicks(req.body && req.body.picks);
    if (!result.ok) return res.status(400).json({ error: result.error });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('DELETE FROM store_picks'); // Texte folgen per ON DELETE CASCADE
      for (const pick of result.picks) {
        await conn.execute(
          'INSERT INTO store_picks (machine_name, position, banner_url, active) VALUES (?, ?, ?, ?)',
          [pick.machine_name, pick.position, pick.banner_url, pick.active],
        );
        for (const [lang, t] of Object.entries(pick.texts)) {
          await conn.execute(
            'INSERT INTO store_pick_texts (machine_name, langcode, headline, text) VALUES (?, ?, ?, ?)',
            [pick.machine_name, lang, t.headline, t.text],
          );
        }
      }
      await conn.commit();
      res.json({ ok: true, count: result.picks.length });
    } catch (err) {
      await conn.rollback();
      console.error('[store] PUT picks error:', err);
      res.status(500).json({ error: 'Database error' });
    } finally {
      conn.release();
    }
  });

  router.put('/admin/store/category-texts', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const result = normalizeCategoryTexts(req.body && req.body.langcode, req.body && req.body.texts);
    if (!result.ok) return res.status(400).json({ error: result.error });
    try {
      for (const [uuid, description] of Object.entries(result.texts)) {
        if (description === '') {
          await db.execute('DELETE FROM store_category_texts WHERE category_uuid = ? AND langcode = ?', [uuid, result.langcode]);
        } else {
          await db.execute(
            `INSERT INTO store_category_texts (category_uuid, langcode, description) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE description = VALUES(description)`,
            [uuid, result.langcode, description],
          );
        }
      }
      res.json({ ok: true, count: Object.keys(result.texts).length });
    } catch (err) {
      console.error('[store] PUT category-texts error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Suche: liefert nur Kurznamen mit Rang; die Anzeigedaten holt das Modul wie bisher von drupal.org.
  router.get('/store/search', async (req, res) => {
    const q = String(req.query.q || '').slice(0, 100);
    try {
      // Ohne Suchwort: Liste einer Kategorie (oder aller Module) nach Beliebtheit, Anlagedatum oder Titel.
      // Filter: ?covered=1&maintained=1&active=1 (Sicherheitsabdeckung, gepflegt, in aktiver Entwicklung); fehlend = aus.
      const flags = Object.fromEntries(storeSearch.FILTER_COLUMNS.map((c) => [c, req.query[c] === '1']));
      // ?org=<Nummer> beschränkt auf die Module einer Unterstützer-Organisation.
      const org = String(req.query.org || '');
      // ?topic=<Stichwort> beschränkt auf die Module mit diesem Stichwort.
      const topic = String(req.query.topic || '');
      const out = q.trim() === ''
        ? await storeSearch.browse(db, { core: req.query.core, category: String(req.query.category || ''), sort: String(req.query.sort || 'popular'), limit: req.query.limit, offset: req.query.offset, flags, org, topic })
        : await storeSearch.search(db, {
          q, lang: isLangcode(String(req.query.lang || '')) ? String(req.query.lang) : langOf(req), core: req.query.core, category: String(req.query.category || ''),
          limit: req.query.limit, offset: req.query.offset, flags, org, topic, sort: String(req.query.sort || ''),
        });
      // Die Antwort nennt den Filter: so merkt das Modul, ob der Hub ihn kennt.
      if (org) out.org = storeOrgs.orgNumber(org);
      if (topic) out.topic = storeTopics.keyword(topic);
      res.set('Cache-Control', 'public, max-age=60');
      // Auf Wunsch gleich die Daten für die Karten mitschicken (ersparen dem Modul die Anfrage an drupal.org).
      if (String(req.query.cards || '') === '1' && out.results.length) {
        const items = await storeSearch.cardItems(db, out.results.map((r) => r.machine_name));
        out.results = out.results.map((r) => ({ ...r, item: items[r.machine_name] || null }));
      }
      res.json({ query: q, ...out });
    } catch (err) {
      console.error('[store] GET search error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Themes: ohne ?q= eine Liste (sort=popular|new|az|updated), mit ?q= die Suche. Filter wie bei den Modulen
  // (?covered=1&maintained=1&active=1, ?core=11004000), ?cards=1 schickt die Kartendaten samt Bildern mit,
  // ?org=<Nummer> beschränkt auf die Themes einer Unterstützer-Organisation.
  router.get('/store/themes', async (req, res) => {
    const q = String(req.query.q || '').slice(0, 100);
    const org = req.query.org ? String(storeOrgs.orgNumber(req.query.org) || '') : '';
    try {
      const flags = Object.fromEntries(storeSearch.FILTER_COLUMNS.map((c) => [c, req.query[c] === '1']));
      const out = await themes.search(db, {
        q, lang: isLangcode(String(req.query.lang || '')) ? String(req.query.lang) : langOf(req), core: req.query.core,
        sort: String(req.query.sort || 'popular'), limit: req.query.limit, offset: req.query.offset, flags,
        org,
      });
      if (String(req.query.cards || '') === '1' && out.results.length) {
        const items = await themes.cardItems(db, out.results.map((r) => r.machine_name));
        out.results = out.results.map((r) => ({ ...r, item: items[r.machine_name] || null }));
      }
      publicCache(res);
      // Mit ?org= sagt die Antwort, dass der Filter angewendet wurde (ein älterer Hub kennt ihn nicht und liefert alle Themes).
      res.json({ query: q, ...out, ...(org ? { org: Number(org) } : {}) });
    } catch (err) {
      console.error('[store] GET themes error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Erweiterungen: Module, die ?module=… benötigen (auch über ein Untermodul) oder die ihm zugeordnet sind, meistgenutzte zuerst.
  // ?kind=requires|ecosystem beschränkt auf eine Art.
  // ?core=11004000&limit=24&offset=0&cards=1 (Kartendaten wie bei der Suche)
  router.get('/store/extensions', async (req, res) => {
    const module = String(req.query.module || '');
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(module)) return res.status(400).json({ error: 'module fehlt' });
    try {
      const out = await dependencies.extensionsOf(db, { module, core: req.query.core, limit: req.query.limit, offset: req.query.offset, kind: String(req.query.kind || '') });
      if (String(req.query.cards || '') === '1' && out.results.length) {
        const items = await storeSearch.cardItems(db, out.results.map((r) => r.machine_name));
        out.results = out.results.map((r) => ({ ...r, item: items[r.machine_name] || null }));
      }
      publicCache(res);
      res.json({ module, ...out });
    } catch (err) {
      console.error('[store] GET extensions error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Stichwörter nach Eingabe (?q=…&core=…&limit=5), nur solche, die mehrere Module teilen.
  router.get('/store/topics', async (req, res) => {
    try {
      publicCache(res);
      res.json({ topics: await storeTopics.suggest(db, { q: String(req.query.q || ''), core: req.query.core, limit: req.query.limit }) });
    } catch (err) {
      console.error('[store] GET topics error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Unterstützer-Organisationen nach Namen (?q=…&core=…&limit=5) und eine einzelne mit der Zahl ihrer Module.
  router.get('/store/orgs', async (req, res) => {
    try {
      publicCache(res);
      res.json({ organizations: await storeOrgs.suggest(db, { q: String(req.query.q || ''), core: req.query.core, limit: req.query.limit }) });
    } catch (err) {
      console.error('[store] GET orgs error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/store/orgs/:id', async (req, res) => {
    try {
      const org = await storeOrgs.one(db, req.params.id, { core: req.query.core });
      if (!org) return res.status(404).json({ error: 'Organisation nicht gefunden.' });
      publicCache(res);
      res.json({ organization: org });
    } catch (err) {
      console.error('[store] GET org error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Zahl der Module je Kategorie, mit denselben Filtern wie die Liste: ?core=11000000&covered=1&maintained=1&active=1
  router.get('/store/category-counts', async (req, res) => {
    try {
      const flags = Object.fromEntries(storeSearch.FILTER_COLUMNS.map((c) => [c, req.query[c] === '1']));
      const counts = await storeSearch.categoryCounts(db, { core: req.query.core, flags });
      publicCache(res);
      res.json({ counts });
    } catch (err) {
      console.error('[store] GET category-counts error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Anwendungsfälle und Stichwörter (Quelle: Drupal-AI/agent-module-documentation, MIT; von KI erzeugt, nicht gegengelesen).
  // Ohne Übersetzung in der gewählten Sprache kommen die englischen Texte; "lang" sagt, in welcher Sprache sie sind.
  router.get('/store/docs', async (req, res) => {
    const names = [...new Set(String(req.query.names || '').split(',').map((n) => n.trim()).filter((n) => agentDocs.NAME_RE.test(n)))].slice(0, 50);
    const lang = langOf(req);
    if (!names.length) return res.status(400).json({ error: 'names fehlt' });
    try {
      const marks = names.map(() => '?').join(',');
      const [rows] = await db.execute(`SELECT machine_name, version, short_summary, use_cases, keywords, source_commit FROM store_module_docs WHERE machine_name IN (${marks})`, names);
      let trans = new Map();
      if (lang !== 'en') {
        const [t] = await db.execute(`SELECT machine_name, keywords, use_cases FROM store_module_docs_i18n WHERE lang = ? AND machine_name IN (${marks})`, [lang, ...names]);
        trans = new Map(t.map((r) => [r.machine_name, r]));
      }
      const list = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
      const docs = {};
      for (const r of rows) {
        const tr = trans.get(r.machine_name);
        const translatedCases = tr && list(tr.use_cases).length ? list(tr.use_cases) : null;
        docs[r.machine_name] = {
          version: r.version,
          summary: r.short_summary || '',
          use_cases: translatedCases || list(r.use_cases),
          use_cases_lang: translatedCases ? lang : 'en',
          keywords: tr && list(tr.keywords).length ? list(tr.keywords) : list(r.keywords),
        };
      }
      // Für eine einzelne Modulseite: die Stichwörter, nach denen gefiltert werden kann (immer englisch).
      if (names.length === 1 && docs[names[0]]) docs[names[0]].topics = await storeTopics.ofModule(db, names[0], { core: req.query.core });
      publicCache(res);
      res.json({
        docs,
        source: { name: 'agent-module-documentation', url: 'https://github.com/Drupal-AI/agent-module-documentation', author: 'Marcus Johansson', license: 'MIT', ai_generated: true },
      });
    } catch (err) {
      console.error('[store] GET docs error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Massenübersetzung der Anwendungsfälle: ein Hintergrundauftrag mit dem Google-AI-Schlüssel dessen, der ihn startet.
  const docsLang = (v) => (isLangcode(String(v || '')) ? String(v) : null);
  const docsAuth = [authenticateToken, isReviewerOrAdmin];
  const docsRequest = (req) => {
    const lang = docsLang(req.body && req.body.langcode);
    const top = Math.min(Math.max(parseInt(req.body && req.body.top, 10) || 100, 1), 20000);
    return { lang: lang && lang !== 'en' ? lang : null, top, redo: !!(req.body && req.body.redo), mode: req.body && req.body.mode === 'rewrite' ? 'rewrite' : 'translate' };
  };
  const userKey = async (req) => {
    const [rows] = await db.execute('SELECT google_ai_key FROM users WHERE id = ?', [req.user.id]);
    return rows[0] ? decryptSecret(rows[0].google_ai_key) : null;
  };
  router.get('/admin/store/docs-translate/status', ...docsAuth, async (req, res) => {
    const lang = docsLang(req.query.lang);
    try {
      let coverage = null;
      if (lang && lang !== 'en') {
        const [[total]] = await db.execute('SELECT COUNT(*) AS n FROM store_module_docs');
        const [[have]] = await db.execute("SELECT COUNT(*) AS n, COALESCE(SUM(source = 'human'), 0) AS human FROM store_module_docs_i18n WHERE lang = ?", [lang]);
        coverage = { lang, docs: Number(total.n), translated: Number(have.n), human: Number(have.human) };
      }
      if (coverage && lang === 'de') {
        const [[open]] = await db.execute(`SELECT COUNT(*) AS n FROM store_module_docs_i18n WHERE lang = ? AND source = 'ai' AND ${addressSql('use_cases')}`, [lang]);
        coverage.address = Number(open.n);
      }
      res.set('Cache-Control', 'no-cache');
      res.json({ job: docsJob.status(), coverage, hasKey: !!(await userKey(req)) });
    } catch (err) {
      console.error('[store] docs-translate status error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });
  router.post('/admin/store/docs-translate/estimate', ...docsAuth, async (req, res) => {
    const r = docsRequest(req);
    if (!r.lang) return res.status(400).json({ error: 'Sprache ungültig' });
    try {
      res.json(r.mode === 'rewrite'
        ? await docsJob.estimateRewrite(db, await docsJob.listToRewrite(db, r), r.lang)
        : await docsJob.estimateFor(db, await docsJob.listToTranslate(db, r)));
    } catch (err) {
      console.error('[store] docs-translate estimate error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });
  router.post('/admin/store/docs-translate/start', ...docsAuth, async (req, res) => {
    const r = docsRequest(req);
    if (!r.lang) return res.status(400).json({ error: 'Sprache ungültig' });
    if (!canEditLanguage(req.user, r.lang)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });
    try {
      const apiKey = await userKey(req);
      if (!apiKey) return res.status(400).json({ error: 'In Ihrem Profil fehlt der Google-AI-Schlüssel.' });
      const list = r.mode === 'rewrite' ? await docsJob.listToRewrite(db, r) : await docsJob.listToTranslate(db, r);
      if (!list.length) return res.json({ started: false, reason: 'nothing' });
      if (!docsJob.start(db, { userId: req.user.id, apiKey, lang: r.lang, list, mode: r.mode })) return res.status(409).json({ error: 'Es läuft schon eine Übersetzung.' });
      res.json({ started: true, total: list.length });
    } catch (err) {
      console.error('[store] docs-translate start error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });
  router.post('/admin/store/docs-translate/stop', ...docsAuth, (req, res) => res.json({ stopping: docsJob.stop() }));

  // Anwendungsfälle von Hand übersetzen: Original und Übersetzung lesen, Übersetzung speichern (source = 'human').
  // Die Module mit Anwendungsfällen und dem Stand ihrer Übersetzung in einer Sprache (Liste für den Editor im Store-Bereich).
  router.get('/admin/store/docs-list', ...docsAuth, async (req, res) => {
    const lang = docsLang(req.query.lang);
    if (!lang || lang === 'en') return res.status(400).json({ error: 'lang ungültig' });
    const state = ['missing', 'ai', 'human', 'address'].includes(req.query.state) ? req.query.state : 'all';
    const q = String(req.query.q || '').trim().slice(0, 60);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    try {
      const where = [];
      const params = [lang];
      if (state === 'missing') where.push('i.machine_name IS NULL');
      else if (state === 'address') where.push(addressSql('i.use_cases'));
      else if (state !== 'all') { where.push('i.source = ?'); params.push(state); }
      if (q) { where.push('d.machine_name LIKE ?'); params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`); }
      const from = `FROM store_module_docs d LEFT JOIN store_module_docs_i18n i ON i.machine_name = d.machine_name AND i.lang = ?
        LEFT JOIN store_search_meta m ON m.machine_name = d.machine_name ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
      const [[total]] = await db.execute(`SELECT COUNT(*) AS n ${from}`, params);
      const [rows] = await db.execute(
        `SELECT d.machine_name, COALESCE(m.installs, 0) AS installs, i.source, i.translated_at ${from}
         ORDER BY COALESCE(m.installs, 0) DESC, d.machine_name ASC LIMIT ${limit} OFFSET ${offset}`, params);
      res.set('Cache-Control', 'no-cache');
      res.json({
        total: Number(total.n), lang,
        items: rows.map((r) => ({ machine_name: r.machine_name, installs: Number(r.installs), state: r.source || 'missing', translated_at: r.translated_at || null })),
      });
    } catch (err) {
      console.error('[store] GET admin docs-list error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/admin/store/docs/:name', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const name = String(req.params.name || '');
    const lang = docsLang(req.query.lang);
    if (!agentDocs.NAME_RE.test(name) || !lang) return res.status(400).json({ error: 'name oder lang ungültig' });
    try {
      const [src] = await db.execute('SELECT version, short_summary, use_cases, keywords FROM store_module_docs WHERE machine_name = ?', [name]);
      if (!src.length) return res.status(404).json({ error: 'Keine Doku zu diesem Modul' });
      const [tr] = await db.execute('SELECT keywords, use_cases, source, translated_at FROM store_module_docs_i18n WHERE machine_name = ? AND lang = ?', [name, lang]);
      const list = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
      res.set('Cache-Control', 'no-cache');
      res.json({
        machine_name: name, lang, version: src[0].version, summary: src[0].short_summary || '',
        source: { keywords: list(src[0].keywords), use_cases: list(src[0].use_cases) },
        translation: tr.length ? { keywords: list(tr[0].keywords), use_cases: list(tr[0].use_cases), source: tr[0].source, translated_at: tr[0].translated_at } : null,
      });
    } catch (err) {
      console.error('[store] GET admin docs error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Vorschläge ohne direkte Anrede für die Sätze, die gerade im Editor stehen. Gespeichert wird nichts.
  router.post('/admin/store/docs-rewrite-suggest', ...docsAuth, async (req, res) => {
    const cases = req.body && req.body.use_cases;
    if (!Array.isArray(cases) || !cases.length || cases.length > 60 || cases.some((c) => typeof c !== 'string' || c.length > 300)) {
      return res.status(400).json({ error: 'use_cases ungültig' });
    }
    try {
      const apiKey = await userKey(req);
      if (!apiKey) return res.status(400).json({ error: 'In Ihrem Profil fehlt der Google-AI-Schlüssel.' });
      res.json({ suggestions: await suggestRewrites(cases, docsJob.geminiCall(apiKey)) });
    } catch (err) {
      console.error('[store] docs-rewrite-suggest error:', err.message);
      const code = err.response && err.response.status;
      res.status(502).json({ error: code === 429 ? 'Das Limit des Google-AI-Schlüssels ist erreicht. Später fortsetzen.' : 'Die KI hat keinen brauchbaren Vorschlag geliefert.' });
    }
  });

  router.put('/admin/store/docs/:name/:lang', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const name = String(req.params.name || '');
    const lang = docsLang(req.params.lang);
    if (!agentDocs.NAME_RE.test(name) || !lang || lang === 'en') return res.status(400).json({ error: 'name oder lang ungültig' });
    if (!canEditLanguage(req.user, lang)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });
    try {
      const [src] = await db.execute('SELECT use_cases, keywords FROM store_module_docs WHERE machine_name = ?', [name]);
      if (!src.length) return res.status(404).json({ error: 'Keine Doku zu diesem Modul' });
      let out;
      try {
        out = agentDocs.validateTranslation(req.body, JSON.parse(src[0].keywords || '[]').length, JSON.parse(src[0].use_cases || '[]').length);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      await db.execute(
        `REPLACE INTO store_module_docs_i18n (machine_name, lang, keywords, use_cases, source, translated_by, translated_at)
         VALUES (?, ?, ?, ?, 'human', ?, NOW())`, [name, lang, JSON.stringify(out.keywords), JSON.stringify(out.useCases), req.user && req.user.id ? req.user.id : null]);
      res.json({ success: true });
    } catch (err) {
      console.error('[store] PUT admin docs error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Automatische Empfehlungen: Einstellungen, Vorschau der heutigen Auswahl, neu würfeln.
  router.get('/admin/store/auto-picks', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try {
      const settings = await autoPicks.getSettings(db);
      const [manualRows] = await db.execute('SELECT machine_name FROM store_picks WHERE active = 1');
      const manualNames = manualRows.map((r) => r.machine_name);
      const names = await autoPicks.todaysAuto(db, { manualNames });
      let today = [];
      if (names.length) {
        const marks = names.map(() => '?').join(',');
        const [info] = await db.execute(`SELECT machine_name, JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.title')) AS title FROM projects WHERE machine_name IN (${marks})`, names);
        const titles = new Map(info.map((r) => [r.machine_name, r.title]));
        today = names.map((n) => ({ machine_name: n, title: titles.get(n) || n }));
      }
      res.json({ settings: { ...settings, reroll: undefined }, manual: manualNames.length, today });
    } catch (err) {
      console.error('[store] GET auto-picks error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.put('/admin/store/auto-picks', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try {
      res.json({ settings: await autoPicks.saveSettings(db, req.body, req.user.id) });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });

  router.post('/admin/store/auto-picks/reroll', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try { await autoPicks.reroll(db); res.json({ ok: true }); } catch (err) {
      console.error('[store] POST auto-picks reroll error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.get('/admin/store/search-status', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try {
      const [[m]] = await db.execute('SELECT COUNT(*) AS modules, MAX(built_at) AS built_at FROM store_search_meta');
      res.json({ ...m, ...storeSearch.status() });
    } catch (err) {
      console.error('[store] GET search-status error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Synonyme: Suchwort einer Sprache → weitere Wörter (meist englische Modulnamen und Fachbegriffe).
  router.get('/admin/store/search-synonyms', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try {
      const [rows] = await db.execute('SELECT lang, term, expansion FROM store_search_synonyms ORDER BY lang, term');
      res.json({ synonyms: rows });
    } catch (err) {
      console.error('[store] GET search-synonyms error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.put('/admin/store/search-synonyms', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const list = Array.isArray(req.body && req.body.synonyms) ? req.body.synonyms : null;
    if (!list || list.length > 2000) return res.status(400).json({ error: 'synonyms must be a list of at most 2000 entries' });
    const clean = [];
    for (const r of list) {
      const lang = String((r && r.lang) || '');
      const term = String((r && r.term) || '').trim().toLowerCase();
      const expansion = String((r && r.expansion) || '').trim();
      if (!isLangcode(lang) || !term || term.length > 60 || !expansion || expansion.length > 255) {
        return res.status(400).json({ error: `invalid entry: ${JSON.stringify(r).slice(0, 80)}` });
      }
      clean.push([lang, term, expansion]);
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('DELETE FROM store_search_synonyms');
      for (const row of clean) await conn.execute('INSERT IGNORE INTO store_search_synonyms (lang, term, expansion) VALUES (?, ?, ?)', row);
      await conn.commit();
      res.json({ ok: true, count: clean.length });
    } catch (err) {
      await conn.rollback();
      console.error('[store] PUT search-synonyms error:', err);
      res.status(500).json({ error: 'Database error' });
    } finally {
      conn.release();
    }
  });

  router.post('/admin/store/search-rebuild', authenticateToken, isAdmin, (req, res) => {
    const started = !storeSearch.status().running;
    if (started) storeSearch.rebuildInBackground(db, 'Admin');
    res.status(started ? 202 : 200).json({ started, running: true });
  });

  router.get('/store/trending', async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 60);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);
    try {
      const [[latest]] = await db.execute('SELECT MAX(day) AS day FROM project_install_snapshots');
      if (!latest.day) return res.json({ ready: false, trending: [] });
      // Basis: die letzte Messung, die mindestens `days` Tage zurückliegt; sonst die älteste vorhandene.
      const [[older]] = await db.execute(
        'SELECT MAX(day) AS day FROM project_install_snapshots WHERE day <= DATE_SUB(?, INTERVAL ? DAY)', [latest.day, days]);
      let baseline = older.day;
      if (!baseline) {
        const [[oldest]] = await db.execute('SELECT MIN(day) AS day FROM project_install_snapshots');
        baseline = oldest.day;
      }
      const fmt = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
      if (!baseline || fmt(baseline) === fmt(latest.day)) {
        return res.json({ ready: false, as_of: fmt(latest.day), trending: [] });
      }
      const [rows] = await db.execute(
        `SELECT n.machine_name, n.installs AS installs_now, o.installs AS installs_then
         FROM project_install_snapshots n
         LEFT JOIN project_install_snapshots o ON o.machine_name = n.machine_name AND o.day = ?
         WHERE n.day = ?`,
        [fmt(baseline), fmt(latest.day)],
      );
      const spanDays = Math.round((Date.parse(fmt(latest.day)) - Date.parse(fmt(baseline))) / 86400000);
      publicCache(res);
      res.json({ ready: true, as_of: fmt(latest.day), since: fmt(baseline), days: spanDays, trending: rankTrending(rows, { limit }) });
    } catch (err) {
      console.error('[store] GET trending error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  });

  router.post('/admin/store/snapshot', authenticateToken, isAdmin, async (req, res) => {
    if (snapshots.isRunning()) return res.status(409).json({ error: 'A measurement is already running' });
    // Läuft im Hintergrund: die Messung dauert einige Minuten.
    snapshots.runSnapshot(db, snapshotDeps).then(
      (r) => console.log('[Snapshots] manuell:', JSON.stringify(r)),
      (e) => console.error('[Snapshots] manuell fehlgeschlagen:', e.message),
    );
    res.status(202).json({ ok: true });
  });

  return router;
};
