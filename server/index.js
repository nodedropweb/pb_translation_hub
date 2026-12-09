require('dotenv').config();
const express = require('express');
const { parseCoreRange, coreSql, typeSql } = require('./lib/coreRange');
const axios = require('axios');
const cors = require('cors');
const helmet = require('helmet');
const bodyParser = require('body-parser');
const fs = require('fs-extra');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const multer = require('multer');
const { createAuth } = require('./lib/session');
const { isLangcode, sniffImage } = require('./lib/security');
const limits = require('./lib/limits');
const { registerUnsplashRoutes } = require('./unsplash');
const { runMigrations }          = require('./db_migrate');

// No insecure fallback: a guessable default secret would let anyone forge
// valid JWTs if the env var is ever missing on a fresh deployment.
if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Refusing to start.');
  process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET;

// Profilbilder: nur im Arbeitsspeicher annehmen; gespeichert wird erst, wenn der INHALT ein Bild ist,
// und mit einer Endung, die der Server vergibt (siehe routes/auth.js).
const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
});

// Middleware to check admin role
const isAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') next();
  else res.status(403).json({ error: 'Admin access required' });
};

// Middleware to block translators from review queue
const isReviewerOrAdmin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (req.user.role === 'admin' || req.user.user_type === 'reviewer') next();
  else res.status(403).json({ error: 'Review access is restricted to reviewers and admins.' });
};

const db = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  user: process.env.DB_USER || 'pb_hub',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'pb_translation_hub',
  // mysql2 returns DECIMAL columns (e.g. SUM(CASE WHEN ... THEN 1 ELSE 0 END))
  // as strings by default to avoid precision loss. The Flutter client's
  // FilterCounts model expects real ints, so a string there throws during
  // JSON parsing — silently swallowed by the client's catch-all, making all
  // filter counts show 0. Cast DECIMAL results to JS numbers globally.
  decimalNumbers: true,
  waitForConnections: true,
  connectionLimit: parseInt(process.env.DB_CONNECTION_LIMIT) || 100,
  queueLimit: 0
});

const { authenticateToken, optionalAuth, resolve: resolveUser } = createAuth(db, JWT_SECRET);

const app = express();
// Anzahl der vertrauenswürdigen Proxys davor (Webserver mit TLS und nginx der Oberfläche). Nur so sieht der Server
// die echte Adresse der Anfrage; "true" wäre falsch, weil sich die Adresse dann fälschen ließe.
const TRUST_PROXY = Number(process.env.TRUST_PROXY ?? 2);
app.set('trust proxy', Number.isInteger(TRUST_PROXY) && TRUST_PROXY >= 0 ? TRUST_PROXY : 2);
app.disable('x-powered-by');
const PORT = process.env.PORT || 9901;
const DATA_DIR = path.join(__dirname, 'data');
const METADATA_DIR = path.join(DATA_DIR, 'metadata');
const TRANSLATIONS_DIR = path.join(DATA_DIR, 'translations');
const LANGUAGES_FILE = path.join(__dirname, 'languages.json');
const STATUS_FILE = path.join(DATA_DIR, 'status.json');

// Ensure directories exist
fs.ensureDirSync(METADATA_DIR);
fs.ensureDirSync(TRANSLATIONS_DIR);
fs.ensureDirSync(path.join(__dirname, 'uploads/avatars'));

// Origin allowlist instead of reflecting every caller: the API is only ever
// called from the admin Flutter app (web build) and local dev. Falls back to
// allowing all origins only if no allowlist is configured, so this cannot
// brick a deployment that forgot to set the env var — but every real
// deployment should set CORS_ALLOWED_ORIGINS.
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors(allowedOrigins.length ? {
  origin: allowedOrigins,
} : undefined));
// Oberfläche selbst ausliefern (nur wenn SERVE_CLIENT_DIR gesetzt ist, z. B. als Cloudron-App). Vor helmet.
if (process.env.SERVE_CLIENT_DIR) require('./lib/clientServer').install(app, process.env.SERVE_CLIENT_DIR);
app.use(helmet({
  // Der Server liefert nur Daten, nie eine Anwendung: Nichts darf nachgeladen oder ausgeführt werden.
  // (Die Oberfläche bekommt ihre eigene Richtlinie vom nginx und aus dem Build.)
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], styleSrc: ["'unsafe-inline'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
  },
}));
app.use(bodyParser.json({ limit: '10mb' }));
// Ein Sprachcode wird oft Teil eines Dateipfads: überall zuerst prüfen.
app.use('/api', (req, res, next) => {
  for (const value of [req.query?.langcode, req.query?.lang, req.body?.langcode]) {
    if (value !== undefined && value !== '' && !isLangcode(value)) return res.status(400).json({ error: 'Ungültiger Sprachcode.' });
  }
  next();
});
// Hochgeladene Dateien: ausschließlich Bilder, und selbst die ohne jede Ausführungsmöglichkeit.
app.use('/uploads', (req, res, next) => (/^\/avatars\/[A-Za-z0-9_-]+\.(png|jpe?g|webp|gif)$/i.test(req.path) ? next() : res.status(404).end()),
  express.static(path.join(__dirname, 'uploads'), {
    setHeaders: (res) => {
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    },
  }));
// Anfragebegrenzung je Adresse (siehe lib/limits.js).
limits.install(app, resolveUser);

// --- Unsplash Service ---
registerUnsplashRoutes(app, { optionalAuth });

