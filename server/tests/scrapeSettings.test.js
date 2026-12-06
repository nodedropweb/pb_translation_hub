'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validate, allowedNow, defaults, getSettings, saveSettings, recordRun, MIN_DELAY_SECONDS } = require('../lib/scrapeSettings');
const { runMaintainerScrape } = require('../lib/maintainerScraper');
const { runOrgScan } = require('../lib/orgScraper');

const at = (iso) => new Date(iso);
const berlin = (days, from, to) => ({ enabled: true, mode: 'windows', timezone: 'Europe/Berlin', windows: [{ days, from, to }] });

test('defaults: on, always, 10 s; the old environment variables only switch it off', () => {
  assert.deepEqual(defaults('maintainers', {}), { kind: 'maintainers', enabled: true, mode: 'always', windows: [], timezone: 'Europe/Berlin', delay_seconds: 10, batch: 200 });
  assert.equal(defaults('maintainers', { STORE_MAINTAINER_SCRAPE: '0' }).enabled, false);
  assert.equal(defaults('organizations', { STORE_MAINTAINER_SCRAPE: '0' }).enabled, true);
  assert.equal(defaults('organizations', { STORE_ORG_SCAN: '0' }).enabled, false);
});

test('validate keeps clean values and rejects bad ones with a clear message', () => {
  const ok = validate('maintainers', { enabled: true, mode: 'windows', windows: [{ days: [5, 1, 1], from: '22:00', to: '06:00' }], delay_seconds: '15', batch: 50 });
  assert.deepEqual(ok.windows, [{ days: [1, 5], from: '22:00', to: '06:00' }]);
  assert.equal(ok.delay_seconds, 15);
  assert.throws(() => validate('maintainers', { delay_seconds: MIN_DELAY_SECONDS - 1 }), /pause must be between/);
  assert.throws(() => validate('maintainers', { batch: 0 }), /batch size/);
  assert.throws(() => validate('maintainers', { mode: 'sometimes' }), /mode/);
  assert.throws(() => validate('maintainers', { mode: 'windows', windows: [] }), /at least one time window/);
  assert.throws(() => validate('maintainers', { mode: 'windows', windows: [{ days: [], from: '08:00', to: '09:00' }] }), /at least one day/);
  assert.throws(() => validate('maintainers', { mode: 'windows', windows: [{ days: [1], from: '8:00', to: '09:00' }] }), /08:00/);
  assert.throws(() => validate('maintainers', { mode: 'windows', windows: [{ days: [1], from: '08:00', to: '08:00' }] }), /same time/);
  assert.throws(() => validate('maintainers', { timezone: 'Mars/Base' }), /time zone/);
  assert.throws(() => validate('nothing', {}), /Unknown run/);
});

test('allowedNow: switched off, always, a day window and a window over midnight (in the chosen time zone)', () => {
  assert.deepEqual(allowedNow({ enabled: false, mode: 'always' }), { allowed: false, reason: 'disabled' });
  assert.deepEqual(allowedNow({ enabled: true, mode: 'always' }), { allowed: true });
  const day = berlin([1, 2, 3, 4, 5], '08:00', '18:00'); // Mo–Fr
  assert.equal(allowedNow(day, at('2026-11-23T09:00:00+01:00')).allowed, true); // Montag
  assert.equal(allowedNow(day, at('2026-11-23T18:00:00+01:00')).allowed, false); // Ende gilt nicht mehr
  assert.equal(allowedNow(day, at('2026-11-21T09:00:00+01:00')).reason, 'outside window'); // Samstag
  const night = berlin([5, 6], '22:00', '06:00'); // Fr und Sa Nacht
  assert.equal(allowedNow(night, at('2026-11-20T23:30:00+01:00')).allowed, true); // Freitag 23:30
  assert.equal(allowedNow(night, at('2026-11-21T05:30:00+01:00')).allowed, true); // Samstag früh gehört zur Freitagsnacht
  assert.equal(allowedNow(night, at('2026-11-22T05:30:00+01:00')).allowed, true); // Sonntag früh gehört zur Samstagsnacht
  assert.equal(allowedNow(night, at('2026-11-22T23:30:00+01:00')).allowed, false); // Sonntag Abend nicht
  assert.equal(allowedNow(night, at('2026-11-23T05:30:00+01:00')).allowed, false); // Montag früh nicht
  // Zeitzone: 09:00 in Berlin ist 08:00 UTC
  assert.equal(allowedNow({ ...day, timezone: 'UTC' }, at('2026-11-23T08:30:00Z')).allowed, true);
  assert.equal(allowedNow({ ...day, timezone: 'UTC' }, at('2026-11-23T07:30:00Z')).allowed, false);
});

test('getSettings falls back to the defaults, saveSettings validates and writes, recordRun keeps a history', async () => {
  const calls = [];
  const db = { execute: async (sql, params = []) => { calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params }); return [[], undefined]; } };
  assert.equal((await getSettings(db, 'maintainers')).mode, 'always');
  const dbRow = { execute: async () => [[{ enabled: 0, mode: 'windows', windows: '[{"days":[1],"from":"08:00","to":"09:00"}]', timezone: 'UTC', delay_seconds: 3, batch: 7 }]] };
  assert.deepEqual(await getSettings(dbRow, 'maintainers'), { kind: 'maintainers', enabled: false, mode: 'windows', windows: [{ days: [1], from: '08:00', to: '09:00' }], timezone: 'UTC', delay_seconds: 10, batch: 7 }, 'a stored pause below 10 s is lifted to 10');
  await assert.rejects(saveSettings(db, 'maintainers', { delay_seconds: 1 }), /pause/);
  await saveSettings(db, 'organizations', { enabled: false, delay_seconds: 12 }, 3);
  const save = calls.find((c) => c.sql.startsWith('INSERT INTO store_scrape_settings'));
  assert.deepEqual(save.params, ['organizations', 0, 'always', '[]', 'Europe/Berlin', 12, 200, 3]);
  await recordRun(db, 'maintainers', 'manual', new Date(), { projects: 3, stopped: 'stopped' });
  assert.ok(calls.some((c) => c.sql.startsWith('INSERT INTO store_scrape_runs') && c.params[2] === 'manual' && c.params[3] === 'stopped'));
  assert.ok(calls.some((c) => c.sql.startsWith('DELETE FROM store_scrape_runs')));
});

test('both runs stop between two requests when shouldContinue names a reason', async () => {
  const cands = ['a', 'b', 'c'].map((n) => ({ machine_name: n, installs: 0, node_changed: null, nid: 1 }));
  const db = { execute: async (sql) => [sql.includes('FROM projects p') ? cands : [], undefined] };
  let asked = 0;
  const deps = { getJson: async () => ({ success: false }), sleep: async () => {}, delayMs: 1 };
  const r = await runMaintainerScrape(db, deps, { limit: 5, shouldContinue: async () => (++asked > 1 ? 'outside window' : null) });
  assert.equal(r.stopped, 'outside window');
  assert.equal(r.projects, 1);

  let n = 0;
  const odb = { execute: async (sql) => [sql.includes("status = 'pending'") ? [{ item_id: 5 }] : [], undefined] };
  const o = await runOrgScan(odb, deps, { shouldContinue: async () => (++n > 1 ? 'disabled' : null) });
  assert.equal(o.stopped, 'disabled');
  assert.equal(o.moreWork, true);
  assert.equal(o.steps, 1);
});
