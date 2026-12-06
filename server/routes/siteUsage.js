const express = require('express');

/**
 * Nutzung des Moduls pb_localizer: welche Websites fragen den Hub ab?
 *
 *   (Middleware)            zählt unauthentifizierte Modul-Anfragen (Übersetzungen, Kategorienamen)
 *   GET /api/admin/sites    Auswertung für die Seite „Installationen“ (nur Admin)
 *
 * Quelle ist allein der Header `X-PB-Site-Url` (Schema + Host, vom Modul gesendet, abschaltbar). Er ist selbst
 * gemeldet und nicht überprüfbar. Es werden KEINE IP-Adressen gespeichert; Anfragen ohne Header zählen nur in
 * einer Summe. Daten älter als 90 Tage werden gelöscht (so steht es in der README des Moduls).
 */
const RETENTION_DAYS = 90;
const MAX_SITES = 20000;           // Schutz vor Flut erfundener Hostnamen
const FLUSH_MS = 30 * 1000;
const HOST_RE = /^https?:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/;
// Pfade, über die das Modul den Hub abfragt: /api/<sprache>/<modul>.json und /api/categories/names
const MODULE_PATH = /^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})?\/[a-z0-9_.-]+\.json|categories\/names)$/i;
const LANG_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i;

/** Header → "https://host" oder null (ungültig). */
function parseSiteUrl(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase().replace(/\/+$/, '');
  if (v.length > 190 || !HOST_RE.test(v)) return null;
  return v;
}