// --- Sync State ---
let syncStatus = {
  active: false,
  finished: false,
  current: 0,
  total: 38252,
  lastMachineName: '',
  error: null,
  shouldStop: false,
  lastFullSync: null,
  // Start-Zeitpunkt (ISO) des letzten erfolgreichen Quick-Syncs. Baseline für den
  // nächsten Delta-Sync = max(lastFullSync, lastQuickSync), damit die Zeitfenster
  // lückenlos aneinander anschließen.
  lastQuickSync: null,
  syncType: null, // 'quick' | 'full' | null
};

// Load last status if exists
if (fs.existsSync(STATUS_FILE)) {
  try {
    const savedStatus = fs.readJsonSync(STATUS_FILE);
    syncStatus = { ...syncStatus, ...savedStatus, active: false };
  } catch (e) {}
}

const saveStatus = () => {
  fs.writeJsonSync(STATUS_FILE, syncStatus);
};

app.get('/', (req, res) => {
  let statusText = 'Idle';
  if (syncStatus.active) statusText = 'Syncing...';
  else if (syncStatus.finished) statusText = 'Finished (Complete)';
  
  res.send(`
    <div style="font-family: sans-serif; padding: 2rem; line-height: 1.6;">
      <h1>PB Translation Hub Backend</h1>
      <p>This is the <strong>API and Mirror Server</strong>.</p>
      <ul>
        <li><strong>Frontend (UI):</strong> <a href="http://localhost:5173">http://localhost:5173</a></li>
        <li><strong>API Status:</strong> Running</li>
        <li><strong>Sync Status:</strong> <span style="color: ${syncStatus.finished ? 'green' : 'inherit'}">${statusText}</span> (${syncStatus.current.toLocaleString()} files)</li>
        <li><strong>Last Sync:</strong> ${syncStatus.lastFullSync || 'Never'}</li>
      </ul>
    </div>
  `);
});

const { drupalGet, sleep: syncSleep, SYNC_DELAY_MS } = require('./lib/drupalApi');

// --- Drupal.org API Constants ---
const DRUPAL_ORG_API = 'https://www.drupal.org/jsonapi/index/project_modules';
const DETAIL_API = 'https://www.drupal.org/jsonapi/node/project_module';
const DRUPAL_API_TIMEOUT = 15000; // ms — prevents a stalled drupal.org response from wedging the sync loop forever

// --- Helper Functions ---
function fixDrupalUrl(url) {
  if (!url) return null;
  let fixed = url;
  if (fixed.startsWith('public://')) {
    fixed = fixed.replace('public://', '/files/');
  }
  if (!fixed.startsWith('http')) {
    fixed = `https://www.drupal.org${fixed.startsWith('/') ? '' : '/'}${fixed}`;
  }
  return fixed;
}

function fixRelativeUrls(html) {
  if (typeof html !== 'string') return '';
  const base = 'https://www.drupal.org';
  html = html.replace(
    /(src|href)=["']\/\/(?:www\.)?drupal\.org(\/[^"']+)["']/g,
    `$1="${base}$2"`
  );
  html = html.replace(
    /(src|href)=["']\/(sites|files|core|themes|modules|node|user|media|libraries)\/([^"']+)["']/g,
    `$1="${base}/$2/$3"`
  );
  html = html.replace(
    /(src|href)=["'](sites|files|core|themes|modules)\/([^"']+)["']/g,
    `$1="${base}/$2/$3"`
  );
  return html;
}

function stripHtml(html) {
  if (!html) return '';
  return html.replace(/<[^>]*>?/gm, '');
}

// Wie der Project Browser (Project::setSummary): Tags entfernen, auf 200 Zeichen kürzen,
// an der Wortgrenze, mit „…“ (die Auslassung zählt zur Länge).
function getExcerpt(html, limit = 200) {
  if (typeof html !== 'string') return '';
  const text = stripHtml(html).replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  let cut = text.substring(0, limit - 1);
  const lastSpace = cut.search(/\s\S*$/);
  if (lastSpace > 0) cut = cut.substring(0, lastSpace);
  return cut.trimEnd() + '…';
}

