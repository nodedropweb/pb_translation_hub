/**
 * routes/storeData.js — Sprachunabhängige Projekt-Metadaten für pb_store (siehe STORE_DATA.md)
 *
 * Öffentlich:
 *   GET    /store/projects?names=a,b&langcode=de     — Bündel je Projekt (Maintainer, Unterstützer, Links, Kurztext)
 * Reviewer und Admins:
 *   GET    /admin/store/people?search=&limit=        — Personen
 *   PUT    /admin/store/people/:username             — Person anlegen/ändern
 *   GET    /admin/store/orgs?search=&limit=          — Organisationen
 *   POST   /admin/store/orgs                         — Organisation anlegen
 *   PUT    /admin/store/orgs/:id                     — Organisation ändern
 *   GET    /admin/store/projects/:name               — Alles zu einem Projekt (zum Bearbeiten)
 *   PUT    /admin/store/projects/:name               — Projekt speichern (nur die mitgeschickten Teile)
 *   GET    /admin/store/coverage?limit=200           — Was fehlt bei den beliebtesten Projekten?
 *   GET    /admin/store/scrape-status                — Maintainer-Automatik: an/aus, läuft, letzter Lauf, ausstehend
 * Nur Admins:
 *   POST   /admin/store/scrape-maintainers           — Lauf von Hand starten ({limit})
 *   POST   /admin/store/people/:username/refresh     — Profil (Name, Bild) neu lesen
 *   POST   /store/people/:username/broken-picture    — öffentlich: ein Modul meldet ein Bild, das nicht lädt ({picture_url})
 *   DELETE /admin/store/people/:username, DELETE /admin/store/orgs/:id
 */

const { suggestSupporters } = require('../lib/supporterSuggestions');
const express = require('express');
const scraper = require('../lib/maintainerScraper');
const orgScraper = require('../lib/orgScraper');
const resourceMonitor = require('../lib/resourceMonitor');
const scrapeSettings = require('../lib/scrapeSettings');
const push = require('../lib/push');
const dailyReport = require('../lib/dailyReport');
const progress = require('../lib/progress');
const runControl = require('../lib/runControl');
const themes = require('../lib/themes');
const dependencies = require('../lib/dependencyScraper');
const rateLimit = require('express-rate-limit');
const profiles = require('../lib/profileRefresh');
const { summarize } = require('../lib/storeRatings');
const { estimateRemainingSeconds } = require('../lib/progressEstimate');
const { isMachineName, isLangcode } = require('../lib/storeEditorial');
const {
  normalizePerson, normalizeOrg, normalizeProjectEdit, buildBundle, classifyCoverage, isUsername, parseSources, URL_FIELDS,
} = require('../lib/storeProjectData');

