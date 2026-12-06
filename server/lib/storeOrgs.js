'use strict';

/**
 * Module nach Unterstützer-Organisation (für pb_store).
 *
 * Quelle: die Angaben der Maintainer auf drupal.org ("supporting organizations", siehe orgScraper.js) und was die Redaktion
 * von Hand einträgt. Gezählt und gelistet werden nur Module aus dem Suchindex, ohne entzogene Sicherheitsabdeckung und –
 * wenn eine Core-Version genannt ist – nur passende.
 */

const SUGGEST_MAX = 20;
const orgNumber = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
};
const escapeLike = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
const coreFilter = (core) => (Number(core) > 0 ? { sql: ' AND m.semver_min <= ? AND m.semver_max >= ?', params: [Number(core), Number(core)] } : { sql: '', params: [] });
/** Die Tabellen haben verschiedene Sortierfolgen; der Vergleich braucht eine gemeinsame. */
const SAME_NAME = 'm.machine_name = po.machine_name COLLATE utf8mb4_unicode_ci';

/** Die Kurznamen der Module, die eine Organisation unterstützt. */
async function moduleNames(db, org) {
  const id = orgNumber(org);
  if (!id) return [];
  const [rows] = await db.execute('SELECT machine_name FROM store_project_orgs WHERE org_id = ?', [id]);
  return rows.map((r) => r.machine_name);
}

/** Organisationen, deren Name die Eingabe enthält: zuerst die, die so beginnen, dann die mit den meisten Modulen. */
async function suggest(db, { q = '', core = 0, limit = 5 } = {}) {
  const text = String(q).trim().slice(0, 100);
  if (text.length < 2) return [];
  const count = Math.min(Math.max(parseInt(limit, 10) || 5, 1), SUGGEST_MAX);
  const f = coreFilter(core);
  const [rows] = await db.execute(
    `SELECT o.id, o.name, o.logo_url, COUNT(DISTINCT po.machine_name) AS modules
       FROM store_organizations o
       JOIN store_project_orgs po ON po.org_id = o.id
       JOIN store_search_meta m ON ${SAME_NAME}
      WHERE o.name LIKE ? AND m.revoked = 0${f.sql}
      GROUP BY o.id, o.name, o.logo_url
      ORDER BY (o.name LIKE ?) DESC, modules DESC, o.name ASC
      LIMIT ${count}`,
    [`%${escapeLike(text)}%`, ...f.params, `${escapeLike(text)}%`]);
  return rows.map((r) => ({ id: Number(r.id), name: r.name, logo_url: r.logo_url || null, modules: Number(r.modules) || 0 }));
}

/** Eine Organisation mit der Zahl ihrer Module; null, wenn es sie nicht gibt. */
async function one(db, org, { core = 0 } = {}) {
  const id = orgNumber(org);
  if (!id) return null;
  const [[row]] = await db.execute('SELECT id, name, url, logo_url, description, headquarters, homepage_url FROM store_organizations WHERE id = ?', [id]);
  if (!row) return null;
  const f = coreFilter(core);
  const [[c]] = await db.execute(
    `SELECT COUNT(DISTINCT po.machine_name) AS modules FROM store_project_orgs po JOIN store_search_meta m ON ${SAME_NAME} WHERE po.org_id = ? AND m.revoked = 0${f.sql}`,
    [id, ...f.params]);
  return {
    id: Number(row.id), name: row.name, url: row.url || null, logo_url: row.logo_url || null, description: row.description || null,
    headquarters: row.headquarters || null, homepage_url: row.homepage_url || null, modules: Number(c.modules) || 0,
  };
}

module.exports = { orgNumber, escapeLike, moduleNames, suggest, one };
