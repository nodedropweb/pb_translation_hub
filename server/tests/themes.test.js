'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../lib/themes');
const { parseListPage, processListPage, runThemeUsage, themeUsageDue, themeUsageState, MIN_DELAY_MS } = require('../lib/orgScraper');
const d = require('../lib/dependencyScraper');
const { parseType, typeSql } = require('../lib/coreRange');

const theme = (name, extra = {}, relationships = {}) => ({
  type: 'node--project_theme',
  id: `id-${name}`,
  attributes: { field_project_machine_name: name, title: name.toUpperCase(), status: true, field_project_has_releases: true, ...extra },
  relationships,
});

test('buildThemeRow takes themes with releases only and reads status and coverage', () => {
  const sets = { maintained: new Set(['m1']), active: new Set(['a1']) };
  const row = t.buildThemeRow(theme('gin', {
    created: '2019-01-02T03:04:05+00:00', field_security_advisory_coverage: 'covered', body: { summary: '<p>Admin</p>', value: '<p>Long &amp; dark</p>' },
  }, { field_maintenance_status: { data: { id: 'm1' } }, field_development_status: { data: { id: 'other' } } }), sets);
  assert.deepEqual(row, {
    machine_name: 'gin', title: 'GIN', summary: 'Admin', body_text: 'Long & dark', covered: 1, revoked: 0, maintained: 1, active: 0, created: '2019-01-02 03:04:05',
  });
  assert.equal(t.buildThemeRow(theme('x'), null).maintained, null);
  assert.equal(t.buildThemeRow({ ...theme('token'), type: 'node--project_module' }), null);
  assert.equal(t.buildThemeRow(theme('gone', { status: false })), null);
  assert.equal(t.buildThemeRow(theme('empty', { field_project_has_releases: false })), null);
  assert.equal(t.buildThemeRow(theme('Bad-Name')), null);
});

test('picturesOf takes pictures of drupal.org from the description, at most four and each once', () => {
  const body = [
    '<img src="/files/project-images/a.png" alt="Dark &amp; light">',
    "<img alt='x' src='https://www.drupal.org/files/b.png?itok=1&amp;v=2'>",
    '<img src="https://evil.example/c.png">', '<img src="//evil.example/d.png">', '<img src="/files/project-images/a.png">',
    '<img src="https://drupal.org/files/e.png">', '<img src="https://www.drupal.org/files/f.png">', '<img src="https://www.drupal.org/files/g.png">',
  ].join('');
  const pictures = t.picturesOf({ attributes: { body: { value: body } } });
  assert.deepEqual(pictures.map((p) => p.url), [
    'https://www.drupal.org/files/project-images/a.png', 'https://www.drupal.org/files/b.png?itok=1&v=2',
    'https://drupal.org/files/e.png', 'https://www.drupal.org/files/f.png',
  ]);
  assert.equal(pictures[0].alt, 'Dark & light');
  assert.deepEqual(t.picturesOf({}), []);
});

test('coreBounds reads the usual Composer constraints', () => {
  const cases = {
    '^11.2': [11002000, 11999999],
    '^10.3 || ^11': [10003000, 11999999],
    '^9.5 | ^10': [9005000, 10999999],
    '^8.8 || ^9 || ^10 || ^11': [8008000, 11999999],
    '>=10': [10000000, t.OPEN],
    '>= 10.2 < 12': [10002000, 11999999],
    '>=9.4,<11': [9004000, 10999999],
    '~10.1': [10001000, 10999999],
    '~10.1.2': [10001002, 10001999],
    '10.*': [10000000, 10999999],
    '11.1.x': [11001000, 11001999],
    '<=10.3': [0, 10003999],
    '^11@beta': [11000000, 11999999],
    '*': [0, t.OPEN],
  };
  for (const [constraint, bounds] of Object.entries(cases)) assert.deepEqual(t.coreBounds(constraint), bounds, constraint);
  for (const none of ['', '  ', undefined, null, 'dev-main', '>=11 <10']) assert.equal(t.coreBounds(none), null, String(none));
});

