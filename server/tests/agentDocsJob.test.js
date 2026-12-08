'use strict';
const test = require('node:test');
const assert = require('node:assert');
const job = require('../lib/agentDocsJob');

const db = {
  execute: async (sql) => (sql.startsWith('SELECT use_cases') ? [[{ use_cases: '["Suchen Sie Module."]', source: 'ai' }]] : [[]]),
};
const finished = async () => {
  while (job.status().running) await new Promise((r) => setTimeout(r, 20));
  return job.status();
};

test('Auftrag: mehrere Module gleichzeitig, jedes genau einmal', async () => {
  let open = 0;
  let most = 0;
  const call = async () => {
    most = Math.max(most, ++open);
    await new Promise((r) => setTimeout(r, 30));
    open -= 1;
    return '{"sentences":["Module suchen."]}';
  };
  const list = Array.from({ length: 12 }, (_, i) => `m${i}`);
  assert.ok(job.start(db, { userId: 1, lang: 'de', list, mode: 'rewrite', call }));
  const s = await finished();
  assert.strictEqual(most, 5);
  assert.deepStrictEqual([s.done, s.translated, s.failed], [12, 12, 0]);
});

test('Auftrag: bei erreichtem Limit hören alle auf', async () => {
  let calls = 0;
  const call = async () => { calls += 1; throw Object.assign(new Error('zu viel'), { response: { status: 429 } }); };
  job.start(db, { userId: 1, lang: 'de', list: Array.from({ length: 40 }, (_, i) => `m${i}`), mode: 'rewrite', call });
  const s = await finished();
  assert.ok(s.error.includes('Limit'));
  assert.strictEqual(calls, 5);
});

test('Auftrag: bei ungültigem Schlüssel hören alle auf', async () => {
  let calls = 0;
  const call = async () => {
    calls += 1;
    throw Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: { message: 'API key not valid.' } } } });
  };
  job.start(db, { userId: 1, lang: 'de', list: Array.from({ length: 40 }, (_, i) => `m${i}`), mode: 'rewrite', call });
  const s = await finished();
  assert.ok(s.error.includes('abgelehnt'));
  assert.ok(s.errors[0].includes('API key not valid'));
  assert.strictEqual(calls, 5);
});
