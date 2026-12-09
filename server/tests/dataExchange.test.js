'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { SPECS, decide, contentHash, sanitize, sourceUrl, groups, rowCols } = require('../lib/dataExchange');

const spec = (name) => SPECS.find((s) => s.name === name);
const docs = spec('module_docs_i18n');
const tr = spec('translations');
const doc = (text, source = 'ai', at = 100) => [{ keywords: '[]', use_cases: text, source, translated_at: at }];
const page = (body, reviewed = 0, at = 100) => [{ title: 'T', summary: '', body, screenshot_alts: '{}', source_hash: 'x', is_reviewed: reviewed, updated_at: at }];

test('Fehlendes wird ergänzt, hier Gelöschtes erst wieder mit einem neuen Stand', () => {
  assert.equal(decide(docs, { local: [], incoming: doc('a') }), 'insert');
  assert.equal(decide(docs, { local: [], incoming: doc('a'), state: contentHash(docs, doc('a')) }), 'keep');
  assert.equal(decide(docs, { local: [], incoming: doc('b'), state: contentHash(docs, doc('a')) }), 'insert');
});

test('neuere KI-Texte ersetzen ältere, ältere nicht', () => {
  assert.equal(decide(docs, { local: doc('alt', 'ai', 100), incoming: doc('neu', 'ai', 200) }), 'update');
  assert.equal(decide(docs, { local: doc('hier neuer', 'ai', 300), incoming: doc('neu', 'ai', 200) }), 'keep');
});

test('von Hand Geschriebenes bleibt, auch wenn es früher selbst eingelesen wurde und geändert ist', () => {
  assert.equal(decide(docs, { local: doc('mein Text', 'human', 100), incoming: doc('neu', 'ai', 900) }), 'keep');
  const state = contentHash(docs, doc('eingelesen'));
  assert.equal(decide(docs, { local: doc('korrigiert', 'human', 100), incoming: doc('neu', 'ai', 900), state }), 'keep');
  assert.equal(decide(docs, { local: doc('eingelesen'), incoming: doc('neu', 'ai', 900), state }), 'update');
});

test('ein anderer Zeitstempel allein ist keine Änderung', () => {
  assert.equal(decide(docs, { local: doc('gleich', 'ai', 100), incoming: doc('gleich', 'ai', 999) }), 'same');
});

test('Übersetzungen: nur unbearbeiteter, nicht freigegebener KI-Text oder unverändert Eingelesenes wird ersetzt', () => {
  assert.equal(decide(tr, { local: page('ki', 0, 100), incoming: page('neu', 1, 200), localIsAi: true }), 'update');
  assert.equal(decide(tr, { local: page('ki', 1, 100), incoming: page('neu', 1, 200), localIsAi: true }), 'keep');
  assert.equal(decide(tr, { local: page('hand', 0, 100), incoming: page('neu', 1, 200), localIsAi: false }), 'keep');
  assert.equal(decide(tr, { local: page('ki', 0, 300), incoming: page('neu', 1, 200), localIsAi: true }), 'keep');
  const state = contentHash(tr, page('eingelesen', 1));
  assert.equal(decide(tr, { local: page('eingelesen', 1), incoming: page('neu', 1, 200), state }), 'update');
  // hier die Freigabe zurückgezogen: bleibt
  assert.equal(decide(tr, { local: page('eingelesen', 0), incoming: page('neu', 1, 200), state }), 'keep');
});

test('Projekte: der neuere Stand von drupal.org gewinnt', () => {
  const p = spec('projects');
  const row = (data, changed) => [{ title: 'T', data, changed }];
  assert.equal(decide(p, { local: row('a', '2026-01-01T00:00:00+00:00'), incoming: row('b', '2026-02-01T00:00:00+00:00') }), 'update');
  assert.equal(decide(p, { local: row('a', '2026-03-01T00:00:00+00:00'), incoming: row('b', '2026-02-01T00:00:00+00:00') }), 'keep');
});

test('eingehende Werte werden geprüft: keine Pfade, kein Skript, nur Web-Adressen', () => {
  assert.equal(sanitize(tr, ['../x', 'de'], page('a')), null);
  assert.equal(sanitize(tr, ['views', '../..'], page('a')), null);
  const [t] = sanitize(tr, ['views', 'de'], page('<p onclick="x()">Hallo</p><script>alert(1)</script>'));
  assert.ok(t.body.startsWith('<p>Hallo</p>'));
  assert.ok(!/<script|onclick/i.test(t.body), 'nichts Ausführbares');
  const [o] = sanitize(spec('organizations'), ['Firma'], [{ url: 'javascript:alert(1)', logo_url: 'https://example.org/l.png' }]);
  assert.equal(o.url, null);
  assert.equal(o.logo_url, 'https://example.org/l.png');
});

test('keine persönlichen oder geheimen Daten im Paket', () => {
  const tables = SPECS.map((s) => s.table);
  for (const t of ['users', 'store_people', 'store_project_people', 'translation_suggestions', 'store_ratings', 'site_usage_sites', 'site_usage_daily',
    'store_push_keys', 'store_push_subscriptions', 'legal_pages', 'site_settings']) {
    assert.ok(!tables.includes(t), t);
  }
  const columns = SPECS.flatMap(rowCols);
  for (const c of ['translated_by', 'updated_by', 'created_by', 'user_id', 'email']) assert.ok(!columns.includes(c), c);
});

test('Adresse: nur https, http nur für den eigenen Rechner', () => {
  assert.equal(sourceUrl('https://hub.example.org/api/'), 'https://hub.example.org');
  assert.equal(sourceUrl('http://localhost:9901'), 'http://localhost:9901');
  assert.equal(sourceUrl('http://hub.example.org'), null);
  assert.equal(sourceUrl('https://user:pw@hub.example.org'), null);
  assert.equal(sourceUrl('file:///etc/passwd'), null);
});

test('Zeilen mit gleichem Schlüssel bilden eine Gruppe', async () => {
  async function* rows() {
    yield { machine_name: 'a', keyword: 'x' };
    yield { machine_name: 'a', keyword: 'y' };
    yield { machine_name: 'b', keyword: 'z' };
  }
  const out = [];
  for await (const g of groups(spec('module_keywords'), rows())) out.push([g.k, g.r]);
  assert.deepEqual(out, [[['a'], [['x'], ['y']]], [['b'], [['z']]]]);
});
