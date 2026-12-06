'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { refreshPerson, selectDue, runProfileRefresh, reportBrokenPicture, MIN_DELAY_MS, DAILY_LIMIT } = require('../lib/profileRefresh');
const { processProject } = require('../lib/maintainerScraper');

/** Datenbank-Attrappe: Antworten je nach Muster der Anweisung, alle Anweisungen werden gemerkt. */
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
const NEW = 'https://www.drupal.org/files/styles/grid-2-2x-square/public/user-pictures/picture-1286304-1795544809.png?itok=a';
const page = `<h1 id="page-title">Steven Ayers (bluegeek9)</h1><img src="${NEW}">`;
const person = { username: 'bluegeek9', uid: 1286304 };
const updates = (db) => db.calls.filter((c) => c.sql.startsWith('UPDATE store_people SET picture_url'));
const checked = (db) => db.calls.filter((c) => c.sql.startsWith('UPDATE store_people SET profile_checked_at = NOW()'));

test('a changed picture is taken over, only for scraped and unlocked people', async () => {
  const db = fakeDb([[/^UPDATE store_people SET picture_url/, { affectedRows: 1 }]]);
  assert.equal(await refreshPerson(db, { getHtml: async () => page }, person), 'updated');
  const [u] = updates(db);
  assert.equal(u.params[0], NEW);
  assert.equal(u.params[1], 'Steven Ayers');
  assert.match(u.sql, /source = 'scraped' AND locked = 0/);
  assert.equal(checked(db).length, 1);
});

test('a bot check or an error page keeps the stored values, a missing profile too', async () => {
  for (const [body, outcome] of [['<html><title>Client Challenge</title></html>', 'unreadable'], [null, 'gone']]) {
    const db = fakeDb();
    assert.equal(await refreshPerson(db, { getHtml: async () => body }, person), outcome);
    assert.equal(updates(db).length, 0);
    assert.equal(checked(db).length, 1);
  }
});

test('selectDue puts reported people first and respects the daily amount', async () => {
  const db = fakeDb([
    [/SELECT COUNT\(\*\) AS n FROM store_people/, [{ n: DAILY_LIMIT - 1 }]],
    [/refresh_requested_at IS NOT NULL/, [{ username: 'reported', uid: 1 }]],
    [/refresh_requested_at IS NULL/, [{ username: 'old', uid: 2 }]],
  ]);
  assert.deepEqual((await selectDue(db, 10)).map((p) => p.username), ['reported', 'old']);
  assert.match(db.calls[2].sql, /LIMIT 1$/);
  const full = fakeDb([
    [/SELECT COUNT\(\*\) AS n FROM store_people/, [{ n: DAILY_LIMIT }]],
    [/refresh_requested_at IS NOT NULL/, [{ username: 'reported', uid: 1 }]],
    [/refresh_requested_at IS NULL/, [{ username: 'old', uid: 2 }]],
  ]);
  assert.deepEqual((await selectDue(full, 10)).map((p) => p.username), ['reported'], 'reported people are read even when the day is full');
});

test('a run keeps the pause, stops when blocked and after several unreadable pages', async () => {
  const people = [1, 2, 3, 4, 5].map((n) => ({ username: `p${n}`, uid: n }));
  const answers = [[/SELECT COUNT\(\*\) AS n FROM store_people/, [{ n: 0 }]], [/refresh_requested_at IS NOT NULL/, people]];
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  const unreadable = await runProfileRefresh(fakeDb(answers), { getHtml: async () => 'nothing', sleep, delayMs: 1 }, { limit: 5 });
  assert.equal(unreadable.stopped, 'unreadable');
  assert.equal(unreadable.checked, 3);
  assert.ok(waits.every((ms) => ms >= MIN_DELAY_MS));
  const db = fakeDb(answers);
  const blocked = await runProfileRefresh(db, { getHtml: async () => { throw Object.assign(new Error('429'), { blocked: true }); }, sleep, delayMs: 1 }, { limit: 5 });
  assert.equal(blocked.stopped, 'blocked');
  assert.equal(checked(db).length, 0, 'a blocked person stays due');
});

test('a report only counts for the stored address and at most once a day', async () => {
  const db = fakeDb([[/^UPDATE store_people SET refresh_requested_at/, { affectedRows: 1 }]]);
  assert.equal(await reportBrokenPicture(db, 'bluegeek9', NEW), true);
  assert.match(db.calls[0].sql, /picture_url = \? .*refresh_requested_at IS NULL.*INTERVAL 1 DAY/);
  assert.deepEqual(db.calls[0].params, ['bluegeek9', NEW]);
  assert.equal(await reportBrokenPicture(fakeDb([[/./, { affectedRows: 0 }]]), 'x', NEW), false);
});

test('the project scan reads old profiles along, fresh, manual and locked people stay', async () => {
  const rows = [
    { username: 'old', source: 'scraped', locked: 0, stale: 1 },
    { username: 'fresh', source: 'scraped', locked: 0, stale: 0 },
    { username: 'hand', source: 'manual', locked: 0, stale: 1 },
    { username: 'safe', source: 'scraped', locked: 1, stale: 1 },
  ];
  const db = fakeDb([[/FROM store_people WHERE username IN/, rows]]);
  const urls = [];
  const maintainers = Object.fromEntries(rows.map((r, i) => [String(i + 1), { name: r.username, permissions: {} }]));
  const deps = {
    getJson: async () => ({ success: true, maintainers }),
    getHtml: async (u) => { urls.push(u); return page; },
    sleep: async () => {}, delayMs: 1,
  };
  await processProject(db, deps, { machine_name: 'x', nid: 1 });
  assert.deepEqual(urls, ['https://www.drupal.org/u/old'], 'only the old, scraped, unlocked profile is read');
});
