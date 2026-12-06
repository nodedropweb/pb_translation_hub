#!/usr/bin/env node
/**
 * Stellt Übersetzungen aus einer Audit-Sicherung wieder her (DB-Zeile + JSON-Datei).
 *
 * Die Sicherungen entstehen automatisch, bevor der Audit falsch zugeordnete Übersetzungen entfernt:
 *   server/data/audit_backups/<zeit>_remove[-misfiled]_<sprache>.json
 *
 * Aufruf (im Server-Container, damit DB-Zugang und Datenpfad stimmen):
 *   docker compose exec server node scripts/restore-audit-backup.js <sicherung.json> [--only modul1,modul2] [--dry-run]
 *
 * Vorhandene Übersetzungen mit gleichem Modul/Sprache werden überschrieben. Ohne Argument werden die
 * vorhandenen Sicherungen aufgelistet.
 */
const path = require('path');
const fs = require('fs-extra');
const mysql = require('mysql2/promise');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'audit_backups');
const TRANSLATIONS_DIR = path.join(DATA_DIR, 'translations');

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? new Set(String(args[onlyIdx + 1] || '').split(',').filter(Boolean)) : null;
const target = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--only'));

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const toSqlDate = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

(async () => {
  if (!target) {
    const files = (await fs.pathExists(BACKUP_DIR)) ? (await fs.readdir(BACKUP_DIR)).filter((f) => f.endsWith('.json')).sort() : [];
    console.log(files.length ? 'Vorhandene Sicherungen:\n  ' + files.join('\n  ') : 'Keine Sicherungen gefunden in ' + BACKUP_DIR);
    return;
  }
  const file = path.isAbsolute(target) ? target : path.join(BACKUP_DIR, target);
  if (!(await fs.pathExists(file))) throw new Error('Sicherung nicht gefunden: ' + file);
  const backup = await fs.readJson(file);
  const items = backup.items.filter((i) => !only || only.has(i.machine_name));
  console.log(`Sicherung ${path.basename(file)} (${backup.created}, von ${backup.by}): ${items.length} von ${backup.count} Übersetzungen ${dry ? 'prüfen (Trockenlauf)' : 'wiederherstellen'}`);

  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'db', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub',
  });
  let restored = 0;
  for (const it of items) {
    if (!/^[A-Za-z0-9_-]+$/.test(it.machine_name) || !/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(it.langcode)) { console.log('  übersprungen (ungültiger Name):', it.machine_name); continue; }
    const row = {};
    for (const [k, v] of Object.entries(it.row)) row[k] = typeof v === 'string' && ISO.test(v) ? toSqlDate(new Date(v)) : v;
    const cols = Object.keys(row);
    if (!dry) {
      await db.query(
        `INSERT INTO translations (${cols.map((c) => '`' + c + '`').join(',')}) VALUES (?) ON DUPLICATE KEY UPDATE ${cols.map((c) => '`' + c + '`=VALUES(`' + c + '`)').join(',')}`,
        [cols.map((c) => row[c])]
      );
      if (it.file != null) {
        await fs.ensureDir(path.join(TRANSLATIONS_DIR, it.langcode));
        await fs.writeFile(path.join(TRANSLATIONS_DIR, it.langcode, `${it.machine_name}.json`), it.file);
      }
    }
    restored++;
  }
  console.log(`${dry ? 'Würde wiederherstellen' : 'Wiederhergestellt'}: ${restored}`);
  await db.end();
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
