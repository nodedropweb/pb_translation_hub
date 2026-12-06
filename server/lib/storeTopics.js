'use strict';

/**
 * Module nach Stichwort (für pb_store, "Filter nach Anwendungsfall").
 *
 * Quelle: die englischen Stichwörter zu den Anwendungsfällen (automatisch erzeugt, siehe agentDocs.js). Als Filter taugt nur,
 * was mehrere Module gemeinsam haben; gezählt werden nur Module aus dem Suchindex, ohne entzogene Sicherheitsabdeckung und –
 * wenn eine Core-Version genannt ist – nur passende.
 */

const MIN_MODULES = 3;
const SUGGEST_MAX = 20;
const OF_MODULE_MAX = 15;

/** Eingabe → Stichwort in der Schreibweise der Tabelle, oder '' wenn es keines sein kann. */
const keyword = (v) => {
  const text = String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return text.length >= 2 && text.length <= 60 && !/[\u0000-\u001f\u007f]/.test(text) ? text : '';
};
const escapeLike = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
const coreFilter = (core) => (Number(core) > 0 ? { sql: ' AND m.semver_min <= ? AND m.semver_max >= ?', params: [Number(core), Number(core)] } : { sql: '', params: [] });
/** Die Tabellen haben verschiedene Sortierfolgen; der Vergleich braucht eine gemeinsame. */
const FROM = 'FROM store_module_keywords k JOIN store_search_meta m ON m.machine_name = k.machine_name COLLATE utf8mb4_unicode_ci';

/** Die Kurznamen der Module mit diesem Stichwort. */
async function moduleNames(db, topic) {
  const word = keyword(topic);
  if (!word) return [];
  const [rows] = await db.execute('SELECT machine_name FROM store_module_keywords WHERE keyword = ?', [word]);
  return rows.map((r) => r.machine_name);
}

/** Stichwörter, die die Eingabe enthalten: zuerst das genaue, dann die so beginnenden, dann die häufigsten. */
async function suggest(db, { q = '', core = 0, limit = 5 } = {}) {
  const text = keyword(q);
  if (!text) return [];
  const count = Math.min(Math.max(parseInt(limit, 10) || 5, 1), SUGGEST_MAX);
  const f = coreFilter(core);
  const [rows] = await db.execute(
    `SELECT k.keyword, COUNT(*) AS modules ${FROM}
      WHERE k.keyword LIKE ? AND m.revoked = 0${f.sql}
      GROUP BY k.keyword
     HAVING modules >= ${MIN_MODULES}
      ORDER BY (k.keyword = ?) DESC, (k.keyword LIKE ?) DESC, modules DESC, k.keyword ASC
      LIMIT ${count}`,
    [`%${escapeLike(text)}%`, ...f.params, text, `${escapeLike(text)}%`]);
  return rows.map((r) => ({ topic: r.keyword, modules: Number(r.modules) || 0 }));
}

/** Die Stichwörter eines Moduls, die weitere Module teilen, die häufigsten zuerst; ohne den eigenen Namen. */
async function ofModule(db, machineName, { core = 0 } = {}) {
  const name = String(machineName || '');
  const own = [name, name.replace(/_/g, ' ')];
  const f = coreFilter(core);
  const [rows] = await db.execute(
    `SELECT k.keyword, COUNT(*) AS modules ${FROM}
      WHERE k.keyword IN (SELECT keyword FROM store_module_keywords WHERE machine_name = ?) AND m.revoked = 0${f.sql}
      GROUP BY k.keyword
     HAVING modules >= ${MIN_MODULES}
      ORDER BY modules DESC, k.keyword ASC
      LIMIT ${OF_MODULE_MAX + own.length}`,
    [name, ...f.params]);
  return rows.filter((r) => !own.includes(r.keyword)).slice(0, OF_MODULE_MAX).map((r) => ({ topic: r.keyword, modules: Number(r.modules) || 0 }));
}

/** Nach einem Import: die Stichwörter der Module neu schreiben. */
async function store(conn, machineName, keywords) {
  await conn.execute('DELETE FROM store_module_keywords WHERE machine_name = ?', [machineName]);
  for (const word of new Set((keywords || []).map(keyword).filter(Boolean))) {
    await conn.execute('INSERT IGNORE INTO store_module_keywords (machine_name, keyword) VALUES (?, ?)', [machineName, word]);
  }
}

module.exports = { keyword, escapeLike, moduleNames, suggest, ofModule, store, MIN_MODULES };
