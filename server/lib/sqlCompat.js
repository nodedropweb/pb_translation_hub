'use strict';
/**
 * sqlCompat.js — Migrationen auf MySQL lauffähig machen.
 *
 * Der Hub läuft mit MariaDB. Die Migrationen benutzen dort `ADD COLUMN IF NOT EXISTS`, `ADD KEY IF NOT EXISTS` und
 * `CREATE INDEX IF NOT EXISTS`. MySQL (auch 8.4, wie es das Cloudron-Addon liefert) kennt das nicht.
 *
 * `adaptStatement` schreibt solche Anweisungen für MySQL um: Es prüft in `information_schema`, ob Spalte oder Index
 * schon da sind, lässt die Klausel dann weg und entfernt sonst nur das `IF NOT EXISTS`. Auf MariaDB wird nichts
 * verändert. Die Migrationsdateien bleiben dieselben.
 */

/** Teilt eine Zeichenkette an Kommas außerhalb von Klammern und Anführungszeichen. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === '\\') { current += text[++i] ?? ''; }
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; current += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const ADD_COLUMN = /^ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+`?(\w+)`?\s*/i;
const ADD_KEY = /^ADD\s+((?:UNIQUE\s+|FULLTEXT\s+)?(?:KEY|INDEX))\s+IF\s+NOT\s+EXISTS\s+`?(\w+)`?\s*/i;

/**
 * Schreibt eine `ALTER TABLE`-Anweisung um.
 * @param {string} stmt
 * @param {(kind: 'column'|'index'|'foreignkey', table: string, name: string) => Promise<boolean>} exists
 * @returns {Promise<string|null>} neue Anweisung, oder null, wenn nichts mehr zu tun ist
 */
async function rewriteAlter(stmt, exists) {
  const head = stmt.match(/^(ALTER\s+TABLE\s+`?(\w+)`?)\s+([\s\S]+)$/i);
  if (!head) return stmt;
  const table = head[2];
  const clauses = splitTopLevel(head[3]);
  const kept = [];
  for (const clause of clauses) {
    let m = clause.match(ADD_COLUMN);
    if (m) {
      if (await exists('column', table, m[1])) continue;
      kept.push(clause.replace(/IF\s+NOT\s+EXISTS\s+/i, ''));
      continue;
    }
    m = clause.match(ADD_KEY);
    if (m) {
      if (await exists('index', table, m[2])) continue;
      kept.push(clause.replace(/IF\s+NOT\s+EXISTS\s+/i, ''));
      continue;
    }
    kept.push(clause);
  }
  if (kept.length === 0) return null;
  return `${head[1]} ${kept.join(', ')}`;
}

/** `CREATE [UNIQUE|FULLTEXT] INDEX IF NOT EXISTS name ON table (...)` */
async function rewriteCreateIndex(stmt, exists) {
  const m = stmt.match(/^CREATE\s+((?:UNIQUE\s+|FULLTEXT\s+)?INDEX)\s+IF\s+NOT\s+EXISTS\s+`?(\w+)`?\s+ON\s+`?(\w+)`?/i);
  if (!m) return stmt;
  if (await exists('index', m[3], m[2])) return null;
  return stmt.replace(/IF\s+NOT\s+EXISTS\s+/i, '');
}

/**
 * Kollationen: MariaDB 11.4+ hat `utf8mb4_uca1400_*`, MySQL 8 hat `utf8mb4_0900_*` (gleiche Bedeutung:
 * ai = Akzente egal, as = Akzente zählen, beide ohne Unterschied bei Groß/Klein).
 * Die Werte stehen in `collation` und werden beim Start von `init` gesetzt; bis dahin gelten die MariaDB-Namen.
 */
const collation = { ai: 'utf8mb4_uca1400_ai_ci', as: 'utf8mb4_uca1400_as_ci' };

/** Stellt anhand von `SELECT VERSION()` ein, welche Kollationsnamen gelten. Gibt zurück, ob es MariaDB ist. */
async function init(db) {
  const [[row]] = await db.query('SELECT VERSION() AS v');
  const isMariaDb = /mariadb/i.test(row.v);
  collation.ai = isMariaDb ? 'utf8mb4_uca1400_ai_ci' : 'utf8mb4_0900_ai_ci';
  collation.as = isMariaDb ? 'utf8mb4_uca1400_as_ci' : 'utf8mb4_0900_as_ci';
  return isMariaDb;
}

