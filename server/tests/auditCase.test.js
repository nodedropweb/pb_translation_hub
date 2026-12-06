'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { effortOf, diffSnippets } = require('../lib/auditCase');

test('Aufwandsklassen', () => {
  assert.strictEqual(effortOf({ check: 'title', kind: 'translated' }), 'auto');
  assert.strictEqual(effortOf({ check: 'title', kind: 'other-module' }), 'decide');
  assert.strictEqual(effortOf({ check: 'markup', fixable: true }), 'auto');
  assert.strictEqual(effortOf({ check: 'markup', fixable: false }), 'manual');
  assert.strictEqual(effortOf({ check: 'structure' }), 'auto');
  assert.strictEqual(effortOf({ check: 'links' }), 'manual');
});

test('Vorher/Nachher zeigt nur die Änderung mit Umgebung', () => {
  const before = '<p>Eins zwei drei vier fünf sechs sieben.</p><p>Führe composer require drupal/token aus und fertig.</p><p>Ende.</p>';
  const after = '<p>Eins zwei drei vier fünf sechs sieben.</p><p>Führe <code>composer require drupal/token</code> aus und fertig.</p><p>Ende.</p>';
  const d = diffSnippets(before, after);
  assert.strictEqual(d.length, 1);
  assert.ok(d[0].after.includes('<code>composer'));
  assert.ok(!d[0].before.includes('<code>'));
  assert.ok(d[0].before.length < before.length);
});

test('keine Änderung ergibt keine Ausschnitte', () => {
  assert.deepStrictEqual(diffSnippets('<p>a</p>', '<p>a</p>'), []);
});

test('mehrere entfernte Stellen werden getrennt', () => {
  const pad = ' x'.repeat(40);
  const d = diffSnippets(`<p>A1${pad} B1${pad} C1</p>`, `<p>A2${pad} B1${pad} C2</p>`);
  assert.strictEqual(d.length, 2);
});

test('große Texte werden zeilenweise verglichen und zeigen die Änderung statt des Anfangs', () => {
  const body = (x) => `<h1>Titel</h1>\n${'<p>Ein langer Absatz mit vielen Wörtern darin und noch mehr davon.</p>\n'.repeat(700)}<pre>drush ${x} -y</pre>\n<p>Ende</p>\n`;
  const d = diffSnippets(body('aktivieren'), body('en'));
  assert.strictEqual(d.length, 1);
  assert.ok(d[0].before.includes('drush aktivieren'));
  assert.ok(d[0].after.includes('drush en'));
  assert.ok(!d[0].before.includes('<h1>Titel</h1>'));
});