// --- Shared Filtering Logic (SQL version) ---
async function getFilteredIndex(filter, search, langcode, limit = null, offset = 0, machine_names = null, prioritize_priority = false, core_version = null, options = {}) {
  if (search === 'undefined' || search === 'null') search = '';
  if (typeof search === 'string') search = search.trim();
  if (filter === 'undefined' || filter === 'null' || typeof filter === 'object') filter = 'all';
  // Zahl/Text ("11", "10-12") oder bereits geparster Bereich
  const coreVer = core_version && typeof core_version === 'object' ? core_version : parseCoreRange(core_version);

  // Performance: Bei Paginierung zuerst NUR die Namen der Seite bestimmen (ohne die
  // großen Spalten data/body — sonst sortiert die DB ~41k Zeilen samt JSON-Blobs,
  // das waren ~14 s pro Seite) und die schweren Spalten erst für diese ≤50 Zeilen laden.
  const FULL_SELECT = `
    SELECT
      p.machine_name as machineName,
      p.title,
      p.data,
      t.title as t_title,
      t.summary as t_summary,
      t.body as t_body,
      t.source_hash as t_source_hash,
      t.updated_at as t_updated_at,
      t.is_reviewed,
      p.changed as p_changed`;
  const paged = limit !== null;

  let query = `
    ${paged ? '/*SELECT*/' : FULL_SELECT}
    FROM projects p
    LEFT JOIN translations t ON p.machine_name = t.machine_name AND t.langcode = ?
    WHERE ${filter === 'ignored' ? 'p.machine_name IN (SELECT machine_name FROM ignored_projects)' : 'p.machine_name NOT IN (SELECT machine_name FROM ignored_projects)'}
  `;
  const params = [langcode];

  if (Array.isArray(machine_names) && machine_names.length > 0) {
    const placeholders = machine_names.map(() => '?').join(',');
    query += ` AND p.machine_name IN (${placeholders}) `;
    params.push(...machine_names);
  }

  if (search) {
    query += ` AND (
      p.machine_name LIKE ? OR
      p.title LIKE ? OR
      p.machine_name IN (SELECT machine_name FROM translations WHERE langcode = ? AND title LIKE ?)
    ) `;
    params.push(`%${search}%`, `%${search}%`, langcode, `%${search}%`);
  }

  if (filter === 'missing') {
    query += ` AND t.machine_name IS NULL `;
  } else if (filter === 'translated') {
    query += ` AND t.machine_name IS NOT NULL `;
  } else if (filter === 'stale') {
    // p.src_hash = gespeicherte Spalte (Migration 010), identisch zur früheren MD5-Formel.
    query += ` AND t.machine_name IS NOT NULL
      AND t.source_hash IS NOT NULL AND t.source_hash != ''
      AND p.src_hash != t.source_hash `;
  } else if (filter === 'review') {
    query += ` AND t.machine_name IS NOT NULL AND t.is_reviewed = FALSE `;
  } else if (filter === 'released') {
    query += ` AND t.machine_name IS NOT NULL AND t.is_reviewed = TRUE `;
  } else if (filter === 'priority') {
    // "Priority" now means: on the curated priority list, but not yet
    // Drupal-12-compatible (semver_max < 12000000). Driven from projects p
    // (not translations), so it can never show a nonzero count with an empty
    // list — unlike the old "priority-listed AND untranslated" definition,
    // which silently dropped priority modules never synced into `projects`.
    query += ` AND p.machine_name IN (SELECT machine_name FROM priority_projects) AND p.semver_max < 12000000 `;
  }

  if (coreVer) {
    query += coreSql(coreVer, 'p.');
  }
  query += typeSql(options.type, 'p.');

  // Nur zählen, oder das Modul nach einem bestimmten suchen: beides ohne die großen Spalten.
  if (options.countOnly) {
    const [[row]] = await db.execute(query.replace('/*SELECT*/', '').replace(FULL_SELECT, 'SELECT COUNT(*) AS n'), params);
    return Number(row.n);
  }
  if (options.after !== undefined) {
    query += ' AND p.machine_name > ? ';
    params.push(options.after);
  }

  let orderClause = '';
  const orderParams = [];

  if (prioritize_priority) {
    // Matches the 'priority' filter's meaning: surface priority-listed
    // modules that still lack Drupal 12 support first.
    orderClause += ` (p.machine_name IN (SELECT machine_name FROM priority_projects) AND p.semver_max < 12000000) DESC, `;
  }

  if (search) {
    orderClause += `
      CASE 
        WHEN p.machine_name = ? THEN 0
        WHEN p.title = ? THEN 0
        WHEN p.machine_name LIKE ? THEN 1
        WHEN p.title LIKE ? THEN 1
        ELSE 2
      END,
    `;
    orderParams.push(search, search, `${search}%`, `${search}%`);
  }
  // Nur Themes: die meistgenutzten zuerst, so übersetzt auch die KI zuerst, was viele sehen.
  if (options.type === 'theme') {
    orderClause += ` (SELECT u.installs FROM store_theme_usage u
      WHERE u.machine_name = CONVERT(p.machine_name USING utf8mb4) COLLATE utf8mb4_unicode_ci) DESC, `;
  }

  query += ` ORDER BY ${orderClause} p.machine_name ASC `;
  params.push(...orderParams);

  if (limit !== null) {
    query += ` LIMIT ? OFFSET ? `;
    params.push(parseInt(limit), parseInt(offset));
  }

  // Ohne Begrenzung gibt es nur Namen: Die ganze Liste samt Rohdaten würde den Arbeitsspeicher sprengen.
  if (!paged) {
    const [rows] = await db.execute(query.replace(FULL_SELECT, 'SELECT p.machine_name as machineName'), params);
    return rows;
  }

  // Schritt 1: nur die machine_names der Seite (leichte Spalten, Sortierung ohne Blobs).
  const [idRows] = await db.execute(query.replace('/*SELECT*/', 'SELECT p.machine_name as machineName'), params);
  if (idRows.length === 0) return [];
  const names = idRows.map(r => r.machineName);

  // Schritt 2: schwere Spalten nur für diese Zeilen, Reihenfolge aus Schritt 1 beibehalten.
  const [full] = await db.query(
    `${FULL_SELECT}
     FROM projects p
     LEFT JOIN translations t ON p.machine_name = t.machine_name AND t.langcode = ?
     WHERE p.machine_name IN (?)`,
    [langcode, names]
  );
  const byName = new Map(full.map(r => [r.machineName, r]));
  return names.map(n => byName.get(n)).filter(Boolean);
}

