const express = require('express');
const path = require('path');
const fs = require('fs-extra');
const axios = require('axios');
const { canEditLanguage } = require('../lib/security');
const { auditOne, stripHtml, classifyAssignment } = require('../lib/audit');
const { decryptSecret } = require('../lib/secretCrypto');
const { geminiRequest } = require('../lib/aiModels');
const auditDashboard = require('../lib/auditDashboard');

/**
 * Audit freigegebener Übersetzungen.
 *
 * Lesend:
 *   POST /api/audit/run                 { langcode, checks? }   startet einen Lauf im Hintergrund
 *   GET  /api/audit/status                                      Fortschritt, Zusammenfassung, KI-Prüfung
 *   GET  /api/audit/findings?check=&kind=&assign=&severity=&offset=&limit=
 *   GET  /api/audit/finding-detail?machine_name=                Gegenüberstellung für eine Prüfung per Auge
 *
 * KI (nur auf Klick, mit dem Gemini-Schlüssel des Benutzers):
 *   POST /api/audit/verify-assignments                          klärt „unklare“ Zuordnungen
 *
 * Verändernd (immer auf Klick, nur Reviewer/Admin):
 *   POST /api/audit/fix-title           { machine_name }        Titel auf den englischen Originaltitel
 *   POST /api/audit/fix-titles          { kind }                … gesammelt (translated | case | empty)
 *   POST /api/audit/remove-translation  { machine_name }        falsch zugeordnete Übersetzung ENTFERNEN
 *   POST /api/audit/fix-assignments     { action }              gesammelt: remove-misfiled | reset-title-only
 *
 * Vor jedem Entfernen wird die komplette Übersetzung (DB-Zeile + JSON-Datei) in
 * server/data/audit_backups/ gesichert und lässt sich daraus wiederherstellen.
 * Die Modul-Liste für Sammelaktionen kommt immer vom Server (letzter Lauf), nie vom Browser.
 */
const { analyze: analyzeMarkup, fixMarkup } = require('../lib/codeMarkup');
const { repairStructure } = require('../lib/htmlStructure');
const { diffSnippets } = require('../lib/auditCase');

