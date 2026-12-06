'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { structureIssues, repairStructure, analyzeStructure } = require('../lib/htmlStructure');

test('heiles HTML hat keine Fehler, optionale Ende-Tags zählen nicht', () => {
  assert.deepStrictEqual(structureIssues('<p>a<br>b</p><ul><li>x<li>y</ul>'), []);
});

test('nicht geschlossenes Tag wird ergänzt', () => {
  const html = '<p>Text <code>drush cr</p>';
  assert.deepStrictEqual(structureIssues(html).map((i) => i.kind), ['nesting']);
  assert.strictEqual(repairStructure(html), '<p>Text <code>drush cr</code></p>');
});

test('überzähliges Ende-Tag wird entfernt', () => {
  assert.deepStrictEqual(structureIssues('<p>a</p></code>').map((i) => i.kind), ['stray']);
  assert.strictEqual(repairStructure('<p>a</p></code>'), '<p>a</p>');
});

test('offen am Ende wird geschlossen, der Text bleibt unverändert', () => {
  const html = '<div><strong>fett\n  und\tviel   Leerraum';
  assert.strictEqual(repairStructure(html), '<div><strong>fett\n  und\tviel   Leerraum</strong></div>');
});

test('nach der Reparatur gibt es keine Fehler mehr', () => {
  const html = '<h2>T</h2><p>a <em>b <strong>c</em> d</strong></p></li><ul><li>x</ul>';
  assert.deepStrictEqual(structureIssues(repairStructure(html)), []);
});

test('Treffer nur, wenn das Original heil ist', () => {
  assert.ok(analyzeStructure('<p>a</p>', '<div>a'));
  assert.strictEqual(analyzeStructure('<p>a</p>', '<p>a</p>'), null);
  assert.strictEqual(analyzeStructure('<div>kaputt', '<div>auch kaputt'), null);
});