// --- Sync-Event-Protokollierung ------------------------------------------------
//
// Erkennt während des Syncs (VOR dem projects-Upsert), ob ein Modul neu ist,
// seine Beschreibung sich geändert hat, und welche Übersetzungen dadurch
// veraltet werden. Speist die Tabelle sync_events (Migration 009) für das
// Analyse-Dashboard.

// Extrahiert die übersetzungsrelevanten Beschreibungsfelder aus einem
// JSON:API-Objekt (entspricht den Feldern der Stale-MD5-Formel).
function extractDesc(dataObj) {
  const a = (dataObj && dataObj.attributes) || {};
  return {
    title:   a.title || '',
    summary: (a.body && a.body.summary != null) ? a.body.summary : '',
    body:    (a.body && a.body.value   != null) ? a.body.value   : '',
  };
}

function descriptionChanged(oldData, newItem) {
  const o = extractDesc(oldData);
  const n = extractDesc(newItem);
  return o.title !== n.title || o.summary !== n.summary || o.body !== n.body;
}

// Muss VOR dem projects-Upsert aufgerufen werden (nutzt die alte p.data in der DB).
// Fehler dürfen den Sync niemals abbrechen — daher try/catch + nur loggen.
async function recordSyncEvents(machineName, newItem) {
  try {
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const [rows] = await db.execute('SELECT data FROM projects WHERE machine_name = ?', [machineName]);

    if (rows.length === 0) {
      await db.execute(
        `INSERT IGNORE INTO sync_events (machine_name, event_type, langcode, event_date)
         VALUES (?, 'new_module', NULL, ?)`,
        [machineName, today]
      );
      return;
    }

    let oldData = null;
    try {
      oldData = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    } catch (_) { /* korrupte alte Daten → wie geändert behandeln */ }

    if (!descriptionChanged(oldData, newItem)) return;

    await db.execute(
      `INSERT IGNORE INTO sync_events (machine_name, event_type, langcode, event_date)
       VALUES (?, 'description_changed', NULL, ?)`,
      [machineName, today]
    );

    // Übersetzungen, die VOR der Quelländerung aktuell waren (source_hash == aktuelle
    // MD5 der alten Daten), werden durch die Textänderung jetzt veraltet.
    const [trows] = await db.execute(
      `SELECT t.langcode FROM translations t
       JOIN projects p ON t.machine_name = p.machine_name
       WHERE t.machine_name = ?
         AND t.source_hash IS NOT NULL AND t.source_hash != ''
         AND MD5(CONCAT(
           IFNULL(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.title')), ''),
           IFNULL(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')), 'null'), ''),
           IFNULL(JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')), '')
         )) = t.source_hash`,
      [machineName]
    );

    for (const tr of trows) {
      await db.execute(
        `INSERT IGNORE INTO sync_events (machine_name, event_type, langcode, event_date)
         VALUES (?, 'stale', ?, ?)`,
        [machineName, tr.langcode, today]
      );
    }
  } catch (e) {
    console.error(`[sync_events] recordSyncEvents fehlgeschlagen für ${machineName}:`, e.message);
  }
}

/**
 * Eine Seite der Projektliste speichern (projects, Metadatei, Ereignisse). Unveränderte Projekte werden übersprungen.
 * Nutzen der Abgleich der Module und der der Themes (lib/themes.js). `tally(kind, machineName)` zählt mit:
 * 'seen' für jedes Projekt, dann 'skipped', 'updated' oder 'added'.
 */
async function saveProjectPage(data, included, tally = () => {}) {
  const fileMap = {};
  included.forEach(inc => {
    if (inc.type === 'file--file') {
      fileMap[inc.id] = inc.attributes.uri.url;
    }
  });

  // Bereits bekannte `changed`-Stände der Seite in EINER Abfrage holen, um
  // unveränderte Module zu überspringen (kein Event, keine Datei, kein Upsert).
  const pageItems = data.filter(i => i.attributes?.field_project_machine_name);
  const knownChanged = new Map();
  if (pageItems.length > 0) {
    const [rows] = await db.query(
      'SELECT machine_name, changed FROM projects WHERE machine_name IN (?)',
      [pageItems.map(i => i.attributes.field_project_machine_name)]
    );
    rows.forEach(r => knownChanged.set(r.machine_name, r.changed));
  }

  const upserts = [];
  for (const item of pageItems) {
    const machineName = item.attributes.field_project_machine_name;
    if (item.relationships?.field_project_images?.data) {
      item.meta = item.meta || {};
      item.meta.screenshot_urls = item.relationships.field_project_images.data.map(img => ({
        id: img.id,
        url: fixDrupalUrl(fileMap[img.id]),
        alt: img.meta?.alt || ''
      })).filter(img => img.url);
    }

    tally('seen', machineName);

    const metaFile = path.join(METADATA_DIR, `${machineName}.json`);
    const newChanged = item.attributes.changed || null;
    if (newChanged && knownChanged.get(machineName) === newChanged && await fs.pathExists(metaFile)) {
      tally('skipped', machineName);
      continue;
    }
    tally(knownChanged.has(machineName) ? 'updated' : 'added', machineName);

    // Reihenfolge wichtig: Events vergleichen mit dem noch ALTEN DB-Stand,
    // deshalb vor dem Upsert der Seite.
    await recordSyncEvents(machineName, item);
    await fs.writeJson(metaFile, item);
    upserts.push([machineName, item.attributes.title || machineName, JSON.stringify(item), newChanged]);
  }

  // Alle geänderten Module der Seite in einer einzigen Anweisung schreiben.
  if (upserts.length > 0) {
    await db.query(
      'INSERT INTO projects (machine_name, title, data, changed) VALUES ? ON DUPLICATE KEY UPDATE title=VALUES(title), data=VALUES(data), changed=VALUES(changed)',
      [upserts]
    );
  }
}

