#!/usr/bin/env node
/**
 * Liest die wöchentlichen Nutzungszahlen der beliebtesten Projekte von drupal.org (/project/usage/<name>) und speichert
 * sie in store_usage_history. Höflich: strikt nacheinander, mindestens 10 Sekunden Pause. Nur auf Anforderung.
 *
 *   docker compose exec server node scripts/run-usage-history.js 10          die 10 wichtigsten, die dran sind
 *   docker compose exec server node scripts/run-usage-history.js 10 --dry    nur anzeigen, welche dran wären
 */
const mysql = require('mysql2/promise');
const usage = require('../lib/usageHistory');
const { createHttpDeps } = require('../lib/maintainerScraper');

(async () => {
  const limit = parseInt(process.argv[2], 10) || 10;
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
    decimalNumbers: true,
  });
  try {
    if (process.argv.includes('--dry')) {
      const rows = await usage.selectCandidates(db, { limit });
      console.log(`${rows.length} Projekte wären dran:`);
      rows.forEach((r) => console.log(`  ${r.machine_name} (${r.installs} Installs)`));
      return;
    }
    console.log(`Lese bis zu ${limit} Nutzungsseiten, ${usage.MIN_DELAY_MS / 1000} Sekunden Pause dazwischen …`);
    console.log('Fertig:', JSON.stringify(await usage.runUsageHistory(db, createHttpDeps(), { limit })));
  } finally {
    await db.end();
  }
})().catch((err) => { console.error('Fehler:', err.message); process.exit(1); });
