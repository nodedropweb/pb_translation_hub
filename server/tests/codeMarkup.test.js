'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { analyze, fixMarkup, looksLikeCode } = require('../lib/codeMarkup');

const SRC = '<p>Run <code>composer require drupal/token</code> and enable <code>token_filter</code>.</p><pre><code>drush en token -y</code></pre>';

test('alles im richtigen Tag: keine Abweichung', () => {
  const tr = '<p>Führe <code>composer require drupal/token</code> aus und aktiviere <code>token_filter</code>.</p><pre><code>drush en token -y</code></pre>';
  const a = analyze(SRC, tr);
  assert.deepStrictEqual([a.untagged, a.missing, a.preChanged, a.raw], [[], [], [], false]);
});

test('Befehl steht als normaler Text', () => {
  const tr = '<p>Führe composer require drupal/token aus und aktiviere <code>token_filter</code>.</p><pre><code>drush en token -y</code></pre>';
  const a = analyze(SRC, tr);
  assert.deepStrictEqual(a.untagged, ['composer require drupal/token']);
  const fixed = fixMarkup(SRC, tr);
  assert.strictEqual(fixed.changes, 1);
  assert.ok(fixed.html.includes('<code>composer require drupal/token</code> aus'));
  assert.deepStrictEqual(analyze(SRC, fixed.html).untagged, []);
});

test('Ausdruck fehlt ganz: Hinweis, keine Korrektur', () => {
  const tr = '<p>Führe den Befehl aus und aktiviere <code>token_filter</code>.</p><pre><code>drush en token -y</code></pre>';
  assert.deepStrictEqual(analyze(SRC, tr).missing, ['composer require drupal/token']);
  assert.strictEqual(fixMarkup(SRC, tr).changes, 0);
});

test('übersetzter <pre>-Block wird durch das Original ersetzt', () => {
  const tr = '<p>Text <code>composer require drupal/token</code> <code>token_filter</code></p><pre><code>drush aktivieren token -y</code></pre>';
  assert.deepStrictEqual(analyze(SRC, tr).preChanged, [0]);
  const fixed = fixMarkup(SRC, tr);
  assert.ok(fixed.html.includes('<pre><code>drush en token -y</code></pre>'));
});

test('Links und vorhandener Code bleiben unangetastet', () => {
  const src = '<p>Use <code>hook_token_info()</code>.</p>';
  const tr = '<p>Siehe <a href="/x">hook_token_info()</a> und hook_token_info().</p>';
  const fixed = fixMarkup(src, tr);
  assert.ok(fixed.html.includes('<a href="/x">hook_token_info()</a>'));
  assert.ok(fixed.html.endsWith('<code>hook_token_info()</code>.</p>'));
});

test('gewöhnliche Wörter in <code> werden nicht erzwungen', () => {
  assert.strictEqual(looksLikeCode('string'), false);
  assert.strictEqual(looksLikeCode('field_name'), true);
  assert.strictEqual(looksLikeCode('drush cr'), true); // Befehl
  assert.strictEqual(analyze('<p><code>value</code></p>', '<p>Wert</p>').missing.length, 0);
});
