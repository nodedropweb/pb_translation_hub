'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizePicks, normalizeCategoryTexts, pickTextsFor, safeHttpsUrl,
} = require('../lib/storeEditorial');

test('normalizePicks keeps order, trims texts and drops empty languages', () => {
  const r = normalizePicks([
    { machine_name: 'metatag', texts: { en: { headline: '  Get found. ', text: 'Hi' }, de: { headline: '', text: '' } } },
    { machine_name: 'pathauto', active: false },
  ]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.picks.map((p) => [p.machine_name, p.position, p.active]), [['metatag', 0, 1], ['pathauto', 1, 0]]);
  assert.deepEqual(r.picks[0].texts, { en: { headline: 'Get found.', text: 'Hi' } });
});

test('normalizePicks rejects bad input', () => {
  assert.equal(normalizePicks('x').ok, false);
  assert.equal(normalizePicks([{ machine_name: 'Bad Name' }]).ok, false);
  assert.equal(normalizePicks([{ machine_name: 'a' }, { machine_name: 'a' }]).ok, false);
  assert.equal(normalizePicks([{ machine_name: 'a', banner_url: 'http://x.test/a.png' }]).ok, false);
  assert.equal(normalizePicks([{ machine_name: 'a', texts: { '../x': { headline: 'h' } } }]).ok, false);
  assert.equal(normalizePicks(Array.from({ length: 13 }, (_, i) => ({ machine_name: `m${i}` }))).ok, false);
});

test('safeHttpsUrl only accepts plain https URLs', () => {
  assert.equal(safeHttpsUrl('https://example.org/a.png'), 'https://example.org/a.png');
  assert.equal(safeHttpsUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpsUrl('https://user:pw@example.org/'), null);
  assert.equal(safeHttpsUrl('https://example.org/' + 'a'.repeat(500)), null);
});

test('normalizeCategoryTexts checks uuid and language and keeps empty texts as deletes', () => {
  const uuid = '24830916-5c07-4446-89de-960915f87bf6';
  const r = normalizeCategoryTexts('de', { [uuid]: ' Text ', '3df293b3-c9a1-4232-962b-3c8169e8e6e3': '' });
  assert.equal(r.ok, true);
  assert.equal(r.texts[uuid], 'Text');
  assert.equal(normalizeCategoryTexts('DE', {}).ok, false);
  assert.equal(normalizeCategoryTexts('de', { nope: 'x' }).ok, false);
});

test('pickTextsFor falls back to English per field', () => {
  const rows = [
    { machine_name: 'metatag', banner_url: null, langcode: 'en', headline: 'Get found.', text: 'English text' },
    { machine_name: 'metatag', banner_url: null, langcode: 'de', headline: 'Gefunden werden.', text: '' },
    { machine_name: 'ai', banner_url: 'https://x.test/b.png', langcode: null, headline: null, text: null },
  ];
  const de = pickTextsFor(rows, 'de');
  assert.deepEqual(de[0], { machine_name: 'metatag', headline: 'Gefunden werden.', text: 'English text', banner: null });
  assert.deepEqual(de[1], { machine_name: 'ai', headline: '', text: '', banner: 'https://x.test/b.png' });
  assert.equal(pickTextsFor(rows, 'fr')[0].headline, 'Get found.');
});
