'use strict';

/**
 * Restzeit eines Laufs schätzen. Reine Funktion, mit `node --test` geprüft.
 *
 * Solange noch nichts fertig ist, gilt eine Annahme pro Eintrag (defaultSecondsPerItem), oder die bisherige Dauer, wenn
 * schon der erste Eintrag länger braucht. Danach zählt das gemessene Tempo: verstrichene Zeit geteilt durch Fertiges, mal Rest.
 *
 * @returns {number|null} Sekunden bis zum Ende, null wenn nichts zu schätzen ist
 */
function estimateRemainingSeconds({ done, total, elapsedSeconds, defaultSecondsPerItem = 30 }) {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0 || done < 0) return null;
  const remaining = Math.max(total - done, 0);
  if (remaining === 0) return 0;
  const elapsed = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds : 0;
  // Noch nichts fertig: Dauert schon der erste Eintrag länger als angenommen, gilt diese Dauer als Untergrenze.
  const perItem = done > 0 && elapsed > 0 ? elapsed / done : Math.max(defaultSecondsPerItem, elapsed);
  return Math.max(Math.round(perItem * remaining), 1);
}

module.exports = { estimateRemainingSeconds };