module.exports = (ctx) => {
  const { db, authenticateToken, isAdmin } = ctx;
  const router = express.Router();

  // Eine Adresse darf je Tag nur wenige verschiedene Website-Namen melden (Schutz vor erfundenen Angaben).
  const MAX_HOSTS_PER_ADDRESS = 20;
  let seen = { day: '', byAddress: new Map() };
  function plausible(address, host) {
    if (!host) return host;
    const now = new Date().toISOString().slice(0, 10);
    if (seen.day !== now || seen.byAddress.size > 50000) seen = { day: now, byAddress: new Map() };
    const hosts = seen.byAddress.get(address) || new Set();
    if (!hosts.has(host) && hosts.size >= MAX_HOSTS_PER_ADDRESS) return '';
    hosts.add(host);
    seen.byAddress.set(address, hosts);
    return host;
  }

  // Zwischenspeicher: site_host → { n, langs:Set }  (wird alle 30 s in die DB geschrieben)
  let pending = new Map();
  let knownSites = null;   // Anzahl bekannter Websites (für die Obergrenze)

  const today = () => new Date().toISOString().slice(0, 10);

  router.use((req, res, next) => {
    try {
      if (req.method === 'GET' && !req.headers.authorization && MODULE_PATH.test(req.path)) {
        const host = plausible(req.ip, parseSiteUrl(req.headers['x-pb-site-url']) ?? '');   // ohne/ungültiger Header → Summe
        const first = req.path.split('/')[1] || '';
        const lang = LANG_RE.test(first) && first !== 'categories' ? first.toLowerCase() : String(req.query.langcode || '').toLowerCase();
        const e = pending.get(host) || { n: 0, langs: new Set() };
        e.n++;
        if (LANG_RE.test(lang)) e.langs.add(lang);
        pending.set(host, e);
      }
    } catch { /* Zählen darf nie eine Anfrage stören */ }
    next();
  });

  async function flush() {
    if (pending.size === 0) return;
    const batch = pending;
    pending = new Map();
    try {
      if (knownSites === null) {
        const [[c]] = await db.query('SELECT COUNT(*) AS n FROM site_usage_sites');
        knownSites = Number(c.n);
      }
      const day = today();
      for (const [host, e] of batch) {
        const [ex] = await db.execute('SELECT languages FROM site_usage_sites WHERE site_host = ?', [host]);
        if (!ex[0]) {
          if (knownSites >= MAX_SITES) continue;
          knownSites++;
        }
        const langs = new Set([...(ex[0]?.languages ? ex[0].languages.split(',').filter(Boolean) : []), ...e.langs]);
        const langStr = [...langs].sort().join(',').slice(0, 255);
        await db.execute(
          `INSERT INTO site_usage_sites (site_host, first_seen, last_seen, total_requests, languages)
           VALUES (?, NOW(), NOW(), ?, ?)
           ON DUPLICATE KEY UPDATE last_seen = NOW(), total_requests = total_requests + VALUES(total_requests), languages = VALUES(languages)`,
          [host, e.n, langStr]
        );
        await db.execute(
          `INSERT INTO site_usage_daily (site_host, day, requests) VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE requests = requests + VALUES(requests)`,
          [host, day, e.n]
        );
      }
    } catch (err) {
      console.error('[Sites] Speichern fehlgeschlagen:', err.message);
    }
  }

  async function prune() {
    try {
      const [a] = await db.execute(`DELETE FROM site_usage_daily WHERE day < DATE_SUB(CURDATE(), INTERVAL ${RETENTION_DAYS} DAY)`);
      const [b] = await db.execute(`DELETE FROM site_usage_sites WHERE last_seen < DATE_SUB(NOW(), INTERVAL ${RETENTION_DAYS} DAY)`);
      knownSites = null;
      if (a.affectedRows || b.affectedRows) console.log(`[Sites] Aufgeräumt: ${b.affectedRows} Websites, ${a.affectedRows} Tageswerte (älter als ${RETENTION_DAYS} Tage).`);
    } catch (err) {
      console.error('[Sites] Aufräumen fehlgeschlagen:', err.message);
    }
  }

  setInterval(flush, FLUSH_MS);
  setInterval(prune, 6 * 60 * 60 * 1000);
  setTimeout(prune, 60 * 1000);

  router.get('/admin/sites', authenticateToken, isAdmin, async (req, res) => {
    try {
      await flush();
      const [sites] = await db.query(
        `SELECT s.site_host AS host, s.first_seen, s.last_seen, s.total_requests AS total, s.languages,
                COALESCE(SUM(CASE WHEN d.day >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) THEN d.requests END), 0) AS r7,
                COALESCE(SUM(CASE WHEN d.day >= DATE_SUB(CURDATE(), INTERVAL 29 DAY) THEN d.requests END), 0) AS r30
         FROM site_usage_sites s
         LEFT JOIN site_usage_daily d ON d.site_host = s.site_host
         GROUP BY s.site_host, s.first_seen, s.last_seen, s.total_requests, s.languages
         ORDER BY s.last_seen DESC`
      );
      const [daily] = await db.query(
        `SELECT day, SUM(requests) AS requests, COUNT(DISTINCT CASE WHEN site_host <> '' THEN site_host END) AS sites
         FROM site_usage_daily WHERE day >= DATE_SUB(CURDATE(), INTERVAL 29 DAY) GROUP BY day ORDER BY day`
      );
      const num = (v) => Number(v || 0);
      const rows = sites.map((s) => ({
        host: s.host, first_seen: s.first_seen, last_seen: s.last_seen,
        total: num(s.total), r7: num(s.r7), r30: num(s.r30),
        languages: s.languages ? s.languages.split(',').filter(Boolean) : [],
      }));
      const named = rows.filter((r) => r.host !== '');
      const anon = rows.find((r) => r.host === '');
      res.json({
        retentionDays: RETENTION_DAYS,
        total: named.length,
        active7: named.filter((r) => r.r7 > 0).length,
        active30: named.filter((r) => r.r30 > 0).length,
        anonymous: anon ? { r7: anon.r7, r30: anon.r30, total: anon.total, last_seen: anon.last_seen } : null,
        sites: named,
        daily: daily.map((d) => ({ day: typeof d.day === 'string' ? d.day.slice(0, 10) : new Date(d.day).toISOString().slice(0, 10), requests: num(d.requests), sites: num(d.sites) })),
      });
    } catch (e) {
      console.error('[Sites] Auswertung:', e);
      res.status(500).json({ error: 'Auswertung konnte nicht geladen werden.' });
    }
  });

  return router;
};
module.exports.parseSiteUrl = parseSiteUrl;
