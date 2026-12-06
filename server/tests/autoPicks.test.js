'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ap = require('../lib/autoPicks');

const pool = Array.from({ length: 60 }, (_, i) => ({ machine_name: `mod_${String(i).padStart(2, '0')}`, cat: `cat-${i % 6}` }));

test('the choice is the same for a day and changes with the day and the reroll counter', () => {
  const a = ap.choose(pool, { count: 7, seed: '2026-11-22|0' });
  assert.deepEqual(a, ap.choose([...pool].reverse(), { count: 7, seed: '2026-11-22|0' }), 'the order of the pool does not matter');
  assert.equal(a.length, 7);
  assert.notDeepEqual(a, ap.choose(pool, { count: 7, seed: '2026-11-23|0' }), 'another day, another choice');
  assert.notDeepEqual(a, ap.choose(pool, { count: 7, seed: '2026-11-22|1' }), 'reroll gives another choice today');
});

test('at most two per category, no repeats, manual picks are skipped', () => {
  const picks = ap.choose(pool, { count: 10, seed: 'x', exclude: ['mod_00', 'mod_01'] });
  assert.equal(new Set(picks).size, 10);
  assert.ok(!picks.includes('mod_00') && !picks.includes('mod_01'));
  const perCat = {};
  for (const n of picks) { const c = pool.find((p) => p.machine_name === n).cat; perCat[c] = (perCat[c] || 0) + 1; }
  assert.ok(Object.values(perCat).every((v) => v <= ap.MAX_PER_CATEGORY), JSON.stringify(perCat));
});

test('a small pool with little variety is filled up instead of coming back short', () => {
  const small = [{ machine_name: 'a', cat: 'x' }, { machine_name: 'b', cat: 'x' }, { machine_name: 'c', cat: 'x' }, { machine_name: 'd', cat: 'x' }];
  assert.equal(ap.choose(small, { count: 4, seed: 's' }).length, 4);
  assert.equal(ap.choose(small, { count: 9, seed: 's' }).length, 4);
  assert.deepEqual(ap.choose([], { count: 5, seed: 's' }), []);
});

test('mergeAuto puts the hand-made picks first and marks the automatic ones', () => {
  const manual = [{ machine_name: 'webform', headline: 'Forms', text: 't', banner: null }];
  const merged = ap.mergeAuto(manual, ['token', 'webform', 'pathauto']);
  assert.deepEqual(merged.map((p) => p.machine_name), ['webform', 'token', 'pathauto']);
  assert.equal(merged[0].auto, undefined);
  assert.deepEqual(merged[1], { machine_name: 'token', headline: '', text: '', banner: null, auto: true });
});

test('dayKey follows the time zone of the hub', () => {
  assert.equal(ap.dayKey(new Date('2026-11-22T23:30:00Z'), 'Europe/Berlin'), '2026-11-23');
  assert.equal(ap.dayKey(new Date('2026-11-22T23:30:00Z'), 'UTC'), '2026-11-22');
});

test('validate keeps the number of picks between 1 and 10 and the minimum installs sane', () => {
  assert.deepEqual(ap.validate({ auto_enabled: false, pick_count: '8', min_installs: 500 }), { auto_enabled: false, pick_count: 8, min_installs: 500 });
  assert.deepEqual(ap.validate({}), { auto_enabled: true, pick_count: 7, min_installs: 300 });
  for (const bad of [{ pick_count: 0 }, { pick_count: 11 }, { pick_count: 2.5 }, { min_installs: -1 }, { min_installs: 'x' }]) assert.throws(() => ap.validate(bad));
});

function fakeDb({ settings, pool: rows = pool }) {
  const calls = [];
  return {
    calls,
    execute: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: text, params });
      if (text.startsWith('SELECT auto_enabled')) return [settings ? [settings] : [], undefined];
      if (text.includes('FROM store_search_meta m')) return [rows, undefined];
      return [[], undefined];
    },
  };
}

test('todaysAuto fills up to the wished number, counts hand-made picks, and respects off', async () => {
  const now = new Date('2026-11-22T10:00:00Z');
  const db = fakeDb({ settings: { auto_enabled: 1, pick_count: 7, min_installs: 300, reroll: 0 } });
  assert.equal((await ap.todaysAuto(db, { now })).length, 7);
  assert.equal((await ap.todaysAuto(db, { now, manualNames: ['a', 'b', 'c'] })).length, 4);
  assert.deepEqual(await ap.todaysAuto(db, { now, manualNames: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }), [], 'enough picks by hand');
  assert.deepEqual(await ap.todaysAuto(fakeDb({ settings: { auto_enabled: 0, pick_count: 7, min_installs: 300, reroll: 0 } }), { now }), []);
  const pool = db.calls.find((c) => c.sql.includes('FROM store_search_meta m'));
  assert.deepEqual(pool.params, [300], 'the minimum installs reach the query');
  assert.match(pool.sql, /m\.revoked = 0 AND m\.semver_max >= 11000000/);
  assert.deepEqual(await ap.todaysAuto(db, { now }), await ap.todaysAuto(db, { now }), 'stable within a day');
});

test('saveSettings validates and writes, reroll raises the counter', async () => {
  const db = fakeDb({});
  await assert.rejects(ap.saveSettings(db, { pick_count: 99 }), /between 1 and 10/);
  await ap.saveSettings(db, { auto_enabled: true, pick_count: 6, min_installs: 100 }, 4);
  assert.deepEqual(db.calls.find((c) => c.sql.startsWith('INSERT INTO store_pick_settings')).params, [1, 6, 100, 4]);
  await ap.reroll(db);
  assert.ok(db.calls.some((c) => /reroll = reroll \+ 1/.test(c.sql)));
});
