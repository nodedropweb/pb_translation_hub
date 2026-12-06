#!/usr/bin/env node
/**
 * Liest einzelne Organisationen von drupal.org in den Hub ein, auch wenn kein Projekt sie als Unterstützer nennt.
 * Nimmt die Knotennummer der Organisation (api-d7: node.json?type=organization&title=...) oder node/<nid>-Links.
 * Höflich: mindestens 10 Sekunden Pause zwischen zwei Abrufen (siehe lib/orgScraper.js).
 *
 *   docker compose exec server node scripts/import-org.js 2930483      Drupal e.V. (https://www.drupal.org/drupal-ev)
 */
const mysql = require('mysql2/promise');
const orgScraper = require('../lib/orgScraper');
const { createHttpDeps } = require('../lib/maintainerScraper');

(async () => {
  const nids = process.argv.slice(2).map(orgScraper.parseOrgRef).filter(Boolean);
  if (!nids.length) {
    console.error('Bitte eine oder mehrere Knotennummern angeben, zum Beispiel 2930483.');
    process.exit(2);
  }
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
    decimalNumbers: true,
  });
  try {
    const results = await orgScraper.importOrganizations(db, createHttpDeps(), nids);
    for (const r of results) console.log(r.ok ? `ok   ${r.nid}  ${r.name}` : `FEHLT ${r.nid}  (kein lesbarer Organisations-Eintrag)`);
    process.exitCode = results.every((r) => r.ok) ? 0 : 1;
  } finally {
    await db.end();
  }
})().catch((err) => {
  console.error('Fehler:', err.message);
  process.exit(1);
});
