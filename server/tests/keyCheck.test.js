'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { rejectedKey } = require('../lib/keyCheck');

const answer = (status, message) => async () => ({ status, data: message ? { error: { message } } : {} });

test('abgelehnte Schlüssel werden gemeldet', async () => {
  assert.match(await rejectedKey({ google: 'falsch' }, answer(400, 'API key not valid. Please pass a valid API key.')), /^Google/);
  assert.match(await rejectedKey({ deepl: 'falsch:fx' }, answer(403)), /^DeepL/);
});

test('gültig, leer oder Anbieter nicht erreichbar: kein Einwand', async () => {
  assert.strictEqual(await rejectedKey({ google: 'gut' }, answer(200)), null);
  assert.strictEqual(await rejectedKey({ google: 'gut' }, answer(429, 'quota')), null);
  assert.strictEqual(await rejectedKey({ google: '', deepl: null }, async () => assert.fail('keine Abfrage')), null);
  assert.strictEqual(await rejectedKey({ google: 'gut' }, async () => { throw new Error('offline'); }), null);
});
