'use strict';

/**
 * Schonender Zugriff auf die drupal.org-JSON:API.
 *
 * Drupal.org veröffentlicht keine feste Rate-Limit-Grenze, setzt aber in der
 * robots.txt `Crawl-delay: 10`. Deshalb: strikt sequentiell, einstellbare Pause
 * zwischen Seiten, Wiederholung mit wachsender Wartezeit bei 429/5xx und ein
 * ehrlicher User-Agent. NICHT parallelisieren — eine gesperrte IP legt den
 * Sync für alle Betreiber lahm.
 *
 * Konfiguration (server/.env, alles optional):
 *   SYNC_DELAY_MS=300        Pause zwischen zwei Seiten (Minimum 100)
 *   SYNC_CONTACT=            z. B. eine URL oder E-Mail des Betreibers; wird nur
 *                            gesendet, wenn gesetzt (Open Source: kein fester Wert)
 */

const axios = require('axios');
const pkg = require('../package.json');

const MIN_DELAY_MS = 100;
const SYNC_DELAY_MS = Math.max(Number(process.env.SYNC_DELAY_MS) || 300, MIN_DELAY_MS);

const contact = (process.env.SYNC_CONTACT || '').trim();
const USER_AGENT = `PBTranslationHub/${pkg.version}` + (contact ? ` (+${contact})` : '');

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const RETRYABLE_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN']);

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new axios.CanceledError('aborted'));
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(t); reject(new axios.CanceledError('aborted')); }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Wartezeit in ms aus einem Retry-After-Header (Sekunden oder HTTP-Datum). */
function retryAfterMs(header) {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.min(secs * 1000, 120000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.min(Math.max(date - Date.now(), 0), 120000);
}

/**
 * GET gegen drupal.org mit Wiederholung. Wirft nach `maxRetries` erneut.
 * Abbruch über `signal` wird sofort weitergereicht (axios.isCancel → true).
 */
async function drupalGet(url, params, { signal, timeout = 15000, maxRetries = 5 } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await axios.get(url, {
        params,
        timeout,
        signal,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.api+json' },
      });
    } catch (err) {
      if (axios.isCancel(err)) throw err;
      const status = err.response?.status;
      const retryable = RETRYABLE_STATUS.has(status) || RETRYABLE_CODES.has(err.code);
      if (!retryable || attempt >= maxRetries) throw err;

      const backoff = Math.min(60000, 2000 * 2 ** attempt) + Math.floor(Math.random() * 500);
      const wait = retryAfterMs(err.response?.headers?.['retry-after']) ?? backoff;
      attempt += 1;
      console.warn(`[drupal.org] ${status || err.code} — Versuch ${attempt}/${maxRetries}, warte ${Math.round(wait / 1000)} s`);
      await sleep(wait, signal);
    }
  }
}

module.exports = { drupalGet, sleep, SYNC_DELAY_MS, USER_AGENT };
