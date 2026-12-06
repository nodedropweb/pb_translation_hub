'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { descriptionFrom, step, parseListPage, parseOrgNode, runOrgScan, importOrganizations, parseOrgRef, MIN_DELAY_MS } = require('../lib/orgScraper');

/** Datenbank-Attrappe: Antworten je nach Anfang der Anweisung, alle Anweisungen werden gemerkt. */
function fakeDb(answers = []) {
  const calls = [];
  return {
    calls,
    execute: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: text, params });
      for (const [re, rows] of answers) if (re.test(text)) return [typeof rows === 'function' ? rows(params) : rows, undefined];
      return [[], undefined];
    },
  };
}
const ref = (id, resource = 'node') => ({ uri: `https://www.drupal.org/api-d7/${resource}/${id}`, id: String(id), resource });
const orgNode = { type: 'organization', title: 'Drupal e.V.', url: 'https://www.drupal.org/drupal-ev', field_logo: { file: ref(6139981, 'file'), alt: 'x' } };

test('parseListPage reads machine names and organization entry numbers, skips broken nodes', () => {
  const rows = parseListPage({ list: [
    { nid: '3639263', field_project_machine_name: 'project_store', field_supporting_organizations: [ref(1781224, 'field_collection_item'), ref(1781224, 'field_collection_item')] },
    { nid: '5', field_project_machine_name: 'plain', field_supporting_organizations: [] },
    { nid: 'x', field_project_machine_name: 'bad' },
    { nid: '6', field_project_machine_name: 'Bad Name!' },
  ] });
  assert.deepEqual(rows, [{ nid: 3639263, machine_name: 'project_store', items: [1781224], ecosystem: null }, { nid: 5, machine_name: 'plain', items: [], ecosystem: null }]);
  assert.equal(parseListPage(null), null);
  assert.equal(parseListPage({}), null);
});

test('parseListPage reads the ecosystem field: node numbers once each, never the project itself', () => {
  const rows = parseListPage({ list: [
    { nid: '7', field_project_machine_name: 'addon', field_project_ecosystem: [ref(1143512), ref(1143512), ref(7), { id: 'x' }] },
    { nid: '8', field_project_machine_name: 'alone', field_project_ecosystem: [] },
  ] });
  assert.deepEqual(rows.map((r) => r.ecosystem), [[1143512], []]);
});

test('a list page replaces the ecosystem of the projects it names, and leaves it without the field', async () => {
  const db = fakeDb([[/SELECT machine_name FROM projects/, [{ machine_name: 'addon' }, { machine_name: 'old' }]]]);
  const page = { list: [
    { nid: '7', field_project_machine_name: 'addon', field_project_ecosystem: [ref(1143512)] },
    { nid: '9', field_project_machine_name: 'old' },
    { nid: '10', field_project_machine_name: 'not_in_hub', field_project_ecosystem: [ref(1)] },
  ] };
  await step(db, { getJson: async () => page, sleep: async () => {}, delayMs: 0 });
  const writes = db.calls.filter((c) => c.sql.includes('store_project_ecosystem')).map((c) => [c.sql.split(' ')[0], ...c.params]);
  assert.deepEqual(writes, [['DELETE', 'addon'], ['INSERT', 'addon', 1143512]]);
});

test('parseOrgNode needs an organization with a name; the address must be drupal.org', () => {
  assert.deepEqual(parseOrgNode(orgNode), { name: 'Drupal e.V.', url: 'https://www.drupal.org/drupal-ev', logo_fid: 6139981, description: null, headquarters: null, homepage_url: null });
  assert.equal(parseOrgNode({ ...orgNode, type: 'project_module' }), null);
  assert.equal(parseOrgNode({ ...orgNode, title: ' ' }), null);
  assert.equal(parseOrgNode({ ...orgNode, url: 'https://evil.example/x' }).url, null);
  assert.equal(parseOrgNode({ type: 'organization', title: 'No Logo' }).logo_fid, null);
});

