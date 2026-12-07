'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const d = require('../lib/dependencyScraper');

const file = (name, versions) => ({ packages: { [`drupal/${name}`]: versions }, minified: 'composer/2.0' });

test('expandVersions carries values over and honours __unset', () => {
  const v = d.expandVersions([{ version: '2.0.0', require: { a: '1' }, suggest: { b: '' } }, { version: '1.0.0', suggest: '__unset' }]);
  assert.deepEqual(v[1], { version: '1.0.0', require: { a: '1' } });
  assert.deepEqual(d.expandVersions(null), []);
});

test('projectOf takes drupal.org projects only, never core', () => {
  assert.equal(d.projectOf('drupal/search_api'), 'search_api');
  for (const other of ['drupal/core', 'drupal/drupal', 'drupal/core-recommended', 'drush/drush', 'php', 'drupal/Bad', 'drupal/a/b', undefined]) {
    assert.equal(d.projectOf(other), null, String(other));
  }
});

test('parsePackage reads the newest stable release and skips itself', () => {
  const json = file('x', [
    { version: '3.0.0-beta1', require: { 'drupal/other': '*' } },
    { version: '2.1.0', require: { 'drupal/core': '^11', 'drupal/token': '^1', 'drupal/ctools': '*', 'drupal/x': '*', php: '>=8' } },
  ]);
  assert.deepEqual(d.parsePackage(json, 'x'), { version: '2.1.0', requires: ['ctools', 'token'], released: null });
  assert.deepEqual(d.parsePackage(file('y', [{ version: '1.0.0-rc1' }]), 'y'), { version: '1.0.0-rc1', requires: [], released: null });
  // Das jüngste Datum zählt, auch das einer Vorabversion.
  const dated = file('z', [{ version: '2.0.0-beta1', extra: { drupal: { datestamp: '200' } } }, { version: '1.0.0', extra: { drupal: { datestamp: '100' } } }]);
  assert.deepEqual([d.parsePackage(dated, 'z').version, d.parsePackage(dated, 'z').released], ['1.0.0', 200]);
  assert.equal(d.parsePackage(file('y', []), 'y'), null);
  assert.equal(d.parsePackage(null, 'y'), null);
});

/** Merkt sich die Schreibzugriffe; `due` sind die zu lesenden Module, `known` die Module im Index. */
function fakeDb({ due = [], unknown = [], known = [] } = {}) {
  const writes = [];
  return {
    writes,
    execute: async (sql, params = []) => {
      if (sql.includes('FROM store_search_meta m') && sql.includes('store_dependency_state')) return [due.map((machine_name) => ({ machine_name }))];
      if (sql.includes('SELECT DISTINCT r.requires_name')) return [unknown.map((name) => ({ name }))];
      if (sql.startsWith('SELECT machine_name FROM store_search_meta')) return [params.filter((p) => known.includes(p)).map((machine_name) => ({ machine_name }))];
      writes.push([sql.split(' ').slice(0, 3).join(' '), params]);
      return [[]];
    },
  };
}

test('a run stores what each module requires and names submodules', async () => {
  const files = {
    a: file('a', [{ version: '1.0.0', require: { 'drupal/search_api': '^1' } }]),
    b: null,
    commerce_price: file('commerce_price', [{ version: '3.0.0', require: { 'drupal/commerce': 'self.version' } }]),
  };
  const db = fakeDb({ due: ['a', 'b'], unknown: ['commerce_price'], known: ['commerce'] });
  const r = await d.runDependencyScan(db, { fetchPackage: async (n) => files[n], delayMs: 0 });
  assert.deepEqual([r.checked, r.ok, r.none, r.failed, r.aliases], [2, 1, 1, 0, 1]);
  assert.ok(db.writes.some(([s, p]) => s.startsWith('INSERT IGNORE INTO') && p[0] === 'a' && p[1] === 'search_api'));
  assert.ok(db.writes.some(([s, p]) => s.startsWith('REPLACE INTO store_package_aliases') && p[0] === 'commerce_price' && p[1] === 'commerce'));
});

test('a run stops at once when it is slowed down and keeps the old data', async () => {
  const db = fakeDb({ due: ['a', 'b'] });
  const r = await d.runDependencyScan(db, { fetchPackage: async () => { throw Object.assign(new Error('429'), { status: 429 }); }, delayMs: 0 });
  assert.equal(r.stopped, 'blocked');
  assert.equal(r.failed, 1);
  assert.equal(db.writes.length, 0);
});

test('extensionsOf refuses odd names without asking the database', async () => {
  const db = { execute: async () => { throw new Error('asked'); } };
  assert.deepEqual(await d.extensionsOf(db, { module: "x' OR 1" }), { total: 0, results: [] });
});

/** Merkt sich die Fragen an die Datenbank; Antworten für die Erweiterungen von search_api. */
function extensionsDb() {
  const calls = [];
  return {
    calls,
    execute: async (sql, params = []) => {
      calls.push([sql, params]);
      if (sql.startsWith('SELECT JSON_UNQUOTE')) return [[{ nid: '1155127' }]];
      if (sql.startsWith('SELECT COUNT(*)')) return [[{ n: 2, needs: '1', listed: '1' }]];
      return [[{ machine_name: 'facets', installs: 10, needs: 0, listed: 1 }, { machine_name: 'search_api_solr', installs: 5, needs: 1n, listed: 0 }]];
    },
  };
}
/** Jede Frage hat genau so viele Werte wie Platzhalter. */
const fits = (calls) => { for (const [sql, params] of calls) assert.equal(sql.split('?').length - 1, params.length, sql); };