module.exports = (ctx) => {
  const { db, authenticateToken, isReviewerOrAdmin, TRANSLATIONS_DIR } = ctx;
  const router = express.Router();

  const ALL_CHECKS = ['title', 'modules', 'links', 'glossary', 'complete', 'markup', 'structure'];
  const BULK_KINDS = ['translated', 'case', 'empty'];
  const CHUNK = 300;
  // Nur Module mit Kompatibilität Drupal 10 oder neuer (semver_max ≥ 10.0.0). Ältere und Module ohne Angabe
  // (semver_max = 0) werden weder geprüft noch durch eine Audit-Aktion verändert. Zahl, kein Nutzertext → sicher im SQL.
  const MIN_SEMVER = 10000000;
  const BACKUP_DIR = path.resolve(TRANSLATIONS_DIR, '..', 'audit_backups');

  const emptyJob = () => ({
    running: false, langcode: null, checks: [], startedAt: null, finishedAt: null,
    processed: 0, total: 0, error: null, findings: [], counts: {}, titleKinds: {}, assignCounts: {},
    modulesWithFindings: 0, byTerm: {}, excluded: 0, minCompat: 'Drupal 10',
  });
  let job = emptyJob();
  let auditCtx = null; // Prüfkontext des letzten Laufs (für „Erneut prüfen“ einzelner Module)
  let verify = { running: false, processed: 0, total: 0, error: null, startedAt: null, finishedAt: null };

  const publicStatus = () => {
    const { findings, ...rest } = job;
    return { ...rest, findingsTotal: findings.length, verify };
  };

  async function loadGlossary(langcode) {
    const [rows] = await db.execute(
      'SELECT source_word, preferred_word, word_forms, explanation FROM glossary_terms WHERE lang_code = ?',
      [langcode]
    );
    return rows.map((r) => ({
      source: String(r.source_word || '').trim(),
      preferred: String(r.preferred_word || '').trim(),
      forms: String(r.word_forms || '').split(',').map((f) => f.trim()).filter(Boolean),
      explanation: r.explanation || '',
    })).filter((t) => t.source && t.preferred);
  }

  const cleanSrc = (v) => (v == null || v === 'null' ? '' : v);
  const srcText = (summary, body) => `${cleanSrc(summary)} ${cleanSrc(body)}`;

  // ── Hauptlauf ──────────────────────────────────────────────────────────────

  async function runAudit(langcode, checks) {
    try {
      const [pt] = await db.query('SELECT machine_name, title FROM projects');
      const machineNames = new Set(pt.map((r) => r.machine_name));
      const titles = new Map(pt.map((r) => [String(r.machine_name).toLowerCase(), r.title || '']));
      const titleSet = new Set(pt.map((r) => String(r.title || '').trim().toLowerCase()).filter(Boolean));
      const glossary = checks.has('glossary') ? await loadGlossary(langcode) : [];
      // Mit der Prüfung „Vollständigkeit“ werden auch Übersetzungen im Review mitgeprüft (nur darauf).
      const withDrafts = checks.has('complete') ? 1 : 0;
      // Kontext merken: „Erneut prüfen“ (nach dem Bearbeiten im Review-Editor) nutzt dieselben Daten
      auditCtx = { machineNames, titles, titleSet, glossary, checks, withDrafts };
      // Geprüft werden nur Module, die mit Drupal 10 oder neuer kompatibel sind (siehe MIN_SEMVER).
      const [[{ n }]] = await db.execute(
        `SELECT COUNT(*) AS n FROM translations t JOIN projects p ON p.machine_name = t.machine_name
         WHERE t.langcode = ? AND (t.is_reviewed = 1 OR ?) AND p.semver_max >= ${MIN_SEMVER}`, [langcode, withDrafts]
      );
      job.total = n;
      const [[{ x }]] = await db.execute(
        `SELECT COUNT(*) AS x FROM translations t JOIN projects p ON p.machine_name = t.machine_name
         WHERE t.langcode = ? AND (t.is_reviewed = 1 OR ?) AND p.semver_max < ${MIN_SEMVER}`, [langcode, withDrafts]
      );
      job.excluded = x;

      let cursor = '';
      for (;;) {
        // Keyset-Paging (nach machine_name): bleibt bei 18.000+ Zeilen schnell und speicherschonend.
        const [rows] = await db.execute(
          `SELECT t.machine_name, t.title AS tr_title, t.summary AS tr_summary, t.body AS tr_body, t.is_reviewed,
                  p.title AS src_title,
                  JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS src_summary,
                  JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
           FROM translations t
           JOIN projects p ON p.machine_name = t.machine_name
           WHERE t.langcode = ? AND (t.is_reviewed = 1 OR ?) AND p.semver_max >= ${MIN_SEMVER} AND t.machine_name > ?
           ORDER BY t.machine_name
           LIMIT ${CHUNK}`,
          [langcode, withDrafts, cursor]
        );
        if (!rows.length) break;
        for (const r of rows) {
          const found = auditOne({
            machine_name: r.machine_name,
            srcTitle: r.src_title, srcSummary: cleanSrc(r.src_summary), srcBody: cleanSrc(r.src_body),
            trTitle: r.tr_title, trSummary: r.tr_summary, trBody: r.tr_body,
            reviewed: !!r.is_reviewed,
          }, { machineNames, titles, titleSet, glossary, checks });
          if (found.length) job.modulesWithFindings++;
          for (const f of found) {
            job.findings.push({ machine_name: r.machine_name, title: r.src_title, trTitle: f.check === 'title' ? r.tr_title : undefined, ...f });
            job.counts[f.check] = (job.counts[f.check] || 0) + 1;
            if (f.check === 'title') job.titleKinds[f.kind] = (job.titleKinds[f.kind] || 0) + 1;
            if (f.check === 'glossary') {
              const k = f.term;
              job.byTerm[k] = job.byTerm[k] || { term: f.term, preferred: f.preferred, count: 0 };
              job.byTerm[k].count++;
            }
          }
          job.processed++;
        }
        cursor = rows[rows.length - 1].machine_name;
      }

      if (checks.has('title')) await classifyMisfiled(langcode);
    } catch (e) {
      console.error('[Audit] Fehler:', e);
      job.error = 'Audit abgebrochen: ' + e.message;
    } finally {
      job.running = false;
      job.finishedAt = new Date().toISOString();
      console.log(`[Audit] fertig (${job.langcode}): ${job.processed} Module, ${job.findings.length} Hinweise`);
    }
  }

  /**
   * Für „Andere Zuordnung“-Treffer: Gehört der gespeicherte Inhalt zu diesem Modul (nur Titel falsch)
   * oder zu dem Modul, dessen Titel er trägt (falsche Kopie)? Siehe lib/audit.js → classifyAssignment.
   */
  async function classifyMisfiled(langcode) {
    const list = job.findings.filter((f) => f.check === 'title' && f.kind === 'other-module');
    if (!list.length) return;

    // Module, deren Titel die Übersetzungen tragen (Kandidaten „O“)
    const lts = [...new Set(list.map((f) => String(f.trTitle || '').trim().toLowerCase()).filter(Boolean))];
    const byTitle = new Map();
    for (let i = 0; i < lts.length; i += 200) {
      const [ps] = await db.query(
        `SELECT machine_name, title, LOWER(TRIM(title)) AS lt,
                JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.summary')) AS s,
                JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.value')) AS b
         FROM projects WHERE LOWER(TRIM(title)) IN (?)`, [lts.slice(i, i + 200)]
      );
      for (const p of ps) {
        if (!byTitle.has(p.lt)) byTitle.set(p.lt, []);
        byTitle.get(p.lt).push({ machine_name: p.machine_name, title: p.title, text: srcText(p.s, p.b) });
      }
    }

    // Eigene Quelltexte und gespeicherte Übersetzungen der betroffenen Module
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const names = chunk.map((f) => f.machine_name);
      const [rows] = await db.query(
        `SELECT t.machine_name, t.summary AS tr_s, t.body AS tr_b,
                JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS s,
                JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS b
         FROM translations t JOIN projects p ON p.machine_name = t.machine_name
         WHERE t.langcode = ? AND t.machine_name IN (?)`, [langcode, names]
      );
      const map = new Map(rows.map((r) => [r.machine_name, r]));
      for (const f of chunk) {
        const r = map.get(f.machine_name);
        if (!r) continue;
        const cands = (byTitle.get(String(f.trTitle || '').trim().toLowerCase()) || []).filter((o) => o.machine_name !== f.machine_name);
        const res = classifyAssignment(srcText(r.s, r.b), `${r.tr_s || ''} ${r.tr_b || ''}`, cands.map((o) => o.text));
        f.assign = res.assign;
        f.scM = res.scM === null ? null : +res.scM.toFixed(2);
        f.scO = res.scO === null ? null : +res.scO.toFixed(2);
        if (res.bestOIndex >= 0) {
          f.otherModule = cands[res.bestOIndex].machine_name;
          f.otherTitle = cands[res.bestOIndex].title;
        } else if (cands[0]) {
          f.otherModule = cands[0].machine_name;
          f.otherTitle = cands[0].title;
        }
      }
    }
    recountAssign();
  }

  function recountAssign() {
    const c = {};
    for (const f of job.findings) if (f.check === 'title' && f.kind === 'other-module' && f.assign) c[f.assign] = (c[f.assign] || 0) + 1;
    job.assignCounts = c;
  }

  /** Alle Zähler aus der Trefferliste neu berechnen (nach dem erneuten Prüfen einzelner Module). */
  function recomputeStats() {
    const counts = {}; const titleKinds = {}; const byTerm = {}; const mods = new Set();
    for (const f of job.findings) {
      mods.add(f.machine_name);
      counts[f.check] = (counts[f.check] || 0) + 1;
      if (f.check === 'title') titleKinds[f.kind] = (titleKinds[f.kind] || 0) + 1;
      if (f.check === 'glossary') {
        byTerm[f.term] = byTerm[f.term] || { term: f.term, preferred: f.preferred, count: 0 };
        byTerm[f.term].count++;
      }
    }
    job.counts = counts; job.titleKinds = titleKinds; job.byTerm = byTerm; job.modulesWithFindings = mods.size;
    recountAssign();
  }

  /** Gleiche Sortierung und Filter wie GET /audit/findings. */
  const SEV_ORDER = { high: 0, medium: 1, low: 2 };
  function filteredFindings(q) {
    let list = job.findings;
    if (q.check) list = list.filter((f) => f.check === q.check);
    if (q.kind) list = list.filter((f) => f.kind === q.kind);
    if (q.assign) list = list.filter((f) => f.assign === q.assign);
    if (q.severity) list = list.filter((f) => f.severity === q.severity);
    return [...list].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.machine_name.localeCompare(b.machine_name));
  }

  /** Fall-Daten für den Review-Editor: Treffer dieses Moduls + Vorgänger/Nachfolger in der gefilterten Liste. */
  function moduleCase(machine_name, q) {
    const sorted = filteredFindings(q);
    const order = [...new Set(sorted.map((f) => f.machine_name))];
    const idx = order.indexOf(machine_name);
    return {
      langcode: job.langcode,
      machine_name,
      findings: job.findings.filter((f) => f.machine_name === machine_name),
      position: idx >= 0 ? idx + 1 : null,
      total: order.length,
      prev: idx > 0 ? order[idx - 1] : null,
      // Ist das Modul nicht (mehr) in der Liste (z. B. erledigt), geht „Nächster“ zum ersten Fall der Liste
      next: idx >= 0 ? order[idx + 1] ?? null : order[0] ?? null,
    };
  }

  // ── KI-Prüfung der unklaren Zuordnungen ────────────────────────────────────

  const clip =(s, n) => stripHtml(s).slice(0, n);

  async function runVerify(apiKey, langcode, limit = Infinity) {
    const targets = job.findings.filter((f) => f.check === 'title' && f.kind === 'other-module' && f.assign === 'unclear').slice(0, limit);
    verify = { running: true, processed: 0, total: targets.length, error: null, startedAt: new Date().toISOString(), finishedAt: null };
    const { url, config } = geminiRequest(apiKey, 'generateContent');
    let next = 0;

    async function worker() {
      for (;;) {
        if (verify.error) return;
        const f = targets[next++];
        if (!f) return;
        try {
          const [rows] = await db.execute(
            `SELECT t.summary AS tr_s, t.body AS tr_b,
                    JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS s,
                    JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS b
             FROM translations t JOIN projects p ON p.machine_name = t.machine_name
             WHERE t.langcode = ? AND t.machine_name = ?`, [langcode, f.machine_name]
          );
          const r = rows[0];
          if (r) {
            const prompt =
              'You check whether a German text is a translation of a given English Drupal module description. ' +
              'Judge only the content, ignore titles. Reply ONLY with JSON: {"match":"yes"} if the German text translates this ' +
              'English description, {"match":"no"} if it clearly describes something else, {"match":"unsure"} if you cannot tell.\n\n' +
              `ENGLISH SOURCE:\n${clip(srcText(r.s, r.b), 1500) || '(empty)'}\n\nGERMAN TEXT:\n${clip(`${r.tr_s || ''} ${r.tr_b || ''}`, 1500) || '(empty)'}`;
            const res = await axios.post(url, { contents: [{ parts: [{ text: prompt }] }] }, config);
            const raw = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const m = /"match"\s*:\s*"(yes|no|unsure)"/i.exec(raw);
            if (m) f.assign = m[1].toLowerCase() === 'yes' ? 'title-only' : m[1].toLowerCase() === 'no' ? 'other' : 'unclear';
            f.aiChecked = true;
          }
        } catch (e) {
          const status = e.response?.status;
          if (status === 429 || status === 403 || status === 400) {
            verify.error = status === 429 ? 'Gemini-Limit erreicht – später fortsetzen.' : `Gemini-Fehler (${status}) – Schlüssel prüfen.`;
            return;
          }
          console.error(`[Audit] KI-Prüfung ${f.machine_name}:`, e.message);
        }
        verify.processed++;
      }
    }

    try {
      await Promise.all([worker(), worker(), worker()]);
    } finally {
      verify.running = false;
      verify.finishedAt = new Date().toISOString();
      recountAssign();
      console.log(`[Audit] KI-Prüfung fertig: ${verify.processed}/${verify.total}${verify.error ? ' (' + verify.error + ')' : ''}`);
    }
  }

  // ── Korrekturen ────────────────────────────────────────────────────────────

  const validName = (m) => /^[A-Za-z0-9_-]+$/.test(m);

  /** Zusätzliche Sicherung: Welche dieser Module sind Drupal-10+-kompatibel (also prüf- und änderbar)? */
  async function auditableSet(names) {
    if (!names.length) return new Set();
    const [rows] = await db.query(`SELECT machine_name FROM projects WHERE machine_name IN (?) AND semver_max >= ${MIN_SEMVER}`, [names]);
    return new Set(rows.map((r) => r.machine_name));
  }
  function transFile(langcode, machine_name) {
    const root = path.resolve(TRANSLATIONS_DIR) + path.sep;
    const file = path.resolve(TRANSLATIONS_DIR, langcode, `${machine_name}.json`);
    return file.startsWith(root) ? file : null;
  }

  /** Setzt den Titel EINER Übersetzung auf den englischen Originaltitel (DB + JSON-Datei). */
  async function resetTitle(langcode, machine_name, username) {
    if (!validName(machine_name)) return { ok: false, reason: 'invalid_machine_name' };
    if (!(await auditableSet([machine_name])).has(machine_name)) return { ok: false, reason: 'not_auditable' };
    const [pRows] = await db.execute('SELECT title FROM projects WHERE machine_name = ?', [machine_name]);
    const p = pRows[0];
    if (!p || !String(p.title || '').trim()) return { ok: false, reason: 'no_source_title' };
    const srcTitle = String(p.title).trim();

    const [res] = await db.execute(
      // BINARY: Der Standard-Vergleich ignoriert Groß-/Kleinschreibung („adroll“ = „AdRoll“) und änderte bei „Schreibweise“-Treffern nichts
      'UPDATE translations SET title = ? WHERE machine_name = ? AND langcode = ? AND BINARY title <> BINARY ?',
      [srcTitle, machine_name, langcode, srcTitle]
    );
    let fileUpdated = false;
    const file = transFile(langcode, machine_name);
    if (file && await fs.pathExists(file)) {
      try {
        const data = await fs.readJson(file);
        if (data.title !== srcTitle) {
          data.title = srcTitle;
          await fs.writeJson(file, data, { spaces: 2 });
          fileUpdated = true;
        }
      } catch (e) {
        console.error(`[Audit] Datei nicht lesbar, Titel nur in der DB gesetzt: ${file}: ${e.message}`);
      }
    }
    const changed = res.affectedRows > 0 || fileUpdated;
    if (changed) console.log(`[Audit] Titel zurückgesetzt: ${machine_name} (${langcode}) → „${srcTitle}“ [${username}]`);
    return { ok: true, changed, title: srcTitle };
  }

  /** Sicherung (DB-Zeile + Datei) einer Übersetzung als Objekt. */
  async function snapshotTranslation(langcode, machine_name) {
    const [rows] = await db.execute('SELECT * FROM translations WHERE machine_name = ? AND langcode = ?', [machine_name, langcode]);
    if (!rows[0]) return null;
    let fileContent = null;
    const file = transFile(langcode, machine_name);
    if (file && await fs.pathExists(file)) fileContent = await fs.readFile(file, 'utf8');
    return { machine_name, langcode, row: rows[0], file: fileContent };
  }

  /** Entfernt eine Übersetzung (DB-Zeile + Datei). Der Aufrufer sichert vorher. Das Modul gilt danach wieder als „fehlend“. */
  async function deleteTranslation(langcode, machine_name) {
    await db.execute('DELETE FROM translations WHERE machine_name = ? AND langcode = ?', [machine_name, langcode]);
    const file = transFile(langcode, machine_name);
    if (file && await fs.pathExists(file)) await fs.remove(file);
  }

  async function writeBackup(label, langcode, items, username) {
    await fs.ensureDir(BACKUP_DIR);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(BACKUP_DIR, `${stamp}_${label}_${langcode}.json`);
    await fs.writeJson(file, { created: new Date().toISOString(), by: username, langcode, label, count: items.length, items }, { spaces: 1 });
    return file;
  }

  function dropFinding(machine_name, check) {
    const idx = job.findings.findIndex((f) => f.machine_name === machine_name && f.check === check);
    if (idx < 0) return;
    const [f] = job.findings.splice(idx, 1);
    job.counts[f.check] = Math.max((job.counts[f.check] || 1) - 1, 0);
    if (f.check === 'title') job.titleKinds[f.kind] = Math.max((job.titleKinds[f.kind] || 1) - 1, 0);
    if (!job.findings.some((x) => x.machine_name === machine_name)) job.modulesWithFindings = Math.max(job.modulesWithFindings - 1, 0);
    recountAssign();
  }

  /** Alle Treffer des Moduls entfernen (nach dem Löschen der Übersetzung sind sie gegenstandslos). */
  function dropAllFindings(machine_name) {
    for (let guard = 0; guard < 20; guard++) {
      const f = job.findings.find((x) => x.machine_name === machine_name);
      if (!f) return;
      dropFinding(machine_name, f.check);
    }
  }

  const busy = (res) => {
    if (job.running) { res.status(409).json({ error: 'Audit läuft noch.' }); return true; }
    if (verify.running) { res.status(409).json({ error: 'KI-Prüfung läuft noch.' }); return true; }
    if (!job.langcode) { res.status(400).json({ error: 'Noch kein Audit-Lauf.' }); return true; }
    return false;
  };

  // ── Routen ─────────────────────────────────────────────────────────────────

  router.post('/audit/run', authenticateToken, isReviewerOrAdmin, (req, res) => {
    if (job.running || verify.running) return res.json({ success: false, reason: 'already_running', status: publicStatus() });
    const langcode = String(req.body?.langcode || 'de');
    if (!canEditLanguage(req.user, langcode)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(langcode)) return res.status(400).json({ error: 'Invalid langcode' });
    const requested = Array.isArray(req.body?.checks) ? req.body.checks.filter((c) => ALL_CHECKS.includes(c)) : ALL_CHECKS;
    const checks = new Set(requested.length ? requested : ALL_CHECKS);

    job = { ...emptyJob(), running: true, langcode, checks: [...checks], startedAt: new Date().toISOString() };
    verify = { running: false, processed: 0, total: 0, error: null, startedAt: null, finishedAt: null };
    runAudit(langcode, checks); // läuft im Hintergrund weiter
    res.json({ success: true, status: publicStatus() });
  });

  // Dashboard: Abdeckung der Übersetzungen (unabhängig vom Audit-Lauf), 5 Minuten zwischengespeichert.
  const dashCache = new Map();
  router.get('/audit/dashboard', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const langcode = /^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(String(req.query.langcode || '')) ? String(req.query.langcode) : 'de';
    const core = Number(req.query.core) || 11;
    const key = `${langcode}:${core}`;
    const hit = dashCache.get(key);
    if (hit && Date.now() - hit.at < 300000 && !req.query.fresh) return res.json(hit.data);
    try {
      const data = await auditDashboard.dashboard(db, { langcode, core });
      dashCache.set(key, { at: Date.now(), data });
      res.json(data);
    } catch (e) {
      console.error('[Audit] dashboard:', e);
      res.status(500).json({ error: 'Dashboard konnte nicht berechnet werden.' });
    }
  });

  router.get('/audit/status', authenticateToken, isReviewerOrAdmin, (req, res) => res.json(publicStatus()));

  router.get('/audit/findings', authenticateToken, isReviewerOrAdmin, (req, res) => {
    const { check, kind, assign, severity, effort } = req.query;
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const order = { high: 0, medium: 1, low: 2 };
    let list = job.findings;
    if (check) list = list.filter((f) => f.check === check);
    if (kind) list = list.filter((f) => f.kind === kind);
    if (assign) list = list.filter((f) => f.assign === assign);
    if (severity) list = list.filter((f) => f.severity === severity);
    if (effort) list = list.filter((f) => (f.effort || 'manual') === effort);
    const sorted = [...list].sort((a, b) => order[a.severity] - order[b.severity] || a.machine_name.localeCompare(b.machine_name));
    res.json({ total: sorted.length, offset, items: sorted.slice(offset, offset + limit) });
  });

  // Gegenüberstellung: Original dieses Moduls · gespeicherte Übersetzung · Original des Moduls, dessen Titel sie trägt
  router.get('/audit/finding-detail', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const machine_name = String(req.query.machine_name || '');
    const f = job.findings.find((x) => x.machine_name === machine_name && x.check === 'title');
    if (!f || !validName(machine_name)) return res.status(404).json({ error: 'Kein Treffer für dieses Modul.' });
    try {
      const [rows] = await db.execute(
        `SELECT t.title AS tr_title, t.summary AS tr_s, t.body AS tr_b, p.title AS src_title,
                JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS s,
                JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS b
         FROM translations t JOIN projects p ON p.machine_name = t.machine_name
         WHERE t.langcode = ? AND t.machine_name = ?`, [job.langcode, machine_name]
      );
      const r = rows[0];
      if (!r) return res.status(404).json({ error: 'Übersetzung nicht gefunden.' });
      let other = null;
      if (f.otherModule) {
        const [os] = await db.execute(
          `SELECT title, JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.summary')) AS s,
                  JSON_UNQUOTE(JSON_EXTRACT(data, '$.attributes.body.value')) AS b
           FROM projects WHERE machine_name = ?`, [f.otherModule]
        );
        if (os[0]) other = { machine_name: f.otherModule, title: os[0].title, text: clip(srcText(os[0].s, os[0].b), 600) };
      }
      res.json({
        machine_name, assign: f.assign || null, scM: f.scM ?? null, scO: f.scO ?? null,
        source: { title: r.src_title, text: clip(srcText(r.s, r.b), 600) },
        translation: { title: r.tr_title, text: clip(`${r.tr_s || ''} ${r.tr_b || ''}`, 600) },
        other,
      });
    } catch (e) {
      console.error('[Audit] finding-detail:', e);
      res.status(500).json({ error: 'Details konnten nicht geladen werden.' });
    }
  });

  // Ein Fall für den Review-Editor: Treffer des Moduls + Vorheriger/Nächster (gleiche Filter wie die Liste)
  router.get('/audit/module', authenticateToken, isReviewerOrAdmin, (req, res) => {
    const machine_name = String(req.query.machine_name || '');
    if (!validName(machine_name)) return res.status(400).json({ error: 'Ungültiger Modulname.' });
    if (!job.langcode) return res.status(404).json({ error: 'Noch kein Audit-Lauf.' });
    const { check, kind, assign, severity } = req.query;
    res.json(moduleCase(machine_name, { check, kind, assign, severity }));
  });

  // Ein Modul erneut prüfen (nach dem Speichern im Editor). Der Titel-Treffer bleibt unberührt – er wird nur über
  // die Audit-Aktionen behoben; alle anderen Prüfungen laufen mit dem Kontext des letzten Laufs neu.
  router.post('/audit/recheck', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (job.running) return res.status(409).json({ error: 'Audit läuft noch.' });
    if (!job.langcode || !auditCtx) return res.status(404).json({ error: 'Noch kein Audit-Lauf.' });
    const machine_name = String(req.body?.machine_name || '');
    if (!validName(machine_name)) return res.status(400).json({ error: 'Ungültiger Modulname.' });
    try {
      const [rows] = await db.execute(
        `SELECT t.title AS tr_title, t.summary AS tr_summary, t.body AS tr_body, t.is_reviewed,
                p.title AS src_title,
                JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS src_summary,
                JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
         FROM translations t JOIN projects p ON p.machine_name = t.machine_name
         WHERE t.langcode = ? AND t.machine_name = ? AND p.semver_max >= ${MIN_SEMVER}`, [job.langcode, machine_name]
      );
      const r = rows[0];
      const inScope = r && (r.is_reviewed || auditCtx.withDrafts);
      // alte Treffer (außer Titel) entfernen, dann neu berechnen
      job.findings = job.findings.filter((f) => !(f.machine_name === machine_name && f.check !== 'title'));
      if (inScope) {
        const checks = new Set([...auditCtx.checks].filter((c) => c !== 'title'));
        const found = auditOne({
          machine_name,
          srcTitle: r.src_title, srcSummary: cleanSrc(r.src_summary), srcBody: cleanSrc(r.src_body),
          trTitle: r.tr_title, trSummary: r.tr_summary, trBody: r.tr_body,
          reviewed: !!r.is_reviewed,
        }, { ...auditCtx, checks });
        for (const f of found) job.findings.push({ machine_name, title: r.src_title, ...f });
      }
      recomputeStats();
      const { check, kind, assign, severity } = req.body || {};
      res.json(moduleCase(machine_name, { check, kind, assign, severity }));
    } catch (e) {
      console.error('[Audit] recheck:', e);
      res.status(500).json({ error: 'Erneutes Prüfen fehlgeschlagen.' });
    }
  });

  router.post('/audit/verify-assignments', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    try {
      const [u] = await db.execute('SELECT google_ai_key FROM users WHERE id = ?', [req.user.id]);
      const key = u[0] ? decryptSecret(u[0].google_ai_key) : null;
      if (!key) return res.status(400).json({ error: 'Kein Google-AI-Schlüssel im Profil hinterlegt.' });
      const limit = Math.max(parseInt(req.body?.limit, 10) || Infinity, 1);
      const n = Math.min(limit, job.findings.filter((f) => f.check === 'title' && f.kind === 'other-module' && f.assign === 'unclear').length);
      if (!n) return res.json({ success: true, total: 0 });
      runVerify(key, job.langcode, limit); // läuft im Hintergrund weiter
      res.json({ success: true, total: n });
    } catch (e) {
      console.error('[Audit] verify-assignments:', e);
      res.status(500).json({ error: 'KI-Prüfung konnte nicht gestartet werden.' });
    }
  });

  router.post('/audit/fix-title', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const machine_name = String(req.body?.machine_name || '');
    try {
      const r = await resetTitle(job.langcode, machine_name, req.user.username);
      if (!r.ok) return res.status(400).json({ error: r.reason });
      dropFinding(machine_name, 'title');
      res.json({ success: true, changed: r.changed, title: r.title });
    } catch (e) {
      console.error('[Audit] fix-title Fehler:', e);
      res.status(500).json({ error: 'Titel konnte nicht zurückgesetzt werden.' });
    }
  });

  router.post('/audit/fix-titles', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const kind = String(req.body?.kind || '');
    if (!BULK_KINDS.includes(kind)) {
      return res.status(400).json({ error: `Sammel-Reset nur für: ${BULK_KINDS.join(', ')} (nicht für "other-module").` });
    }
    const targets = job.findings.filter((f) => f.check === 'title' && f.kind === kind).map((f) => f.machine_name);
    let fixed = 0; let failed = 0;
    for (const m of targets) {
      try {
        const r = await resetTitle(job.langcode, m, req.user.username);
        if (r.ok) { fixed++; dropFinding(m, 'title'); } else failed++;
      } catch (e) {
        failed++;
        console.error(`[Audit] fix-titles ${m}:`, e.message);
      }
    }
    console.log(`[Audit] Sammel-Reset (${kind}, ${job.langcode}): ${fixed} zurückgesetzt, ${failed} fehlgeschlagen [${req.user.username}]`);
    res.json({ success: true, fixed, failed });
  });

  // Falsch zugeordnete Übersetzung ENTFERNEN (mit Sicherung). Nur Module mit passendem Treffer.
  router.post('/audit/remove-translation', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const machine_name = String(req.body?.machine_name || '');
    const f = job.findings.find((x) => x.machine_name === machine_name && x.check === 'title' && x.kind === 'other-module');
    if (!f || !validName(machine_name)) return res.status(400).json({ error: 'Für dieses Modul liegt kein „Andere Zuordnung“-Treffer vor.' });
    try {
      if (!(await auditableSet([machine_name])).has(machine_name)) {
        return res.status(400).json({ error: 'Dieses Modul ist nicht mit Drupal 10 oder neuer kompatibel und wird vom Audit nicht verändert.' });
      }
      const snap = await snapshotTranslation(job.langcode, machine_name);
      if (!snap) return res.status(404).json({ error: 'Übersetzung nicht gefunden.' });
      const backup = await writeBackup('remove', job.langcode, [snap], req.user.username);
      await deleteTranslation(job.langcode, machine_name);
      dropAllFindings(machine_name);
      console.log(`[Audit] Übersetzung entfernt: ${machine_name} (${job.langcode}) [${req.user.username}] → ${backup}`);
      res.json({ success: true, backup: path.basename(backup) });
    } catch (e) {
      console.error('[Audit] remove-translation:', e);
      res.status(500).json({ error: 'Übersetzung konnte nicht entfernt werden.' });
    }
  });

  // Sammelaktionen für „Andere Zuordnung“
  router.post('/audit/fix-assignments', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const action = String(req.body?.action || '');
    if (!['remove-misfiled', 'reset-title-only', 'remove-incomplete'].includes(action)) return res.status(400).json({ error: 'Unbekannte Aktion.' });
    const wanted = action === 'remove-misfiled' ? 'other' : 'title-only';
    const wantedNames = action === 'remove-incomplete'
      ? [...new Set(job.findings.filter((f) => f.check === 'complete').map((f) => f.machine_name))]
      : job.findings.filter((f) => f.check === 'title' && f.kind === 'other-module' && f.assign === wanted).map((f) => f.machine_name);
    if (!wantedNames.length) return res.json({ success: true, fixed: 0, failed: 0 });

    try {
      // Doppelte Sicherung: nur Drupal-10+-Module (der Lauf prüft schon nur diese)
      const okSet = await auditableSet(wantedNames);
      const targets = wantedNames.filter((m) => okSet.has(m));
      if (!targets.length) return res.json({ success: true, fixed: 0, failed: 0 });
      let fixed = 0; let failed = 0; let backupName = null;
      if (action === 'remove-misfiled' || action === 'remove-incomplete') {
        // Erst ALLES sichern (eine Datei), dann löschen — bricht das Sichern ab, wird nichts gelöscht.
        const snaps = [];
        for (const m of targets) { const s = await snapshotTranslation(job.langcode, m); if (s) snaps.push(s); }
        const backup = await writeBackup(action, job.langcode, snaps, req.user.username);
        backupName = path.basename(backup);
        for (const s of snaps) {
          try { await deleteTranslation(job.langcode, s.machine_name); dropAllFindings(s.machine_name); fixed++; }
          catch (e) { failed++; console.error(`[Audit] Entfernen ${s.machine_name}:`, e.message); }
        }
      } else {
        for (const m of targets) {
          try {
            const r = await resetTitle(job.langcode, m, req.user.username);
            if (r.ok) { fixed++; dropFinding(m, 'title'); } else failed++;
          } catch (e) { failed++; console.error(`[Audit] Titel ${m}:`, e.message); }
        }
      }
      console.log(`[Audit] ${action} (${job.langcode}): ${fixed} erledigt, ${failed} fehlgeschlagen [${req.user.username}]${backupName ? ' → ' + backupName : ''}`);
      res.json({ success: true, fixed, failed, backup: backupName });
    } catch (e) {
      console.error('[Audit] fix-assignments:', e);
      res.status(500).json({ error: 'Sammelaktion fehlgeschlagen — es wurde nichts gelöscht, falls die Sicherung nicht fertig wurde.' });
    }
  });

  // ── Code und Befehle im richtigen Tag korrigieren (lib/codeMarkup.js) ───────────────────────────
  /** Schreibt eine neue Beschreibung in die DB und die Übersetzungsdatei. Der Aufrufer sichert vorher. */
  async function writeBody(langcode, machine_name, html) {
    await db.execute('UPDATE translations SET body = ? WHERE machine_name = ? AND langcode = ?', [html, machine_name, langcode]);
    const file = transFile(langcode, machine_name);
    if (file && await fs.pathExists(file)) {
      try {
        const data = await fs.readJson(file);
        if (data.body && typeof data.body === 'object') data.body.value = html; else data.body = { value: html, summary: '' };
        await fs.writeJson(file, data, { spaces: 2 });
      } catch (e) {
        console.error(`[Audit] Datei nicht lesbar, Beschreibung nur in der DB geändert: ${file}: ${e.message}`);
      }
    }
  }

  /** Repariert die HTML-Struktur einer Übersetzung (lib/htmlStructure.js). */
  async function repairStructureOf(langcode, machine_name) {
    if (!validName(machine_name)) return { ok: false, reason: 'invalid_machine_name' };
    const [rows] = await db.execute('SELECT body FROM translations WHERE machine_name = ? AND langcode = ?', [machine_name, langcode]);
    if (!rows[0] || !rows[0].body) return { ok: false, reason: 'no_text' };
    const html = repairStructure(rows[0].body);
    if (html === rows[0].body) return { ok: true, changed: false };
    await writeBody(langcode, machine_name, html);
    return { ok: true, changed: true };
  }

  /** Korrigiert die Beschreibung EINER Übersetzung (DB + Datei). Der Aufrufer sichert vorher. */
  async function repairMarkup(langcode, machine_name) {
    if (!validName(machine_name)) return { ok: false, reason: 'invalid_machine_name' };
    if (!(await auditableSet([machine_name])).has(machine_name)) return { ok: false, reason: 'not_auditable' };
    const [rows] = await db.execute(
      `SELECT t.body AS tr_body, JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
       FROM translations t JOIN projects p ON p.machine_name = t.machine_name WHERE t.machine_name = ? AND t.langcode = ?`, [machine_name, langcode]);
    const r = rows[0];
    if (!r || !r.src_body || !r.tr_body) return { ok: false, reason: 'no_text' };
    const { html, changes } = fixMarkup(cleanSrc(r.src_body), r.tr_body);
    if (!changes) return { ok: true, changed: false };
    await writeBody(langcode, machine_name, html);
    return { ok: true, changed: true, changes, remaining: analyzeMarkup(cleanSrc(r.src_body), html) };
  }

  /** Nach dem Korrigieren: Treffer entfernen und, falls noch etwas Unkorrigierbares bleibt, neu eintragen. */
  function settleMarkupFinding(machine_name, title, remaining) {
    dropFinding(machine_name, 'markup');
    if (remaining && (remaining.missing.length || remaining.untagged.length || remaining.preChanged.length)) {
      job.findings.push({
        machine_name, title, check: 'markup', fixable: false, effort: 'manual', severity: 'high', items: remaining.missing.slice(0, 20),
        detail: `Code/Befehle nicht wie im Original ausgezeichnet: ${remaining.missing.length} Code-Ausdruck${remaining.missing.length === 1 ? '' : 'e'} fehl${remaining.missing.length === 1 ? 't' : 'en'} ganz oder weichen ab — bitte von Hand prüfen`,
      });
    }
    recomputeStats();
  }

  router.post('/audit/fix-markup', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const machine_name = String(req.body?.machine_name || '');
    try {
      const snap = await snapshotTranslation(job.langcode, machine_name);
      if (snap) await writeBackup('fix-markup', job.langcode, [snap], req.user.username);
      const r = await repairMarkup(job.langcode, machine_name);
      if (!r.ok) return res.status(400).json({ error: r.reason });
      const finding = job.findings.find((f) => f.machine_name === machine_name && f.check === 'markup');
      settleMarkupFinding(machine_name, finding?.title, r.remaining);
      res.json({ success: true, changed: r.changed, changes: r.changes || 0 });
    } catch (e) {
      console.error('[Audit] fix-markup Fehler:', e);
      res.status(500).json({ error: 'Korrektur fehlgeschlagen.' });
    }
  });

  router.post('/audit/fix-markups', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    try {
      const targets = job.findings.filter((f) => f.check === 'markup' && f.fixable).map((f) => ({ m: f.machine_name, t: f.title }));
      if (!targets.length) return res.json({ success: true, fixed: 0, failed: 0 });
      // Erst ALLES sichern (eine Datei), dann ändern.
      const snaps = [];
      for (const { m } of targets) { const s = await snapshotTranslation(job.langcode, m); if (s) snaps.push(s); }
      const backup = path.basename(await writeBackup('fix-markups', job.langcode, snaps, req.user.username));
      let fixed = 0; let failed = 0;
      for (const { m, t } of targets) {
        try {
          const r = await repairMarkup(job.langcode, m);
          if (r.ok) { fixed++; settleMarkupFinding(m, t, r.remaining); } else failed++;
        } catch (e) { failed++; console.error(`[Audit] fix-markups ${m}:`, e.message); }
      }
      console.log(`[Audit] fix-markups (${job.langcode}): ${fixed} korrigiert, ${failed} fehlgeschlagen [${req.user.username}] → ${backup}`);
      res.json({ success: true, fixed, failed, backup });
    } catch (e) {
      console.error('[Audit] fix-markups:', e);
      res.status(500).json({ error: 'Sammelkorrektur fehlgeschlagen — es wurde nichts geändert, falls die Sicherung nicht fertig wurde.' });
    }
  });

  // ── Arbeitsstapel für Reviewer: Spuren, Fall-Ansicht, Anwenden, Rückgängig ─────────────────────────
  const LANES = ['auto', 'decide', 'manual'];
  const caseKey = (f) => `${f.machine_name}:${f.check}`;

  function lanesSummary() {
    const out = { auto: { total: 0, byCheck: {} }, decide: { total: 0, byCheck: {} }, manual: { total: 0, byCheck: {} } };
    for (const f of job.findings) {
      const lane = out[f.effort || 'manual'];
      lane.total++;
      lane.byCheck[f.check] = (lane.byCheck[f.check] || 0) + 1;
    }
    return out;
  }

  /** Vorschlag und Vorher/Nachher-Ausschnitte für einen Treffer. */
  async function buildCase(f) {
    const [rows] = await db.execute(
      `SELECT t.title AS tr_title, t.body AS tr_body, p.title AS src_title,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
       FROM translations t JOIN projects p ON p.machine_name = t.machine_name WHERE t.machine_name = ? AND t.langcode = ?`, [f.machine_name, job.langcode]);
    const r = rows[0];
    const base = { machine_name: f.machine_name, title: f.title, check: f.check, effort: f.effort, severity: f.severity, detail: f.detail, fixable: !!f.fixable, items: f.items || [] };
    if (!r) return { ...base, snippets: [], gone: true };
    let snippets = [];
    if (f.check === 'title') snippets = [{ before: r.tr_title || '', after: r.src_title || '' }];
    else if (f.check === 'markup' && f.fixable) snippets = diffSnippets(r.tr_body, fixMarkup(cleanSrc(r.src_body), r.tr_body).html);
    else if (f.check === 'structure') snippets = diffSnippets(r.tr_body, repairStructure(r.tr_body));
    return { ...base, snippets, reviewHref: `/review/${f.machine_name}?lang=${job.langcode}` };
  }

  // Ein einzelner Fall mit Vorher/Nachher (für die Sammel-Vorschau).
  router.get('/audit/case', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    const f = job.findings.find((x) => x.machine_name === String(req.query.machine_name || '') && x.check === String(req.query.check || ''));
    if (!f) return res.status(404).json({ error: 'Fall nicht gefunden.' });
    try { res.json(await buildCase(f)); } catch (e) { console.error('[Audit] case:', e); res.status(500).json({ error: 'Fall konnte nicht geladen werden.' }); }
  });

  router.get('/audit/lanes', authenticateToken, isReviewerOrAdmin, (req, res) => {
    res.json({ langcode: job.langcode, running: job.running, lanes: lanesSummary() });
  });

  // Der nächste Fall einer Spur (ohne die in dieser Sitzung übersprungenen).
  router.get('/audit/queue', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (!job.langcode) return res.status(404).json({ error: 'Noch kein Audit-Lauf.' });
    const lane = String(req.query.lane || 'auto');
    if (!LANES.includes(lane)) return res.status(400).json({ error: 'Unbekannte Spur.' });
    const skip = new Set(String(req.query.exclude || '').split(',').filter(Boolean));
    const open = job.findings.filter((f) => (f.effort || 'manual') === lane && !skip.has(caseKey(f)))
      .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.machine_name.localeCompare(b.machine_name));
    const total = job.findings.filter((f) => (f.effort || 'manual') === lane).length;
    if (!open.length) return res.json({ remaining: 0, total, case: null });
    try {
      res.json({ remaining: open.length, total, case: await buildCase(open[0]) });
    } catch (e) {
      console.error('[Audit] queue:', e);
      res.status(500).json({ error: 'Fall konnte nicht geladen werden.' });
    }
  });

  /** Führt die Korrektur eines „auto“-Treffers aus (ohne Sicherung; der Aufrufer sichert). */
  async function applyFinding(f) {
    if (f.check === 'title') {
      const r = await resetTitle(job.langcode, f.machine_name, 'audit');
      if (r.ok) dropFinding(f.machine_name, 'title');
      return r.ok;
    }
    if (f.check === 'markup') {
      const r = await repairMarkup(job.langcode, f.machine_name);
      if (r.ok) settleMarkupFinding(f.machine_name, f.title, r.remaining);
      return r.ok;
    }
    if (f.check === 'structure') {
      const r = await repairStructureOf(job.langcode, f.machine_name);
      if (r.ok) dropFinding(f.machine_name, 'structure');
      return r.ok;
    }
    return false;
  }

  const findAuto = (m, check) => job.findings.find((f) => f.machine_name === m && f.check === check && f.effort === 'auto');

  router.post('/audit/apply', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const f = findAuto(String(req.body?.machine_name || ''), String(req.body?.check || ''));
    if (!f) return res.status(404).json({ error: 'Dieser Fall ist nicht (mehr) offen oder nicht automatisch korrigierbar.' });
    try {
      const snap = await snapshotTranslation(job.langcode, f.machine_name);
      const backup = snap ? path.basename(await writeBackup(`apply-${f.check}`, job.langcode, [snap], req.user.username)) : null;
      const ok = await applyFinding(f);
      if (!ok) return res.status(400).json({ error: 'Korrektur nicht möglich.' });
      res.json({ success: true, backup, lanes: lanesSummary() });
    } catch (e) {
      console.error('[Audit] apply:', e);
      res.status(500).json({ error: 'Korrektur fehlgeschlagen.' });
    }
  });

  router.post('/audit/apply-batch', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (busy(res)) return;
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 500) : [];
    const targets = items.map((x) => findAuto(String(x?.machine_name || ''), String(x?.check || ''))).filter(Boolean);
    if (!targets.length) return res.json({ success: true, fixed: 0, failed: 0 });
    try {
      // Erst ALLES sichern (eine Datei), dann ändern.
      const snaps = [];
      for (const f of targets) { const s = await snapshotTranslation(job.langcode, f.machine_name); if (s) snaps.push(s); }
      const backup = path.basename(await writeBackup('apply-batch', job.langcode, snaps, req.user.username));
      let fixed = 0; let failed = 0;
      for (const f of targets) {
        try { if (await applyFinding(f)) fixed++; else failed++; } catch (e) { failed++; console.error(`[Audit] apply-batch ${f.machine_name}:`, e.message); }
      }
      console.log(`[Audit] apply-batch (${job.langcode}): ${fixed} korrigiert, ${failed} fehlgeschlagen [${req.user.username}] → ${backup}`);
      res.json({ success: true, fixed, failed, backup, lanes: lanesSummary() });
    } catch (e) {
      console.error('[Audit] apply-batch:', e);
      res.status(500).json({ error: 'Sammelkorrektur fehlgeschlagen — es wurde nichts geändert, falls die Sicherung nicht fertig wurde.' });
    }
  });

  // „Zuletzt gemacht“: die Sicherungen, neueste zuerst.
  router.get('/audit/actions', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    try {
      await fs.ensureDir(BACKUP_DIR);
      const names = (await fs.readdir(BACKUP_DIR)).filter((n) => n.endsWith('.json') && /_(apply|fix)-/.test(n)).sort().reverse().slice(0, 15);
      const out = [];
      for (const name of names) {
        try {
          const b = await fs.readJson(path.join(BACKUP_DIR, name));
          out.push({ name, created: b.created, by: b.by, label: b.label, langcode: b.langcode, count: b.count, undone: !!b.undone });
        } catch (e) { /* defekte Datei überspringen */ }
      }
      res.json({ actions: out });
    } catch (e) {
      console.error('[Audit] actions:', e);
      res.status(500).json({ error: 'Liste nicht lesbar.' });
    }
  });

  // Rückgängig: stellt die gesicherten Zeilen und Dateien wieder her. Danach prüft der Client die Module neu (recheck).
  router.post('/audit/undo', authenticateToken, isReviewerOrAdmin, async (req, res) => {
    if (job.running) return res.status(409).json({ error: 'Audit läuft noch.' });
    const name = String(req.body?.name || '');
    if (!/^[\w.-]+\.json$/.test(name)) return res.status(400).json({ error: 'Ungültiger Name.' });
    const file = path.join(BACKUP_DIR, name);
    try {
      if (!(await fs.pathExists(file))) return res.status(404).json({ error: 'Sicherung nicht gefunden.' });
      const b = await fs.readJson(file);
      if (b.undone) return res.status(409).json({ error: 'Schon rückgängig gemacht.' });
      const machines = [];
      for (const it of b.items || []) {
        if (!it.row) continue;
        await db.execute('UPDATE translations SET title = ?, summary = ?, body = ? WHERE machine_name = ? AND langcode = ?',
          [it.row.title, it.row.summary, it.row.body, it.machine_name, it.langcode]);
        const tf = transFile(it.langcode, it.machine_name);
        if (tf && it.file != null) await fs.writeFile(tf, it.file);
        machines.push(it.machine_name);
      }
      b.undone = new Date().toISOString();
      await fs.writeJson(file, b, { spaces: 1 });
      console.log(`[Audit] Rückgängig: ${name} (${machines.length} Module) [${req.user.username}]`);
      res.json({ success: true, machines });
    } catch (e) {
      console.error('[Audit] undo:', e);
      res.status(500).json({ error: 'Rückgängig fehlgeschlagen.' });
    }
  });

  return router;
};
