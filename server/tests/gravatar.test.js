'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { gravatarUrl, fetchGravatar } = require('../lib/gravatar');

test('Adresse: Leerzeichen und Großschreibung ändern den Hash nicht', () => {
  assert.strictEqual(gravatarUrl(' Person@Example.org '), gravatarUrl('person@example.org'));
  assert.match(gravatarUrl('person@example.org'), /^https:\/\/gravatar\.com\/avatar\/[0-9a-f]{64}\?s=256&d=404&r=g$/);
});

test('Bild oder null', async () => {
  assert.deepStrictEqual(await fetchGravatar('a@example.org', async () => ({ status: 200, data: [1, 2] })), Buffer.from([1, 2]));
  assert.strictEqual(await fetchGravatar('a@example.org', async () => ({ status: 404, data: [] })), null);
});