test('extensionsOf lists what needs a module or was connected to it, says which and counts both', async () => {
  const db = extensionsDb();
  const r = await d.extensionsOf(db, { module: 'search_api', core: 11004000, limit: 2 });
  assert.deepEqual(r, { total: 2, counts: { all: 2, requires: 1, ecosystem: 1 }, results: [
    { machine_name: 'facets', installs: 10, requires: false, ecosystem: true },
    { machine_name: 'search_api_solr', installs: 5, requires: true, ecosystem: false },
  ] });
  fits(db.calls);
});

test('extensionsOf can list one kind and names it; an unknown kind lists both', async () => {
  for (const kind of ['requires', 'ecosystem']) {
    const db = extensionsDb();
    const r = await d.extensionsOf(db, { module: 'search_api', core: 11004000, kind });
    assert.deepEqual([r.kind, r.total], [kind, 1]);
    fits(db.calls);
    // Nur die Bedingung dieser Art entscheidet, welche Zeilen kommen.
    const [sql] = db.calls[2];
    assert.equal(sql.includes(' OR EXISTS (SELECT 1 FROM store_project_ecosystem'), false, kind);
  }
  const r = await d.extensionsOf(extensionsDb(), { module: 'search_api', kind: 'x' });
  assert.deepEqual([r.kind, r.total], [undefined, 2]);
});

/** Datenbank für den Änderungsdienst: ein gemerkter Stand und die Module im Index. */
function feedDb({ cursor = null, known = [] } = {}) {
  const db = fakeDb({ known });
  const inner = db.execute;
  db.cursor = cursor;
  db.execute = async (sql, params = []) => {
    if (sql.startsWith('SELECT value FROM store_scan_state')) return [db.cursor === null ? [] : [{ value: db.cursor }]];
    if (sql.startsWith('REPLACE INTO store_scan_state')) { db.cursor = params[1]; return [[]]; }
    return inner(sql, params);
  };
  return db;
}

test('the change feed starts now, then reads changed modules it knows', async () => {
  const db = feedDb({ known: ['token'] });
  const read = [];
  const deps = {
    now: () => 1700000000123,
    delayMs: 0,
    fetchChanges: async (since) => ({ timestamp: Number(since) + 5, actions: [
      { type: 'update', package: 'drupal/token' }, { type: 'update', package: 'drupal/token~dev' },
      { type: 'update', package: 'drupal/unknown' }, { type: 'delete', package: 'drupal/gone' }, { type: 'update', package: 'drupal/core' },
    ] }),
    fetchPackage: async (n) => { read.push(n); return file(n, [{ version: '1.0.0', extra: { drupal: { datestamp: '123' } } }]); },
  };
  await d.runChangeFeed(db, deps);
  assert.equal(db.cursor, '17000000000000');
  assert.deepEqual(read, []);

  const r = await d.runChangeFeed(db, deps);
  assert.deepEqual([read, r.checked, db.cursor], [['token'], 1, '17000000000005']);
  assert.ok(db.writes.some(([sql, p]) => sql.startsWith('INSERT INTO store_dependency_state') && p[0] === 'token' && p[3] === 123));
});

test('the change feed keeps its place when drupal.org stops it, and moves on after a resync', async () => {
  const blocked = feedDb({ cursor: '1', known: ['token'] });
  const r = await d.runChangeFeed(blocked, {
    delayMs: 0,
    fetchChanges: async () => ({ timestamp: 9, actions: [{ type: 'update', package: 'drupal/token' }] }),
    fetchPackage: async () => { throw Object.assign(new Error('slow down'), { status: 429 }); },
  });
  assert.deepEqual([r.stopped, blocked.cursor], ['blocked', '1']);

  const old = feedDb({ cursor: '1' });
  const s = await d.runChangeFeed(old, { fetchChanges: async () => ({ timestamp: 9, actions: [{ type: 'resync', package: '*' }] }) });
  assert.deepEqual([s.stopped, old.cursor], ['resync', '9']);
});

test('names that cannot be packages are neither read nor counted, so they never stay open', async () => {
  const seen = [];
  const db = {
    execute: async (sql) => {
      seen.push(sql.replace(/\s+/g, ' '));
      return [[{ total: 0, done: 0, recent: 0, span: 0 }], undefined];
    },
  };
  await d.hasDue(db);
  await d.scanNumbers(db);
  await d.runDependencyScan(db, { fetchPackage: async () => null, delayMs: 0 });
  const rule = "m.machine_name COLLATE utf8mb4_bin REGEXP '^[a-z][a-z0-9_]{0,63}$'";
  const modules = seen.filter((sql) => sql.includes('store_dependency_state') && sql.includes('FROM store_search_meta m'));
  assert.equal(modules.length, 3, 'the check, the numbers and the run ask about modules');
  for (const sql of modules) assert.ok(sql.includes(rule), sql.slice(0, 60));
});
