'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { stateOf, pct, releaseRun, themeRun, maintainerHours } = require('../lib/progress');

test('pct rounds to one decimal, never above 100 and survives an empty total', () => {
  assert.equal(pct(567, 1266), 44.8);
  assert.equal(pct(5, 3), 100);
  assert.equal(pct(0, 0), 0);
});

test('stateOf: running, paused, off, done, waiting for the window, ready', () => {
  const base = { running: false, pause: null, allowed: { allowed: true }, enabled: true, left: 10 };
  assert.equal(stateOf({ ...base, running: true }), 'running');
  assert.equal(stateOf({ ...base, running: true, pause: { until: 'x' } }), 'pause');
  assert.equal(stateOf({ ...base, enabled: false }), 'off');
  assert.equal(stateOf({ ...base, left: 0 }), 'done');
  assert.equal(stateOf({ ...base, allowed: { allowed: false, reason: 'outside window' } }), 'window');
  assert.equal(stateOf(base), 'ready');
});

const scan = { total: 13079, done: 79, pending: 13000, recent: 0, span: 0, running: false, halted: null };

test('releaseRun: time left from the measured pace, a default pace before anything is measured', () => {
  assert.deepEqual(releaseRun({ ...scan, running: true, recent: 301, span: 600 }, true), {
    id: 'releases', state: 'running', done: 79, total: 13079, percent: 0.6, eta_hours: 7.2,
  });
  const waiting = releaseRun(scan, true);
  assert.equal(waiting.state, 'ready');
  assert.equal(waiting.eta_hours, 3.6);
});

test('releaseRun: the daily remainder does not count as time left, unless a run is working on it', () => {
  const few = { ...scan, done: 13050, pending: 29 };
  assert.equal(releaseRun(few, true).state, 'done');
  assert.equal(releaseRun(few, true).eta_hours, 0);
  assert.equal(releaseRun({ ...few, running: true }, true).state, 'running');
  assert.ok(releaseRun({ ...few, running: true, pending: 900, done: 12179 }, true).eta_hours > 0);
});

test('releaseRun: switched off shows no time, a throttled run shows the pause', () => {
  assert.equal(releaseRun(scan, false).state, 'off');
  assert.equal(releaseRun(scan, false).eta_hours, 0);
  assert.equal(releaseRun({ ...scan, halted: 'blocked' }, true).state, 'pause');
});

test('themeRun: themes with read releases, running while either run works on them', () => {
  const x = { themes: 2447, releases_read: 447, synced_at: '2026-12-01T07:52:00.000Z', listRunning: false, releasesRunning: true, pace: 1.8 };
  assert.deepEqual(themeRun(x, true), {
    id: 'themes', state: 'running', done: 447, total: 2447, percent: 18.3, eta_hours: 1, detail: { synced_at: x.synced_at },
  });
  assert.equal(themeRun({ ...x, releasesRunning: false }, true).state, 'ready');
  const all = themeRun({ ...x, releases_read: 2440 }, true);
  assert.deepEqual([all.state, all.eta_hours], ['done', 0]);
  assert.equal(themeRun({ ...x, releasesRunning: false }, false).state, 'off');
  assert.equal(themeRun({ ...x, themes: 0, releases_read: 0, synced_at: null, releasesRunning: false }, true).state, 'ready');
});

test('maintainer duration: the work time, but at least what the daily limit allows', () => {
  assert.equal(Math.round(maintainerHours(7765, 10, 0)), 28, 'no limit: 13 s per project');
  assert.equal(Math.round(maintainerHours(7765, 10, 6000)), 31, 'limit 6,000 a day: a bit more than a day');
  assert.equal(Math.round(maintainerHours(7765, 10, 1500)), 124, 'limit 1,500 a day: about five days');
  assert.equal(Math.round(maintainerHours(50, 10, 6000) * 10) / 10, 0.2, 'normal operation is not slowed down by the limit');
});
