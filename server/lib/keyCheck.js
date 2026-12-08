'use strict';

/**
 * Prüft neu eingetragene Schlüssel einmal beim Anbieter, bevor sie gespeichert werden (kostenlose Abfragen). So landet
 * kein vom Browser eingesetztes Passwort und kein Tippfehler als Schlüssel in der Datenbank.
 * Abgewiesen wird nur, was der Anbieter eindeutig ablehnt; ist er nicht erreichbar, wird gespeichert.
 */
const { getModelInfo } = require('./aiModels');

const OPTS = { timeout: 10000, validateStatus: () => true };

async function googleRejects(key, get) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${getModelInfo().model}`;
  const res = await get(url, { ...OPTS, headers: { 'x-goog-api-key': key } });
  const message = (res.data && res.data.error && res.data.error.message) || '';
  return res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(message));
}

async function deeplRejects(key, get) {
  const base = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const res = await get(`${base}/v2/usage`, { ...OPTS, headers: { Authorization: `DeepL-Auth-Key ${key}` } });
  return res.status === 403;
}

/** @returns {Promise<string|null>} Fehlermeldung oder null, wenn nichts abgelehnt wurde */
async function rejectedKey({ google, deepl }, get = require('axios').get) {
  for (const [key, rejects, name] of [[google, googleRejects, 'Google'], [deepl, deeplRejects, 'DeepL']]) {
    const value = typeof key === 'string' ? key.trim() : '';
    if (!value) continue;
    try {
      if (await rejects(value, get)) return `${name} lehnt diesen Schlüssel ab. Es wurde nichts gespeichert.`;
    } catch (err) {
      console.error(`${name} key check failed:`, err.code || err.message);
    }
  }
  return null;
}

module.exports = { rejectedKey };
