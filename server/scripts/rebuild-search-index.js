#!/usr/bin/env node
/**
 * Baut den Suchindex des Stores neu auf (siehe lib/storeSearch.js).
 *
 *   docker compose exec server node scripts/rebuild-search-index.js
 *   docker compose exec server node scripts/rebuild-search-index.js "kontakt formular"   danach eine Probesuche
 */
const mysql = require('mysql2/promise');
const search = require('../lib/storeSearch');

(async () => {
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
    decimalNumbers: true,
  });
  try {
    console.log('Baue den Suchindex …');
    console.log('Fertig:', JSON.stringify(await search.rebuild(db, { log: (m) => process.stdout.write(`\r${m}   `) })));
    const q = process.argv[2];
    if (q) {
      const r = await search.search(db, { q, limit: 10 });
      console.log(`\nProbesuche „${q}“: ${r.total} Treffer`);
      r.results.forEach((x, i) => console.log(`  ${i + 1}. ${x.machine_name} (${x.score})`));
    }
  } finally {
    await db.end();
  }
})().catch((err) => { console.error('Fehler:', err.message); process.exit(1); });
