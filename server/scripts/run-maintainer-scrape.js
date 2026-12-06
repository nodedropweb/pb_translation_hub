#!/usr/bin/env node
/**
 * Liest die Maintainer der beliebtesten Projekte von den drupal.org-Projektseiten (siehe lib/maintainerScraper.js).
 * Höflich: strikt nacheinander, mindestens 10 Sekunden Pause zwischen zwei Abrufen. Von Hand gepflegte Maintainer
 * werden nie angefasst. Braucht eine vorhandene Install-Messung (project_install_snapshots).
 *
 *   docker compose exec server node scripts/run-maintainer-scrape.js 10      die 10 wichtigsten, die dran sind
 *   docker compose exec server node scripts/run-maintainer-scrape.js 10 --dry   nur anzeigen, welche dran wären
 *   docker compose exec server node scripts/run-maintainer-scrape.js --names upgrade_status,token   gezielt diese Projekte (nochmal) lesen
 */
const mysql = require('mysql2/promise');
const scraper = require('../lib/maintainerScraper');

(async () => {
  const limit = parseInt(process.argv[2], 10) || 10;
  const dry = process.argv.includes('--dry');
  const at = process.argv.indexOf('--names');
  const names = at >= 0 ? String(process.argv[at + 1] || '').split(',').map((x) => x.trim()).filter(Boolean) : [];
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
    decimalNumbers: true,
  });
  try {
    if (dry) {
      const rows = await scraper.selectCandidates(db, { limit, names });
      console.log(`${rows.length} Projekte wären dran:`);
      rows.forEach((r) => console.log(`  ${r.machine_name} (${r.installs} Installs)`));
      return;
    }
    console.log(`Lese bis zu ${limit} Projektseiten, ${Math.round(scraper.MIN_DELAY_MS / 1000)} Sekunden Pause dazwischen …`);
    const result = await scraper.runMaintainerScrape(db, scraper.createHttpDeps(), { limit, names });
    console.log('Fertig:', JSON.stringify(result));
  } finally {
    await db.end();
  }
})().catch((err) => {
  console.error('Fehler:', err.message);
  process.exit(1);
});