test('releaseInfo counts only stable releases for the Drupal versions and names the newest stable one', () => {
  const json = {
    packages: {
      'drupal/gin': [
        { version: '5.0.0-beta1', require: { 'drupal/core': '^12' }, extra: { drupal: { datestamp: '300' } } },
        { version: '4.1.0', require: { 'drupal/core': '^10.3 || ^11' }, extra: { drupal: { datestamp: '200' } } },
        { version: '4.0.0', require: { 'drupal/core': '^10' } },
      ],
    },
  };
  assert.deepEqual(t.releaseInfo(json, 'gin'), { version: '4.1.0', released: 300, semver_min: 10000000, semver_max: 11999999 });
  // Nur eine Beta für Drupal 10 und 11 (danland): kein stabiles Release dafür, das Theme zählt dort nicht.
  const danland = { packages: { 'drupal/danland': [{ version: '1.2.0-beta1', require: { 'drupal/core': '^9.3 || ^10 || ^11' } }, { version: '1.1.0', require: { 'drupal/core': '^8 || ^9' } }] } };
  assert.equal(t.releaseInfo(danland, 'danland').semver_max, 9999999);
  assert.deepEqual(t.releaseInfo({ packages: { 'drupal/old': [{ version: '1.0.0' }] } }, 'old'), { version: '1.0.0', released: null, semver_min: 0, semver_max: 0 });
  assert.equal(t.releaseInfo({ packages: { 'drupal/open': [{ version: '1.0.0', require: { 'drupal/core': '<12' } }] } }, 'open').semver_min, 8000000);
  assert.equal(t.releaseInfo(null, 'gin'), null);
});

/** Merkt sich die Schreibzugriffe; `stale` sind die Themes, die der Lauf nicht mehr gesehen hat. */
function syncDb({ stale = 0, total = 100 } = {}) {
  const writes = [];
  return {
    writes,
    execute: async (sql, params = []) => {
      if (sql.startsWith('SELECT NOW()')) return [[{ now: 'START' }]];
      if (sql.startsWith('SELECT SUM(seen_at')) return [[{ gone: stale, total }]];
      writes.push([sql.replace(/\s+/g, ' ').split(' ').slice(0, 3).join(' '), params]);
      return [{ affectedRows: stale }];
    },
  };
}

function pages(list) {
  const queries = [];
  const saved = [];
  return {
    queries,
    saved,
    getPage: async (query) => { queries.push(query); return { data: list.shift() || [] }; },
    savePage: async (data) => saved.push(data.map((n) => n.attributes.field_project_machine_name)),
    pause: async () => {},
  };
}

test('syncThemes pages behind the last name, saves each page and removes what is gone', async () => {
  const db = syncDb({ stale: 2 });
  const deps = pages([[theme('a'), theme('b')], [theme('c')]]);
  assert.deepEqual(await t.syncThemes(db, deps), { pages: 2, themes: 3, removed: 2, stopped: null });
  assert.deepEqual(deps.saved, [['a', 'b'], ['c']]);
  assert.equal(deps.queries[0]['filter[type]'], 'project_theme');
  assert.equal(deps.queries[0]['filter[waterfall][condition][value]'], undefined);
  assert.equal(deps.queries[1]['filter[waterfall][condition][value]'], 'b');
  assert.equal(db.writes.filter(([sql]) => sql === 'DELETE FROM store_themes').length, 1);
  assert.equal(db.writes.filter(([sql]) => sql === 'REPLACE INTO store_scan_state').length, 1);
});

test('syncThemes keeps the old list when too much is missing, and refuses a list without themes', async () => {
  const db = syncDb({ stale: 40 });
  assert.equal((await t.syncThemes(db, pages([[theme('a')]]))).stopped, 'too many gone');
  assert.equal(db.writes.some(([sql]) => sql === 'DELETE FROM store_themes'), false);

  const other = syncDb();
  const modules = pages([[{ ...theme('token'), type: 'node--project_module' }]]);
  await assert.rejects(t.syncThemes(other, modules), /keine Themes/);
  assert.deepEqual([modules.saved, other.writes], [[], []]);
});

test('syncThemes waits while the module sync is fetching', async () => {
  let busy = 2;
  const waits = [];
  const deps = { ...pages([[theme('a')]]), busy: () => busy-- > 0, pause: async (ms) => waits.push(ms) };
  await t.syncThemes(syncDb(), deps);
  assert.deepEqual(waits.slice(0, 2), [30000, 30000]);
});

