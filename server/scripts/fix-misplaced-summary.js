#!/usr/bin/env node
/**
 * Repariert Übersetzungen, bei denen der KOMPLETTE Text in der Kurzbeschreibung steht und die
 * Beschreibung leer ist (entstand, wenn die KI die Trennzeile „---“ wegließ).
 *
 * Es wird nur repariert, wenn es sicher ist:
 *   - das Original hat KEINE Kurzbeschreibung,
 *   - die Beschreibung der Übersetzung ist leer,
 *   - die Kurzbeschreibung ist so lang wie das Original (60–160 %).
 * Dann wandert der Text 1:1 in die Beschreibung, die Kurzbeschreibung wird leer. Freigabestatus
 * und Text bleiben unverändert. Fälle, in denen das Original eine Kurzbeschreibung hat, werden
 * nur gezählt (dort muss neu übersetzt werden → Audit „Unvollständig“).
 *
 * Vor dem Ändern wird alles gesichert (DB-Zeile + JSON-Datei) nach server/data/audit_backups/,
 * wiederherstellbar mit scripts/restore-audit-backup.js.
 *
 *   node scripts/fix-misplaced-summary.js --lang de --dry-run
 *   node scripts/fix-misplaced-summary.js --lang de --yes
 */
const path = require('path');
const fs = require('fs-extra');
const mysql = require('mysql2/promise');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const lang = val('--lang', 'de');
const dry = flag('--dry-run');
const yes = flag('--yes');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const TRANSLATIONS_DIR = path.join(DATA_DIR, 'translations');
const BACKUP_DIR = path.join(DATA_DIR, 'audit_backups');

(async () => {
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(lang)) throw new Error('Ungültige Sprache: ' + lang);
  if (!dry && !yes) throw new Error('Zum Ändern --yes angeben (oder --dry-run zum Zählen).');

  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'db', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub',
  });

  const [rows] = await db.query(
    `SELECT t.machine_name, t.summary, t.is_reviewed,
            JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS src_summary,
            JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.value')) AS src_body
     FROM translations t JOIN projects p ON p.machine_name = t.machine_name
     WHERE t.langcode = ? AND COALESCE(t.body, '') = '' AND CHAR_LENGTH(t.summary) > 500`,
    [lang]
  );

  const clean = (v) => (v == null || v === 'null' ? '' : String(v));
  const fixable = [];
  let needsRetranslate = 0;
  for (const r of rows) {
    const srcSum = clean(r.src_summary).trim();
    const srcBody = clean(r.src_body);
    const ratio = srcBody.length ? r.summary.length / srcBody.length : 0;
    if (!srcSum && srcBody && ratio >= 0.6 && ratio <= 1.6) fixable.push(r);
    else needsRetranslate++;
  }

  const rel = fixable.filter((r) => r.is_reviewed).length;
  console.log(`Sprache ${lang}: ${rows.length} Übersetzungen mit leerer Beschreibung und langer Kurzbeschreibung.`);
  console.log(`  sicher reparierbar: ${fixable.length} (davon freigegeben: ${rel})`);
  console.log(`  nur neu übersetzbar: ${needsRetranslate}`);
  for (const r of fixable.slice(0, 5)) console.log(`  z. B. ${r.machine_name}: ${r.summary.length} Zeichen Kurzbeschreibung → Beschreibung`);
  if (dry || !fixable.length) { console.log(dry ? '\nTrockenlauf — nichts geändert.' : ''); await db.end(); return; }

  // 1) Sichern
  const items = [];
  for (const r of fixable) {
    const [t] = await db.query('SELECT * FROM translations WHERE machine_name = ? AND langcode = ?', [r.machine_name, lang]);
    const file = path.join(TRANSLATIONS_DIR, lang, `${r.machine_name}.json`);
    items.push({ machine_name: r.machine_name, langcode: lang, row: t[0], file: (await fs.pathExists(file)) ? await fs.readFile(file, 'utf8') : null });
  }
  await fs.ensureDir(BACKUP_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(BACKUP_DIR, `${stamp}_fix-misplaced-summary_${lang}.json`);
  await fs.writeJson(backupFile, { created: new Date().toISOString(), by: 'cli fix-misplaced-summary', langcode: lang, label: 'fix-misplaced-summary', count: items.length, items }, { spaces: 1 });
  const check = await fs.readJson(backupFile);
  if (check.items.length !== items.length) throw new Error('Sicherung unvollständig — Abbruch, nichts geändert.');
  console.log(`Sicherung: ${backupFile} (${items.length} Übersetzungen, ${(fs.statSync(backupFile).size / 1048576).toFixed(1)} MB)`);

  // 2) Text verschieben (DB + JSON-Datei)
  let fixed = 0;
  for (const r of fixable) {
    await db.query(
      "UPDATE translations SET body = summary, summary = '' WHERE machine_name = ? AND langcode = ? AND COALESCE(body, '') = ''",
      [r.machine_name, lang]
    );
    const file = path.join(TRANSLATIONS_DIR, lang, `${r.machine_name}.json`);
    if (await fs.pathExists(file)) {
      const j = await fs.readJson(file);
      const text = j.body?.summary ?? r.summary;
      j.body = { ...(j.body || {}), value: text, summary: '' };
      j.updated = Math.floor(Date.now() / 1000);
      await fs.writeJson(file, j, { spaces: 2 });
    }
    fixed++;
  }
  console.log(`Repariert: ${fixed}. Freigabestatus und Texte sind unverändert, nur das Feld wurde getauscht.`);
  await db.end();
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
