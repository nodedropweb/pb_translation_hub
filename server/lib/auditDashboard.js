'use strict';
const { collation } = require('./sqlCompat');

/**
 * Kennzahlen für das Audit-Dashboard: wie viel von dem, was der Store zeigt, ist übersetzt?
 *
 * Grundmenge ist dieselbe wie bei den Listen im Store (store_search_meta: Sicherheitsabdeckung nicht entzogen, mit der
 * Drupal-Version `core` kompatibel). "Übersetzt" heißt: freigegebene Übersetzung mit Beschreibung. Ohne eigene
 * Zusammenfassung erzeugt das Store-Modul sie aus dem Anfang der Beschreibung; das zählt deshalb nicht als Lücke,
 * wird aber getrennt ausgewiesen.
 */

/** Rangstufen nach Beliebtheit: Beschriftung und Obergrenze (Rang, 1-basiert). Die letzte hat keine Obergrenze. */
const TIERS = [
  { id: 'top50', max: 50 },
  { id: 'top250', max: 250 },
  { id: 'top1000', max: 1000 },
  { id: 'top5000', max: 5000 },
  { id: 'rest', max: null },
];

/** Stufe zu einem Rang (1-basiert). */
function tierOf(rank) {
  for (const t of TIERS) if (t.max === null || rank <= t.max) return t.id;
  return TIERS[TIERS.length - 1].id;
}

/** Anteil in ganzen Prozent; 0 bei leerer Menge. */
function percent(part, whole) {
  return whole > 0 ? Math.round((100 * part) / whole) : 0;
}

/** Die Kategorien mit dem größten Rückstand zuerst (Anzahl fehlender Übersetzungen, dann Name). */
function rankByGap(categories) {
  return [...categories].sort((a, b) => (b.total - b.translated) - (a.total - a.translated) || a.uuid.localeCompare(b.uuid));
}

async function dashboard(db, { langcode, core = 11 }) {
  // drupal.org kodiert Versionen als Zahl (11.0.0 = 11000000); ein Aufrufer darf auch nur die Hauptversion nennen.
  const major = Number(core) || 11;
  const coreNum = major < 1000 ? major * 1000000 : major;
  const base = `
    FROM store_search_meta m
    LEFT JOIN translations t ON t.machine_name = m.machine_name COLLATE ${collation.ai}
      AND t.langcode = ? AND t.is_reviewed = 1 AND COALESCE(t.body, '') <> ''
    WHERE m.revoked = 0 AND m.semver_min <= ? AND m.semver_max >= ?`;
  const p = [langcode, coreNum, coreNum];

  const [[tot]] = await db.execute(
    `SELECT COUNT(*) AS total, SUM(t.machine_name IS NOT NULL) AS translated,
            SUM(t.machine_name IS NOT NULL AND COALESCE(t.summary, '') = '') AS summary_from_body ${base}`, p);

  const [rankRows] = await db.execute(
    `SELECT rnk, COUNT(*) AS total, SUM(translated) AS translated FROM (
       SELECT ROW_NUMBER() OVER (ORDER BY m.installs DESC, m.machine_name) AS rnk, (t.machine_name IS NOT NULL) AS translated ${base}
     ) x GROUP BY rnk`, p).catch(() => [[]]);
  const tiers = TIERS.map((t) => ({ id: t.id, max: t.max, total: 0, translated: 0 }));
  for (const r of rankRows) {
    const tier = tiers.find((x) => x.id === tierOf(Number(r.rnk)));
    tier.total += Number(r.total);
    tier.translated += Number(r.translated);
  }

  const [catRows] = await db.execute(
    `SELECT c.category_uuid AS uuid, COUNT(*) AS total, SUM(t.machine_name IS NOT NULL) AS translated
     FROM store_search_categories c
     JOIN store_search_meta m ON m.machine_name = c.machine_name
     LEFT JOIN translations t ON t.machine_name = m.machine_name COLLATE ${collation.ai}
       AND t.langcode = ? AND t.is_reviewed = 1 AND COALESCE(t.body, '') <> ''
     WHERE m.revoked = 0 AND m.semver_min <= ? AND m.semver_max >= ?
     GROUP BY c.category_uuid`, p);
  const categories = rankByGap(catRows.map((r) => ({ uuid: r.uuid, total: Number(r.total), translated: Number(r.translated) })));

  // Die beliebtesten Module ohne Übersetzung: dort lohnt sich Übersetzen am meisten.
  const [gapRows] = await db.execute(
    `SELECT m.machine_name, m.installs ${base} AND t.machine_name IS NULL ORDER BY m.installs DESC, m.machine_name LIMIT 15`, p);

  const total = Number(tot.total);
  const translated = Number(tot.translated || 0);
  return {
    langcode, core: Math.floor(coreNum / 1000000), generatedAt: new Date().toISOString(),
    totals: { total, translated, missing: total - translated, summaryFromBody: Number(tot.summary_from_body || 0), percent: percent(translated, total) },
    tiers: tiers.map((t) => ({ ...t, missing: t.total - t.translated, percent: percent(t.translated, t.total) })),
    topGaps: gapRows.map((r) => ({ machine_name: r.machine_name, installs: Number(r.installs) })),
    categories: categories.map((c) => ({ ...c, missing: c.total - c.translated, percent: percent(c.translated, c.total) })),
  };
}

module.exports = { dashboard, tierOf, percent, rankByGap, TIERS };
