'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseIndexPage, rankTrending } = require('../lib/trending');
const { runSnapshot } = require('../lib/installSnapshots');

const entry = (name, installs) => ({ attributes: { field_project_machine_name: name, field_active_installs_total: installs } });

test('parseIndexPage keeps valid entries and counts all of them', () => {
  const r = parseIndexPage({ data: [entry('token', 400000), entry('Bad Name', 5), entry('x_y', 'abc'), entry('ok_one', 0)] });
  assert.deepEqual(r.items, [{ machine_name: 'token', installs: 400000 }, { machine_name: 'ok_one', installs: 0 }]);
  assert.equal(r.count, 4);
  assert.deepEqual(parseIndexPage(null), { items: [], count: 0 });
});

test('rankTrending orders by relative growth and damps tiny bases', () => {
  const rows = [
    { machine_name: 'big', installs_now: 110000, installs_then: 100000 },   // +10 %
    { machine_name: 'rising', installs_now: 300, installs_then: 100 },       // +200 %
    { machine_name: 'tiny', installs_now: 60, installs_then: 3 },            // base damped to 20: +285 %
    { machine_name: 'fresh', installs_now: 120, installs_then: null },       // new: base 20 -> +500 %
    { machine_name: 'flat', installs_now: 500, installs_then: 500 },
    { machine_name: 'small', installs_now: 30, installs_then: 10 },          // below minInstalls
  ];
  const r = rankTrending(rows);
  assert.deepEqual(r.map((x) => x.machine_name), ['fresh', 'tiny', 'rising', 'big']);
  assert.equal(r[0].is_new, true);
  assert.equal(r[2].pct, 200);
  assert.equal(rankTrending(rows, { limit: 2 }).length, 2);
});

test('rankTrending ignores projects without an earlier value that already have thousands of installs', () => {
  const r = rankTrending([
    { machine_name: 'missing_before', installs_now: 98844, installs_then: null },
    { machine_name: 'real_newcomer', installs_now: 90, installs_then: null },
  ]);
  assert.deepEqual(r.map((x) => x.machine_name), ['real_newcomer']);
});

test('runSnapshot pages until the installs fall below the minimum and stores one value per day', async () => {
  const pages = [
    Array.from({ length: 50 }, (_, i) => entry(`m${i}`, 1000 - i)),
    [...Array.from({ length: 10 }, (_, i) => entry(`n${i}`, 100 - i)), ...Array.from({ length: 40 }, (_, i) => entry(`z${i}`, 5))],
  ];
  const inserted = [];
  const calls = [];
  const db = { execute: async (sql, params) => { if (sql.startsWith('INSERT')) inserted.push(params.length / 3); return [[]]; } };
  const deps = {
    drupalGet: async (url, params) => { calls.push(params['page[offset]']); return { data: { data: pages[calls.length - 1] || [] } }; },
    sleep: async () => {},
    delayMs: 0,
  };
  const r = await runSnapshot(db, deps, { minInstalls: 20 });
  assert.deepEqual(calls, [0, 50]);       // stops after the page that dipped under the minimum
  assert.deepEqual(inserted, [50, 10]);   // 50 + the 10 projects above the minimum
  assert.equal(r.projects, 60);
  // A second run at the same time is refused.
  const slow = { ...deps, drupalGet: () => new Promise((resolve) => setTimeout(() => resolve({ data: { data: [] } }), 30)) };
  const first = runSnapshot(db, slow);
  assert.deepEqual(await runSnapshot(db, slow), { skipped: true });
  await first;
});
