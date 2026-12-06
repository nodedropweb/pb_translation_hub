'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkComplete } = require('../lib/completeness');

const check = (src, tr) => checkComplete(src, tr, []).reasons;
const sections = (close) => [1, 2, 3, 4].map((i) => `<h2>Part ${i}${close}\n<ul><li>x</li></ul>`).join('\n');

test('headings closed with <h2/> or <h2> do not count twice', () => {
  const fixed = sections('</h2>');
  assert.deepEqual(check(sections('<h2/>'), fixed), []);
  assert.deepEqual(check(sections('<h2 />'), fixed), []);
  assert.deepEqual(check(sections('<h2>'), fixed), []);
});

test('a stray or empty table does not count', () => {
  const table = '<table border="1"><tr><td>a</td></tr></table>';
  assert.deepEqual(check(`<table>\n\n${table}`, table), []);
  assert.deepEqual(check(`<table></table>${table}`, table), []);
});

test('an empty table in the translation is not reported as missing', () => {
  assert.deepEqual(check('<table>\nText after an unclosed table.', '<table><tr><td><br>&nbsp;</td></tr></table><p>Text</p>'), []);
});

test('missing headings and tables are still reported', () => {
  assert.deepEqual(check(sections('</h2>'), '<h2><strong>Teil 1</strong></h2>\n<ul><li>x</li></ul>'), ['Überschriften: 1 statt 4']);
  assert.deepEqual(check('<table><tr><td>a</td></tr></table><table><tr><td>b</td></tr></table>', '<table><tr><td>a</td></tr></table>'), ['Tabellen: 1 statt 2']);
  assert.deepEqual(check('<table><tr><td><img src="a.png"></td></tr></table>', '<img src="a.png">'), ['Tabellen: 0 statt 1']);
});

test('headings with inner markup count', () => {
  const src = [1, 2, 3, 4].map((i) => `<h3><a href="#a${i}"><em>Part ${i}</em></a></h3>`).join('');
  assert.deepEqual(check(src, ''), ['Überschriften: 0 statt 4']);
});