test('step: a pending entry is resolved to its organization, archived or missing ones are marked gone', async () => {
  for (const [json, status, nid] of [[{ archived: '0', field_supporting_organization: ref(2930483) }, 'ok', 2930483], [{ archived: '1', field_supporting_organization: ref(2930483) }, 'gone', null], [null, 'gone', null]]) {
    const db = fakeDb([[/FROM store_org_items WHERE status = 'pending'/, [{ item_id: 1781224 }]]]);
    const urls = [];
    const r = await step(db, { getJson: async (u) => { urls.push(u); return json; }, sleep: async () => {}, delayMs: 0 });
    assert.equal(r.did, 'item');
    assert.deepEqual(urls, ['https://www.drupal.org/api-d7/field_collection_item/1781224.json']);
    const upd = db.calls.find((c) => c.sql.startsWith('UPDATE store_org_items'));
    assert.deepEqual(upd.params, [nid, status, 1781224]);
  }
});

test('step: an unknown organization is read once with its logo and saved as scraped', async () => {
  const db = fakeDb([[/FROM store_org_items i LEFT JOIN store_organizations o/, [{ nid: 2930483 }]]]);
  const urls = [];
  const getJson = async (u) => { urls.push(u); return u.includes('/file/') ? { url: 'https://www.drupal.org/files/Logo.png' } : orgNode; };
  const r = await step(db, { getJson, sleep: async () => {}, delayMs: 0 });
  assert.equal(r.did, 'org');
  assert.deepEqual(urls, ['https://www.drupal.org/api-d7/node/2930483.json', 'https://www.drupal.org/api-d7/file/6139981.json']);
  const ins = db.calls.find((c) => c.sql.startsWith('INSERT INTO store_organizations'));
  assert.deepEqual(ins.params, [2930483, 'Drupal e.V.', 'https://www.drupal.org/drupal-ev', 'https://www.drupal.org/files/Logo.png', null, null, null]);
});

test('step: a hand-made organization keeps its values, only the node number is added', async () => {
  const db = fakeDb([
    [/FROM store_org_items i LEFT JOIN store_organizations o/, [{ nid: 2930483 }]],
    [/SELECT id FROM store_organizations WHERE name = \? AND nid IS NULL/, [{ id: 7 }]],
  ]);
  await step(db, { getJson: async (u) => (u.includes('/file/') ? { url: 'https://www.drupal.org/files/L.png' } : orgNode), sleep: async () => {}, delayMs: 0 });
  const upd = db.calls.find((c) => c.sql.startsWith('UPDATE store_organizations SET nid'));
  assert.deepEqual(upd.params, [2930483, 7]);
  assert.equal(db.calls.some((c) => c.sql.startsWith('INSERT INTO store_organizations')), false);
});

test('step: an unreadable organization is marked and not asked again right away', async () => {
  const db = fakeDb([[/FROM store_org_items i LEFT JOIN store_organizations o/, [{ nid: 99 }]]]);
  const r = await step(db, { getJson: async () => null, sleep: async () => {}, delayMs: 0 });
  assert.equal(r.did, 'org-unavailable');
  assert.ok(db.calls.some((c) => c.sql.startsWith('INSERT INTO store_org_state') && c.params[0] === 'orgfail:99'));
});

test('step: with nothing else to do the next list page is read, its entries are saved and the cursor moves on', async () => {
  const db = fakeDb([[/SELECT machine_name FROM projects/, [{ machine_name: 'project_store' }]]]);
  const urls = [];
  const page = { list: [{ nid: '3639263', field_project_machine_name: 'project_store', field_supporting_organizations: [ref(1781224, 'field_collection_item')] }, { nid: '9', field_project_machine_name: 'not_in_hub', field_supporting_organizations: [] }] };
  const r = await step(db, { getJson: async (u, params) => { urls.push(`${u}?type=${params.type}&page=${params.page}`); return page; }, sleep: async () => {}, delayMs: 0 });
  assert.equal(r.did, 'page');
  assert.equal(urls[0], 'https://www.drupal.org/api-d7/node.json?type=project_module&page=0');
  const sql = db.calls.map((c) => c.sql);
  assert.equal(sql.filter((s) => s.startsWith('INSERT INTO store_org_items')).length, 1);
  assert.equal(sql.filter((s) => s.startsWith("INSERT INTO store_scrape_log")).length, 1, 'only projects of the hub are noted');
  const cursor = db.calls.filter((c) => c.sql.startsWith('INSERT INTO store_org_state')).pop();
  assert.deepEqual(cursor.params, ['sweep:project_module', '{"page":1,"pages":1}']);
});