/**
 * Auf einer frischen MySQL-Datenbank legen die ersten Migrationen sechs Tabellen mit `utf8mb4_unicode_ci` an, alle anderen
 * bekommen `utf8mb4_0900_ai_ci`. Abfragen, die beide verbinden, scheitern dann mit "Illegal mix of collations". Auf dem
 * MariaDB-Hub (und in einem von dort übernommenen Abzug) tragen diese Tabellen schon dieselbe Kollation wie die anderen.
 * Diese Funktion gleicht das nur auf MySQL an. Sie ändert nichts, wenn alles schon stimmt.
 */
const UNIFIED_TABLES = ['ignored_projects', 'priority_projects', 'projects', 'site_settings', 'translations', 'users'];

async function unifyCollations(db, { isMariaDb, log = console } = {}) {
  if (isMariaDb) return 0;
  const target = collation.ai;
  const marks = UNIFIED_TABLES.map(() => '?').join(',');
  const [rows] = await db.query(
    `SELECT TABLE_NAME AS name, TABLE_COLLATION AS coll FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${marks})`, UNIFIED_TABLES);
  const todo = rows.filter((r) => r.coll && r.coll !== target);
  if (!todo.length) return 0;
  const conn = await db.getConnection();
  try {
    // fremde Schlüssel zwischen diesen Tabellen verlangen sonst, dass alle gleichzeitig umgestellt sind
    await conn.query('SET foreign_key_checks = 0');
    for (const { name, coll } of todo) {
      await conn.query(`ALTER TABLE \`${name}\` CONVERT TO CHARACTER SET utf8mb4 COLLATE ${target}`);
      log.log(`[Migration] Kollation von ${name}: ${coll} → ${target}`);
    }
  } finally {
    await conn.query('SET foreign_key_checks = 1');
    conn.release();
  }
  return todo.length;
}

/** `ALTER TABLE t DROP FOREIGN KEY IF EXISTS name` */
async function rewriteDropForeignKey(stmt, exists) {
  const m = stmt.match(/^ALTER\s+TABLE\s+`?(\w+)`?\s+DROP\s+FOREIGN\s+KEY\s+IF\s+EXISTS\s+`?(\w+)`?\s*$/i);
  if (!m) return stmt;
  if (!(await exists('foreignkey', m[1], m[2]))) return null;
  return stmt.replace(/IF\s+EXISTS\s+/i, '');
}

/** Wandelt eine Anweisung für MySQL um. Auf MariaDB (`isMariaDb`) bleibt sie, wie sie ist. */
async function adaptStatement(stmt, { isMariaDb, exists }) {
  if (isMariaDb) return stmt;
  stmt = stmt.replace(/utf8mb4_uca1400_ai_ci/g, 'utf8mb4_0900_ai_ci').replace(/utf8mb4_uca1400_as_ci/g, 'utf8mb4_0900_as_ci');
  if (/^ALTER\s+TABLE\s+`?\w+`?\s+DROP\s+FOREIGN\s+KEY\s+IF\s+EXISTS/i.test(stmt)) return rewriteDropForeignKey(stmt, exists);
  if (/^ALTER\s+TABLE/i.test(stmt)) return rewriteAlter(stmt, exists);
  if (/^CREATE\s+(UNIQUE\s+|FULLTEXT\s+)?INDEX\s+IF\s+NOT\s+EXISTS/i.test(stmt)) return rewriteCreateIndex(stmt, exists);
  return stmt;
}

/** Prüft über `information_schema`, ob Spalte oder Index vorhanden sind. */
function makeExists(conn) {
  return async (kind, table, name) => {
    const sql = kind === 'column'
      ? 'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1'
      : kind === 'foreignkey'
        ? "SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY' LIMIT 1"
        : 'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1';
    const [rows] = await conn.query(sql, [table, name]);
    return rows.length > 0;
  };
}

module.exports = { unifyCollations, UNIFIED_TABLES, adaptStatement, makeExists, init, collation, splitTopLevel, rewriteAlter, rewriteCreateIndex, rewriteDropForeignKey };
