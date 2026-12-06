'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { processProject, runMaintainerScrape, selectCandidates, countCandidates, renewBudget, MIN_DELAY_MS } = require('../lib/maintainerScraper');

/** Antwort von /drupalorg-api/project-maintainers?nid=… (Form wie bei drupal.org; der Schlüssel ist die Benutzernummer). */
const page = {
  success: true,
  maintainers: {
    108450: { name: 'damienmckenna', permissions: { update_project: '1', administer_maintainers: '1', write_to_vcs: '40' } },
    53892: { name: 'dave reid', permissions: { update_project: '1', administer_maintainers: '1', write_to_vcs: '40' } },
    7: { name: 'Helper Person', permissions: { update_project: '0', administer_maintainers: '0', write_to_vcs: '2' } },
  },
};

/** Eine kleine Datenbank-Attrappe: merkt sich alle Anweisungen. */
function fakeDb({ existing = [], candidates = [], readToday = 0 } = {}) {
  const calls = [];
  return {
    calls,
    execute: async (sql, params = []) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (sql.includes('FROM store_people WHERE username IN')) return [existing.map((u) => ({ username: u }))];
      if (sql.includes('FROM store_scrape_log WHERE kind')) return [[{ n: readToday }]];
      if (sql.includes('COUNT(*) AS n, COALESCE(SUM(c.is_new)')) return [[{ n: candidates.length, fresh: candidates.filter((c) => c.is_new).length }]];
      if (sql.includes('FROM projects p')) return [candidates];
      return [[], undefined];
    },
  };
}
/** Öffentliche Profilseite: Überschrift "Name (kontoname)" und das Bild (mit der Benutzernummer im Dateinamen). */
const profilePage = '<h1 id="page-title" class="container-12">Dave Reid (dave reid)</h1><img src="https://www.drupal.org/files/styles/grid-2-2x-square/public/user-pictures/picture-53892-1400000000.jpg?itok=abc&amp;x=1">';
const make = (body, extra = {}) => {
  const requests = [];
  const { getApi, ...rest } = extra;
  return {
    requests,
    deps: {
      getJson: async (url, params) => {
        if (url.includes('project-maintainers')) {
          requests.push(`${url}?nid=${params.nid}`);
          if (getApi) return getApi(params);
          if (body instanceof Error) throw body;
          return body;
        }
        requests.push(`${url}?name=${params.name}`);
        return { list: [{ field_first_name: 'Test', field_last_name: 'Person' }] };
      },
      getHtml: async (url) => { requests.push(url); return profilePage; },
      sleep: async () => {},
      delayMs: 0,
      ...rest,
    },
  };
};
const cand = { machine_name: 'metatag', nid: 640498, installs: 9, node_changed: '2026-11-10T00:00:00+00:00' };

test('processProject writes new people with the profile name, links them in order and logs ok', async () => {
  const db = fakeDb();
  const { deps, requests } = make(page);
  const r = await processProject(db, deps, cand);
  assert.equal(r.status, 'ok');
  assert.equal(r.people, 3);
  const links = db.calls.filter((c) => c.sql.startsWith('INSERT IGNORE INTO store_project_people')).map((c) => c.params[1]);
  assert.deepEqual(links, ['dave-reid', 'damienmckenna', 'helper-person'], 'maintainer managers first, then by write access and number');
  assert.equal(db.calls.find((c) => c.sql.startsWith('INSERT IGNORE INTO store_people')).params[1], 53892, 'the user number is kept');
  const sql = db.calls.map((c) => c.sql);
  assert.equal(sql.filter((s) => s.startsWith('INSERT IGNORE INTO store_people')).length, r.people);
  assert.ok(sql.some((s) => s.startsWith("DELETE FROM store_project_people WHERE machine_name = ? AND source = 'scraped'")));
  assert.equal(sql.filter((s) => s.startsWith('INSERT IGNORE INTO store_project_people')).length, r.people);
  assert.ok(sql.at(-1).startsWith('INSERT INTO store_scrape_log'));
  assert.deepEqual(db.calls.at(-1).params.slice(2), ['ok', r.people]);
  assert.equal(requests[0], 'https://www.drupal.org/drupalorg-api/project-maintainers?nid=640498');
  assert.equal(db.calls.find((c) => c.sql.startsWith('INSERT IGNORE INTO store_people')).params[2], 'Dave Reid');
  const daveRow = db.calls.find((c) => c.sql.startsWith('INSERT IGNORE INTO store_people') && c.params[0] === 'dave-reid');
  assert.equal(daveRow.params[4], 'https://www.drupal.org/files/styles/grid-2-2x-square/public/user-pictures/picture-53892-1400000000.jpg?itok=abc&x=1', 'the picture comes from the profile page');
  const other = db.calls.find((c) => c.sql.startsWith('INSERT IGNORE INTO store_people') && c.params[0] === 'damienmckenna');
  assert.equal(other.params[4], null, "another person's picture on the page is not taken");
  assert.equal(r.requests, 1 + r.people);
});