test('step: an empty list page ends the sweep of that type and rewrites the links', async () => {
  const db = fakeDb();
  const r = await step(db, { getJson: async () => ({ list: [] }), sleep: async () => {}, delayMs: 0 });
  assert.equal(r.did, 'sweep-done');
  const sql = db.calls.map((c) => c.sql);
  assert.ok(sql.some((s) => s.startsWith('INSERT INTO store_org_state')));
  assert.ok(sql.some((s) => s.startsWith('DELETE po FROM store_project_orgs')));
  assert.ok(sql.some((s) => s.startsWith('INSERT IGNORE INTO store_project_orgs')));
  assert.match(sql.find((s) => s.startsWith('INSERT IGNORE INTO store_project_orgs')), /source = 'manual'/, 'projects with hand-made organizations are skipped');
});

test('runOrgScan waits at least the crawl delay between requests, pauses on a block and never runs twice at once', async () => {
  const sweeps = {};
  const db = {
    calls: [],
    execute: async (sql, params = []) => {
      if (sql.includes('FROM store_org_state')) {
        const row = sweeps[params[0]];
        return [row ? [{ value: row, updated_at: new Date() }] : [], undefined];
      }
      if (sql.includes('SELECT (? <')) return [[{ old: 0 }], undefined];
      if (sql.startsWith('INSERT INTO store_org_state')) sweeps[params[0]] = params[1];
      return [[], undefined];
    },
  };
  // Alle Typen schon fertig außer einem: ein leerer Treffer beendet ihn.
  for (const t of ['project_module', 'project_theme', 'project_distribution', 'project_core', 'project_theme_engine', 'project_drupalorg', 'project_general']) sweeps[`sweep:${t}`] = '{"done":true}';
  const waits = [];
  let calls = 0;
  const deps = { sleep: async (ms) => { waits.push(ms); }, delayMs: 1, getJson: async () => { calls += 1; if (calls === 1) throw Object.assign(new Error('429'), { blocked: true, retryAfterMs: 0 }); return { list: [] }; } };
  const first = runOrgScan(db, deps, {});
  assert.deepEqual(await runOrgScan(db, deps, {}), { skipped: true });
  const r = await first;
  assert.equal(r.blocked, 1);
  assert.equal(r.pages, 1);
  assert.equal(r.moreWork, false);
  assert.ok(waits.includes(15 * 60 * 1000), 'first pause 15 minutes');
  assert.ok(waits.filter((ms) => ms !== 15 * 60 * 1000).every((ms) => ms >= MIN_DELAY_MS));
});

test('parseOrgRef takes a node number or a drupal.org node link, nothing else', () => {
  assert.equal(parseOrgRef('2930483'), 2930483);
  assert.equal(parseOrgRef(' https://www.drupal.org/node/2930483 '), 2930483);
  assert.equal(parseOrgRef('https://new.drupal.org/node/2930483/'), 2930483);
  assert.equal(parseOrgRef('https://evil.example/node/2930483'), null);
  assert.equal(parseOrgRef('drupal-ev'), null);
  assert.equal(parseOrgRef(''), null);
});

