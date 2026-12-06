'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { suggestSupporters } = require('../lib/supporterSuggestions');

test('Überschrift "Past sponsors" mit Liste ohne Links', () => {
  const r = suggestSupporters('<p>Intro</p><h3>Past sponsors</h3>\n<ul><li>Mediacurrent</li><li>Lullabot</li></ul>');
  assert.deepStrictEqual(r.map((x) => x.name), ['Mediacurrent', 'Lullabot']);
  assert.strictEqual(r[0].context, 'past');
  assert.strictEqual(r[0].url, null);
});

test('Satz "sponsored by" mit verlinkter Liste', () => {
  const r = suggestSupporters('<p>The project has been sponsored by\n<ul>\n <li><a href="http://drunomics.com">drunomics</a></li>\n <li><a href="http://epiqo.com">epiqo</a></li>\n</ul>');
  assert.deepStrictEqual(r.map((x) => [x.name, x.url, x.context]), [['drunomics', 'https://drunomics.com', 'current'], ['epiqo', 'https://epiqo.com', 'current']]);
});

test('Rauschen ergibt nichts', () => {
  assert.deepStrictEqual(suggestSupporters('<p>Works with SSL if supported by PHPMailer.</p><ul><li>One</li></ul>'), []);
  assert.deepStrictEqual(suggestSupporters('<h3>Sponsors</h3><p>Help us!</p>'), []);
  assert.deepStrictEqual(suggestSupporters(null), []);
});

test('drupal.org-Verweise sind keine Firmenwebseite, Aufrufe zum Spenden werden ignoriert', () => {
  const r = suggestSupporters('<h2>Supporting organizations</h2><ul><li><a href="https://www.drupal.org/node/1">Acme Ltd</a> - Sponsoring since 2020</li><li>Your company</li></ul>');
  assert.deepStrictEqual(r.map((x) => [x.name, x.url]), [['Acme Ltd', null]]);
});

test('doppelte Namen nur einmal', () => {
  const r = suggestSupporters('<h3>Sponsors</h3><ul><li>Acme</li><li>acme</li></ul>');
  assert.strictEqual(r.length, 1);
});
