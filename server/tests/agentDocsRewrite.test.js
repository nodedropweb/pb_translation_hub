'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { findAddress, ADDRESS_SQL_PATTERN } = require('../lib/germanStyle');
const { parseRewrite, suggestRewrites, rewriteDoc } = require('../lib/agentDocsRewrite');

test('Anrede: findet Sie/Ihr/du, nicht "sie" und nichts in Backticks', () => {
  assert.deepStrictEqual(findAddress('Suchen Sie Module Ihrer Website.'), ['Sie', 'Ihrer']);
  assert.deepStrictEqual(findAddress('Damit siehst du dein Profil.'), ['du', 'dein']);
  assert.deepStrictEqual(findAddress('Bilder prüfen, bevor sie erscheinen: `Sie`.'), []);
  assert.deepStrictEqual(findAddress('Sieben Duplikate im Dienst.'), []);
  assert.ok(ADDRESS_SQL_PATTERN.includes('Ihnen'));
});

test('Antwort: Vorschläge mit Anrede oder verändertem Code werden verworfen', () => {
  const old = ['Nutzen Sie `a` direkt.', 'Filtern Sie Module.', 'Öffnen Sie die Seite.'];
  const out = parseRewrite('{"sentences":["`b` direkt nutzen.","Module filtern.","Öffnen Sie."]}', old);
  assert.deepStrictEqual(out, [null, 'Module filtern.', null]);
  assert.throws(() => parseRewrite('{"sentences":["x"]}', old), /erwartet 3/);
});

test('Nur Sätze mit Anrede gehen an die KI', async () => {
  let prompt = '';
  const out = await suggestRewrites(['Module filtern.', 'Suchen Sie Module.'], async (p) => { prompt = p; return '{"sentences":["Module suchen."]}'; });
  assert.deepStrictEqual(out, [null, 'Module suchen.']);
  assert.ok(!prompt.includes('Module filtern.","'));
});

test('Umschreiben speichert nur KI-Texte', async () => {
  const db = (source, written) => ({
    execute: async (sql, params) => {
      if (sql.startsWith('SELECT')) return [[{ use_cases: '["Suchen Sie Module.","Fertig."]', source }]];
      written.push(params);
      return [{}];
    },
  });
  const call = async () => '{"sentences":["Module suchen."]}';
  const a = [];
  assert.strictEqual(await rewriteDoc(db('human', a), { name: 'x', lang: 'de', call }), 'skipped-human');
  assert.strictEqual(a.length, 0);
  assert.strictEqual(await rewriteDoc(db('ai', a), { name: 'x', lang: 'de', call }), 'translated');
  assert.strictEqual(a[0][0], '["Module suchen.","Fertig."]');
});
