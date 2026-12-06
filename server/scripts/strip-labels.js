#!/usr/bin/env node
/**
 * Entfernt Feld-Beschriftungen („Zusammenfassung:“, „Hauptbeschreibung:“, „Main Description:“, „Samenvatting:“ …) vom
 * ANFANG von Kurzbeschreibung und Beschreibung. Sie stammen aus dem alten Client, dessen Prompt die Felder so benannte;
 * die KI hat die Namen mitübersetzt und in den Text geschrieben.
 *
 * Es werden nur eindeutige Fälle bereinigt: Der Name steht am Textanfang UND hat einen Doppelpunkt (auch in „<h3>Beschreibung:</h3>“
 * oder „<p><strong>Zusammenfassung:</strong> …“). Überschriften ohne Doppelpunkt („<h3>Zusammenfassung</h3>“) gehören oft zum
 * Originaltext und bleiben unberührt. Freigabestatus, Titel, Quell-Hash und der übrige Text bleiben unverändert.
 *
 *   node scripts/strip-labels.js                 Testlauf: zählt und zeigt Vorher/Nachher
 *   node scripts/strip-labels.js --apply --yes   bereinigt (vorher Sicherung DB-Zeile + Datei je Sprache nach data/audit_backups/)
 *   Optional: --lang de   nur eine Sprache
 */
const path = require('path');

const LABELS = 'Zusammenfassung|Kurzbeschreibung|Hauptbeschreibung|Beschreibung|Kurzfassung|Übersicht|Summary|Main Description|Description|Overview|Body|Résumé|Resumen|Samenvatting|Riassunto';
const L = `(?:${LABELS})`;
// Reihenfolge wichtig: erst die vollständigen Elemente, dann Absatz-Anfänge, zuletzt einfacher Text
const RULES = [
  // <h3>Beschreibung:</h3>  (ganze Überschrift, nur mit Doppelpunkt)
  new RegExp(`^\\s*<h[1-6]\\b[^>]*>\\s*(?:<(?:strong|b|em|i)>\\s*)?${L}\\s*:\\s*(?:<\\/(?:strong|b|em|i)>\\s*)?<\\/h[1-6]>\\s*`, 'i'),
  // <p>Zusammenfassung:</p>  bzw. <p><strong>Zusammenfassung:</strong></p>  (Absatz nur mit dem Namen)
  new RegExp(`^\\s*<p>\\s*(?:<(?:strong|b|em|i)>\\s*)?${L}\\s*:\\s*(?:<\\/(?:strong|b|em|i)>\\s*)?<\\/p>\\s*`, 'i'),
  // <p><strong>Zusammenfassung:</strong> Text  →  <p>Text
  { re: new RegExp(`^\\s*(<p>\\s*)(?:<(strong|b|em|i)>\\s*)${L}\\s*:\\s*<\\/\\2>\\s*`, 'i'), to: '$1' },
  // <p>Zusammenfassung: Text  →  <p>Text
  { re: new RegExp(`^\\s*(<p>\\s*)${L}\\s*:\\s*`, 'i'), to: '$1' },
  // <strong>Zusammenfassung:</strong> Text (ohne <p>)  →  Text
  new RegExp(`^\\s*<(strong|b|em|i)>\\s*${L}\\s*:\\s*<\\/\\1>\\s*(?:<br\\s*\\/?>\\s*)*`, 'i'),
  // Zusammenfassung: Text  →  Text   (auch mit nachfolgendem <br>)
  new RegExp(`^\\s*${L}\\s*:\\s*(?:<br\\s*\\/?>\\s*)*`, 'i'),
];

/** Entfernt führende Feld-Beschriftungen (bis zu 3, falls mehrere hintereinander stehen). */
function stripLabel(html) {
  const original = String(html ?? '');
  let v = original;
  let any = false;
  for (let i = 0; i < 3; i++) {
    let changed = false;
    for (const r of RULES) {
      const re = r.re || r;
      const next = v.replace(re, r.to ?? '');
      if (next !== v) { v = next; changed = true; any = true; break; }
    }
    if (!changed) break;
  }
  // Ohne Label bleibt der Text exakt, wie er ist (auch führende Leerzeichen) – nur echte Treffer werden verändert
  return any ? v.replace(/^\s+/, '') : original;
}

module.exports = { stripLabel };
if (require.main !== module) return;

const fs = require('fs-extra');
const mysql = require('mysql2/promise');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const onlyLang = val('--lang', '');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const TRANSLATIONS_DIR = path.join(DATA_DIR, 'translations');
const BACKUP_DIR = path.join(DATA_DIR, 'audit_backups');

