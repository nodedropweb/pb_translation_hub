'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { htmlToText, buildDoc, parseQuery, booleanQuery } = require('../lib/storeSearch');

test('htmlToText entfernt Tags, Skripte und löst Entitäten auf', () => {
  assert.strictEqual(htmlToText('<p>Hello <b>big</b> &amp; small</p><script>alert(1)</script>\n<p>world</p>'), 'Hello big & small world');
  assert.strictEqual(htmlToText('x'.repeat(50), 10).length, 10);
  assert.strictEqual(htmlToText(null), '');
});

const node = (over = {}) => ({
  type: 'node--project_module',
  attributes: {
    title: 'Admin Toolbar', status: true, field_project_has_releases: true, field_active_installs_total: 300000,
    field_core_semver_minimum: 8000000, field_core_semver_maximum: 13000000, field_security_advisory_coverage: 'covered',
    body: { summary: '<p>A drop-down menu.</p>', value: '<h2>Features</h2><p>Quick access to <em>every</em> admin page.</p>' },
    ...over,
  },
  relationships: { field_module_categories: { data: [{ id: '81212413-80b0-44d6-84fb-9078baa7ab25' }, { id: 'kaputt' }] } },
});

test('buildDoc baut die Suchzeile', () => {
  const d = buildDoc('admin_toolbar', node());
  assert.strictEqual(d.title, 'Admin Toolbar');
  assert.strictEqual(d.name_words, 'admin toolbar');
  assert.strictEqual(d.summary, 'A drop-down menu.');
  assert.ok(d.body_text.includes('Quick access to every admin page'));
  assert.strictEqual(d.installs, 300000);
  assert.strictEqual(d.revoked, 0);
  assert.deepStrictEqual(d.categories, ['81212413-80b0-44d6-84fb-9078baa7ab25']);
});

test('buildDoc lässt Themes, unveröffentlichte und freigabelose Projekte weg', () => {
  assert.strictEqual(buildDoc('x', { ...node(), type: 'node--project_theme' }), null);
  assert.strictEqual(buildDoc('x', node({ status: false })), null);
  assert.strictEqual(buildDoc('x', node({ field_project_has_releases: false })), null);
  assert.strictEqual(buildDoc('x', node({ field_security_advisory_coverage: 'revoked' })).revoked, 1);
});

test('parseQuery zerlegt Wörter und trennt kurze ab', () => {
  const q = parseQuery('  Admin-Toolbar: AI  Formulare!! ');
  assert.deepStrictEqual(q.words, ['admin', 'toolbar', 'ai', 'formulare']);
  assert.deepStrictEqual(q.long, ['admin', 'toolbar', 'formulare']);
  assert.deepStrictEqual(q.short, ['ai']);
  assert.deepStrictEqual(parseQuery('!!!').words, []);
  assert.strictEqual(parseQuery('a b c d e f g h').words.length, 6);
});

test('booleanQuery: und / oder, immer als Wortanfang, ohne Sonderzeichen', () => {
  assert.strictEqual(booleanQuery(['admin', 'tool'], 'and'), '+admin* +tool*');
  assert.strictEqual(booleanQuery(['admin', 'tool'], 'or'), 'admin* tool*');
  assert.ok(!/[+*-]{2}/.test(booleanQuery(parseQuery('+x -y "z"').long)));
});

const { stem, expandWords } = require('../lib/storeSearch');

test('stem: deutsche und englische Endungen, mindestens 4 Zeichen bleiben', () => {
  assert.strictEqual(stem('formulare', 'de'), 'formular');
  assert.strictEqual(stem('weiterleitungen', 'de'), 'weiterleit');
  assert.strictEqual(stem('bilder', 'de'), 'bild');
  assert.strictEqual(stem('seo', 'de'), 'seo');
  assert.strictEqual(stem('menü', 'de'), 'menü');
  assert.strictEqual(stem('forms', 'en'), 'form');
  assert.strictEqual(stem('class', 'en'), 'class');
});

test('expandWords: Synonyme nach Wort und Wortstamm, ohne die Suchwörter selbst', () => {
  const table = { de: { kontaktformular: 'webform contact form', formular: 'webform form', bild: 'image images' } };
  assert.deepStrictEqual(expandWords(['kontaktformular'], 'de', table), ['webform', 'contact', 'form']);
  assert.deepStrictEqual(expandWords(['formulare'], 'de', table), ['webform', 'form']);
  assert.deepStrictEqual(expandWords(['bilder'], 'de', table), ['image', 'images']);
  assert.deepStrictEqual(expandWords(['webform', 'formular'], 'de', table), ['form']);
  assert.deepStrictEqual(expandWords(['formular'], 'en', table), []);
});

test('browse lists without a search word: filters (core, security, category) and the three sorts', async () => {
  const { browse } = require('../lib/storeSearch');
  const CAT = '3df293b3-c9a1-4232-962b-3c8169e8e6e3';
  const make = (n) => {
    const calls = [];
    return { calls, execute: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: text, params });
      if (text.startsWith('SELECT COUNT(*)')) return [[{ n }], undefined];
      return [[{ machine_name: 'a', installs: 9 }, { machine_name: 'b', installs: 8 }], undefined];
    } };
  };
  const db = make(120);
  const r = await browse(db, { core: '11004000', category: CAT, sort: 'popular', limit: 2, offset: 10 });
  assert.deepEqual(r.results.map((x) => x.machine_name), ['a', 'b']);
  assert.equal(r.total, 120);
  assert.match(db.calls[1].sql, /m\.revoked = 0 AND m\.semver_min <= \? AND m\.semver_max >= \? AND EXISTS \(SELECT 1 FROM store_search_categories/);
  assert.match(db.calls[1].sql, /ORDER BY m\.installs DESC, m\.machine_name ASC LIMIT 2 OFFSET 10$/);
  assert.deepEqual(db.calls[1].params, [11004000, 11004000, CAT]);
  const news = make(5); await browse(news, { sort: 'new' });
  assert.match(news.calls[1].sql, /ORDER BY m\.created IS NULL, m\.created DESC/);
  const az = make(5); await browse(az, { sort: 'az' });
  assert.match(az.calls[1].sql, /JOIN store_search_text t .* t\.lang = 'en'.* ORDER BY t\.title COLLATE utf8mb4_bin ASC/);
  const bad = make(5); await browse(bad, { sort: 'x; DROP TABLE', category: "' OR 1=1 --", limit: 9999 });
  assert.match(bad.calls[1].sql, /ORDER BY m\.installs DESC/);
  assert.match(bad.calls[1].sql, /LIMIT 50 OFFSET 0$/);
  assert.equal(bad.calls[1].params.length, 0, 'an invalid category is ignored');
  assert.deepEqual(await browse(make(0), {}), { total: 0, results: [] });
});

test('buildDoc keeps the creation date for the "new" sort', () => {
  const { buildDoc } = require('../lib/storeSearch');
  const doc = buildDoc('x', { type: 'node--project_module', attributes: { title: 'X', created: '2026-11-20T10:11:12+00:00', status: true }, relationships: {} });
  assert.equal(doc.created, '2026-11-20 10:11:12');
  assert.equal(buildDoc('x', { type: 'node--project_module', attributes: { title: 'X' }, relationships: {} }).created, null);
});
