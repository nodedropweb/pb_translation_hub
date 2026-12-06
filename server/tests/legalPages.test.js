'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const legal = require('../lib/legalPages');

test('plain text becomes paragraphs, headings, lists and links, with HTML escaped', () => {
  const html = legal.textToHtml('## Kontakt\n\nJane Doe\nWeg 1\n\nMail: info@example.org, siehe https://example.org/x.\n\n- eins\n- <b>zwei</b>\ndanach');
  assert.equal(html, [
    '<h2>Kontakt</h2>',
    '<p>Jane Doe<br>Weg 1</p>',
    '<p>Mail: <a href="mailto:info@example.org">info@example.org</a>, siehe <a href="https://example.org/x">https://example.org/x</a>.</p>',
    '<ul><li>eins</li><li>&lt;b&gt;zwei&lt;/b&gt;</li></ul>',
    '<p>danach</p>',
  ].join('\n'));
});

test('renderBody keeps HTML for the filter and converts plain text first', () => {
  const clean = (h) => `[${h}]`;
  assert.equal(legal.renderBody('<h2>A</h2><p>b</p>', clean), '[<h2>A</h2><p>b</p>]');
  assert.equal(legal.renderBody('a <script>', clean), '[<p>a &lt;script&gt;</p>]');
});

test('placeholders stop publishing, but not saving a draft', () => {
  const input = { page: 'imprint', lang: 'de', title: 'Impressum', body: 'Name: [[Name]]', published: true };
  assert.match(legal.checkInput(input).error, /\[\[Name\]\]/);
  assert.equal(legal.checkInput({ ...input, published: false }).error, null);
  assert.equal(legal.checkInput({ ...input, body: 'Quelle [1]' }).error, null);
});

test('checkInput refuses unknown pages, languages and empty published pages', () => {
  const ok = { page: 'privacy', lang: 'en', title: 'T', body: 'B', published: 1 };
  assert.equal(legal.checkInput(ok).value.published, 1);
  assert.ok(legal.checkInput({ ...ok, page: 'terms' }).error);
  assert.ok(legal.checkInput({ ...ok, lang: 'fr' }).error);
  assert.ok(legal.checkInput({ ...ok, body: '  ' }).error);
  assert.ok(legal.checkInput({ ...ok, body: undefined }).error);
});

test('pickLanguage falls back to English, then to what there is', () => {
  const rows = [{ lang: 'de' }, { lang: 'en' }];
  assert.equal(legal.pickLanguage(rows, 'de').lang, 'de');
  assert.equal(legal.pickLanguage(rows, 'fr').lang, 'en');
  assert.equal(legal.pickLanguage([{ lang: 'de' }], 'en').lang, 'de');
  assert.equal(legal.pickLanguage([], 'de'), null);
});