test('runThemeReleases stores answers, remembers failures and stops when throttled', async () => {
  const writes = [];
  let applied = 0;
  const db = {
    execute: async (sql, params = []) => {
      if (sql.startsWith('UPDATE projects')) { applied += 1; return [{ affectedRows: 1 }]; }
      if (sql.startsWith('SELECT t.machine_name FROM store_themes')) return [['a', 'b', 'c', 'd'].map((machine_name) => ({ machine_name }))];
      writes.push([sql.includes("'failed'") ? 'failed' : 'stored', params[0]]);
      return [[]];
    },
  };
  const fetchPackage = async (name) => {
    if (name === 'b') throw new Error('timeout');
    if (name === 'c') throw Object.assign(new Error('429'), { status: 429 });
    return null;
  };
  const r = await t.runThemeReleases(db, { fetchPackage, delayMs: 0 }, { limit: 4 });
  assert.deepEqual(r, { checked: 1, failed: 2, more: false, stopped: 'blocked' });
  assert.deepEqual(writes, [['stored', 'a'], ['failed', 'b']]);
  assert.equal(applied, 1, 'die Versionen kommen auch nach einem gebremsten Lauf an');
  assert.deepEqual(await t.runThemeReleases(db, { fetchPackage, delayMs: 0 }, { only: [] }), { checked: 0, failed: 0, more: false, stopped: null });
});

test('the project lists give themes their number of sites', async () => {
  const entry = (name, type, usage) => ({ nid: String(name.length), type, field_project_machine_name: name, project_usage: usage });
  const parsed = parseListPage({
    list: [
      entry('gin', 'project_theme', { '8.x-3.x': 100, '5.0.x': '20' }),
      entry('none', 'project_theme', []),
      entry('token', 'project_module', { '8.x-1.x': 5 }),
      entry('unknown', 'project_theme', undefined),
    ],
  });
  assert.deepEqual(parsed.map((e) => e.usage), [120, 0, undefined, undefined]);

  const writes = [];
  const db = {
    execute: async (sql, params = []) => {
      if (sql.startsWith('SELECT machine_name FROM projects')) return [[]]; // dem Hub unbekannt
      writes.push(params);
      return [[]];
    },
  };
  await processListPage(db, parsed);
  assert.deepEqual(writes, [['gin', 120], ['none', 0]]);
});

test('the change feed hands over what is no module', async () => {
  const handed = [];
  const db = {
    execute: async (sql, params = []) => {
      if (sql.startsWith('SELECT value FROM store_scan_state')) return [[{ value: '1' }]];
      if (sql.startsWith('SELECT machine_name FROM store_search_meta')) return [[{ machine_name: 'token' }]];
      return [[]];
    },
  };
  const feed = { timestamp: '2', actions: [{ type: 'update', package: 'drupal/token' }, { type: 'update', package: 'drupal/gin' }, { type: 'delete', package: 'drupal/old' }] };
  await d.runChangeFeed(db, { fetchChanges: async () => feed, fetchPackage: async () => null, otherChanged: async (names) => handed.push(names), delayMs: 0 });
  assert.deepEqual(handed, [['gin']]);
});

/** Datenbank-Attrappe für die Theme-Liste: merkt sich die beiden Zustände. */
function usageDb({ read = null, sweep = null } = {}) {
  const state = { read, sweep, writes: [] };
  return {
    state,
    execute: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.startsWith('SELECT value FROM store_scan_state')) return [state.read === null ? [] : [{ value: state.read }]];
      if (text.startsWith('SELECT value, updated_at FROM store_org_state')) return [state.sweep ? [{ value: state.sweep }] : []];
      if (text.startsWith('REPLACE INTO store_scan_state')) state.read = params[1];
      if (text.startsWith('INSERT INTO store_org_state')) state.sweep = params[1];
      if (text.startsWith('REPLACE INTO store_theme_usage')) state.writes.push(params);
      return [[]];
    },
  };
}
const listPage = (pages) => async (url, params) => {
  const list = pages[params.page] || [];
  return { list, last: `https://www.drupal.org/api-d7/node.json?page=${pages.length - 1}` };
};
const usageNode = (name, n) => ({ nid: String(n + 1), type: 'project_theme', field_project_machine_name: name, project_usage: { '1.0.x': n } });

test('the numbers of the themes are due without a complete reading and a week after one', async () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(await themeUsageDue(usageDb()), true);
  assert.equal(await themeUsageDue(usageDb({ read: String(Date.now() - day) })), false);
  assert.equal(await themeUsageDue(usageDb({ read: String(Date.now() - 8 * day) })), true);
});

test('runThemeUsage reads the theme list from the start, past pages without usable entries, and notes the end', async () => {
  // Der Durchlauf des Organisations-Laufs war fertig: es geht wieder bei Seite 0 los.
  const db = usageDb({ sweep: '{"done":true}' });
  const asked = [];
  const pauses = [];
  const getJson = listPage([[usageNode('gin', 5)], [{ nid: '9', field_project_machine_name: '' }], [usageNode('claro', 7)]]);
  const r = await runThemeUsage(db, {
    getJson: async (url, params) => { asked.push([params.type, params.page]); return getJson(url, params); },
    sleep: async (ms) => pauses.push(ms),
    delayMs: 0,
  });
  assert.deepEqual(r, { usage_pages: 3, stopped: null });
  assert.deepEqual(asked, [['project_theme', 0], ['project_theme', 1], ['project_theme', 2], ['project_theme', 3]]);
  assert.deepEqual(db.state.writes, [['gin', 5], ['claro', 7]]);
  assert.equal(db.state.sweep, '{"done":true}');
  assert.ok(Number(db.state.read) > 0);
  assert.ok(pauses.length === 4 && pauses.every((ms) => ms === MIN_DELAY_MS), 'vor jedem Abruf die Pause');
});

