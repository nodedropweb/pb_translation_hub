'use strict';
/**
 * migrate.js — führt die Datenbank-Migrationen aus und beendet sich (ohne den Server zu starten).
 * Nutzt dieselben Umgebungsvariablen wie der Server (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME).
 */
const mysql = require('mysql2/promise');
const { runMigrations } = require('../db_migrate');
const sqlCompat = require('../lib/sqlCompat');

(async () => {
  const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    decimalNumbers: true,
  });
  try {
    await sqlCompat.init(db);
    await runMigrations(db);
  } finally {
    await db.end();
  }
})().catch((e) => { console.error('[migrate] Fehler:', e.message); process.exit(1); });
