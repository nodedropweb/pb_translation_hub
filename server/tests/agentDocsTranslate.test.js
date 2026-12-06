'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { matchGlossary, buildPrompt, parseResponse, translateDoc } = require('../lib/agentDocsTranslate');

test('Prompt: Anzahl, Reihenfolge, Glossar nur bei Treffer', () => {
  const p = buildPrompt({ langName: 'German', keywords: ['seo', 'meta tags'], useCases: ['Set a canonical URL.'], glossary: [{ source: 'canonical', preferred: 'kanonisch' }, { source: 'cache', preferred: 'Cache' }] });
  assert.ok(p.includes('into German'));
  assert.ok(p.includes('exactly 2 strings') && p.includes('exactly 1 strings'));
  assert.ok(p.includes('canonical => kanonisch'));
  assert.ok(!p.includes('cache => Cache'));
  assert.ok(p.includes('"use_cases":["Set a canonical URL."]'));
});

test('Glossar: ganzes Wort, ohne Groß-/Kleinschreibung', () => {
  assert.strictEqual(matchGlossary([{ source: 'form', preferred: 'Formular' }], ['Platform of Forms']).length, 0);
  assert.strictEqual(matchGlossary([{ source: 'form', preferred: 'Formular' }], ['Build a Form.']).length, 1);
});

test('Antwort: gültig, mit Codeblock-Zaun, falsche Anzahl, leere Einträge', () => {
  assert.deepStrictEqual(parseResponse('{"keywords":["seo"],"use_cases":["Eine URL setzen."]}', 1, 1), { keywords: ['seo'], useCases: ['Eine URL setzen.'] });
  assert.deepStrictEqual(parseResponse('```json\n{"keywords":["a1"],"use_cases":["x y"]}\n```', 1, 1).keywords, ['a1']);
  assert.throws(() => parseResponse('{"keywords":["a"],"use_cases":[]}', 1, 2), /use_cases/);
  assert.throws(() => parseResponse('{"keywords":[" "],"use_cases":["x"]}', 1, 1), /leerer/);
  assert.throws(() => parseResponse('Hier ist die Übersetzung', 1, 1), /kein JSON/);
});

function fakeDb({ docs, i18n = [] }) {
  const written = [];
  return {
    written,
    async execute(sql, params) {
      if (/FROM store_module_docs WHERE/.test(sql)) return [docs[params[0]] ? [docs[params[0]]] : []];
      if (/FROM store_module_docs_i18n/.test(sql)) return [i18n.filter((r) => r.machine_name === params[0] && r.lang === params[1])];
      if (/REPLACE INTO store_module_docs_i18n/.test(sql)) { written.push(params); return [{}]; }
      throw new Error(`unerwartet: ${sql}`);
    },
  };
}

test('translateDoc speichert, überspringt von Hand gesetzte Texte und Module ohne Doku', async () => {
  const docs = { metatag: { use_cases: JSON.stringify(['Set a canonical URL.']), keywords: JSON.stringify(['seo']) } };
  const call = async () => '{"keywords":["seo"],"use_cases":["Eine kanonische URL setzen."]}';
  const db = fakeDb({ docs });
  assert.strictEqual(await translateDoc(db, { name: 'metatag', lang: 'de', langName: 'German', call, userId: 7 }), 'translated');
  assert.deepStrictEqual(db.written[0].slice(0, 2), ['metatag', 'de']);
  assert.strictEqual(db.written[0][4], 7);
  const human = fakeDb({ docs, i18n: [{ machine_name: 'metatag', lang: 'de', source: 'human' }] });
  assert.strictEqual(await translateDoc(human, { name: 'metatag', lang: 'de', langName: 'German', call }), 'skipped-human');
  assert.strictEqual(human.written.length, 0);
  assert.strictEqual(await translateDoc(db, { name: 'nope', lang: 'de', langName: 'German', call }), 'no-docs');
  const bad = async () => '{"keywords":[],"use_cases":[]}';
  await assert.rejects(() => translateDoc(fakeDb({ docs }), { name: 'metatag', lang: 'de', langName: 'German', call: bad }), /erwartet/);
});

test('Auftrag: arbeitet ab, zählt, hält bei Schlüsselfehler an und läuft nur einmal', async () => {
  const job = require('../lib/agentDocsJob');
  const docs = { a: { use_cases: JSON.stringify(['One case here.']), keywords: JSON.stringify(['k']) }, b: { use_cases: JSON.stringify(['Two case here.']), keywords: JSON.stringify(['k']) }, c: { use_cases: JSON.stringify(['Three case here.']), keywords: JSON.stringify(['k']) } };
  const db = fakeDb({ docs });
  db.execute = ((orig) => async (sql, params) => (/FROM glossary_terms/.test(sql) ? [[]] : orig(sql, params)))(db.execute.bind(db));
  let calls = 0;
  const call = async () => { calls += 1; if (calls === 3) { const e = new Error('Limit'); e.response = { status: 429 }; throw e; } return '{"keywords":["k"],"use_cases":["Ein Fall."]}'; };
  assert.strictEqual(job.start(db, { userId: 1, apiKey: 'x', lang: 'de', list: ['a', 'b', 'c'], call }), true);
  assert.strictEqual(job.start(db, { userId: 1, apiKey: 'x', lang: 'de', list: ['a'], call }), false);
  for (let i = 0; i < 100 && job.status().running; i += 1) await new Promise((r) => setTimeout(r, 50));
  const st = job.status();
  assert.strictEqual(st.running, false);
  assert.strictEqual(st.translated, 2);
  assert.strictEqual(st.failed, 1);
  assert.ok(/Limit/.test(st.error));
  assert.strictEqual(db.written.length, 2);
});

test('the prompt asks for a neutral address: German without "Sie" and "du", other languages without direct address', () => {
  const base = { langName: 'German', keywords: ['seo'], useCases: ['Edit content by role'] };
  const de = buildPrompt({ ...base, lang: 'de' });
  assert.ok(de.includes('do NOT use "Sie" or "du"'));
  assert.ok(!de.includes('polite, formal form'));
  const fr = buildPrompt({ ...base, langName: 'French', lang: 'fr' });
  assert.ok(fr.includes('Avoid addressing the reader directly'));
});