test('processProject only refreshes links of known people and asks no profile for them', async () => {
  const db = fakeDb({ existing: ['dave-reid'] });
  const { deps } = make(page);
  const r = await processProject(db, deps, cand);
  const updates = db.calls.filter((c) => c.sql.startsWith('UPDATE store_people'));
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /SET uid = \?/);
  assert.doesNotMatch(updates[0].sql, /display_name|picture_url|profile_url/, 'known people keep name, picture and protection');
  assert.equal(r.requests, r.people); // 1 Abruf + Profile nur für die neuen Personen
});

test('processProject leaves existing links alone when the page has no maintainers or fails', async () => {
  for (const [html, status] of [[{ success: false, error: 'nid is not a valid project.' }, 'empty'], [null, 'empty'], [new Error('boom'), 'failed']]) {
    const db = fakeDb();
    const r = await processProject(db, make(html).deps, cand);
    assert.equal(r.status, status);
    assert.equal(db.calls.filter((c) => /^(DELETE|UPDATE|INSERT IGNORE)/.test(c.sql)).length, 0);
    assert.deepEqual(db.calls.at(-1).params.slice(2), [status, 0]);
  }
});

test('runMaintainerScrape goes through the candidates one by one, waits between them and never runs twice at once', async () => {
  const db = fakeDb({ candidates: [{ machine_name: 'a', installs: 9, node_changed: null, nid: 1 }, { machine_name: 'b', installs: 8, node_changed: null, nid: 1 }] });
  const waits = [];
  const { deps } = make(page, { sleep: async (ms) => { waits.push(ms); }, delayMs: 1 });
  const first = runMaintainerScrape(db, deps, { limit: 5 });
  assert.deepEqual(await runMaintainerScrape(db, deps), { skipped: true });
  const r = await first;
  assert.equal(r.projects, 2);
  assert.equal(r.ok, 2);
  assert.ok(waits.every((ms) => ms >= MIN_DELAY_MS), 'the pause is never shorter than the Crawl-delay');
  assert.ok(waits.length >= 1);
});

test('a run can be stopped between two projects and reports its progress while it runs', async () => {
  const { requestStop, progress, isRunning } = require('../lib/maintainerScraper');
  const db = fakeDb({ candidates: ['a', 'b', 'c', 'd'].map((n, i) => ({ machine_name: n, installs: 9 - i, node_changed: null, nid: 1 })) });
  const seen = [];
  let pages = 0;
  const { deps } = make(page, {
    delayMs: 1,
    sleep: async () => { seen.push({ ...progress() }); },
    getApi: async () => {
      pages += 1;
      if (pages === 2) requestStop(); // beim zweiten Projekt abbrechen: es wird noch fertig, dann ist Schluss
      return page;
    },
  });
  const r = await runMaintainerScrape(db, deps, { limit: 4 });
  assert.equal(r.stopped, 'stopped');
  assert.equal(r.projects, 2);
  assert.ok(seen.length > 0 && seen.every((p) => p.total === 4));
  assert.ok(seen.some((p) => p.done === 1 && p.current === 'b'), 'progress shows done and current project');
  assert.ok(seen.some((p) => p.stopping === true), 'progress shows that a stop was requested');
  assert.equal(isRunning(), false);
  assert.equal(progress(), null);
  assert.equal(requestStop(), false);
});

test('candidates cover every project, also those without an install measurement, new ones first', async () => {
  const db = fakeDb({ candidates: [{ machine_name: 'brand_new', installs: 0, node_changed: null, nid: 1 }] });
  const rows = await selectCandidates(db, { limit: 50 });
  assert.deepEqual(rows.map((r) => r.machine_name), ['brand_new']);
  const { sql, params } = db.calls[0];
  assert.ok(sql.includes('FROM projects p LEFT JOIN project_install_snapshots s'), 'starts from all projects');
  assert.ok(sql.includes('ORDER BY (l.machine_name IS NULL AND COALESCE(s.installs, 0) >= 1000) DESC, (l.machine_name IS NULL) DESC,'), 'popular never-read projects first, then all never-read ones');
  assert.ok(/INTERVAL 30 DAY\), 0\) DESC, COALESCE\(s\.installs, 0\) DESC/.test(sql), 'then the last 30 days, then the most installed');
  assert.deepEqual(params.slice(0, 2), [0, 0], 'no install threshold by default');
});

