#!/usr/bin/env node
/**
 * Entfernt alle freigegebenen Übersetzungen, die der Audit als „Andere Zuordnung“ meldet
 * (der gespeicherte Titel ist der Titel eines ANDEREN Moduls). Die Module gelten danach wieder als
 * „Fehlend“ und stehen in der Liste der noch zu übersetzenden Module.
 *
 * Regel = identisch zu lib/audit.js (kind 'other-module'): Titel nicht leer, nicht nur anders geschrieben,
 * und gleich dem (kleingeschriebenen) Titel irgendeines Projekts.
 *
 * Vor dem Löschen wird ALLES gesichert (DB-Zeile + JSON-Datei) nach server/data/audit_backups/ —
 * wiederherstellbar mit scripts/restore-audit-backup.js. Bricht das Sichern ab, wird nichts gelöscht.
 *
 * Aufruf (im Server-Container):
 *   node scripts/remove-misassigned.js --lang de --dry-run      nur zählen, nichts ändern
 *   node scripts/remove-misassigned.js --lang de --yes           wirklich entfernen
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
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

(async () => {
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(lang)) throw new Error('Ungültige Sprache: ' + lang);
  if (!dry && !yes) throw new Error('Zum Löschen --yes angeben (oder --dry-run zum Zählen).');

  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'db', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub',
  });

  const [pt] = await db.query('SELECT title FROM projects');
  const titleSet = new Set(pt.map((r) => String(r.title || '').trim().toLowerCase()).filter(Boolean));

  // Treffer sammeln (Keyset-Paging, wie im Audit)
  const hits = [];
  let cursor = '';
  for (;;) {
    const [rows] = await db.query(
      `SELECT t.machine_name, t.title AS tr_title, p.title AS src_title
       FROM translations t JOIN projects p ON p.machine_name = t.machine_name
       WHERE t.langcode = ? AND t.is_reviewed = 1 AND t.machine_name > ? ORDER BY t.machine_name LIMIT 500`,
      [lang, cursor]
    );
    if (!rows.length) break;
    for (const r of rows) {
      const a = norm(r.tr_title);
      const b = norm(r.src_title);
      if (a !== b && a && a.toLowerCase() !== b.toLowerCase() && titleSet.has(a.toLowerCase())) hits.push({ m: r.machine_name, tr: a, src: b });
    }
    cursor = rows[rows.length - 1].machine_name;
  }

  console.log(`Sprache ${lang}: ${hits.length} Übersetzungen mit „Andere Zuordnung“ gefunden.`);
  for (const h of hits.slice(0, 5)) console.log(`  z. B. ${h.m}: „${h.src}“ trägt den Titel „${h.tr}“`);
  if (dry || !hits.length) { console.log(dry ? '\nTrockenlauf — nichts geändert.' : ''); await db.end(); return; }

  // 1) ALLES sichern
  const items = [];
  for (const h of hits) {
    const [rows] = await db.query('SELECT * FROM translations WHERE machine_name = ? AND langcode = ?', [h.m, lang]);
    if (!rows[0]) continue;
    const file = path.join(TRANSLATIONS_DIR, lang, `${h.m}.json`);
    const content = (await fs.pathExists(file)) ? await fs.readFile(file, 'utf8') : null;
    items.push({ machine_name: h.m, langcode: lang, row: rows[0], file: content });
  }
  await fs.ensureDir(BACKUP_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(BACKUP_DIR, `${stamp}_remove-other-module_${lang}.json`);
  await fs.writeJson(backupFile, { created: new Date().toISOString(), by: 'cli remove-misassigned', langcode: lang, label: 'remove-other-module', count: items.length, items }, { spaces: 1 });
  // Sicherung gegenlesen, bevor irgendetwas gelöscht wird
  const check = await fs.readJson(backupFile);
  if (check.items.length !== items.length) throw new Error('Sicherung unvollständig — Abbruch, nichts gelöscht.');
  console.log(`Sicherung: ${backupFile} (${items.length} Übersetzungen, ${(fs.statSync(backupFile).size / 1048576).toFixed(1)} MB)`);

  // 2) Löschen
  let removed = 0;
  for (const it of items) {
    await db.query('DELETE FROM translations WHERE machine_name = ? AND langcode = ?', [it.machine_name, lang]);
    const file = path.join(TRANSLATIONS_DIR, lang, `${it.machine_name}.json`);
    if (await fs.pathExists(file)) await fs.remove(file);
    removed++;
  }
  console.log(`Entfernt: ${removed}. Die Module stehen wieder in der Liste „Fehlend“.`);
  await db.end();
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