// --- Sync Service ---
let syncAbortController = null;

// Called by POST /sync/stop. Setting shouldStop alone isn't enough to unstick
// the loop while it's parked inside an in-flight axios.get() — this also
// aborts that request immediately so Stop takes effect right away instead of
// waiting for the request to time out on its own.
function stopSync() {
  syncStatus.shouldStop = true;
  if (syncAbortController) syncAbortController.abort();
}

/**
 * Läuft ein Sync? Gibt `false` zurück, wenn bereits einer aktiv ist (dann wurde
 * NICHTS gestartet) — Aufrufer müssen das melden statt Erfolg vorzutäuschen.
 * Wichtig: Aufrufer dürfen `syncStatus.active` NICHT selbst setzen, sonst bricht
 * diese Funktion sofort ab und der Sync hängt für immer (siehe scheduleQuickSync).
 */
async function syncProjects(sinceTimestamp = null) {
  if (syncStatus.active) return false;

  const startedAt = new Date().toISOString();
  syncStatus.active = true;
  syncStatus.shouldStop = false;
  syncStatus.error = null;
  syncStatus.syncType = sinceTimestamp ? 'quick' : 'full';

  if (!sinceTimestamp) {
    try {
      const existingFiles = await fs.readdir(METADATA_DIR);
      if (existingFiles.length > 0 && !syncStatus.finished) {
        const jsonFiles = existingFiles.filter(f => f.endsWith('.json')).sort();
        const lastFile = jsonFiles[jsonFiles.length - 1];
        const lastData = await fs.readJson(path.join(METADATA_DIR, lastFile));
        syncStatus.lastMachineName = lastData.attributes.field_project_machine_name || '';
        syncStatus.current = existingFiles.length;
      } else {
        syncStatus.lastMachineName = '';
        syncStatus.current = 0;
      }
    } catch (err) {
      syncStatus.lastMachineName = '';
      syncStatus.current = 0;
    }
  } else {
    // Quick sync: reset counters and clear stale lastMachineName from previous full sync
    // so the UI doesn't show a misleading "zxcvbn"-style full-sync indicator.
    syncStatus.current = 0;
    syncStatus.total = 0;
    syncStatus.lastMachineName = '';
  }

  console.log(sinceTimestamp ? `Starting quick update since ${sinceTimestamp}...` : 'Starting full metadata sync...');
  let page = 0;
  let skippedCount = 0;
  // Zähler für die Anzeige (was passiert gerade?) – gelten für diesen Lauf.
  syncStatus.startedAt = startedAt;
  syncStatus.added = 0;
  syncStatus.updated = 0;
  syncStatus.skipped = 0;
  // Die API liefert bei Keyset-Paging (Full-Sync) die noch AUSSTEHENDE Menge → die Gesamtzahl
  // nur einmal festhalten (bereits verarbeitet + ausstehend), sonst schrumpft sie während des Laufs.
  const baseCurrent = syncStatus.current;
  let totalSet = false;

  while (syncStatus.active && !syncStatus.shouldStop) {
    try {
      const prevLastMachineName = syncStatus.lastMachineName;
      const query = {
        'filter[status]': 1,
        'sort': sinceTimestamp ? '-changed' : 'machine_name',
        'page[limit]': 50,
        // Quick-Sync: klassisches Offset-Paging (sort=-changed).
        // Full-Sync: Keyset-Paging über filter[waterfall] (machine_name > letzter).
        // Beides gleichzeitig (Offset UND Waterfall) überspringt pro Seite N*50
        // Module — daher bei Full-Sync immer offset 0.
        'page[offset]': sinceTimestamp ? page * 50 : 0,
        'include': 'field_module_categories,field_maintenance_status,field_development_status,uid,field_project_images',
      };

      if (sinceTimestamp) {
        query['filter[changed][condition][path]'] = 'changed';
        query['filter[changed][condition][operator]'] = '>';
        query['filter[changed][condition][value]'] = sinceTimestamp;
      } else if (syncStatus.lastMachineName) {
        query['filter[waterfall][condition][path]'] = 'machine_name';
        query['filter[waterfall][condition][operator]'] = '>';
        query['filter[waterfall][condition][value]'] = syncStatus.lastMachineName;
      }

      // Quick sync needs node endpoint (supports filter[changed]); full sync uses index endpoint
      const apiUrl = sinceTimestamp ? DETAIL_API : DRUPAL_ORG_API;
      syncAbortController = new AbortController();
      // Strikt sequentiell + Retry/Backoff + ehrlicher User-Agent (lib/drupalApi.js).
      const response = await drupalGet(apiUrl, query, {
        timeout: DRUPAL_API_TIMEOUT,
        signal: syncAbortController.signal,
      });
      syncAbortController = null;
      const data = response.data.data;
      const included = response.data.included || [];

      if (!data || data.length === 0) {
        if (!sinceTimestamp) syncStatus.finished = true;
        break;
      }

      // Gesamtanzahl aus der ersten API-Antwort holen — gilt für Quick- und Full-Sync
      if (!totalSet && response.data.meta?.count) {
        syncStatus.total = baseCurrent + response.data.meta.count;
        totalSet = true;
      }

      await saveProjectPage(data, included, (kind, machineName) => {
        // Cursor/Zähler laufen immer weiter — auch bei übersprungenen Modulen.
        if (kind === 'seen') {
          if (!sinceTimestamp) syncStatus.lastMachineName = machineName;
          syncStatus.current++;
        } else {
          if (kind === 'skipped') skippedCount++;
          syncStatus[kind]++;
        }
      });

      // Endlosschleifen-Schutz beim Keyset-Paging: kommt der Cursor nicht voran
      // (z. B. Seite ohne gültigen machine_name), lieber sauber abbrechen.
      if (!sinceTimestamp && syncStatus.lastMachineName === prevLastMachineName) {
        syncStatus.error = `Full-Sync: Cursor bleibt bei "${prevLastMachineName}" stehen — abgebrochen.`;
        console.error('[Sync]', syncStatus.error);
        break;
      }

      page++;
      saveStatus();
      // Schonende Pause zwischen den Seiten (SYNC_DELAY_MS, Standard 300 ms).
      await syncSleep(SYNC_DELAY_MS, syncAbortController?.signal);
    } catch (error) {
      syncAbortController = null;
      if (syncStatus.shouldStop || axios.isCancel(error)) {
        // Aborted via the Stop button — not a real failure.
        break;
      }
      console.error('Sync error:', error.message);
      syncStatus.error = error.message;
      syncStatus.active = false;
    }
  }

  syncAbortController = null;

  if (!syncStatus.shouldStop && !syncStatus.error) {
    // Only full syncs update lastFullSync — quick syncs don't reset the baseline
    // (the auto-sync scheduler uses lastFullSync as the 'since' cutoff).
    if (syncStatus.syncType === 'full') {
      syncStatus.lastFullSync = startedAt;
      // Ein Full-Sync deckt alles bis `startedAt` ab → Quick-Baseline zurücksetzen.
      syncStatus.lastQuickSync = null;
    } else if (syncStatus.syncType === 'quick') {
      // Start-, nicht End-Zeitpunkt: Änderungen während des Laufs werden beim
      // nächsten Delta-Sync nachgeholt statt verloren zu gehen.
      syncStatus.lastQuickSync = startedAt;
    }
  }

  syncStatus.active = false;
  syncStatus.syncType = null;
  saveStatus();
  console.log(`Sync process finished or stopped. (${skippedCount} unveränderte Module übersprungen)`);
  return true;
}

