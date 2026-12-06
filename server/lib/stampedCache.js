'use strict';

/**
 * Kleiner Cache, dessen Einträge nur gelten, solange sich ein "Stempel" nicht geändert hat (billige Prüfung der Daten, auf denen die
 * Antwort beruht) und die Zeit nicht abgelaufen ist. Fehlt der Stempel (Prüfung fehlgeschlagen), wird nie aus dem Cache geantwortet.
 */
function createStampedCache(ttlMs, now = Date.now) {
  const map = new Map();
  return {
    get(key, stamp) {
      const hit = map.get(key);
      return hit && stamp && hit.stamp === stamp && now() - hit.at < ttlMs ? hit.body : null;
    },
    set(key, stamp, body) {
      map.set(key, { at: now(), stamp, body });
    },
  };
}

module.exports = { createStampedCache };
