'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizePerson, normalizeOrg, normalizeProjectEdit, buildBundle, classifyCoverage, parseSources,
} = require('../lib/storeProjectData');

test('normalizePerson lowercases the username, keeps the display name as written and checks URLs', () => {
  const r = normalizePerson({ username: 'Dave-Reid', display_name: ' Dave Reid ', profile_url: 'https://www.drupal.org/u/dave-reid', picture_url: '' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.person, { username: 'dave-reid', display_name: 'Dave Reid', profile_url: 'https://www.drupal.org/u/dave-reid', picture_url: null, locked: 0 });
  assert.equal(normalizePerson({ username: 'a b', display_name: 'x' }).ok, false);
  assert.equal(normalizePerson({ username: 'ok', display_name: '' }).ok, false);
  assert.equal(normalizePerson({ username: 'ok', display_name: 'x', picture_url: 'http://x.test/a.png' }).ok, false);
});

test('normalizeOrg needs a name and https URLs', () => {
  assert.equal(normalizeOrg({ name: 'Acquia', url: 'https://www.acquia.com' }).ok, true);
  assert.equal(normalizeOrg({ name: '' }).ok, false);
  assert.equal(normalizeOrg({ name: 'X', logo_url: 'javascript:1' }).ok, false);
});

test('normalizeProjectEdit validates each part and leaves missing parts alone', () => {
  const r = normalizeProjectEdit('metatag', {
    meta: { banner_url: 'https://x.test/b.png', license: ' GPL-2.0+ ', hidden: true },
    maintainers: ['dave-reid', 'damienmckenna'],
    supporters: [3, 7],
    taglines: { en: ' Get found. ', de: '' },
  });
  assert.equal(r.ok, true);
  assert.equal(r.edit.meta.banner_url, 'https://x.test/b.png');
  assert.equal(r.edit.meta.license, 'GPL-2.0+');
  assert.equal(r.edit.meta.hidden, 1);
  assert.equal(r.edit.meta.docs_url, null);
  assert.deepEqual(r.edit.maintainers, ['dave-reid', 'damienmckenna']);
  assert.deepEqual(r.edit.taglines, { en: 'Get found.', de: '' });
  const only = normalizeProjectEdit('metatag', { taglines: { en: 'x' } });
  assert.equal('meta' in only.edit, false);
  assert.equal('maintainers' in only.edit, false);
});

test('normalizeProjectEdit rejects bad input', () => {
  assert.equal(normalizeProjectEdit('Bad Name', {}).ok, false);
  assert.equal(normalizeProjectEdit('a', { meta: { donate_url: 'http://x.test' } }).ok, false);
  assert.equal(normalizeProjectEdit('a', { maintainers: ['x', 'x'] }).ok, false);
  assert.equal(normalizeProjectEdit('a', { maintainers: ['Bad Name'] }).ok, false);
  assert.equal(normalizeProjectEdit('a', { supporters: ['1'] }).ok, false);
  assert.equal(normalizeProjectEdit('a', { taglines: { '../x': 'y' } }).ok, false);
  assert.equal(normalizeProjectEdit('a', { maintainers: Array.from({ length: 41 }, (_, i) => `u${i}`) }).ok, false);
});

test('buildBundle: people have one name in every language, only the tagline follows the language', () => {
  const data = {
    meta: { license: 'GPL-2.0+', donate_url: 'https://x.test/d', field_sources: { license: 'manual' } },
    people: [{ username: 'dave-reid', display_name: 'Dave Reid', profile_url: 'https://www.drupal.org/u/dave-reid', picture_url: null }],
    orgs: [{ id: 3, name: 'Acquia', url: null, logo_url: null }],
    texts: { en: 'Get found.', de: 'Gefunden werden.' },
  };
  const de = buildBundle('metatag', data, 'de');
  const fr = buildBundle('metatag', data, 'fr');
  assert.equal(de.maintainers[0].name, 'Dave Reid');
  assert.deepEqual(de.maintainers, fr.maintainers);
  assert.equal(de.tagline, 'Gefunden werden.');
  assert.equal(de.tagline_language, 'de');
  assert.equal(fr.tagline, 'Get found.');
  assert.equal(fr.tagline_language, 'en');
  assert.deepEqual(de.sources, { license: 'manual' });
  assert.equal(de.rating, null);
  assert.deepEqual(buildBundle('metatag', { ...data, rating: { count: 7, average: 4.3 } }, 'de').rating, { count: 7, average: 4.3 });
  assert.equal(buildBundle('x', {}, 'de').tagline_language, null);
});

test('parseSources accepts the text form the database returns', () => {
  assert.deepEqual(parseSources('{"license":"manual"}'), { license: 'manual' });
  assert.deepEqual(parseSources({ a: 'manual' }), { a: 'manual' });
  assert.deepEqual(parseSources('nope'), {});
  assert.deepEqual(parseSources(null), {});
  assert.deepEqual(parseSources('[1]'), {});
  const bundle = buildBundle('x', { meta: { field_sources: '{"license":"manual"}' } }, 'en');
  assert.deepEqual(bundle.sources, { license: 'manual' });
});

test('classifyCoverage reports maintainers always and taglines only when drupal.org has none', () => {
  const c = classifyCoverage([
    { machine_name: 'a', installs: 9, has_summary: true, people: 2, has_tagline: false },
    { machine_name: 'b', installs: 8, has_summary: false, people: 0, has_tagline: false },
    { machine_name: 'c', installs: 7, has_summary: false, people: 1, has_tagline: true },
  ]);
  assert.deepEqual(c.rows.map((r) => r.gaps), [[], ['maintainers', 'tagline'], []]);
  assert.deepEqual(c.totals, { projects: 3, complete: 2, missing: { maintainers: 1, tagline: 1 } });
});

test('classifyCoverage reports a missing translated summary per language', () => {
  const c = classifyCoverage([
    { machine_name: 'a', installs: 1, has_summary: true, people: 1, has_tagline: false, summary_langs_missing: ['de'] },
    { machine_name: 'b', installs: 1, has_summary: true, people: 1, has_tagline: false, summary_langs_missing: [] },
  ]);
  assert.deepStrictEqual(c.rows[0].gaps, ['summary:de']);
  assert.strictEqual(c.totals.missing['summary:de'], 1);
  assert.strictEqual(c.totals.complete, 1);
});