test('importOrganizations reads the organization and its logo, keeps the pause, reports unreadable nodes', async () => {
  const db = fakeDb();
  const urls = [];
  const waits = [];
  const deps = {
    sleep: async (ms) => { waits.push(ms); },
    delayMs: 1,
    getJson: async (url) => {
      urls.push(url);
      if (url.endsWith('/node/2930483.json')) return orgNode;
      if (url.endsWith('/file/6139981.json')) return { url: 'https://www.drupal.org/files/drupal-ev.png' };
      return null;
    },
  };
  const r = await importOrganizations(db, deps, [2930483, 2930483, 7]);
  assert.deepEqual(r, [{ nid: 2930483, ok: true, name: 'Drupal e.V.' }, { nid: 7, ok: false }]);
  assert.equal(urls.length, 3, 'node, logo, second node; duplicates are read once');
  assert.ok(waits.length >= 2 && waits.every((ms) => ms >= MIN_DELAY_MS));
  const insert = db.calls.find((c) => /^INSERT INTO store_organizations/.test(c.sql));
  assert.deepEqual(insert.params.slice(0, 4), [2930483, 'Drupal e.V.', 'https://www.drupal.org/drupal-ev', 'https://www.drupal.org/files/drupal-ev.png']);
});

test('parseOrgNode reads the profile: mission as plain text up to History, headquarters, https home page', () => {
  const org = parseOrgNode({
    ...orgNode,
    body: { value: '<h3>Mission</h3>\n<p>Drupal e. V. &ndash; German Drupal Association is a non-profit <b>organization</b>, founded in 2009.</p>\n<ul><li>Promotion of education</li></ul>\n<h3>History</h3>\n<p>Members of the board as of 2024: x</p>' },
    field_organization_headquarters: 'Berlin, Germany',
    field_link: { url: 'https://drupal.de' },
  });
  assert.equal(org.headquarters, 'Berlin, Germany');
  assert.equal(org.homepage_url, 'https://drupal.de');
  assert.match(org.description, /^Drupal e\. V\. – German Drupal Association is a non-profit organization, founded in 2009\.\nPromotion of education$/);
  assert.doesNotMatch(org.description, /History|board/);
  assert.equal(parseOrgNode({ ...orgNode, field_link: { url: 'http://insecure.example' } }).homepage_url, null);
});

test('descriptionFrom cuts long texts at a sentence end and never returns HTML', () => {
  const long = `<p>${'A sentence about the community. '.repeat(60)}</p><script>alert(1)</script>`;
  const text = descriptionFrom({ body: { value: long } });
  assert.ok(text.length <= 900);
  assert.ok(text.endsWith('.'));
  assert.doesNotMatch(text, /</);
  assert.equal(descriptionFrom({}), null);
  assert.equal(descriptionFrom({ body: { value: '<p> </p>' } }), null);
});

test('runOrgScan counts an organization that drupal.org does not show as unavailable, not as a failure, and asks again only after a week', async () => {
  const state = { 'sweep:project_module': '{"done":true}' };
  for (const t of ['project_theme', 'project_distribution', 'project_core', 'project_theme_engine', 'project_drupalorg', 'project_general']) state[`sweep:${t}`] = '{"done":true}';
  const asked = [];
  const db = {
    execute: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.startsWith("SELECT item_id FROM store_org_items")) return [[], undefined];
      if (text.includes('FROM store_org_items i LEFT JOIN store_organizations o')) {
        asked.push(text);
        return [state['orgfail:99'] ? [] : [{ nid: 99 }], undefined];
      }
      if (text.includes('FROM store_org_state')) return [state[params[0]] ? [{ value: state[params[0]], updated_at: new Date() }] : [], undefined];
      if (text.includes('SELECT (? <')) return [[{ old: 0 }], undefined];
      if (text.startsWith('INSERT INTO store_org_state')) state[params[0]] = params[1];
      return [[], undefined];
    },
  };
  // The answer of drupal.org for such a node: an empty shell without a type.
  const r = await runOrgScan(db, { sleep: async () => {}, delayMs: 1, getJson: async () => ({ comments: [], body: [] }) }, {});
  assert.equal(r.unavailable, 1);
  assert.equal(r.failed, 0);
  assert.equal(r.stopped, null);
  assert.match(asked[0], /INTERVAL 7 DAY/);
});
