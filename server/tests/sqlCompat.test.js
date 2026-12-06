'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { adaptStatement, splitTopLevel } = require('../lib/sqlCompat');

const none = async () => false;
const all = async () => true;

test('MariaDB: Anweisung bleibt unverändert', async () => {
  const s = 'ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0';
  assert.equal(await adaptStatement(s, { isMariaDb: true, exists: none }), s);
});

test('MySQL: ADD COLUMN IF NOT EXISTS verliert den Zusatz, wenn die Spalte fehlt', async () => {
  const s = 'ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0';
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: none }), 'ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0');
});

test('MySQL: vorhandene Spalte wird übersprungen', async () => {
  const s = 'ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT';
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: all }), null);
});

test('MySQL: mehrere Klauseln, nur die fehlenden bleiben', async () => {
  const s = "ALTER TABLE users ADD COLUMN IF NOT EXISTS a ENUM('x','y') NOT NULL DEFAULT 'x', ADD COLUMN IF NOT EXISTS b INT NULL, ADD KEY IF NOT EXISTS idx_b (b)";
  const exists = async (kind, table, name) => name === 'a';
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists }), 'ALTER TABLE users ADD COLUMN b INT NULL, ADD KEY idx_b (b)');
});

test('MySQL: ADD UNIQUE KEY IF NOT EXISTS', async () => {
  const s = 'ALTER TABLE store_organizations ADD UNIQUE KEY IF NOT EXISTS uq_nid (nid)';
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: none }), 'ALTER TABLE store_organizations ADD UNIQUE KEY uq_nid (nid)');
});

test('MySQL: CREATE INDEX IF NOT EXISTS', async () => {
  const s = 'CREATE INDEX IF NOT EXISTS idx_projects_type ON projects (project_type, machine_name)';
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: none }), 'CREATE INDEX idx_projects_type ON projects (project_type, machine_name)');
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: all }), null);
});

test('MySQL: DROP FOREIGN KEY IF EXISTS prüft den Schlüssel', async () => {
  const s = 'ALTER TABLE store_project_people DROP FOREIGN KEY IF EXISTS fk_store_pp_person';
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: none }), null);
  assert.equal(await adaptStatement(s, { isMariaDb: false, exists: all }), 'ALTER TABLE store_project_people DROP FOREIGN KEY fk_store_pp_person');
});

test('MySQL: MariaDB-Kollationen werden ersetzt', async () => {
  const s = 'ALTER TABLE t MODIFY username VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci NOT NULL';
  assert.match(await adaptStatement(s, { isMariaDb: false, exists: none }), /COLLATE utf8mb4_0900_as_ci/);
});

test('splitTopLevel trennt nicht in Klammern und Anführungszeichen', () => {
  assert.deepEqual(splitTopLevel("ADD a ENUM('x,y','z'), ADD KEY k (a, b)"), ["ADD a ENUM('x,y','z')", 'ADD KEY k (a, b)']);
});

test('unifyCollations: MariaDB bleibt unberührt', async () => {
  const { unifyCollations } = require('../lib/sqlCompat');
  const db = { query: async () => { throw new Error('darf nicht fragen'); } };
  assert.equal(await unifyCollations(db, { isMariaDb: true, log: { log() {} } }), 0);
});

test('unifyCollations: MySQL stellt nur abweichende Tabellen um, mit ausgeschalteten Fremdschlüsseln', async () => {
  const { unifyCollations, collation } = require('../lib/sqlCompat');
  const seen = [];
  const conn = { query: async (s) => { seen.push(s.replace(/\s+/g, ' ')); }, release() { seen.push('release'); } };
  const db = {
    query: async () => [[{ name: 'projects', coll: 'utf8mb4_unicode_ci' }, { name: 'users', coll: collation.ai }]],
    getConnection: async () => conn,
  };
  assert.equal(await unifyCollations(db, { isMariaDb: false, log: { log() {} } }), 1);
  assert.deepEqual(seen, [
    'SET foreign_key_checks = 0',
    `ALTER TABLE \`projects\` CONVERT TO CHARACTER SET utf8mb4 COLLATE ${collation.ai}`,
    'SET foreign_key_checks = 1',
    'release',
  ]);
});

test('unifyCollations: nichts zu tun, wenn alles gleich ist', async () => {
  const { unifyCollations, collation } = require('../lib/sqlCompat');
  const db = { query: async () => [[{ name: 'projects', coll: collation.ai }]], getConnection: async () => { throw new Error('keine Verbindung nötig'); } };
  assert.equal(await unifyCollations(db, { isMariaDb: false }), 0);
});
