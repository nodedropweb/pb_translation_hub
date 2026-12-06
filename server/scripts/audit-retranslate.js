#!/usr/bin/env node
/**
 * Übersetzt die vom Audit bemängelten Module (Unvollständig · Modulnamen · Links, nur Drupal 10+) per KI neu
 * und gibt sauber geprüfte Ergebnisse wieder frei.
 *
 *   node scripts/audit-retranslate.js --lang de --start --yes   Module bestimmen, ALLES sichern, Hintergrund-Auftrag anlegen
 *   node scripts/audit-retranslate.js --lang de --finish        fertige Module mit dem Audit prüfen; ohne Hinweise → wieder freigeben
 *   node scripts/audit-retranslate.js --lang de --status        Stand des Auftrags
 *
 * Der Auftrag läuft mit dem Google-AI-Schlüssel des Admin-Kontos, der auf dem Server verschlüsselt liegt – das Skript liest
 * ihn nie. Die KI-Übersetzung setzt jedes Modul auf „Im Review“ und sichert die alte Fassung als Vorschlag („Frühere
 * Versionen“). Zusätzlich liegt eine Gesamtsicherung (DB-Zeile + Datei) in data/audit_backups/ (scripts/restore-audit-backup.js).
 *
 * --finish ist wiederholbar und gibt nur frei, wenn das Audit für die NEUE Übersetzung keinen Hinweis (Titel, Modulnamen,
 * Links, Vollständigkeit) findet. Glossar-Hinweise blockieren nicht, werden aber gezählt (--strict-glossary: blockieren).
 * Alles andere bleibt „Im Review“ für die menschliche Prüfung.
 */
const path = require('path');
const fs = require('fs-extra');
const mysql = require('mysql2/promise');
const { auditOne } = require('../lib/audit');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const lang = val('--lang', 'de');

const MIN_SEMVER = 10000000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const TRANSLATIONS_DIR = path.join(DATA_DIR, 'translations');
const BACKUP_DIR = path.join(DATA_DIR, 'audit_backups');
const REPORT_DIR = path.join(DATA_DIR, 'audit_reports');
const STATE_FILE = path.join(REPORT_DIR, `retranslate_state_${lang}.json`);
const cleanSrc = (v) => (v == null || v === 'null' ? '' : v);
const transFile = (m) => {
  const root = path.resolve(TRANSLATIONS_DIR) + path.sep;
  const f = path.resolve(TRANSLATIONS_DIR, lang, `${m}.json`);
  return f.startsWith(root) ? f : null;
};

async function connect() {
  return mysql.createConnection({
    host: process.env.DB_HOST || 'db', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub',
  });
}

/** Audit-Kontext wie in routes/audit.js */
async function auditContext(db, checks) {
  const [pt] = await db.query('SELECT machine_name, title FROM projects');
  const [g] = await db.query('SELECT source_word, preferred_word, word_forms, explanation FROM glossary_terms WHERE lang_code = ?', [lang]);
  return {
    machineNames: new Set(pt.map((r) => r.machine_name)),
    titles: new Map(pt.map((r) => [String(r.machine_name).toLowerCase(), r.title || ''])),
    titleSet: new Set(pt.map((r) => String(r.title || '').trim().toLowerCase()).filter(Boolean)),
    glossary: g.map((r) => ({
      source: String(r.source_word || '').trim(), preferred: String(r.preferred_word || '').trim(),
      forms: String(r.word_forms || '').split(',').map((f) => f.trim()).filter(Boolean), explanation: r.explanation || '',
    })).filter((t) => t.source && t.preferred),
    checks: new Set(checks),
  };
}

