#!/usr/bin/env node
/**
 * Liest Anwendungsfälle und Stichwörter aus Drupal-AI/agent-module-documentation (MIT) in die Datenbank
 * (Tabelle store_module_docs, siehe Migration 027 und lib/agentDocs.js).
 *
 * Ohne weitere Angaben ist es ein TESTLAUF: gelesen und gezählt wird, geschrieben nichts.
 *
 *   node scripts/import-agent-docs.js --dir /pfad/zum/checkout          einen vorhandenen Checkout lesen (Testlauf)
 *   node scripts/import-agent-docs.js --sync                            Checkout in data/agent-docs holen/aktualisieren (braucht git)
 *   node scripts/import-agent-docs.js --sync --yes                      … und in die Datenbank schreiben
 *   node scripts/import-agent-docs.js --dir /pfad --yes
 *
 * Der Checkout ist "sparse": es kommen nur usage.md und data.json mit, nicht die Agenten-Dokumente (rund 500 MB gespart).
 * Danach den Suchindex neu bauen (scripts/rebuild-search-index.js), damit die Texte gefunden werden.
 */
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const agentDocs = require('../lib/agentDocs');

const run = promisify(execFile);
const REPO = 'https://github.com/Drupal-AI/agent-module-documentation.git';
const DEFAULT_DIR = path.join(__dirname, '..', 'data', 'agent-docs');

/** Holt (oder aktualisiert) einen flachen, sparsamen Checkout und gibt den Commit zurück. */
async function sync(dir) {
  const fs = require('fs').promises;
  const exists = await fs.access(path.join(dir, '.git')).then(() => true, () => false);
  if (!exists) {
    await fs.mkdir(dir, { recursive: true });
    await run('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', '--no-checkout', REPO, dir], { maxBuffer: 1 << 26 });
    await run('git', ['-C', dir, 'sparse-checkout', 'set', '--no-cone', '/modules/*/*/*/usage.md', '/modules/*/*/*/data.json']);
    await run('git', ['-C', dir, 'checkout'], { maxBuffer: 1 << 26 });
  } else {
    await run('git', ['-C', dir, 'pull', '--ff-only', '--depth', '1'], { maxBuffer: 1 << 26 });
  }
  return (await run('git', ['-C', dir, 'rev-parse', 'HEAD'])).stdout.trim();
}

(async () => {
  const args = process.argv.slice(2);
  const get = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const write = args.includes('--yes');
  let dir = get('--dir');
  let commit = '';
  if (args.includes('--sync')) {
    dir = dir || DEFAULT_DIR;
    console.log(`Hole ${REPO} nach ${dir} …`);
    commit = await sync(dir);
    console.log(`Stand: ${commit}`);
  }
  if (!dir) { console.error('Angeben: --dir <Checkout> oder --sync'); process.exit(2); }

  const docs = await agentDocs.readRepo(dir);
  const cases = docs.reduce((a, d) => a + d.useCases.length, 0);
  console.log(`${docs.length} Module gelesen, ${cases} Anwendungsfälle, ${docs.reduce((a, d) => a + d.keywords.length, 0)} Stichwörter.`);
  if (!write) { console.log('Testlauf: es wurde nichts geschrieben. Mit --yes in die Datenbank schreiben.'); return; }

  const mysql = require('mysql2/promise');
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
  });
  try {
    console.log(`${await agentDocs.importDocs(db, docs, { commit })} Module geschrieben.`);
  } finally {
    await db.end();
  }
})().catch((err) => { console.error('Fehler:', err.message); process.exit(1); });
