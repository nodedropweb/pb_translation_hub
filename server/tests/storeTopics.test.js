'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../lib/storeTopics');

const fake = (rows = []) => {
  const calls = [];
  return { calls, execute: async (sql, params = []) => { calls.push([sql.replace(/\s+/g, ' ').trim(), params]); return [rows]; } };
};

test('a keyword is trimmed, lower case and of sensible length', () => {
  assert.equal(t.keyword('  URL   Alias '), 'url alias');
  for (const bad of ['a', '', null, 'x'.repeat(61), 'a\u0007b']) assert.equal(t.keyword(bad), '', JSON.stringify(bad));
});

test('suggest counts modules per keyword, with core and escaped input', async () => {
  const db = fake([{ keyword: 'seo', modules: 12n }]);
  assert.deepEqual(await t.suggest(db, { q: 'SE%', core: 11004000, limit: 99 }), [{ topic: 'seo', modules: 12 }]);
  const [sql, params] = db.calls[0];
  assert.match(sql, /HAVING modules >= 3/);
  assert.match(sql, /LIMIT 20$/);
  assert.deepEqual(params, ['%se\\%%', 11004000, 11004000, 'se%', 'se\\%%']);
  assert.deepEqual(await t.suggest(db, { q: 's' }), []);
});

test('the keywords of a module leave out its own name', async () => {
  const db = fake([{ keyword: 'search api', modules: 40 }, { keyword: 'facets', modules: 9 }]);
  assert.deepEqual(await t.ofModule(db, 'search_api'), [{ topic: 'facets', modules: 9 }]);
});

test('moduleNames asks only for real keywords; store replaces them', async () => {
  const db = fake([{ machine_name: 'token' }]);
  assert.deepEqual(await t.moduleNames(db, 'Tokens'), ['token']);
  assert.deepEqual(await t.moduleNames(db, 'x'), []);
  assert.equal(db.calls.length, 1);

  const conn = fake();
  await t.store(conn, 'pathauto', ['SEO', 'seo', 'x', 'url alias']);
  assert.deepEqual(conn.calls.map(([, p]) => p), [['pathauto'], ['pathauto', 'seo'], ['pathauto', 'url alias']]);
});
