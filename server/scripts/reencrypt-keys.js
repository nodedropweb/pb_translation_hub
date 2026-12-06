#!/usr/bin/env node
/**
 * Verschlüsselt die gespeicherten Gemini- und DeepL-Schlüssel mit NEW_ENCRYPTION_KEY neu (aufgerufen von
 * scripts/rotate-secrets.sh). Alle Zeilen in EINER Transaktion; gelingt das Entschlüsseln eines Werts nicht,
 * wird nichts geändert. Es werden keine Schlüssel ausgegeben.
 */
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const { decryptSecret } = require('../lib/secretCrypto');

const PREFIX = 'enc:v1:';

function encryptWith(rawKey, plain) {
  const key = crypto.createHash('sha256').update(rawKey).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

(async () => {
  const next = process.env.NEW_ENCRYPTION_KEY;
  if (!next || next.length < 32) throw new Error('NEW_ENCRYPTION_KEY fehlt oder ist zu kurz.');
  const db = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'pb_hub',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'pb_translation_hub',
  });
  try {
    await db.beginTransaction();
    const [users] = await db.query('SELECT id, google_ai_key, deepl_api_key FROM users FOR UPDATE');
    let count = 0;
    for (const user of users) {
      for (const column of ['google_ai_key', 'deepl_api_key']) {
        if (!user[column]) continue;
        const plain = decryptSecret(user[column]);
        if (!plain) throw new Error(`Konto ${user.id}: ${column} lässt sich nicht entschlüsseln. Nichts geändert.`);
        await db.query(`UPDATE users SET ${column} = ? WHERE id = ?`, [encryptWith(next, plain), user.id]);
        count += 1;
      }
    }
    await db.commit();
    console.log(`${count} gespeicherte Schlüssel neu verschlüsselt.`);
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    await db.end();
  }
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
