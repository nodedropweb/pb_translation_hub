'use strict';

/**
 * Liest die Wochentabelle der Nutzungszahlen einer drupal.org-Projektseite (/project/usage/<name>).
 *
 * FRAGIL: Es gibt dafür keine Schnittstelle (die Seite leitet auf new.drupal.org um, ~400 KB). Der Parser gibt eine
 * leere Liste zurück, wenn sich das Markup ändert. Reine Funktion ohne Netz und Datenbank.
 */

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const stripTags = (s) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

/** "November 8th, 2026" → "2026-11-08" (oder null) */
function parseWeekLabel(label) {
  const m = /^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})$/.exec(label.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  const day = Number(m[2]);
  if (month === -1 || day < 1 || day > 31) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * @param {string} html  Quelltext der Nutzungsseite
 * @returns {{week_start: string, installs: number}[]}  neueste Woche zuerst, wie auf der Seite
 */
function parseUsageHistory(html) {
  if (typeof html !== 'string') return [];
  const table = /<table[^>]*>\s*<thead>([\s\S]*?)<\/thead>\s*<tbody>([\s\S]*?)<\/tbody>/i.exec(html);
  if (!table || !/week starting/i.test(stripTags(table[1]))) return [];
  const rows = [];
  for (const tr of table[2].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => stripTags(c[1]));
    if (cells.length < 2) continue;
    const week = parseWeekLabel(cells[0]);
    const total = Number(cells[cells.length - 1].replace(/[,.\s]/g, ''));
    if (week && Number.isInteger(total) && total >= 0) rows.push({ week_start: week, installs: total });
  }
  return rows;
}

/** Zuwachs in Prozent zwischen der neuesten und der Woche `weeksBack` davor, oder null. */
function growthPercent(history, weeksBack = 4) {
  if (!Array.isArray(history) || history.length <= weeksBack) return null;
  const now = history[0].installs;
  const before = history[weeksBack].installs;
  if (!(before > 0)) return null;
  return Math.round(((now - before) / before) * 1000) / 10;
}

const MIN_DELAY_MS = 10000;

/** Die beliebtesten Projekte, deren Verlauf noch fehlt oder älter als 6 Tage ist. */
async function selectCandidates(db, { limit = 10 } = {}) {
  const [rows] = await db.query(
    `SELECT s.machine_name, s.installs
       FROM project_install_snapshots s
       LEFT JOIN (SELECT machine_name, MAX(week_start) AS newest FROM store_usage_history GROUP BY machine_name) h
              ON h.machine_name = s.machine_name
      WHERE s.day = (SELECT MAX(day) FROM project_install_snapshots)
        AND (h.newest IS NULL OR h.newest < DATE_SUB(CURDATE(), INTERVAL 13 DAY))
      ORDER BY s.installs DESC
      LIMIT ?`, [limit]);
  return rows;
}

/**
 * Liest die Verläufe nacheinander (mindestens 10 Sekunden Pause) und speichert sie.
 * @param deps  { getHtml(url, signal), sleep(ms, signal), delayMs }
 */
async function runUsageHistory(db, deps, { limit = 10 } = {}) {
  const candidates = await selectCandidates(db, { limit });
  const delay = Math.max(Number(deps.delayMs) || MIN_DELAY_MS, MIN_DELAY_MS);
  const result = { checked: 0, saved: 0, empty: 0, failed: 0 };
  for (let i = 0; i < candidates.length; i += 1) {
    if (i > 0) await deps.sleep(delay);
    const name = candidates[i].machine_name;
    result.checked += 1;
    try {
      const html = await deps.getHtml(`https://www.drupal.org/project/usage/${encodeURIComponent(name)}`);
      const rows = parseUsageHistory(html);
      if (rows.length === 0) { result.empty += 1; continue; }
      for (const r of rows) {
        await db.query(
          'INSERT INTO store_usage_history (machine_name, week_start, installs) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE installs = VALUES(installs)',
          [name, r.week_start, r.installs]);
      }
      result.saved += 1;
    } catch (err) {
      result.failed += 1;
    }
  }
  return result;
}

module.exports = { parseUsageHistory, parseWeekLabel, growthPercent, selectCandidates, runUsageHistory, MIN_DELAY_MS };
