'use strict';

/**
 * Profilbild von Gravatar übernehmen. Der Server holt das Bild einmal, auf Wunsch des angemeldeten Benutzers, und legt
 * es wie ein hochgeladenes Bild ab. Die Browser der Besucher sprechen nie mit gravatar.com, und der Hash der E-Mail-
 * Adresse erscheint in keiner Seite und keiner Schnittstelle.
 */
const crypto = require('crypto');

const MAX_BYTES = 2 * 1024 * 1024;

/** Adresse des Bildes: SHA-256 der kleingeschriebenen Adresse; d=404, damit kein Ersatzbild kommt. */
function gravatarUrl(email) {
  const hash = crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
  return `https://gravatar.com/avatar/${hash}?s=256&d=404&r=g`;
}

/** Das Bild als Buffer oder null, wenn es zu dieser Adresse keines gibt. */
async function fetchGravatar(email, get = require('axios').get) {
  const res = await get(gravatarUrl(email), {
    responseType: 'arraybuffer', timeout: 10000, maxContentLength: MAX_BYTES, maxRedirects: 2,
    validateStatus: (s) => s === 200 || s === 404,
  });
  return res.status === 200 ? Buffer.from(res.data) : null;
}

module.exports = { gravatarUrl, fetchGravatar };
