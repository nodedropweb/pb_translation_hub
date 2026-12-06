'use strict';
/**
 * create-admin.js — legt den ersten Administrator an (nur wenn es noch keinen gibt).
 *
 * Die Oberfläche legt keinen Administrator an. Für eine frische Installation (zum Beispiel als Cloudron-App)
 * übernimmt das dieses Skript. Es liest aus der Umgebung:
 *   HUB_ADMIN_USER, HUB_ADMIN_PASSWORD (mindestens 10 Zeichen), HUB_ADMIN_EMAIL (optional)
 * und die Datenbankwerte (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME).
 * Gibt nie ein Passwort aus. Ist schon ein Administrator da, passiert nichts.
 *
 * Aufruf: node scripts/create-admin.js
 */
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

async function main() {
  const username = (process.env.HUB_ADMIN_USER || '').trim();
  const password = process.env.HUB_ADMIN_PASSWORD || '';
  const email = (process.env.HUB_ADMIN_EMAIL || '').trim() || null;
  if (!username || !password) {
    console.log('[create-admin] HUB_ADMIN_USER oder HUB_ADMIN_PASSWORD nicht gesetzt — übersprungen.');
    return;
  }
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(username)) throw new Error('HUB_ADMIN_USER: 3 bis 50 Zeichen aus Buchstaben, Ziffern, . _ -');
  if (password.length < 10) throw new Error('HUB_ADMIN_PASSWORD: mindestens 10 Zeichen');

  const db = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
  try {
    const [admins] = await db.execute("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
    if (admins.length) {
      console.log('[create-admin] Es gibt schon einen Administrator — nichts zu tun.');
      return;
    }
    const hash = await bcrypt.hash(password, 10);
    await db.execute(
      "INSERT INTO users (username, password, name, email, role, user_type, is_active, target_languages) VALUES (?, ?, ?, ?, 'admin', 'reviewer', 1, ?)",
      [username, hash, username, email, JSON.stringify([])]
    );
    console.log(`[create-admin] Administrator "${username}" angelegt.`);
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error('[create-admin] Fehler:', e.message); process.exit(1); });
