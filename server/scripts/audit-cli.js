#!/usr/bin/env node
/**
 * Audit auf der Kommandozeile – dieselben Prüfregeln wie die Seite „Audit“ (lib/audit.js), ohne Anmeldung.
 *
 * Geprüft werden nur Übersetzungen von Modulen mit Kompatibilität Drupal 10 oder neuer (semver_max ≥ 10.0.0).
 * Ohne weitere Angaben ist es ein TESTLAUF: es wird nichts verändert, nur gezählt und ein Bericht geschrieben
 * (server/data/audit_reports/<zeit>_<sprache>.json, mit allen betroffenen Modulen je Prüfung).
 *
 * Korrekturen (nur die eindeutigen, wie die Schaltflächen „Auf Englisch zurücksetzen“ im Audit):
 *   --fix-titles    Titel, die eingedeutscht/verändert, leer oder nur anders geschrieben sind, auf den
 *                   englischen Originaltitel zurücksetzen (DB + JSON-Datei). Titel, die der Titel eines ANDEREN
 *                   Moduls sind, bleiben unberührt (Zuordnung muss ein Mensch ansehen).
 *   --yes           bestätigt das Ändern. Davor wird alles gesichert (DB-Zeile + Datei) nach
 *                   server/data/audit_backups/, wiederherstellbar mit scripts/restore-audit-backup.js.
 *
 * Texte (Links, Modulnamen, Glossar, Unvollständigkeit) korrigiert das Skript NICHT: Das sind Hinweise, die
 * ein Mensch prüft oder die neu übersetzt werden müssen.
 *
 *   node scripts/audit-cli.js --lang de
 *   node scripts/audit-cli.js --lang de --fix-titles --yes
 */
const path = require('path');
const fs = require('fs-extra');
const mysql = require('mysql2/promise');
const { auditOne } = require('../lib/audit');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const lang = val('--lang', 'de');
const fixTitles = flag('--fix-titles');
const yes = flag('--yes');

const MIN_SEMVER = 10000000;
const ALL_CHECKS = new Set(['title', 'modules', 'links', 'glossary', 'complete']);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const TRANSLATIONS_DIR = path.join(DATA_DIR, 'translations');
const BACKUP_DIR = path.join(DATA_DIR, 'audit_backups');
const REPORT_DIR = path.join(DATA_DIR, 'audit_reports');
const cleanSrc = (v) => (v == null || v === 'null' ? '' : v);
const transFile = (l, m) => {
  const root = path.resolve(TRANSLATIONS_DIR) + path.sep;
  const f = path.resolve(TRANSLATIONS_DIR, l, `${m}.json`);
  return f.startsWith(root) ? f : null;
};