async function auditRows(db, ctx, names, asReviewed) {
  const out = [];
  for (let i = 0; i < names.length; i += 200) {
    const [rows] = await db.query(
      `SELECT t.machine_name, t.title AS tr_title, t.summary AS tr_summary, t.body AS tr_body, t.is_reviewed,
              p.title AS src_title,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS src_summary,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
       FROM translations t JOIN projects p ON p.machine_name = t.machine_name
       WHERE t.langcode = ? AND p.semver_max >= ${MIN_SEMVER} AND t.machine_name IN (?)`, [lang, names.slice(i, i + 200)]
    );
    for (const r of rows) {
      const found = auditOne({
        machine_name: r.machine_name, srcTitle: r.src_title, srcSummary: cleanSrc(r.src_summary), srcBody: cleanSrc(r.src_body),
        trTitle: r.tr_title, trSummary: r.tr_summary, trBody: r.tr_body, reviewed: asReviewed ? true : !!r.is_reviewed,
      }, ctx);
      out.push({ machine_name: r.machine_name, is_reviewed: !!r.is_reviewed, found });
    }
  }
  return out;
}

async function start(db) {
  if (!flag('--yes')) throw new Error('Zum Starten --yes angeben.');
  if (await fs.pathExists(STATE_FILE)) {
    // Ein früherer Lauf ist nur dann Altlast, wenn sein Auftrag fertig ist (und alles geprüft wurde): dann archivieren.
    const old = await fs.readJson(STATE_FILE);
    const [[oj]] = await db.query('SELECT status FROM ai_queue_jobs WHERE id = ?', [old.jobId]);
    // „Ungeprüft“ sind nur Module, die der Auftrag wirklich übersetzt hat (fehlgeschlagene haben ihre alte Fassung behalten)
    const [okItems] = await db.query("SELECT machine_name FROM ai_queue_items WHERE job_id = ? AND status = 'ok'", [old.jobId]);
    const done = new Set(okItems.map((r) => r.machine_name));
    const open = old.names.filter((m) => done.has(m) && !old.restored.includes(m) && !old.held[m]).length;
    if (oj && oj.status !== 'done') throw new Error(`Der frühere Auftrag #${old.jobId} ist noch „${oj.status}“. Erst abschließen.`);
    if (open) throw new Error(`Der frühere Lauf hat noch ${open} ungeprüfte Module. Erst --finish ausführen.`);
    const arch = STATE_FILE.replace(/\.json$/, `.${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await fs.move(STATE_FILE, arch);
    console.log(`Früherer Lauf archiviert: ${arch}`);
  }

  // 1) Betroffene Module: Unvollständig, Modulnamen, Links (nur freigegebene Übersetzungen, Drupal 10+)
  const ctx = await auditContext(db, ['modules', 'links', 'complete']);
  const [all] = await db.query(
    `SELECT t.machine_name FROM translations t JOIN projects p ON p.machine_name = t.machine_name
     WHERE t.langcode = ? AND p.semver_max >= ${MIN_SEMVER} ORDER BY t.machine_name`, [lang]
  );
  // --names a,b,c: genau diese Module (auch solche ohne bisherige Übersetzung) statt der vom Audit gefundenen
  const forced = String(val('--names', '')).split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]+$/.test(s));
  let names; let wasReviewed;
  if (forced.length) {
    const [known] = await db.query('SELECT machine_name FROM projects WHERE machine_name IN (?)', [forced]);
    names = forced.filter((n) => known.some((k) => k.machine_name === n));
    const [tr] = await db.query('SELECT machine_name, is_reviewed FROM translations WHERE langcode = ? AND machine_name IN (?)', [lang, names.length ? names : ['']]);
    wasReviewed = Object.fromEntries(names.map((n) => [n, !!tr.find((t) => t.machine_name === n)?.is_reviewed]));
    console.log(`Ausgewählte Module: ${names.length} von ${forced.length} (unbekannt: ${forced.length - names.length})`);
  } else {
    const rows = await auditRows(db, ctx, all.map((r) => r.machine_name), false);
    names = rows.filter((r) => r.found.length).map((r) => r.machine_name);
    wasReviewed = Object.fromEntries(rows.filter((r) => r.found.length).map((r) => [r.machine_name, r.is_reviewed]));
    console.log(`Betroffene Module: ${names.length} (davon bisher freigegeben: ${Object.values(wasReviewed).filter(Boolean).length})`);
  }
  if (!names.length) return;

  // 2) Admin-Konto mit Schlüssel (der Schlüssel selbst wird nicht gelesen)
  const [u] = await db.query("SELECT id, username, (google_ai_key IS NOT NULL AND google_ai_key <> '') AS has_key FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
  if (!u[0]) throw new Error('Kein Admin-Konto gefunden.');
  if (!u[0].has_key) throw new Error(`Im Profil von „${u[0].username}“ ist kein Google-AI-Schlüssel hinterlegt.`);
  const [[run]] = await db.query("SELECT COUNT(*) AS n FROM ai_queue_jobs WHERE status IN ('running','paused')");
  if (run.n) throw new Error('Es gibt schon einen laufenden oder pausierten KI-Auftrag. Erst abschließen oder abbrechen.');

  // 3) Alles sichern (DB-Zeile + Datei) – bricht ab, wenn die Sicherung nicht vollständig ist
  const items = [];
  for (const m of names) {
    const [t] = await db.query('SELECT * FROM translations WHERE machine_name = ? AND langcode = ?', [m, lang]);
    const file = transFile(m);
    items.push({ machine_name: m, langcode: lang, row: t[0], file: file && (await fs.pathExists(file)) ? await fs.readFile(file, 'utf8') : null });
  }
  await fs.ensureDir(BACKUP_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(BACKUP_DIR, `${stamp}_retranslate-before_${lang}.json`);
  await fs.writeJson(backupFile, { created: new Date().toISOString(), by: 'cli audit-retranslate', langcode: lang, label: 'retranslate-before', count: items.length, items }, { spaces: 1 });
  const check = await fs.readJson(backupFile);
  if (check.items.length !== items.length) throw new Error('Sicherung unvollständig — Abbruch, nichts geändert.');
  console.log(`Sicherung: ${backupFile} (${items.length} Übersetzungen, ${(fs.statSync(backupFile).size / 1048576).toFixed(1)} MB)`);

  // 4) Hintergrund-Auftrag anlegen (der Server arbeitet ihn mit dem Schlüssel des Admin-Kontos ab)
  const [ins] = await db.query(
    "INSERT INTO ai_queue_jobs (user_id, langcode, status, total, note) VALUES (?, ?, 'running', ?, ?)",
    [u[0].id, lang, names.length, `Audit: Neuübersetzung (${names.length} Module)`]
  );
  for (let i = 0; i < names.length; i += 500) {
    await db.query('INSERT INTO ai_queue_items (job_id, machine_name) VALUES ?', [names.slice(i, i + 500).map((n) => [ins.insertId, n])]);
  }
  await fs.ensureDir(REPORT_DIR);
  await fs.writeJson(STATE_FILE, { created: new Date().toISOString(), jobId: ins.insertId, langcode: lang, userId: u[0].id, backupFile, names, wasReviewed, restored: [], held: {} }, { spaces: 1 });
  console.log(`Auftrag #${ins.insertId} angelegt: ${names.length} Module für Konto „${u[0].username}“. Er startet, sobald der Server die Warteschlange aufnimmt (Neustart).`);
}

async function status(db) {
  const st = await fs.readJson(STATE_FILE);
  const [[j]] = await db.query(
    `SELECT j.status, j.total, j.last_error, SUM(i.status='ok') ok, SUM(i.status='failed') failed, SUM(i.status='pending') pending, SUM(i.status='working') working
     FROM ai_queue_jobs j LEFT JOIN ai_queue_items i ON i.job_id = j.id WHERE j.id = ? GROUP BY j.id`, [st.jobId]
  );
  // SUM() kommt aus mysql2 als Text zurück – erst in Zahlen wandeln, sonst werden „484“ + „2“ zu „4842“
  const n = (v) => Number(v || 0);
  console.log(`Auftrag #${st.jobId}: ${j.status} · ${n(j.ok)} übersetzt · ${n(j.failed)} fehlgeschlagen · ${n(j.pending) + n(j.working)} offen von ${j.total}${j.last_error ? ' · Hinweis: ' + j.last_error : ''}`);
  console.log(`Wieder freigegeben: ${st.restored.length} · bewusst im Review gehalten (Hinweise): ${Object.keys(st.held).length}`);
  return { st, j };
}

async function finish(db) {
  const { st } = await status(db);
  const [done] = await db.query("SELECT machine_name FROM ai_queue_items WHERE job_id = ? AND status = 'ok'", [st.jobId]);
  const todo = done.map((r) => r.machine_name).filter((m) => !st.restored.includes(m));
  if (!todo.length) { console.log('Nichts zu prüfen.'); return; }

  const strictGlossary = flag('--strict-glossary');
  const ctx = await auditContext(db, ['title', 'modules', 'links', 'glossary', 'complete']);
  const rows = await auditRows(db, ctx, todo, true); // als freigegeben prüfen, damit ALLE Prüfungen laufen
  let restored = 0; let held = 0; let glossaryOnly = 0;
  for (const r of rows) {
    const blocking = r.found.filter((f) => strictGlossary || f.check !== 'glossary');
    if (r.found.length && !blocking.length) glossaryOnly++;
    if (blocking.length) {
      st.held[r.machine_name] = blocking.map((f) => f.check);
      held++;
      continue;
    }
    // Wie die App beim Freigeben: Datenbank + JSON-Datei
    if (st.wasReviewed[r.machine_name]) {
      await db.query('UPDATE translations SET is_reviewed = 1, updated_at = NOW() WHERE machine_name = ? AND langcode = ?', [r.machine_name, lang]);
      const file = transFile(r.machine_name);
      if (file && (await fs.pathExists(file))) {
        const j = await fs.readJson(file);
        j.is_reviewed = true; j.reviewed = true; j.reviewed_by = 'audit (automatisch)';
        await fs.writeJson(file, j, { spaces: 2 });
      }
      restored++;
    }
    st.restored.push(r.machine_name);
    delete st.held[r.machine_name];
  }
  await fs.writeJson(STATE_FILE, st, { spaces: 1 });
  console.log(`Geprüft: ${rows.length} · wieder freigegeben: ${restored} · im Review gehalten: ${held} · nur Glossar-Hinweise (trotzdem freigegeben): ${glossaryOnly}`);
  const by = {};
  for (const c of Object.values(st.held).flat()) by[c] = (by[c] || 0) + 1;
  if (held) console.log('  Gründe fürs Halten:', JSON.stringify(by));
}

(async () => {
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(lang)) throw new Error('Ungültige Sprache: ' + lang);
  const db = await connect();
  try {
    if (flag('--start')) await start(db);
    else if (flag('--finish')) await finish(db);
    else if (flag('--status')) await status(db);
    else if (flag('--retry-failed')) {
      // Fehlgeschlagene Module (z. B. von der Vollständigkeitsprüfung verworfen) noch einmal einreihen; danach Server neu starten
      const st = await fs.readJson(STATE_FILE);
      const [r] = await db.query("UPDATE ai_queue_items SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'", [st.jobId]);
      if (r.affectedRows) await db.query("UPDATE ai_queue_jobs SET status = 'running', last_error = NULL WHERE id = ? AND status IN ('done','paused')", [st.jobId]);
      console.log(`${r.affectedRows} fehlgeschlagene Module neu eingereiht (Auftrag #${st.jobId}). Server neu starten, damit der Worker sie aufnimmt.`);
    }
    else console.log('Bitte --start --yes, --finish oder --status angeben.');
  } finally {
    await db.end();
  }
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