// --- Context of dependencies to share with routes ---
const snapshotDeps = { drupalGet, sleep: syncSleep, delayMs: SYNC_DELAY_MS };
const scrapeDeps = require('./lib/maintainerScraper').createHttpDeps();

// Die automatischen Läufe (Organisationen, Maintainer, Themes, Release-Daten): ein Steuerpult, siehe lib/runControl.js.
const runControl = require('./lib/runControl');
const scrapeSettings = require('./lib/scrapeSettings');
const dependencyScraper = require('./lib/dependencyScraper');
const { USER_AGENT } = require('./lib/drupalApi');
const runners = require('./lib/runners').createRunners(db, {
  scrape: scrapeDeps,
  packages: {
    fetchPackage: (name) => dependencyScraper.fetchPackage(name, { userAgent: USER_AGENT }),
    fetchChanges: (since) => dependencyScraper.fetchChanges(since, { userAgent: USER_AGENT }),
  },
  themes: {
    getPage: async (query) => (await drupalGet(DRUPAL_ORG_API, query, { timeout: DRUPAL_API_TIMEOUT })).data,
    savePage: saveProjectPage,
    filterSets: require('./lib/storeSearch').loadFilterSets,
    pause: (ms = SYNC_DELAY_MS) => syncSleep(ms),
    busy: () => syncStatus.active,
  },
});
const runs = runControl.createController({
  runners,
  getControl: () => runControl.getControl(db),
  getSettings: (id) => scrapeSettings.getSettings(db, id),
  record: (id, trigger, startedAt, result) => scrapeSettings.recordRun(db, id, trigger, startedAt, result),
});
const ctx = {
  db,
  snapshotDeps,
  scrapeDeps,
  runs,
  authenticateToken,
  optionalAuth,
  isAdmin,
  isReviewerOrAdmin,
  syncStatus,
  saveStatus,
  syncProjects,
  runAutoQuickSync,
  stopSync,
  recordSyncEvents,
  JWT_SECRET,
  DATA_DIR,
  METADATA_DIR,
  TRANSLATIONS_DIR,
  fixRelativeUrls,
  fixDrupalUrl,
  getExcerpt,
  getFilteredIndex,
  uploadAvatar,
  sniffImage
};

// --- Health endpoint (circuit breaker probe for pb_localizer) ---
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