(async () => {
  const apply = flag('--apply');
  if (apply && !flag('--yes')) throw new Error('Zum Ändern zusätzlich --yes angeben (ohne --apply ist es ein Testlauf).');
  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'db', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub',
  });
  const [rows] = await db.query(
    `SELECT t.machine_name, t.langcode, t.is_reviewed, t.summary, t.body,
            JSON_UNQUOTE(JSON_EXTRACT(p.data, '$.attributes.body.summary')) AS src_summary
     FROM translations t LEFT JOIN projects p ON p.machine_name = t.machine_name${onlyLang ? ' WHERE t.langcode = ?' : ''}`,
    onlyLang ? [onlyLang] : []
  );
  const todo = [];
  for (const r of rows) {
    const s = stripLabel(r.summary); const b = stripLabel(r.body);
    if (s !== (r.summary ?? '') || b !== (r.body ?? '')) todo.push({ r, s, b, sChanged: s !== (r.summary ?? ''), bChanged: b !== (r.body ?? '') });
  }
  const byLang = {};
  for (const t of todo) byLang[t.r.langcode] = (byLang[t.r.langcode] || 0) + 1;
  console.log(`${rows.length} Übersetzungen geprüft · zu bereinigen: ${todo.length} (${JSON.stringify(byLang)})`);
  console.log(`  Kurzbeschreibung geändert: ${todo.filter((t) => t.sChanged).length} · Beschreibung geändert: ${todo.filter((t) => t.bChanged).length} · davon freigegeben: ${todo.filter((t) => t.r.is_reviewed).length}`);
  const emptied = todo.filter((t) => t.sChanged && !t.s.trim());
  const srcHasSummary = (t) => { const s = t.r.src_summary; return !!s && s !== 'null' && String(s).trim() !== ''; };
  console.log(`  Kurzbeschreibung danach leer: ${emptied.length} (davon Original MIT Kurzbeschreibung: ${emptied.filter(srcHasSummary).length}) · Beschreibung danach leer: ${todo.filter((t) => t.bChanged && !t.b.trim()).length}`);
  if (emptied.filter(srcHasSummary).length) console.log(`    Original hat Kurzbeschreibung, Übersetzung nur das Label: ${emptied.filter(srcHasSummary).slice(0, 8).map((t) => `${t.r.langcode}/${t.r.machine_name}`).join(', ')}`);
  for (const t of todo.slice(0, 6)) {
    const f = t.bChanged ? 'body' : 'summary';
    const before = String(f === 'body' ? t.r.body : t.r.summary).slice(0, 70).replace(/\s+/g, ' ');
    const after = String(f === 'body' ? t.b : t.s).slice(0, 70).replace(/\s+/g, ' ');
    console.log(`  ${t.r.langcode}/${t.r.machine_name} [${f}]\n     vorher: „${before}“\n     nachher: „${after}“`);
  }
  if (!apply) { console.log('\nTestlauf — nichts geändert.'); await db.end(); return; }
  if (!todo.length) { await db.end(); return; }

  // Sicherung je Sprache (DB-Zeile + Datei), danach prüfen, dass sie vollständig ist
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await fs.ensureDir(BACKUP_DIR);
  for (const lang of Object.keys(byLang)) {
    const items = [];
    for (const t of todo.filter((x) => x.r.langcode === lang)) {
      const [row] = await db.query('SELECT * FROM translations WHERE machine_name = ? AND langcode = ?', [t.r.machine_name, lang]);
      const file = path.join(TRANSLATIONS_DIR, lang, `${t.r.machine_name}.json`);
      items.push({ machine_name: t.r.machine_name, langcode: lang, row: row[0], file: (await fs.pathExists(file)) ? await fs.readFile(file, 'utf8') : null });
    }
    const bf = path.join(BACKUP_DIR, `${stamp}_strip-labels_${lang}.json`);
    await fs.writeJson(bf, { created: new Date().toISOString(), by: 'cli strip-labels', langcode: lang, label: 'strip-labels', count: items.length, items }, { spaces: 1 });
    const chk = await fs.readJson(bf);
    if (chk.items.length !== items.length) throw new Error(`Sicherung für ${lang} unvollständig — Abbruch, nichts geändert.`);
    console.log(`Sicherung ${lang}: ${bf} (${items.length} Übersetzungen, ${(fs.statSync(bf).size / 1048576).toFixed(1)} MB)`);
  }

  let fixed = 0; let failed = 0;
  for (const t of todo) {
    try {
      await db.query('UPDATE translations SET summary = ?, body = ? WHERE machine_name = ? AND langcode = ?', [t.s, t.b, t.r.machine_name, t.r.langcode]);
      const file = path.join(TRANSLATIONS_DIR, t.r.langcode, `${t.r.machine_name}.json`);
      if (await fs.pathExists(file)) {
        const j = await fs.readJson(file);
        j.body = { ...(j.body || {}), value: t.b, summary: t.s };
        await fs.writeJson(file, j, { spaces: 2 });
      }
      fixed++;
    } catch (e) { failed++; console.error(`  ${t.r.langcode}/${t.r.machine_name}: ${e.message}`); }
  }
  console.log(`Bereinigt: ${fixed}, fehlgeschlagen: ${failed}. Freigabestatus, Titel und übriger Text sind unverändert.`);
  await db.end();
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
