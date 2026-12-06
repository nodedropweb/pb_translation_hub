#!/usr/bin/env node
/**
 * Misst die Suche des Stores gegen eine Liste von Suchanfragen (tests/fixtures/search-queries.json):
 * in wie vielen Fällen steht ein erwarteter Treffer auf Platz 1 und unter den ersten 5, und wie schnell ist die Antwort?
 *
 *   docker compose exec server node scripts/search-eval.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { search } = require('../lib/storeSearch');

(async () => {
  const queries = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tests', 'fixtures', 'search-queries.json'), 'utf8'));
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1', user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub', decimalNumbers: true,
  });
  const only = process.argv[2]; // z. B. "de" oder "en"
  const list = only ? queries.filter((x) => (x.lang || 'en') === only) : queries;
  let h1 = 0; let h5 = 0; let ms = 0;
  const miss = [];
  try {
    for (const { q, ok, lang } of list) {
      const t0 = Date.now();
      const r = await search(db, { q, lang: lang || 'en', core: 11004000, limit: 5 });
      ms += Date.now() - t0;
      const names = r.results.map((x) => x.machine_name);
      if (ok.includes(names[0])) h1 += 1;
      if (names.some((n) => ok.includes(n))) h5 += 1; else miss.push(`[${lang || 'en'}] ${q} → ${names.join(', ') || '(nichts)'}`);
    }
  } finally {
    await db.end();
  }
  console.log(JSON.stringify({ anfragen: list.length, platz1: h1, unter_den_ersten_5: h5, durchschnitt_ms: Math.round(ms / list.length) }));
  miss.forEach((m) => console.log('  daneben:', m));
})().catch((err) => { console.error('Fehler:', err.message); process.exit(1); });