(async () => {
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(lang)) throw new Error('Ungültige Sprache: ' + lang);
  if (fixTitles && !yes) throw new Error('Zum Ändern zusätzlich --yes angeben (ohne --fix-titles ist es ein reiner Testlauf).');

  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'db', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub',
  });

  // Kontext wie in routes/audit.js (runAudit)
  const [pt] = await db.query('SELECT machine_name, title FROM projects');
  const machineNames = new Set(pt.map((r) => r.machine_name));
  const titles = new Map(pt.map((r) => [String(r.machine_name).toLowerCase(), r.title || '']));
  const titleSet = new Set(pt.map((r) => String(r.title || '').trim().toLowerCase()).filter(Boolean));
  const [g] = await db.query('SELECT source_word, preferred_word, word_forms, explanation FROM glossary_terms WHERE lang_code = ?', [lang]);
  const glossary = g.map((r) => ({
    source: String(r.source_word || '').trim(), preferred: String(r.preferred_word || '').trim(),
    forms: String(r.word_forms || '').split(',').map((f) => f.trim()).filter(Boolean), explanation: r.explanation || '',
  })).filter((t) => t.source && t.preferred);

  const [[ex]] = await db.query(
    `SELECT COUNT(*) AS x FROM translations t JOIN projects p ON p.machine_name = t.machine_name
     WHERE t.langcode = ? AND p.semver_max < ${MIN_SEMVER}`, [lang]
  );

  const findings = [];
  let processed = 0;
  let cursor = '';
  for (;;) {
    const [rows] = await db.query(
      `SELECT t.machine_name, t.title AS tr_title, t.summary AS tr_summary, t.body AS tr_body, t.is_reviewed,
              p.title AS src_title,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS src_summary,
              JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
       FROM translations t JOIN projects p ON p.machine_name = t.machine_name
       WHERE t.langcode = ? AND p.semver_max >= ${MIN_SEMVER} AND t.machine_name > ?
       ORDER BY t.machine_name LIMIT 500`,
      [lang, cursor]
    );
    if (!rows.length) break;
    for (const r of rows) {
      const found = auditOne({
        machine_name: r.machine_name, srcTitle: r.src_title, srcSummary: cleanSrc(r.src_summary), srcBody: cleanSrc(r.src_body),
        trTitle: r.tr_title, trSummary: r.tr_summary, trBody: r.tr_body, reviewed: !!r.is_reviewed,
      }, { machineNames, titles, titleSet, glossary, checks: ALL_CHECKS });
      for (const f of found) findings.push({ machine_name: r.machine_name, src_title: r.src_title, tr_title: r.tr_title, reviewed: !!r.is_reviewed, ...f });
      processed++;
    }
    cursor = rows[rows.length - 1].machine_name;
  }

  // ── Auswertung ──
  const byCheck = {};
  const byKind = {};
  const mods = new Set();
  for (const f of findings) {
    (byCheck[f.check] ||= []).push(f);
    if (f.check === 'title') (byKind[f.kind] ||= []).push(f);
    mods.add(f.machine_name);
  }
  console.log(`Sprache ${lang} · geprüft ${processed} Übersetzungen (Drupal 10+), übersprungen ${ex.x} (nicht Drupal 10+)`);
  console.log(`Module mit mindestens einem Hinweis: ${mods.size} · Hinweise gesamt: ${findings.length}\n`);
  for (const c of ['title', 'modules', 'links', 'glossary', 'complete']) {
    const n = (byCheck[c] || []).length;
    console.log(`  ${c.padEnd(9)} ${String(n).padStart(5)}${c === 'title' && n ? '   (' + Object.entries(byKind).map(([k, v]) => `${k}: ${v.length}`).join(', ') + ')' : ''}`);
  }
  const reviewedTitle = (byKind.translated || []).filter((f) => f.reviewed).length;
  console.log(`\n  Titel-Treffer sind nur bei FREIGEGEBENEN Übersetzungen geprüft worden (Entwürfe: nur „complete“).`);
  for (const k of ['translated', 'case', 'empty', 'other-module']) {
    for (const f of (byKind[k] || []).slice(0, 3)) console.log(`  z. B. [${k}] ${f.machine_name}: „${f.tr_title}“ ≠ „${f.src_title}“`);
  }
  void reviewedTitle;

  // Bericht schreiben (alle betroffenen Module je Prüfung)
  await fs.ensureDir(REPORT_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportFile = path.join(REPORT_DIR, `${stamp}_${lang}.json`);
  await fs.writeJson(reportFile, {
    created: new Date().toISOString(), langcode: lang, processed, skippedNotD10: ex.x,
    counts: Object.fromEntries(Object.entries(byCheck).map(([k, v]) => [k, v.length])),
    titleKinds: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, v.length])),
    findings,
  }, { spaces: 1 });
  console.log(`\nBericht: ${reportFile}`);

  if (!fixTitles) { console.log('Testlauf — nichts geändert.'); await db.end(); return; }

  // ── Titel zurücksetzen (nur eindeutige Fälle) ──
  const targets = findings.filter((f) => f.check === 'title' && ['translated', 'case', 'empty'].includes(f.kind));
  if (!targets.length) { console.log('Keine Titel zu korrigieren.'); await db.end(); return; }

  const items = [];
  for (const f of targets) {
    const [t] = await db.query('SELECT * FROM translations WHERE machine_name = ? AND langcode = ?', [f.machine_name, lang]);
    const file = transFile(lang, f.machine_name);
    items.push({ machine_name: f.machine_name, langcode: lang, row: t[0], file: file && (await fs.pathExists(file)) ? await fs.readFile(file, 'utf8') : null });
  }
  await fs.ensureDir(BACKUP_DIR);
  const backupFile = path.join(BACKUP_DIR, `${stamp}_fix-titles_${lang}.json`);
  await fs.writeJson(backupFile, { created: new Date().toISOString(), by: 'cli audit-cli', langcode: lang, label: 'fix-titles', count: items.length, items }, { spaces: 1 });
  const check = await fs.readJson(backupFile);
  if (check.items.length !== items.length) throw new Error('Sicherung unvollständig — Abbruch, nichts geändert.');
  console.log(`Sicherung: ${backupFile} (${items.length} Übersetzungen, ${(fs.statSync(backupFile).size / 1048576).toFixed(1)} MB)`);

  let fixed = 0; let failed = 0;
  for (const f of targets) {
    try {
      const srcTitle = String(f.src_title || '').trim();
      if (!srcTitle) { failed++; continue; }
      // BINARY: sonst gilt „adroll“ = „AdRoll“ (Standard-Vergleich ignoriert Groß-/Kleinschreibung) und nichts würde geändert
      await db.query('UPDATE translations SET title = ? WHERE machine_name = ? AND langcode = ? AND BINARY title <> BINARY ?', [srcTitle, f.machine_name, lang, srcTitle]);
      const file = transFile(lang, f.machine_name);
      if (file && (await fs.pathExists(file))) {
        const data = await fs.readJson(file);
        if (data.title !== srcTitle) { data.title = srcTitle; await fs.writeJson(file, data, { spaces: 2 }); }
      }
      fixed++;
    } catch (e) {
      failed++;
      console.error(`  ${f.machine_name}: ${e.message}`);
    }
  }
  console.log(`Titel zurückgesetzt: ${fixed}, fehlgeschlagen: ${failed}. Texte und Freigabestatus sind unverändert.`);
  await db.end();
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
