'use strict';

/**
 * Reine Funktionen für "Hot": Seiten der drupal.org-Liste lesen und Zuwächse ordnen.
 * Ohne Datenbank und Netz, damit sie mit `node --test` geprüft werden können.
 */

const MACHINE_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Liest eine Seite von /jsonapi/index/project_modules (mit schmalen Feldern).
 * @returns {{ items: {machine_name: string, installs: number}[], count: number }}
 *   count = Zahl der Einträge der Seite (auch der ungültigen), für das Seitenende.
 */
function parseIndexPage(json) {
  const data = json && Array.isArray(json.data) ? json.data : [];
  const items = [];
  for (const entry of data) {
    const a = (entry && entry.attributes) || {};
    const name = a.field_project_machine_name;
    const installs = Number(a.field_active_installs_total);
    if (typeof name === 'string' && MACHINE_NAME.test(name) && Number.isFinite(installs) && installs >= 0) {
      items.push({ machine_name: name, installs: Math.floor(installs) });
    }
  }
  return { items, count: data.length };
}

/**
 * Ordnet Projekte nach relativem Zuwachs.
 *
 * Die Basis wird nach unten begrenzt (minBase), sonst stünde jedes Projekt mit 3 → 30 Installs
 * vor allen anderen. Projekte ohne frühere Messung zählen mit Basis 0, also als neu.
 *
 * @param {{machine_name: string, installs_now: number, installs_then: number|null}[]} rows
 * @param {{minInstalls?: number, minDelta?: number, minBase?: number, limit?: number, maxNewInstalls?: number}} [opt]
 */
function rankTrending(rows, opt = {}) {
  const { minInstalls = 50, minDelta = 5, minBase = 20, limit = 12, maxNewInstalls = 1000 } = opt;
  return rows
    .map((r) => {
      const then = r.installs_then === null || r.installs_then === undefined ? 0 : r.installs_then;
      const delta = r.installs_now - then;
      return {
        machine_name: r.machine_name,
        installs: r.installs_now,
        delta,
        pct: Math.round((delta / Math.max(then, minBase)) * 1000) / 10,
        is_new: r.installs_then === null || r.installs_then === undefined,
      };
    })
    // Ohne frühere Messung zählt nur ein kleiner Neuling. Wer sofort tausende Installs hat, fehlte
    // vermutlich nur in der Messung (zum Beispiel wegen eines Ausfalls) und ist kein Trend.
    .filter((r) => r.installs >= minInstalls && r.delta >= minDelta && !(r.is_new && r.installs > maxNewInstalls))
    .sort((a, b) => b.pct - a.pct || b.delta - a.delta || a.machine_name.localeCompare(b.machine_name))
    .slice(0, limit);
}

module.exports = { parseIndexPage, rankTrending };
