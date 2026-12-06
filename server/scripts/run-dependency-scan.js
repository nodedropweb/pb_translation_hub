#!/usr/bin/env node
'use strict';

/**
 * Ein Lauf von Hand: liest die Abhängigkeiten von Modulen von packages.drupal.org (siehe lib/dependencyScraper.js).
 *   docker compose exec server node scripts/run-dependency-scan.js [--limit 500]
 */

const mysql = require('mysql2/promise');
const dependencies = require('../lib/dependencyScraper');
const { USER_AGENT } = require('../lib/drupalApi');

(async () => {
  const at = process.argv.indexOf('--limit');
  const limit = at > -1 ? Number(process.argv[at + 1]) : 500;
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
  });
  try {
    console.log(await dependencies.runDependencyScan(db, { fetchPackage: (name) => dependencies.fetchPackage(name, { userAgent: USER_AGENT }) }, { limit, maxMs: 6 * 60 * 60 * 1000 }));
  } finally {
    await db.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