test('a block (429/403) pauses with growing waits, does not log the project as failed and retries it', async () => {
  const db = fakeDb({ candidates: [{ machine_name: 'a', installs: 0, node_changed: null, nid: 1 }, { machine_name: 'b', installs: 0, node_changed: null, nid: 1 }] });
  const waits = [];
  let calls = 0;
  const blocked = () => Object.assign(new Error('drupal.org answered 429'), { blocked: true, retryAfterMs: 0 });
  const { deps } = make(page, {
    delayMs: 1,
    sleep: async (ms) => { waits.push(ms); },
    getApi: async () => { calls += 1; if (calls <= 2) throw blocked(); return page; },
  });
  const r = await runMaintainerScrape(db, deps, { limit: 5 });
  assert.equal(r.blocked, 2);
  assert.equal(r.projects, 2, 'both projects are read in the end');
  assert.equal(r.failed, 0);
  assert.ok(waits.includes(15 * 60 * 1000) && waits.includes(30 * 60 * 1000), 'first pause 15 minutes, then twice as long');
  assert.equal(db.calls.filter((c) => c.sql.startsWith('INSERT INTO store_scrape_log') && c.params[2] === 'failed').length, 0);
});

test('the pause after a block is at least what drupal.org asks for in Retry-After, at most six hours', async () => {
  const db = fakeDb({ candidates: [{ machine_name: 'a', installs: 0, node_changed: null, nid: 1 }] });
  const waits = [];
  let calls = 0;
  const { deps } = make(page, {
    delayMs: 1,
    sleep: async (ms) => { waits.push(ms); },
    getApi: async () => { calls += 1; if (calls === 1) throw Object.assign(new Error('429'), { blocked: true, retryAfterMs: 3 * 3600 * 1000 }); if (calls === 2) throw Object.assign(new Error('429'), { blocked: true, retryAfterMs: 20 * 3600 * 1000 }); return page; },
  });
  await runMaintainerScrape(db, deps, { limit: 1 });
  assert.ok(waits.includes(3 * 3600 * 1000));
  assert.ok(waits.includes(6 * 3600 * 1000));
});

test('Gezielter Lauf: nur gültige Namen, ohne Rücksicht auf vorhandene Vermerke, nie von Hand gepflegte', async () => {
  const { selectCandidates } = require('../lib/maintainerScraper');
  let seen = null;
  const db = { async execute(sql, params) { seen = { sql, params }; return [[{ machine_name: 'upgrade_status', installs: '69541', node_changed: '1', nid: '264883' }]]; } };
  const rows = await selectCandidates(db, { names: ['upgrade_status', 'Bad Name', 'upgrade_status', '../x'] });
  assert.deepStrictEqual(rows, [{ machine_name: 'upgrade_status', installs: 69541, node_changed: '1', nid: 264883 }]);
  assert.deepStrictEqual(seen.params, ['upgrade_status']);
  assert.ok(!/store_scrape_log/.test(seen.sql), 'der Vermerk des letzten Laufs zählt hier nicht');
  assert.ok(/source = 'manual'/.test(seen.sql), 'von Hand gepflegte bleiben unberührt');
  assert.deepStrictEqual(await selectCandidates(db, { names: ['!!'] }), []);
});

const many = (n, isNew) => Array.from({ length: n }, (_, i) => ({ machine_name: `${isNew ? 'new' : 'old'}${i}`, installs: 0, node_changed: null, nid: 1, is_new: isNew ? 1 : 0 }));

test('daily limit: never-read projects always stay, re-reads only as many as the limit allows', async () => {
  const db = fakeDb({ candidates: [...many(2, true), ...many(5, false)] });
  const rows = await selectCandidates(db, { limit: 50, renewLimit: 3 });
  assert.deepEqual(rows.map((r) => r.machine_name), ['new0', 'new1', 'old0', 'old1', 'old2']);
  assert.equal((await selectCandidates(db, { limit: 50, renewLimit: 0 })).length, 2, 'only never-read ones when the budget is used up');
  assert.equal((await selectCandidates(db, { limit: 50 })).length, 7, 'without a limit everything is selected');
});

test('counting with a limit: never-read plus at most the remaining re-reads', async () => {
  const db = fakeDb({ candidates: [...many(2, true), ...many(5, false)] });
  assert.equal(await countCandidates(db, { renewLimit: 3 }), 5);
  assert.equal(await countCandidates(db, { renewLimit: 0 }), 2);
  assert.equal(await countCandidates(db, { renewLimit: 100 }), 7);
});

test('the budget is the cap minus the reads of the last 24 hours, never negative, no cap means no limit', async () => {
  assert.equal(await renewBudget(fakeDb({ readToday: 400 }), 1500), 1100);
  assert.equal(await renewBudget(fakeDb({ readToday: 2000 }), 1500), 0);
  assert.equal(await renewBudget(fakeDb(), 0), Infinity);
});

test('the age limit is spread over 21 days per project so that re-reads do not fall due on one day', async () => {
  const db = fakeDb({ candidates: [] });
  await selectCandidates(db, { limit: 5 });
  assert.ok(db.calls[0].sql.includes('INTERVAL (? + CRC32(p.machine_name) % 21) DAY'));
});
