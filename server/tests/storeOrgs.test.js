'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const orgs = require('../lib/storeOrgs');
const search = require('../lib/storeSearch');

test('orgNumber takes positive whole numbers only', () => {
  assert.equal(orgs.orgNumber('42'), 42);
  for (const bad of ['', '0', '-1', '1.5', '1 OR 1', null, undefined, 2 ** 40]) assert.equal(orgs.orgNumber(bad), 0, String(bad));
});

test('suggest escapes the input and ignores very short input', async () => {
  const calls = [];
  const db = { execute: async (sql, params) => { calls.push(params); return [[{ id: '7', name: 'A_B', logo_url: '', modules: '3' }]]; } };
  assert.deepEqual(await orgs.suggest(db, { q: 'a' }), []);
  assert.equal(calls.length, 0);
  assert.deepEqual(await orgs.suggest(db, { q: ' 5%_ ', core: 11004000 }), [{ id: 7, name: 'A_B', logo_url: null, modules: 3 }]);
  assert.deepEqual(calls[0], ['%5\\%\\_%', 11004000, 11004000, '5\\%\\_%']);
});

test('a list of an organisation without modules is empty without asking for modules', async () => {
  const asked = [];
  const db = { execute: async (sql) => { asked.push(sql); return [[]]; } };
  assert.deepEqual(await search.browse(db, { org: '9' }), { total: 0, results: [] });
  assert.deepEqual(await search.browse(db, { org: 'x' }), { total: 0, results: [] });
  assert.equal(asked.length, 1);
});

test('one returns null for an unknown organisation', async () => {
  assert.equal(await orgs.one({ execute: async () => [[]] }, 5), null);
  assert.equal(await orgs.one({ execute: async () => { throw new Error('asked'); } }, 'x'), null);
});
