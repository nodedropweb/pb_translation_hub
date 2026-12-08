'use strict';

/**
 * Profilbild von Gravatar übernehmen. Der Server holt das Bild einmal, auf Wunsch des angemeldeten Benutzers, und legt
 * es wie ein hochgeladenes Bild ab. Die Browser der Besucher sprechen nie mit gravatar.com, und der Hash der E-Mail-
 * Adresse erscheint in keiner Seite und keiner Schnittstelle.
 */
const crypto = require('crypto');

const MAX_BYTES = 2 * 1024 * 1024;

const emailHash = (email) => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');

/** Adresse des Bildes: SHA-256 der kleingeschriebenen Adresse; d=404, damit kein Ersatzbild kommt. */
const gravatarUrl = (email) => `https://gravatar.com/avatar/${emailHash(email)}?s=256&d=404&r=g`;

/** Adresse des QR-Codes, der auf das Gravatar-Profil führt (ohne Schlüssel abrufbar). */
const gravatarQrUrl = (email) => `https://api.gravatar.com/v3/qr-code/${emailHash(email)}?size=320`;

/** Der QR-Code wird neben dem Bild abgelegt: avatar-1-ab.jpg → avatar-1-ab-qr.png. */
const qrFileName = (avatarFile) => avatarFile.replace(/\.[a-z]+$/i, '-qr.png');

async function fetchImage(url, get) {
  const res = await get(url, {
    responseType: 'arraybuffer', timeout: 10000, maxContentLength: MAX_BYTES, maxRedirects: 2,
    validateStatus: (s) => s === 200 || s === 404,
  });
  return res.status === 200 ? Buffer.from(res.data) : null;
}

/** Das Bild als Buffer oder null, wenn es zu dieser Adresse keines gibt. */
const fetchGravatar = (email, get = require('axios').get) => fetchImage(gravatarUrl(email), get);
const fetchGravatarQr = (email, get = require('axios').get) => fetchImage(gravatarQrUrl(email), get);

module.exports = { gravatarUrl, gravatarQrUrl, qrFileName, fetchGravatar, fetchGravatarQr };