module.exports = (ctx) => {
  const { db, authenticateToken, isReviewerOrAdmin, isAdmin, scrapeDeps } = ctx;
  const router = express.Router();
  const editor = [authenticateToken, isReviewerOrAdmin];
  const intParam = (v, def, min, max) => Math.min(Math.max(parseInt(v, 10) || def, min), max);
  const fail = (res, tag, err) => { console.error(`[storeData] ${tag}:`, err); res.status(500).json({ error: 'Database error' }); };

  /** Liest Personen, Organisationen, Meta und Texte für mehrere Projekte in vier Abfragen. */
  async function loadProjects(names) {
    const marks = names.map(() => '?').join(', ');
    const [metaRows] = await db.execute(`SELECT * FROM store_project_meta WHERE machine_name IN (${marks})`, names);
    const [peopleRows] = await db.execute(
      `SELECT pp.machine_name, p.username, p.display_name, p.profile_url, p.picture_url
       FROM store_project_people pp JOIN store_people p ON p.username = pp.username
       WHERE pp.machine_name IN (${marks}) ORDER BY pp.machine_name, pp.position, p.display_name`, names);
    const [orgRows] = await db.execute(
      `SELECT po.machine_name, o.id, o.name, o.url, o.logo_url, o.description, o.headquarters, o.homepage_url
       FROM store_project_orgs po JOIN store_organizations o ON o.id = po.org_id
       WHERE po.machine_name IN (${marks}) ORDER BY po.machine_name, po.position, o.name`, names);
    const [textRows] = await db.execute(`SELECT machine_name, langcode, tagline FROM store_project_texts WHERE machine_name IN (${marks}) AND tagline <> ''`, names);
    const [ratingRows] = await db.execute(
      `SELECT machine_name, COUNT(*) AS count, AVG(stars) AS average FROM store_ratings
       WHERE hidden = 0 AND machine_name IN (${marks}) GROUP BY machine_name`, names);
    const ratings = summarize(ratingRows.map((r) => ({ machine_name: r.machine_name, count: Number(r.count), average: Number(r.average) })));
    const by = {};
    for (const n of names) by[n] = { meta: null, people: [], orgs: [], texts: {}, rating: ratings[n] || null };
    metaRows.forEach((r) => { by[r.machine_name].meta = r; });
    peopleRows.forEach((r) => by[r.machine_name].people.push(r));
    orgRows.forEach((r) => by[r.machine_name].orgs.push(r));
    textRows.forEach((r) => { by[r.machine_name].texts[r.langcode] = r.tagline; });
    return by;
  }

  router.get('/store/projects', async (req, res) => {
    const names = [...new Set(String(req.query.names || '').split(',').map((s) => s.trim()).filter(Boolean))];
    if (!names.length || names.length > 50 || !names.every(isMachineName)) return res.status(400).json({ error: 'names: 1 to 50 valid machine names' });
    const lang = isLangcode(String(req.query.langcode || 'en')) ? String(req.query.langcode || 'en') : 'en';
    try {
      const data = await loadProjects(names);
      const projects = names
        .filter((n) => data[n].meta || data[n].people.length || data[n].orgs.length || Object.keys(data[n].texts).length || data[n].rating)
        .map((n) => buildBundle(n, data[n], lang));
      res.set('Cache-Control', 'public, max-age=300');
      res.json({ projects });
    } catch (err) { fail(res, 'GET projects', err); }
  });

  // ── Personen ───────────────────────────────────────────────────────────────
  router.get('/admin/store/people', ...editor, async (req, res) => {
    const search = String(req.query.search || '').trim();
    const limit = intParam(req.query.limit, 50, 1, 200);
    try {
      const like = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      const [rows] = await db.execute(
        `SELECT p.*, (SELECT COUNT(*) FROM store_project_people pp WHERE pp.username = p.username) AS projects
         FROM store_people p WHERE ? = '' OR p.display_name LIKE ? OR p.username LIKE ?
         ORDER BY p.display_name ASC LIMIT ${limit}`, [search, like, like]);
      res.json({ people: rows });
    } catch (err) { fail(res, 'GET people', err); }
  });

  router.put('/admin/store/people/:username', ...editor, async (req, res) => {
    const r = normalizePerson({ ...req.body, username: req.params.username });
    if (!r.ok) return res.status(400).json({ error: r.error });
    const p = r.person;
    try {
      await db.execute(
        `INSERT INTO store_people (username, display_name, profile_url, picture_url, source, locked, updated_by)
         VALUES (?, ?, ?, ?, 'manual', ?, ?)
         ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), profile_url = VALUES(profile_url),
           picture_url = VALUES(picture_url), source = 'manual', locked = VALUES(locked), updated_by = VALUES(updated_by)`,
        [p.username, p.display_name, p.profile_url, p.picture_url, p.locked, req.user.id]);
      const [[row]] = await db.execute('SELECT * FROM store_people WHERE username = ?', [p.username]);
      res.json(row);
    } catch (err) { fail(res, 'PUT person', err); }
  });

  // Profil einer Person sofort neu lesen. Läuft gerade ein Lauf, wird sie nur vorgemerkt (nie zwei Abrufströme).
  router.post('/admin/store/people/:username/refresh', ...editor, async (req, res) => {
    if (!isUsername(req.params.username)) return res.status(400).json({ error: 'invalid username' });
    try {
      const [[person]] = await db.execute('SELECT username, uid, source, locked FROM store_people WHERE username = ?', [req.params.username]);
      if (!person) return res.status(404).json({ error: 'Not found' });
      if (person.source !== 'scraped' || Number(person.locked)) return res.json({ status: 'manual' });
      if (scraper.isRunning() || orgScraper.isRunning() || profiles.isRunning()) {
        await db.execute('UPDATE store_people SET refresh_requested_at = NOW(), updated_at = updated_at WHERE username = ?', [person.username]);
        return res.json({ status: 'queued' });
      }
      const status = await profiles.refreshPerson(db, scrapeDeps, person);
      const [[row]] = await db.execute('SELECT * FROM store_people WHERE username = ?', [person.username]);
      return res.json({ status, person: row });
    } catch (err) {
      if (err && err.blocked) return res.status(503).json({ error: 'drupal.org bremst den Hub gerade. Bitte später erneut versuchen.' });
      return fail(res, 'POST person refresh', err);
    }
  });

  // Öffentlich: ein Modul meldet ein Profilbild, das nicht lädt. Gespeichert wird nur die Vormerkung; die Antwort ist
  // immer gleich, damit sich nichts abfragen lässt.
  const reportLimits = { windowMs: 60 * 60 * 1000, standardHeaders: true, legacyHeaders: false };
  const perAddress = rateLimit({ ...reportLimits, validate: true, limit: 60, message: { error: 'Too many reports from this address.' } });
  const overall = rateLimit({ ...reportLimits, validate: false, limit: 1000, keyGenerator: () => 'all', message: { error: 'Too many reports right now.' } });
  router.post('/store/people/:username/broken-picture', perAddress, overall, async (req, res) => {
    const url = req.body && typeof req.body.picture_url === 'string' ? req.body.picture_url : '';
    if (!isUsername(req.params.username) || !url.startsWith('https://www.drupal.org/files/') || url.length > 500) {
      return res.status(400).json({ error: 'invalid report' });
    }
    try {
      await profiles.reportBrokenPicture(db, req.params.username, url);
      return res.status(202).json({ ok: true });
    } catch (err) { return fail(res, 'POST broken picture', err); }
  });

  router.delete('/admin/store/people/:username', authenticateToken, isAdmin, async (req, res) => {
    if (!isUsername(req.params.username)) return res.status(400).json({ error: 'invalid username' });
    try {
      const [r] = await db.execute('DELETE FROM store_people WHERE username = ?', [req.params.username]);
      if (!r.affectedRows) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (err) { fail(res, 'DELETE person', err); }
  });

  // ── Organisationen ─────────────────────────────────────────────────────────
  router.get('/admin/store/orgs', ...editor, async (req, res) => {
    const search = String(req.query.search || '').trim();
    const limit = intParam(req.query.limit, 50, 1, 200);
    const offset = intParam(req.query.offset, 0, 0, 100000);
    // Filter: Quelle (automatisch gefunden oder von Hand), ohne Logo, geschützt; Sortierung nach Name oder Zahl der Projekte.
    const where = [];
    const params = [];
    if (search) { where.push('o.name LIKE ?'); params.push(`%${search.replace(/[%_\\]/g, '\\$&')}%`); }
    if (req.query.source === 'scraped' || req.query.source === 'manual') { where.push('o.source = ?'); params.push(req.query.source); }
    if (req.query.logo === 'missing') where.push("(o.logo_url IS NULL OR o.logo_url = '')");
    if (req.query.locked === '1') where.push('o.locked = 1');
    const order = req.query.sort === 'projects' ? 'projects DESC, o.name ASC' : 'o.name ASC';
    const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
    try {
      const [rows] = await db.execute(
        `SELECT o.*, (SELECT COUNT(*) FROM store_project_orgs po WHERE po.org_id = o.id) AS projects
         FROM store_organizations o ${cond} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params);
      const [[{ n }]] = await db.execute(`SELECT COUNT(*) AS n FROM store_organizations o ${cond}`, params);
      res.json({ organizations: rows, total: Number(n) });
    } catch (err) { fail(res, 'GET orgs', err); }
  });

  const saveOrg = async (req, res, id) => {
    const r = normalizeOrg(req.body);
    if (!r.ok) return res.status(400).json({ error: r.error });
    const o = r.org;
    try {
      if (id === null) {
        const [ins] = await db.execute(
          `INSERT INTO store_organizations (name, url, logo_url, source, locked, updated_by) VALUES (?, ?, ?, 'manual', ?, ?)
           ON DUPLICATE KEY UPDATE url = VALUES(url), logo_url = VALUES(logo_url), source = 'manual', updated_by = VALUES(updated_by)`,
          [o.name, o.url, o.logo_url, o.locked, req.user.id]);
        const [[row]] = await db.execute('SELECT * FROM store_organizations WHERE name = ?', [o.name]);
        return res.status(ins.insertId ? 201 : 200).json(row);
      }
      const [upd] = await db.execute(
        `UPDATE store_organizations SET name = ?, url = ?, logo_url = ?, source = 'manual', locked = ?, updated_by = ? WHERE id = ?`,
        [o.name, o.url, o.logo_url, o.locked, req.user.id, id]);
      if (!upd.affectedRows) return res.status(404).json({ error: 'Not found' });
      const [[row]] = await db.execute('SELECT * FROM store_organizations WHERE id = ?', [id]);
      return res.json(row);
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'An organization with this name exists' });
      return fail(res, 'save org', err);
    }
  };
  router.post('/admin/store/orgs', ...editor, (req, res) => saveOrg(req, res, null));
  router.put('/admin/store/orgs/:id', ...editor, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'invalid id' });
    return saveOrg(req, res, id);
  });
  router.delete('/admin/store/orgs/:id', authenticateToken, isAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'invalid id' });
    try {
      const [r] = await db.execute('DELETE FROM store_organizations WHERE id = ?', [id]);
      if (!r.affectedRows) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (err) { fail(res, 'DELETE org', err); }
  });

  // ── Ein Projekt ────────────────────────────────────────────────────────────
  router.get('/admin/store/projects/:name', ...editor, async (req, res) => {
    const name = req.params.name;
    if (!isMachineName(name)) return res.status(400).json({ error: 'invalid machine_name' });
    try {
      const [[project]] = await db.execute('SELECT machine_name, title FROM projects WHERE machine_name = ?', [name]);
      if (!project) return res.status(404).json({ error: 'Unknown project' });
      const data = (await loadProjects([name]))[name];
      const meta = data.meta || {};
      res.json({
        machine_name: name,
        title: project.title,
        meta: Object.fromEntries([...URL_FIELDS, 'license'].map((f) => [f, meta[f] || null]).concat([['hidden', !!meta.hidden]])),
        sources: parseSources(meta.field_sources),
        maintainers: data.people,
        supporters: data.orgs,
        taglines: data.texts,
      });
    } catch (err) { fail(res, 'GET project', err); }
  });

  // Vorschläge für Unterstützer aus dem englischen Beschreibungstext (nur lesen, nichts wird gespeichert).
  router.get('/admin/store/projects/:name/supporter-suggestions', ...editor, async (req, res) => {
    const name = req.params.name;
    if (!isMachineName(name)) return res.status(400).json({ error: 'invalid machine_name' });
    try {
      const [[row]] = await db.execute(
        "SELECT JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.value')) AS body FROM projects WHERE machine_name = ?", [name]);
      if (!row) return res.status(404).json({ error: 'Unknown project' });
      res.json({ suggestions: suggestSupporters(row.body && row.body !== 'null' ? row.body : '') });
    } catch (err) { fail(res, 'GET supporter suggestions', err); }
  });

  router.put('/admin/store/projects/:name', ...editor, async (req, res) => {
    const r = normalizeProjectEdit(req.params.name, req.body);
    if (!r.ok) return res.status(400).json({ error: r.error });
    const e = r.edit;
    const conn = await db.getConnection();
    try {
      const [[project]] = await conn.execute('SELECT 1 AS ok FROM projects WHERE machine_name = ?', [e.machine_name]);
      if (!project) return res.status(404).json({ error: 'Unknown project' });
      await conn.beginTransaction();
      if (e.meta) {
        const sources = {};
        for (const f of [...URL_FIELDS, 'license']) if (e.meta[f]) sources[f] = 'manual';
        await conn.execute(
          `INSERT INTO store_project_meta (machine_name, logo_url, banner_url, license, homepage_url, docs_url, issues_url, source_url,
             donate_url, demo_url, hidden, field_sources, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE logo_url = VALUES(logo_url), banner_url = VALUES(banner_url), license = VALUES(license),
             homepage_url = VALUES(homepage_url), docs_url = VALUES(docs_url), issues_url = VALUES(issues_url),
             source_url = VALUES(source_url), donate_url = VALUES(donate_url), demo_url = VALUES(demo_url),
             hidden = VALUES(hidden), field_sources = VALUES(field_sources), updated_by = VALUES(updated_by)`,
          [e.machine_name, e.meta.logo_url, e.meta.banner_url, e.meta.license, e.meta.homepage_url, e.meta.docs_url,
            e.meta.issues_url, e.meta.source_url, e.meta.donate_url, e.meta.demo_url, e.meta.hidden, JSON.stringify(sources), req.user.id]);
      }
      if (e.maintainers) {
        if (e.maintainers.length) {
          const [known] = await conn.execute(`SELECT username FROM store_people WHERE username IN (${e.maintainers.map(() => '?').join(', ')})`, e.maintainers);
          const missing = e.maintainers.filter((u) => !known.some((k) => k.username === u));
          if (missing.length) { await conn.rollback(); return res.status(400).json({ error: `unknown people: ${missing.join(', ')}` }); }
        }
        await conn.execute('DELETE FROM store_project_people WHERE machine_name = ?', [e.machine_name]);
        for (const [i, username] of e.maintainers.entries()) {
          await conn.execute("INSERT INTO store_project_people (machine_name, username, position, source) VALUES (?, ?, ?, 'manual')", [e.machine_name, username, i]);
        }
      }
      if (e.supporters) {
        if (e.supporters.length) {
          const [known] = await conn.execute(`SELECT id FROM store_organizations WHERE id IN (${e.supporters.map(() => '?').join(', ')})`, e.supporters);
          if (known.length !== e.supporters.length) { await conn.rollback(); return res.status(400).json({ error: 'unknown organization id' }); }
        }
        await conn.execute('DELETE FROM store_project_orgs WHERE machine_name = ?', [e.machine_name]);
        for (const [i, orgId] of e.supporters.entries()) {
          await conn.execute("INSERT INTO store_project_orgs (machine_name, org_id, position, source) VALUES (?, ?, ?, 'manual')", [e.machine_name, orgId, i]);
        }
      }
      if (e.taglines) {
        for (const [lang, text] of Object.entries(e.taglines)) {
          if (text === '') await conn.execute('DELETE FROM store_project_texts WHERE machine_name = ? AND langcode = ?', [e.machine_name, lang]);
          else {
            await conn.execute(
              'INSERT INTO store_project_texts (machine_name, langcode, tagline) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE tagline = VALUES(tagline)',
              [e.machine_name, lang, text]);
          }
        }
      }
      await conn.commit();
      res.json({ ok: true });
    } catch (err) {
      try { await conn.rollback(); } catch (e2) { /* nothing to roll back */ }
      fail(res, 'PUT project', err);
    } finally {
      conn.release();
    }
  });

  // ── Lücken ─────────────────────────────────────────────────────────────────
  router.get('/admin/store/coverage', ...editor, async (req, res) => {
    const limit = intParam(req.query.limit, 200, 1, 1000);
    try {
      const [rows] = await db.execute(
        `SELECT s.machine_name, s.installs,
           (COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')), 'null'), '') <> ''
             OR COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')), 'null'), '') <> '') AS has_summary,
           (SELECT COUNT(*) FROM store_project_people pp WHERE pp.machine_name = s.machine_name) AS people,
           EXISTS(SELECT 1 FROM store_project_texts t WHERE t.machine_name = s.machine_name AND t.langcode = 'en' AND t.tagline <> '') AS has_tagline,
           EXISTS(SELECT 1 FROM translations tr WHERE tr.machine_name = s.machine_name AND tr.langcode = 'de' AND COALESCE(tr.summary, '') <> '') AS has_de_summary
         FROM project_install_snapshots s JOIN projects p ON p.machine_name = s.machine_name
         WHERE s.day = (SELECT MAX(day) FROM project_install_snapshots)
         ORDER BY s.installs DESC LIMIT ${limit}`);
      const result = classifyCoverage(rows.map((r) => ({
        machine_name: r.machine_name, installs: r.installs, has_summary: !!r.has_summary, people: Number(r.people), has_tagline: !!r.has_tagline,
        // Nur Projekte mit Quelltext können eine Zusammenfassung bekommen; geprüft wird die deutsche Übersetzung im Hub.
        summary_langs_missing: r.has_summary && !r.has_de_summary ? ['de'] : [],
      })));
      res.json({ ...result, note: rows.length ? undefined : 'No install measurement yet' });
    } catch (err) { fail(res, 'GET coverage', err); }
  });

  // ── Maintainer-Automatik ─────────────────────────────────────────────────
  router.get('/admin/store/scrape-status', ...editor, async (req, res) => {
    try {
      const pending = await scraper.countCandidates(db);
      res.json({
        scheduled: (await scrapeSettings.getSettings(db, 'maintainers')).enabled,
        pause: scraper.pause(),
        running: scraper.isRunning(),
        progress: (() => {
          const p = scraper.progress();
          if (!p) return null;
          // Pro Projekt gehören eine Seite und meist einige Profile dazu: ohne Messwert etwa drei Pausen.
          const eta = estimateRemainingSeconds({
            done: p.done, total: p.total, elapsedSeconds: (Date.now() - Date.parse(p.started_at)) / 1000,
            defaultSecondsPerItem: (scraper.MIN_DELAY_MS / 1000) * 3,
          });
          return { ...p, eta_seconds: eta };
        })(),
        last_run: scraper.lastRun(),
        pending,
        pause_seconds: Math.round(scraper.MIN_DELAY_MS / 1000),
        // Unterstützer-Organisationen (zweiter Lauf, kommt vor den Maintainern dran)
        organizations: {
          scheduled: (await scrapeSettings.getSettings(db, 'organizations')).enabled,
          running: orgScraper.isRunning(),
          pause: orgScraper.pause(),
          last_run: orgScraper.lastRun(),
          ...(await orgScraper.pendingWork(db)),
        },
      });
    } catch (err) { fail(res, 'GET scrape-status', err); }
  });

  // ── Läufe (Maintainer, Organisationen): Einstellungen, Zustand, Verlauf ───
  const kindOf = (req, res) => {
    if (!scrapeSettings.KINDS.includes(req.params.kind)) { res.status(404).json({ error: 'Unknown run' }); return null; }
    return req.params.kind;
  };

  router.get('/admin/store/scrape', ...editor, async (req, res) => {
    try {
      const [sm, so, st, sr] = await Promise.all(['maintainers', 'organizations', 'themes', 'releases'].map((k) => scrapeSettings.getSettings(db, k)));
      const mp = scraper.progress();
      const orgWork = await orgScraper.pendingWork(db);
      const [control, history, themeCounts, releaseNumbers] = await Promise.all([
        runControl.getControl(db), scrapeSettings.listRuns(db, 15), themes.counts(db), dependencies.scanNumbers(db)]);
      // Themes und Release-Daten: gleiche Form wie die anderen Karten, ohne Fortschritt eines einzelnen Laufs.
      const plain = (kind, settings) => ({
        settings,
        allowed: scrapeSettings.allowedNow(settings),
        running: ctx.runs.isRunning(kind),
        pause: null,
        progress: null,
        last_run: null,
      });
      res.json({
        now: new Date().toISOString(),
        min_delay_seconds: scrapeSettings.MIN_DELAY_SECONDS,
        maintainers: {
          settings: sm,
          allowed: scrapeSettings.allowedNow(sm),
          running: scraper.isRunning(),
          pause: scraper.pause(),
          progress: mp && { ...mp, eta_seconds: estimateRemainingSeconds({ done: mp.done, total: mp.total, elapsedSeconds: (Date.now() - Date.parse(mp.started_at)) / 1000, defaultSecondsPerItem: (sm.delay_seconds) * 1.5 }) },
          last_run: scraper.lastRun(),
          pending: await scraper.countCandidates(db),
        },
        organizations: {
          settings: so,
          allowed: scrapeSettings.allowedNow(so),
          running: orgScraper.isRunning(),
          pause: orgScraper.pause(),
          progress: orgScraper.progress(),
          last_run: orgScraper.lastRun(),
          ...orgWork,
          sweeps: await orgScraper.sweepProgress(db),
        },
        themes: { ...plain('themes', st), ...themeCounts },
        releases: { ...plain('releases', sr), total: releaseNumbers.total, done: releaseNumbers.done },
        control: { ...control, runs: ctx.runs.status().map((r) => ({ ...r })) },
        runs: history,
      });
    } catch (err) { fail(res, 'GET scrape', err); }
  });

  router.put('/admin/store/scrape/:kind/settings', authenticateToken, isAdmin, async (req, res) => {
    const kind = kindOf(req, res); if (!kind) return;
    let saved;
    try { saved = await scrapeSettings.saveSettings(db, kind, req.body, req.user && req.user.id); } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    ctx.runs.kick(1000);
    res.json({ settings: saved, allowed: scrapeSettings.allowedNow(saved) });
  });

  // Reihenfolge der Läufe und wie viele gleichzeitig laufen dürfen (lib/runControl.js).
  router.put('/admin/store/scrape-control', authenticateToken, isAdmin, async (req, res) => {
    let saved;
    try { saved = runControl.validate(req.body); } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    try {
      await runControl.saveControl(db, saved);
      // Gleich neu planen, damit die Antwort schon den neuen Stand zeigt.
      const status = await ctx.runs.tick();
      res.json({ ...saved, runs: status });
    } catch (err) { fail(res, 'PUT scrape-control', err); }
  });

  router.post('/admin/store/scrape/:kind/start', authenticateToken, isAdmin, async (req, res) => {
    const kind = kindOf(req, res); if (!kind) return;
    try {
      // Von Hand gestartet: gilt unabhängig von "an/aus" und Zeitfenstern, wird aber im Verlauf als "manuell" geführt.
      // Läuft schon etwas gegen denselben Server (oder ist die Zahl gleichzeitiger Läufe erreicht), wird nicht gestartet.
      const extra = req.body && req.body.limit !== undefined ? { batch: intParam(req.body.limit, 200, 1, 1000) } : {};
      const outcome = await ctx.runs.startManual(kind, extra);
      if (outcome !== 'started') return res.status(409).json({ error: 'A run is already in progress' });
      res.status(202).json({ ok: true });
    } catch (err) { fail(res, 'POST scrape start', err); }
  });

  router.post('/admin/store/scrape/:kind/stop', authenticateToken, isAdmin, (req, res) => {
    const kind = kindOf(req, res); if (!kind) return;
    if (!ctx.runs.stop(kind)) return res.status(409).json({ error: 'No run is in progress' });
    res.json({ ok: true });
  });

  router.post('/admin/store/scrape/organizations/restart', authenticateToken, isAdmin, async (req, res) => {
    try {
      await orgScraper.restartSweep(db);
      ctx.runs.kick(1000);
      res.json({ ok: true });
    } catch (err) { fail(res, 'POST scrape restart', err); }
  });

  // Kompakter Fortschritt aller Läufe (Knopf "Fortschritt" im Store-Bereich).
  router.get('/admin/store/progress', ...editor, async (req, res) => {
    try { res.json(await progress.buildProgress(db, new Date(), { isRunning: ctx.runs.isRunning })); } catch (err) { fail(res, 'GET progress', err); }
  });

  // ── Tagesbericht und Push aufs Handy ──────────────────────────────────────
  // Ressourcenmonitor (lib/resourceMonitor.js): nur technische Zahlen, nur für Admins.
  router.get('/admin/store/resources', authenticateToken, isAdmin, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await resourceMonitor.overview(db, String(req.query.range || '24h')));
    } catch (err) { fail(res, 'GET resources', err); }
  });

  router.get('/admin/store/report', ...editor, async (req, res) => {
    try {
      const [report, settings, devices] = await Promise.all([dailyReport.buildReport(db), push.getReportSettings(db), push.listSubscriptions(db, req.user.id)]);
      let publicKey = null;
      try { publicKey = (await push.ensureKeys(db)).publicKey; } catch (e) { /* ohne Push-Bibliothek: nur der Bericht */ }
      res.json({
        report,
        settings,
        push: { public_key: publicKey, devices: devices.map((d) => ({ id: d.id, label: d.label, created_at: d.created_at, last_ok_at: d.last_ok_at, fail_count: d.fail_count, hash: d.endpoint_hash })) },
      });
    } catch (err) { fail(res, 'GET report', err); }
  });

  router.put('/admin/store/report/settings', authenticateToken, isAdmin, async (req, res) => {
    let saved;
    try { saved = await push.saveReportSettings(db, req.body, req.user.id); } catch (err) { return res.status(400).json({ error: err.message }); }
    res.json({ settings: { ...saved, last_sent_date: (await push.getReportSettings(db)).last_sent_date } });
  });

  router.post('/admin/store/report/subscribe', authenticateToken, isAdmin, async (req, res) => {
    try {
      await push.addSubscription(db, req.user.id, req.body && req.body.subscription, req.body && req.body.label);
      res.json({ ok: true });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });

  router.post('/admin/store/report/unsubscribe', authenticateToken, isAdmin, async (req, res) => {
    try {
      await push.removeSubscription(db, req.body && req.body.endpoint);
      res.json({ ok: true });
    } catch (err) { fail(res, 'POST report unsubscribe', err); }
  });

  router.post('/admin/store/report/test', authenticateToken, isAdmin, async (req, res) => {
    try {
      const settings = await push.getReportSettings(db);
      const text = dailyReport.notificationText(await dailyReport.buildReport(db), settings.lang);
      res.json(await push.sendToAll(db, { ...text, tag: 'pb-report-test' }));
    } catch (err) { fail(res, 'POST report test', err); }
  });

  router.post('/admin/store/scrape-maintainers', authenticateToken, isAdmin, async (req, res) => {
    const limit = intParam(req.body && req.body.limit, 10, 1, 200);
    try {
      // Läuft im Hintergrund: mit der Pause von 10 Sekunden dauert es etwa limit × 10 Sekunden.
      if (await ctx.runs.startManual('maintainers', { batch: limit }) !== 'started') return res.status(409).json({ error: 'A run is already in progress' });
      res.status(202).json({ ok: true, limit });
    } catch (err) { fail(res, 'POST scrape-maintainers', err); }
  });

  router.post('/admin/store/scrape-stop', authenticateToken, isAdmin, (req, res) => {
    if (!ctx.runs.stop('maintainers')) return res.status(409).json({ error: 'Es läuft gerade kein Lauf.' });
    res.json({ ok: true });
  });

  return router;
};