test('runThemeUsage goes on where it stopped and can be stopped before every request', async () => {
  const db = usageDb({ sweep: '{"page":1,"pages":2}' });
  let gates = 0;
  const r = await runThemeUsage(db, { getJson: listPage([[usageNode('a', 1)], [usageNode('b', 2)]]), sleep: async () => {} }, { shouldContinue: async () => (gates++ ? 'stopped' : null) });
  assert.deepEqual(r, { usage_pages: 1, stopped: 'stopped' });
  assert.deepEqual(db.state.writes, [['b', 2]]);
  assert.equal(db.state.read, null);
  assert.deepEqual(await themeUsageState(db), { read_at: null, page: 2, pages: 2 });
});

test('runThemeUsage never takes an unreadable answer or a block for the end of the list', async () => {
  for (const [getJson, stopped] of [
    [async () => null, 'errors'],
    [async () => { throw Object.assign(new Error('429'), { blocked: true }); }, 'blocked'],
  ]) {
    const db = usageDb({ sweep: '{"page":4,"pages":70}' });
    assert.deepEqual(await runThemeUsage(db, { getJson, sleep: async () => {} }), { usage_pages: 0, stopped });
    assert.equal(db.state.read, null);
    assert.equal(db.state.sweep, '{"page":4,"pages":70}');
  }
});

test('the editor filters by type: modules or themes, nothing else comes into the query', () => {
  assert.deepEqual(['module', 'theme', 'all', '', undefined, 'x; DROP'].map(parseType), ['module', 'theme', null, null, null, null]);
  assert.equal(typeSql('theme', 'p.'), " AND p.project_type = 'node--project_theme' ");
  assert.equal(typeSql('module'), " AND project_type = 'node--project_module' ");
  assert.equal(typeSql(null, 'p.'), '');
  assert.equal(typeSql("x' OR 1", 'p.'), '');
});

test('runThemeUsage takes the 404 behind the last page for the end of the list', async () => {
  const db = usageDb();
  const pages = [[usageNode('gin', 5)], [usageNode('claro', 7)]];
  // Wie api-d7: hinter der letzten Seite 404, daraus wird null.
  const getJson = async (url, params) => (params.page < pages.length ? listPage(pages)(url, params) : null);
  assert.deepEqual(await runThemeUsage(db, { getJson, sleep: async () => {} }), { usage_pages: 2, stopped: null });
  assert.equal(db.state.sweep, '{"done":true}');
  assert.ok(Number(db.state.read) > 0);
});

test('the list of themes can be limited to those of an organization', async () => {
  const seen = [];
  const db = {
    async execute(sql, params = []) {
      seen.push({ sql, params });
      if (sql.startsWith('SELECT machine_name FROM store_project_orgs')) return [params[0] === 7 ? [{ machine_name: 'claro' }, { machine_name: 'gin' }] : []];
      if (sql.includes('COUNT(*)')) return [[{ n: 2 }]];
      return [[{ machine_name: 'gin', installs: 5, released_at: null }, { machine_name: 'claro', installs: 3, released_at: null }]];
    },
  };
  const out = await t.search(db, { org: '7', core: 11004000 });
  assert.equal(out.total, 2);
  assert.deepEqual(out.results.map((r) => r.machine_name), ['gin', 'claro']);
  const list = seen.find((q) => q.sql.includes('COUNT(*)'));
  assert.match(list.sql, /t\.machine_name IN \(\?,\?\)/);
  assert.deepEqual(list.params, ['claro', 'gin', 11004000, 11004000]);
  // An organization without themes gives an empty list and no query on the themes.
  seen.length = 0;
  assert.deepEqual(await t.search(db, { org: '8' }), { total: 0, results: [] });
  assert.equal(seen.some((q) => q.sql.includes('FROM store_themes')), false);
  // Without an organization nothing changes.
  seen.length = 0;
  await t.search(db, {});
  assert.equal(seen.some((q) => q.sql.includes('store_project_orgs')), false);
});