// --- Modular Routers ---
// NOTE: admin and ai must be registered BEFORE translations because
// translations.js contains a catch-all wildcard route (GET /:langcode/:filename)
// that would otherwise intercept e.g. GET /api/admin/settings.
app.use('/api', require('./routes/siteUsage')(ctx)); // zählt Modul-Anfragen (X-PB-Site-Url); läuft vor allen anderen Routen
app.use('/api', require('./routes/auth')(ctx));
app.use('/api', require('./routes/store')(ctx)); // Empfehlungen/Kategorietexte für pb_store
app.use('/api', require('./routes/storeData')(ctx)); // Personen, Organisationen, Projekt-Metadaten, Lücken
app.use('/api', require('./routes/storeRatings')(ctx)); // Bewertungen von Modulen
app.use('/api', require('./routes/legal')(ctx)); // Impressum und Datenschutzerklärung
app.use('/api', require('./routes/exchange')(ctx)); // Datenabgleich zwischen Hubs
app.use('/api', require('./routes/syncSchedule')(ctx));
app.use('/api', require('./routes/sync')(ctx));
app.use('/api', require('./routes/projects')(ctx));
app.use('/api', require('./routes/categories')(ctx));
app.use('/api', require('./routes/admin')(ctx));
app.use('/api', require('./routes/ai')(ctx));
app.use('/api', require('./routes/glossary')(ctx));
app.use('/api', require('./routes/languagetool')(ctx));
app.use('/api', require('./routes/dashboard')(ctx));
app.use('/api', require('./routes/audit')(ctx));
app.use('/api', require('./routes/translations')(ctx));

// Fehler, die bis hierher kommen: Details nur ins Protokoll, an den Client eine allgemeine Meldung.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('[Unhandled request error]', err.message);
  if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Upload abgelehnt (ein Bild, höchstens 2 MB).' });
  const status = Number(err.status || err.statusCode);
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'Invalid request' });
  res.status(500).json({ error: 'Request failed' });
});

// ── Startup: ensure translation files exist on the filesystem ─────────────────
//
// Two passes run sequentially at startup (both idempotent / non-fatal):
//
//  1. ensureTranslationFilesFromDb()
//     If the translations directory is empty (e.g. after a fresh deployment
//     where server/data is a new Docker volume), regenerate every JSON file
//     from the `translations` DB table so the public API can serve them.
//
//  2. backfillIsReviewedInFiles()
//     Legacy migration: add the `is_reviewed` field to older JSON files that
//     were written before that field existed.

async function ensureTranslationFilesFromDb() {
  try {
    // Count existing files across all language subdirs
    const langcodes = await fs.readdir(TRANSLATIONS_DIR).catch(() => []);
    let existingCount = 0;
    for (const lc of langcodes) {
      const lcPath = path.join(TRANSLATIONS_DIR, lc);
      if (!(await fs.stat(lcPath).catch(() => null))?.isDirectory()) continue;
      const files = await fs.readdir(lcPath).catch(() => []);
      existingCount += files.filter(f => f.endsWith('.json')).length;
    }

    if (existingCount > 0) {
      console.log(`[Startup] Translation files present (${existingCount}). Skipping DB regeneration.`);
      return;
    }

    // Directory is empty — regenerate from DB
    console.log('[Startup] Translation files missing. Regenerating from DB…');
    const [rows] = await db.execute(
      'SELECT machine_name, langcode, title, summary, body, screenshot_alts, source_hash, is_reviewed, updated_at FROM translations'
    );

    let written = 0;
    for (const row of rows) {
      let screenshotAlts = [];
      try { if (row.screenshot_alts) screenshotAlts = JSON.parse(row.screenshot_alts); } catch (_) {}

      const data = {
        machine_name:    row.machine_name,
        title:           row.title || '',
        body:            { value: row.body || '', summary: row.summary || '' },
        screenshot_alts: screenshotAlts,
        is_reviewed:     row.is_reviewed === 1,
        source_hash:     row.source_hash || '',
        updated: row.updated_at
          ? Math.floor(new Date(row.updated_at).getTime() / 1000)
          : Math.floor(Date.now() / 1000),
      };

      const dir  = path.join(TRANSLATIONS_DIR, row.langcode);
      const file = path.join(dir, `${row.machine_name}.json`);
      try {
        await fs.ensureDir(dir);
        await fs.writeJson(file, data, { spaces: 2 });
        written++;
      } catch (e) {
        console.error(`[Startup] Could not write ${file}: ${e.message}`);
      }
    }

    console.log(`[Startup] Regenerated ${written} translation file(s) from DB.`);
  } catch (e) {
    console.error('[Startup] Translation file regeneration failed (non-fatal):', e.message);
  }
}

// ── Legacy file migration: backfill is_reviewed into JSON files that predate the field ──
// Runs once at startup, idempotent (skips files that already have the field).
async function backfillIsReviewedInFiles() {
  try {
    const langcodes = await fs.readdir(TRANSLATIONS_DIR).catch(() => []);
    let patched = 0;
    for (const langcode of langcodes) {
      const langPath = path.join(TRANSLATIONS_DIR, langcode);
      if (!(await fs.stat(langPath).catch(() => null))?.isDirectory()) continue;

      const files = await fs.readdir(langPath);
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const filePath = path.join(langPath, file);
        try {
          const data = await fs.readJson(filePath);
          if (!Object.prototype.hasOwnProperty.call(data, 'is_reviewed')) {
            const machine_name = file.replace('.json', '');
            const [rows] = await db.execute(
              'SELECT is_reviewed FROM translations WHERE machine_name = ? AND langcode = ?',
              [machine_name, langcode]
            );
            const dbValue = rows.length > 0 ? rows[0].is_reviewed === 1 : false;
            data.is_reviewed = dbValue;
            await fs.writeJson(filePath, data, { spaces: 2 });
            patched++;
          }
        } catch (e) {
          // Skip unreadable files
        }
      }
    }
    if (patched > 0) {
      console.log(`[Startup] Backfilled is_reviewed field into ${patched} legacy translation file(s).`);
    }
  } catch (e) {
    console.error('[Startup] is_reviewed backfill failed (non-fatal):', e.message);
  }
}

