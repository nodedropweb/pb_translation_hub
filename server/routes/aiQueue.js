const express = require('express');
const { decryptSecret } = require('../lib/secretCrypto');
const { parseCoreRange, parseType } = require('../lib/coreRange');
const { canEditLanguage } = require('../lib/security');

/**
 * Hintergrund-Warteschlange für KI-Übersetzungen (Gemini).
 *
 *   POST /api/ai/queue                     { langcode, filter, search?, core_version?, limit, note? }  neuen Auftrag anlegen
 *   GET  /api/ai/queue                                                                 Aufträge (eigene; Admin: alle)
 *   GET  /api/ai/queue/:id                                                             ein Auftrag + Fehlerliste
 *   POST /api/ai/queue/:id/pause | resume | cancel | retry-failed
 *
 * Der Server arbeitet die Module nacheinander ab (2 gleichzeitig), auch ohne offenen Browser, und macht nach
 * einem Neustart weiter. Läuft Gemini ins Limit oder ist der Schlüssel ungültig, wird der Auftrag pausiert
 * (nichts geht verloren) und kann mit „Fortsetzen“ wieder gestartet werden.
 */
module.exports = (ctx, { translateOne, loadGlossary, DEFAULT_PROMPT }) => {
  const { db, authenticateToken, getFilteredIndex } = ctx;
  const router = express.Router();

  const CONCURRENCY = 2;       // gleichzeitige Gemini-Anfragen
  const PAUSE_MS = 300;        // kleine Pause zwischen zwei Modulen je Worker
  const MAX_ITEMS = 2000;      // pro Auftrag
  const ALLOWED_FILTERS = ['missing', 'stale'];
  const short = (s, n = 480) => String(s ?? '').slice(0, n);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ── Worker ─────────────────────────────────────────────────────────────────

  let activeWorkers = 0;
  const jobCtx = new Map(); // jobId → { apiKey, promptTemplate, glossary, langcode, userId }
  let claimChain = Promise.resolve(); // Einträge nacheinander „claimen“ (kein doppeltes Bearbeiten)

  async function pauseJob(jobId, reason) {
    await db.execute("UPDATE ai_queue_jobs SET status = 'paused', last_error = ? WHERE id = ? AND status = 'running'", [short(reason), jobId]);
    jobCtx.delete(jobId);
    console.log(`[Queue] Auftrag ${jobId} pausiert: ${reason}`);
  }

  /** Rechte und Konto werden bei JEDEM Modul neu gelesen; nur Prompt-Zutaten (Glossar) bleiben zwischengespeichert. */
  async function contextFor(job) {
    const cached = jobCtx.get(job.id);
    const [u] = await db.execute('SELECT google_ai_key, ai_prompt, role, user_type, target_languages, is_active FROM users WHERE id = ?', [job.user_id]);
    // Gesperrte Konten oder entzogene Sprachen beenden auch laufende Aufträge.
    let languages = [];
    try { languages = JSON.parse(u[0]?.target_languages || '[]'); } catch (e) { languages = []; }
    const actor = u[0] ? { id: job.user_id, role: u[0].role, user_type: u[0].user_type, target_languages: languages } : null;
    if (!actor || !Number(u[0].is_active) || !canEditLanguage(actor, job.langcode)) {
      await pauseJob(job.id, 'Das Konto darf diese Sprache nicht (mehr) übersetzen.');
      return null;
    }
    const key = u[0] ? decryptSecret(u[0].google_ai_key) : null;
    if (!key) {
      await pauseJob(job.id, 'Kein Google-AI-Schlüssel im Profil des Auftraggebers.');
      return null;
    }
    const c = {
      apiKey: key,
      promptTemplate: u[0].ai_prompt || DEFAULT_PROMPT,
      glossary: cached ? cached.glossary : await loadGlossary(job.langcode),
      langcode: job.langcode,
      userId: job.user_id,
      actor,
    };
    jobCtx.set(job.id, c);
    return c;
  }

  /** Nächsten offenen Eintrag eines laufenden Auftrags reservieren (status → working). */
  function claimNext() {
    const run = claimChain.then(async () => {
      const [jobs] = await db.execute("SELECT id, user_id, langcode FROM ai_queue_jobs WHERE status = 'running' ORDER BY id LIMIT 1");
      const job = jobs[0];
      if (!job) return { job: null, item: null };
      const [items] = await db.execute("SELECT machine_name FROM ai_queue_items WHERE job_id = ? AND status = 'pending' ORDER BY machine_name LIMIT 1", [job.id]);
      if (!items[0]) return { job, item: null };
      await db.execute("UPDATE ai_queue_items SET status = 'working' WHERE job_id = ? AND machine_name = ?", [job.id, items[0].machine_name]);
      return { job, item: items[0].machine_name };
    });
    claimChain = run.catch(() => {});
    return run;
  }

  const KEEP_FINISHED = 10;    // so viele abgeschlossene/abgebrochene Aufträge bleiben sichtbar
  /** Alte, beendete Aufträge samt Einträgen löschen. Laufende und pausierte bleiben immer. */
  async function pruneJobs() {
    try {
      const [old] = await db.query(
        "SELECT id FROM ai_queue_jobs WHERE status IN ('done','cancelled') ORDER BY id DESC LIMIT 1000 OFFSET ?", [KEEP_FINISHED]
      );
      if (!old.length) return;
      const ids = old.map((r) => r.id);
      await db.query('DELETE FROM ai_queue_items WHERE job_id IN (?)', [ids]);
      await db.query('DELETE FROM ai_queue_jobs WHERE id IN (?)', [ids]);
      console.log(`[Queue] ${ids.length} alte Aufträge aufgeräumt (behalte die letzten ${KEEP_FINISHED}).`);
    } catch (e) {
      console.error('[Queue] Aufräumen fehlgeschlagen:', e.message);
    }
  }

  async function finishIfDone(jobId) {
    const [[c]] = await db.query("SELECT SUM(status IN ('pending','working')) AS open_items FROM ai_queue_items WHERE job_id = ?", [jobId]);
    if (Number(c.open_items || 0) === 0) {
      await db.execute("UPDATE ai_queue_jobs SET status = 'done', last_error = NULL WHERE id = ? AND status = 'running'", [jobId]);
      jobCtx.delete(jobId);
      console.log(`[Queue] Auftrag ${jobId} abgeschlossen.`);
      pruneJobs();
    }
  }

  async function workerLoop() {
    activeWorkers++;
    try {
      for (;;) {
        const { job, item } = await claimNext();
        if (!job) return;                       // nichts (mehr) zu tun
        if (!item) {                            // alles vergeben: fertig oder andere Worker arbeiten noch
          await finishIfDone(job.id);
          const [[c]] = await db.query("SELECT SUM(status = 'working') AS w FROM ai_queue_items WHERE job_id = ?", [job.id]);
          if (Number(c.w || 0) === 0) continue; // Auftrag ist jetzt „done“ → nächsten Auftrag suchen
          await sleep(1000);                    // andere Worker beenden ihre Module noch
          continue;
        }

        const c = await contextFor(job);
        if (!c) {                               // Auftrag pausiert (Schlüssel fehlt) → Eintrag zurück
          await db.execute("UPDATE ai_queue_items SET status = 'pending' WHERE job_id = ? AND machine_name = ?", [job.id, item]);
          continue;
        }

        try {
          const r = await translateOne({ apiKey: c.apiKey, promptTemplate: c.promptTemplate, glossary: c.glossary, machine_name: item, langcode: c.langcode, userId: c.userId, actor: c.actor });
          if (r) await db.execute("UPDATE ai_queue_items SET status = 'ok', error = NULL WHERE job_id = ? AND machine_name = ?", [job.id, item]);
          else await db.execute("UPDATE ai_queue_items SET status = 'failed', error = 'Modul nicht in der Datenbank' WHERE job_id = ? AND machine_name = ?", [job.id, item]);
        } catch (err) {
          const status = err.response?.status;
          const msg = err.response?.data?.error?.message || err.message || 'Unbekannter Fehler';
          if (status === 429 || /quota|rate.?limit|resource.?exhausted/i.test(msg)) {
            await db.execute("UPDATE ai_queue_items SET status = 'pending' WHERE job_id = ? AND machine_name = ?", [job.id, item]);
            await pauseJob(job.id, 'Gemini-Limit erreicht – bitte später fortsetzen.');
          } else if (status === 403 || (status === 400 && /api key/i.test(msg))) {
            await db.execute("UPDATE ai_queue_items SET status = 'pending' WHERE job_id = ? AND machine_name = ?", [job.id, item]);
            await pauseJob(job.id, 'Google-AI-Schlüssel ungültig oder ohne Berechtigung.');
          } else {
            console.error(`[Queue] ${item} fehlgeschlagen:`, short(msg, 200));
            await db.execute("UPDATE ai_queue_items SET status = 'failed', error = ? WHERE job_id = ? AND machine_name = ?", [short(status ? `Gemini ${status}: ${msg}` : msg), job.id, item]);
          }
        }
        await sleep(PAUSE_MS);
      }
    } catch (e) {
      console.error('[Queue] Worker-Fehler:', e.message);
    } finally {
      activeWorkers--;
    }
  }

  /** Worker starten (bis CONCURRENCY). Mehrfacher Aufruf ist harmlos. */
  function kick() {
    while (activeWorkers < CONCURRENCY) workerLoop();
  }

  // Nach einem Neustart: halb bearbeitete Einträge zurücksetzen und weitermachen.
  setTimeout(async () => {
    try {
      await db.execute("UPDATE ai_queue_items SET status = 'pending' WHERE status = 'working'");
      await pruneJobs();
      const [[c]] = await db.query("SELECT COUNT(*) AS n FROM ai_queue_jobs WHERE status = 'running'");
      if (c.n > 0) {
        console.log(`[Queue] ${c.n} laufende(r) Auftrag/Aufträge nach Neustart — mache weiter.`);
        kick();
      }
    } catch (e) {
      console.error('[Queue] Start-Prüfung fehlgeschlagen:', e.message);
    }
  }, 20000);

  // ── Hilfen für die API ─────────────────────────────────────────────────────

  async function jobsWithCounts(where, params) {
    const [rows] = await db.query(
      `SELECT j.id, j.user_id, u.username, j.langcode, j.status, j.total, j.note, j.last_error, j.created_at, j.updated_at,
              SUM(i.status = 'ok') AS ok, SUM(i.status = 'failed') AS failed,
              SUM(i.status = 'pending') AS pending, SUM(i.status = 'working') AS working
       FROM ai_queue_jobs j
       LEFT JOIN users u ON u.id = j.user_id
       LEFT JOIN ai_queue_items i ON i.job_id = j.id
       ${where}
       GROUP BY j.id ORDER BY j.id DESC LIMIT 20`, params
    );
    return rows.map((r) => ({
      ...r, ok: Number(r.ok || 0), failed: Number(r.failed || 0), pending: Number(r.pending || 0), working: Number(r.working || 0),
    }));
  }

  async function loadOwned(req, res) {
    const id = parseInt(req.params.id, 10);
    const [rows] = await db.execute('SELECT * FROM ai_queue_jobs WHERE id = ?', [id]);
    const job = rows[0];
    if (!job) { res.status(404).json({ error: 'Auftrag nicht gefunden.' }); return null; }
    if (job.user_id !== req.user.id && req.user.role !== 'admin') { res.status(403).json({ error: 'Nicht dein Auftrag.' }); return null; }
    return job;
  }

  // ── Routen ─────────────────────────────────────────────────────────────────

  router.post('/ai/queue', authenticateToken, async (req, res) => {
    const langcode = String(req.body?.langcode || '');
    const filter = String(req.body?.filter || 'missing');
    const search = String(req.body?.search || '');
    const limit = Math.min(Math.max(parseInt(req.body?.limit, 10) || 0, 1), MAX_ITEMS);
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(langcode)) return res.status(400).json({ error: 'Ungültige Sprache.' });
    if (!ALLOWED_FILTERS.includes(filter)) return res.status(400).json({ error: 'Nur „Fehlend“ und „Veraltet“ lassen sich übersetzen.' });
    if (!canEditLanguage(req.user, langcode)) return res.status(403).json({ error: 'Diese Sprache ist Ihrem Konto nicht zugeordnet.' });

    try {
      const [u] = await db.execute('SELECT google_ai_key FROM users WHERE id = ?', [req.user.id]);
      if (!(u[0] && decryptSecret(u[0].google_ai_key))) return res.status(400).json({ error: 'In deinem Profil fehlt der Google-AI-Schlüssel.' });

      const list = await getFilteredIndex(filter, search, langcode, limit, 0, null, false, parseCoreRange(req.body?.core_version), { type: parseType(req.body?.type) });
      let names = list.map((p) => p.machineName);

      // Module, die schon in einem aktiven Auftrag (gleiche Sprache) stehen, nicht doppelt einreihen
      const [busy] = await db.execute(
        `SELECT i.machine_name FROM ai_queue_items i JOIN ai_queue_jobs j ON j.id = i.job_id
         WHERE j.langcode = ? AND j.status IN ('running','paused') AND i.status IN ('pending','working')`, [langcode]
      );
      const taken = new Set(busy.map((b) => b.machine_name));
      const before = names.length;
      names = names.filter((n) => !taken.has(n));
      if (!names.length) return res.status(409).json({ error: before ? 'Alle diese Module stehen schon in einem laufenden Auftrag.' : 'Keine Module gefunden.' });

      const note = short(req.body?.note || `${filter === 'stale' ? 'Veraltet' : 'Fehlend'}`, 250);
      const [ins] = await db.execute('INSERT INTO ai_queue_jobs (user_id, langcode, status, total, note) VALUES (?, ?, ?, ?, ?)', [req.user.id, langcode, 'running', names.length, note]);
      const jobId = ins.insertId;
      for (let i = 0; i < names.length; i += 500) {
        await db.query('INSERT INTO ai_queue_items (job_id, machine_name) VALUES ?', [names.slice(i, i + 500).map((n) => [jobId, n])]);
      }
      console.log(`[Queue] Auftrag ${jobId} von ${req.user.username}: ${names.length} Module (${langcode}, ${note})`);
      kick();
      res.json({ success: true, id: jobId, total: names.length, skipped: before - names.length });
    } catch (e) {
      console.error('[Queue] Anlegen fehlgeschlagen:', e);
      res.status(500).json({ error: 'Auftrag konnte nicht angelegt werden.' });
    }
  });

  router.get('/ai/queue', authenticateToken, async (req, res) => {
    try {
      const jobs = req.user.role === 'admin' ? await jobsWithCounts('', []) : await jobsWithCounts('WHERE j.user_id = ?', [req.user.id]);
      res.json({ jobs, workers: activeWorkers });
    } catch (e) {
      console.error('[Queue] Liste:', e);
      res.status(500).json({ error: 'Aufträge konnten nicht geladen werden.' });
    }
  });

  router.get('/ai/queue/:id', authenticateToken, async (req, res) => {
    try {
      const job = await loadOwned(req, res);
      if (!job) return;
      const [one] = await jobsWithCounts('WHERE j.id = ?', [job.id]);
      const [fails] = await db.execute("SELECT machine_name, error FROM ai_queue_items WHERE job_id = ? AND status = 'failed' ORDER BY machine_name LIMIT 100", [job.id]);
      res.json({ job: one, failures: fails });
    } catch (e) {
      console.error('[Queue] Detail:', e);
      res.status(500).json({ error: 'Auftrag konnte nicht geladen werden.' });
    }
  });

  async function setStatus(req, res, to, from) {
    try {
      const job = await loadOwned(req, res);
      if (!job) return;
      if (!from.includes(job.status)) return res.status(409).json({ error: `Geht nicht im Status „${job.status}“.` });
      await db.execute('UPDATE ai_queue_jobs SET status = ?, last_error = NULL WHERE id = ?', [to, job.id]);
      if (to === 'cancelled') pruneJobs();
      jobCtx.delete(job.id);
      if (to === 'running') kick();
      res.json({ success: true });
    } catch (e) {
      console.error('[Queue] Statuswechsel:', e);
      res.status(500).json({ error: 'Aktion fehlgeschlagen.' });
    }
  }
  router.post('/ai/queue/:id/pause', authenticateToken, (req, res) => setStatus(req, res, 'paused', ['running']));
  router.post('/ai/queue/:id/resume', authenticateToken, (req, res) => setStatus(req, res, 'running', ['paused']));
  router.post('/ai/queue/:id/cancel', authenticateToken, (req, res) => setStatus(req, res, 'cancelled', ['running', 'paused']));

  // Beendete Aufträge entfernen (fertig oder abgebrochen). Laufende und pausierte müssen erst abgebrochen werden.
  router.delete('/ai/queue/:id', authenticateToken, async (req, res) => {
    try {
      const job = await loadOwned(req, res);
      if (!job) return;
      if (!['done', 'cancelled'].includes(job.status)) {
        return res.status(409).json({ error: 'Der Auftrag läuft oder ist pausiert. Erst abbrechen, dann entfernen.' });
      }
      await db.execute('DELETE FROM ai_queue_items WHERE job_id = ?', [job.id]);
      await db.execute('DELETE FROM ai_queue_jobs WHERE id = ?', [job.id]);
      jobCtx.delete(job.id);
      res.json({ success: true });
    } catch (e) {
      console.error('[Queue] Entfernen:', e);
      res.status(500).json({ error: 'Auftrag konnte nicht entfernt werden.' });
    }
  });

  // Alle beendeten Aufträge auf einmal entfernen (Admins: alle, sonst nur die eigenen).
  router.post('/ai/queue/clear-finished', authenticateToken, async (req, res) => {
    try {
      const [rows] = req.user.role === 'admin'
        ? await db.query("SELECT id FROM ai_queue_jobs WHERE status IN ('done','cancelled')")
        : await db.query("SELECT id FROM ai_queue_jobs WHERE status IN ('done','cancelled') AND user_id = ?", [req.user.id]);
      const ids = rows.map((r) => r.id);
      if (ids.length) {
        await db.query('DELETE FROM ai_queue_items WHERE job_id IN (?)', [ids]);
        await db.query('DELETE FROM ai_queue_jobs WHERE id IN (?)', [ids]);
        ids.forEach((id) => jobCtx.delete(id));
      }
      res.json({ success: true, removed: ids.length });
    } catch (e) {
      console.error('[Queue] Aufräumen:', e);
      res.status(500).json({ error: 'Aufträge konnten nicht entfernt werden.' });
    }
  });

  // Fehlgeschlagene Module noch einmal versuchen
  router.post('/ai/queue/:id/retry-failed', authenticateToken, async (req, res) => {
    try {
      const job = await loadOwned(req, res);
      if (!job) return;
      const [r] = await db.execute("UPDATE ai_queue_items SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'", [job.id]);
      if (r.affectedRows > 0) {
        await db.execute("UPDATE ai_queue_jobs SET status = 'running', last_error = NULL WHERE id = ? AND status IN ('done','paused')", [job.id]);
        jobCtx.delete(job.id);
        kick();
      }
      res.json({ success: true, retried: r.affectedRows });
    } catch (e) {
      console.error('[Queue] Retry:', e);
      res.status(500).json({ error: 'Aktion fehlgeschlagen.' });
    }
  });

  return router;
};
