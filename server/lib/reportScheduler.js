'use strict';

/** Jede Minute: bei Bedarf Ressourcen messen (alle 5 Minuten) und den Tagesbericht verschicken, wenn er fällig ist. */

const resources = require('./resourceSampler');
const push = require('./push');

const SAMPLE_EVERY_MS = 5 * 60 * 1000;

function startReportScheduler(db, log = console) {
  let lastSample = 0;
  async function tick() {
    try {
      if (Date.now() - lastSample >= SAMPLE_EVERY_MS) { lastSample = Date.now(); await resources.sample(db); }
      const r = await push.tickReport(db);
      if (r.due) log.log(`[Bericht] Tagesbericht gesendet (Geräte ${r.devices}, ok ${r.sent}, fehlgeschlagen ${r.failed}, entfernt ${r.removed})`);
    } catch (err) {
      log.error('[Bericht] Fehler:', err.message);
    }
  }
  resources.measure(); // erster Messwert für die CPU-Berechnung
  setInterval(tick, 60 * 1000).unref();
  setTimeout(tick, 30 * 1000).unref();
  return true;
}

module.exports = { startReportScheduler };