// ── Automatic quick sync every 7.5 days ───────────────────────────────────────
// Uses setInterval so no extra dependency is needed.  The interval is only
// started after the server is fully up (inside app.listen callback).
// A quick sync fetches only modules changed since the last full sync timestamp,
// so it is fast and Drupal.org-friendly.
// Standard: täglich. Ein Delta-Sync (filter[changed]) ist billig und drupal.org-
// freundlich; so erscheinen neue Module innerhalb eines Tages statt nach 7,5 Tagen.
const AUTO_SYNC_INTERVAL_HOURS = Number(process.env.AUTO_SYNC_INTERVAL_HOURS) || 24;
const QUICK_SYNC_INTERVAL_MS = AUTO_SYNC_INTERVAL_HOURS * 60 * 60 * 1000;
// Sicherheitsüberlappung, damit Module mit Uhrzeit-Versatz/Replikationsverzug
// zwischen zwei Fenstern nicht durchrutschen. Upserts sind idempotent.
const QUICK_SYNC_OVERLAP_MS = 60 * 60 * 1000; // 1 h

/** Baseline für den nächsten Delta-Sync als Unix-Sekunden (oder null). */
function getQuickSyncBaselineUnix() {
  const stamps = [syncStatus.lastFullSync, syncStatus.lastQuickSync]
    .filter(Boolean)
    .map(s => Date.parse(s))
    .filter(n => !Number.isNaN(n));
  if (stamps.length === 0) return null;
  return Math.floor((Math.max(...stamps) - QUICK_SYNC_OVERLAP_MS) / 1000);
}

async function runAutoQuickSync() {
  const since = getQuickSyncBaselineUnix();
  if (since === null) {
    console.log('[AutoSync] Überspringe — noch kein Full-/Quick-Sync-Zeitstempel vorhanden.');
    return;
  }
  console.log(`[AutoSync] Starte Delta-Sync (changed > ${new Date(since * 1000).toISOString()})…`);
  try {
    // NICHT syncStatus.active selbst setzen — syncProjects() macht das und
    // würde sonst sofort mit "läuft bereits" zurückkehren (der alte Hänger).
    const started = await syncProjects(since);
    console.log(started ? '[AutoSync] Delta-Sync abgeschlossen.' : '[AutoSync] Übersprungen — ein Sync läuft bereits.');
  } catch (e) {
    console.error('[AutoSync] Delta-Sync fehlgeschlagen:', e.message);
    syncStatus.active = false;
    syncStatus.syncType = null;
  }
}

function scheduleQuickSync() {
  // Die Uhrzeit der automatischen Syncs kommt aus dem Zeitplan (routes/syncSchedule.js, in der
  // Oberfläche einstellbar). Hier nur der Sicherheitsnetz-Fall: war der Server länger als zwei
  // Intervalle aus (oder der Zeitplan ist aus), wird einmal nach dem Start nachgeholt.
  const baseline = getQuickSyncBaselineUnix();
  if (baseline !== null && Date.now() - baseline * 1000 > 2 * QUICK_SYNC_INTERVAL_MS) {
    setTimeout(runAutoQuickSync, 60 * 1000);
  }
}

app.listen(PORT, async () => {
  console.log(`PB Translation Hub Backend running on http://localhost:${PORT}`);

  // ── Schema migrations ──────────────────────────────────────────────────────
  // runMigrations() ist idempotent und sicher bei jedem Start.
  // Neue Spalten/Tabellen werden automatisch erkannt und angewendet.
  try {
    await require('./lib/sqlCompat').init(db);
    await runMigrations(db);
  } catch (e) {
    console.error('[Startup] KRITISCH: DB-Migration fehlgeschlagen:', e.message);
    process.exit(1); // Hard fail — Server darf nicht mit falschem Schema laufen
  }

  // Themes: ihre Drupal-Versionen für den Filter der Redaktion nachtragen (sonst erst beim nächsten Lauf).
  require('./lib/themes').applyCore(db)
    .then((n) => { if (n) console.log(`[Themes] Drupal-Versionen bei ${n} Themes nachgetragen`); })
    .catch((e) => console.error('[Themes] Versionen nachtragen:', e.message));

  // Run startup tasks sequentially so backfill sees freshly generated files.
  await ensureTranslationFilesFromDb();
  backfillIsReviewedInFiles();

  // Tägliche Messung der Install-Zahlen (für "Hot" in pb_store).
  require('./lib/installSnapshots').startScheduler(db, snapshotDeps);
  require('./lib/storeSearch').startScheduler(db);
  // Automatische Läufe: Reihenfolge, Gleichzeitigkeit und Zeitfenster stehen im Store-Bereich unter "Läufe".
  require('./lib/reportScheduler').startReportScheduler(db);
  require('./lib/resourceMonitor').start(db);
  require('./lib/dataExchange').start(db, { dataDir: DATA_DIR, translationsDir: TRANSLATIONS_DIR });
  runs.start();
  console.log('[Läufe] Zeitplan aktiv (Einstellungen im Store-Bereich unter "Läufe")');

  // Start the automatic 7.5-day quick sync scheduler.
  scheduleQuickSync();
  console.log('[AutoSync] Zeitplan aktiv (Uhrzeit in der Sync-Seite einstellbar).');
});
