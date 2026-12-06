'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { versionRank, pickVersion, parseUsage, parseKeywords, searchText } = require('../lib/agentDocs');

const usage = fs.readFileSync(path.join(__dirname, 'fixtures', 'agent-usage-metatag.md'), 'utf8');
const data = fs.readFileSync(path.join(__dirname, 'fixtures', 'agent-data-metatag.json'), 'utf8');

test('Die neueste Versionslinie gewinnt', () => {
  assert.strictEqual(versionRank('2.2.x'), 2002);
  assert.strictEqual(versionRank('3.x'), 3000);
  assert.strictEqual(versionRank('8.x-1.x'), 999);
  assert.strictEqual(versionRank('readme'), -1);
  assert.strictEqual(pickVersion(['8.x-1.x', '2.x']), '2.x');
  assert.strictEqual(pickVersion(['1.17.x', '2.0.x', '1.9.x', 'modules', 'readme']), '2.0.x');
  assert.strictEqual(pickVersion(['modules']), null);
});

test('usage.md: Kurzfassung, ausführliche Fassung und Anwendungsfälle', () => {
  const u = parseUsage(usage);
  assert.ok(u.short.startsWith('Metatag lets you configure'));
  assert.ok(u.long.includes('Global → entity type'));
  assert.ok(u.useCases.length >= 15 && u.useCases.length <= 40);
  assert.ok(u.useCases.every((c) => !c.startsWith('-')));
  assert.ok(u.useCases.includes('Emit a canonical URL tag to prevent duplicate-content penalties.'));
});

test('usage.md ohne Inhalt oder ohne Anwendungsfälle', () => {
  assert.strictEqual(parseUsage(''), null);
  assert.strictEqual(parseUsage(null), null);
  const only = parseUsage('Kurz genug und ohne Liste.\n\n---\n\nLang.\n\n---\n\nkein Listenpunkt');
  assert.deepStrictEqual(only.useCases, []);
  assert.strictEqual(only.short, 'Kurz genug und ohne Liste.');
});

test('Stichwörter: klein, ohne Doppelte, ohne Müll', () => {
  const k = parseKeywords(data);
  assert.ok(k.includes('meta tags') && k.includes('open graph'));
  assert.strictEqual(new Set(k).size, k.length);
  assert.deepStrictEqual(parseKeywords('kein json'), []);
  assert.deepStrictEqual(parseKeywords({ keywords: ['SEO', 'seo', 5, ' ', 'a', 'Robots'] }), ['seo', 'robots']);
});

test('Suchtext: übersetzte Stichwörter vorn, dann Stichwörter und Anwendungsfälle', () => {
  const t = searchText({ keywords: ['seo'], useCases: ['Set a title pattern.'] }, ['suchmaschinenoptimierung']);
  assert.strictEqual(t, 'suchmaschinenoptimierung seo Set a title pattern.');
});

test('Der Index hängt Anwendungsfälle und Stichwörter an den Text', () => {
  const { withDocs } = require('../lib/storeSearch');
  const extra = new Map([['metatag', 'seo meta tags']]);
  assert.strictEqual(withDocs('Text', extra, 'metatag'), 'Text seo meta tags');
  assert.strictEqual(withDocs('Text', extra, 'token'), 'Text');
  assert.strictEqual(withDocs('Text', null, 'metatag'), 'Text');
});

test('Handübersetzung: gleich viele Einträge, keine leeren', () => {
  const { validateTranslation } = require('../lib/agentDocs');
  assert.deepStrictEqual(validateTranslation({ keywords: ['seo'], use_cases: [' Eine URL. '] }, 1, 1), { keywords: ['seo'], useCases: ['Eine URL.'] });
  assert.throws(() => validateTranslation({ keywords: ['seo'], use_cases: [] }, 1, 2), /use_cases/);
  assert.throws(() => validateTranslation({ keywords: [''], use_cases: ['x'] }, 1, 1), /leerer/);
  assert.throws(() => validateTranslation(null, 1, 1), /keywords/);
});

test('Filterwerte im Suchdokument: abgedeckt, gepflegt, aktiv', () => {
  const { buildDoc } = require('../lib/storeSearch');
  const node = {
    type: 'node--project_module',
    attributes: { title: 'Metatag', field_security_advisory_coverage: 'covered', field_project_has_releases: true, status: true },
    relationships: { field_maintenance_status: { data: { id: 'M1' } }, field_development_status: { data: { id: 'D9' } } },
  };
  const sets = { maintained: new Set(['M1', 'M2']), active: new Set(['D1']) };
  const doc = buildDoc('metatag', node, sets);
  assert.strictEqual(doc.covered, 1);
  assert.strictEqual(doc.maintained, 1);
  assert.strictEqual(doc.active, 0);
  const unknown = buildDoc('metatag', node, null);
  assert.strictEqual(unknown.maintained, null);
  assert.strictEqual(unknown.active, null);
  node.attributes.field_security_advisory_coverage = 'not-covered';
  assert.strictEqual(buildDoc('metatag', node, sets).covered, 0);
});

test('Kategoriezahlen: Filter und Drupal-Version gehen in die Abfrage', async () => {
  const { categoryCounts } = require('../lib/storeSearch');
  let seen = null;
  const db = { async execute(sql, params) { seen = { sql, params }; return [[{ uuid: 'u1', n: 5 }, { uuid: 'u2', n: '3' }]]; } };
  const none = await categoryCounts(db, { core: 11000000, flags: {} });
  assert.deepStrictEqual(none, { u1: 5, u2: 3 });
  assert.ok(!/m\.covered/.test(seen.sql) && /semver_min <= \?/.test(seen.sql));
  await categoryCounts(db, { core: 0, flags: { covered: true, maintained: true } });
  assert.ok(/m\.covered = 1/.test(seen.sql) && /m\.maintained = 1/.test(seen.sql) && !/m\.active/.test(seen.sql));
  assert.deepStrictEqual(seen.params, []);
});
