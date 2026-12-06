'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const push = require('../lib/push');
const { notificationText, fmtDays } = require('../lib/dailyReport');
const { measure } = require('../lib/resourceSampler');

function fakeDb(answers = []) {
  const calls = [];
  return {
    calls,
    execute: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: text, params });
      for (const [re, rows] of answers) if (re.test(text)) return [rows, undefined];
      return [[], undefined];
    },
  };
}
const fakePush = (behave = () => {}) => {
  const sent = [];
  return { sent, setVapidDetails() {}, generateVAPIDKeys: () => ({ publicKey: 'PUB', privateKey: 'PRIV' }), sendNotification: async (sub, body, opts) => { sent.push({ sub, body: JSON.parse(body), opts }); return behave(sub); } };
};

test('reportDue: off, before the time, after the time, already sent today, time zone', () => {
  const base = { enabled: true, send_time: '08:00', timezone: 'Europe/Berlin', last_sent_date: null };
  assert.equal(push.reportDue({ ...base, enabled: false }, new Date('2026-11-21T09:00:00+01:00')), false);
  assert.equal(push.reportDue(base, new Date('2026-11-21T07:59:00+01:00')), false);
  assert.equal(push.reportDue(base, new Date('2026-11-21T08:00:00+01:00')), true);
  assert.equal(push.reportDue({ ...base, last_sent_date: '2026-11-21' }, new Date('2026-11-21T20:00:00+01:00')), false);
  assert.equal(push.reportDue({ ...base, last_sent_date: '2026-11-20' }, new Date('2026-11-21T08:05:00+01:00')), true);
  assert.equal(push.reportDue({ ...base, timezone: 'UTC' }, new Date('2026-11-21T08:30:00Z')), true);
  assert.equal(push.reportDue({ ...base, timezone: 'UTC' }, new Date('2026-11-21T07:30:00Z')), false);
});

test('getReportSettings reads the date as text so that "already sent today" really holds', async () => {
  const db = fakeDb([[/FROM store_report_settings/, [{ enabled: 1, send_time: '08:00', timezone: 'Europe/Berlin', lang: 'de', last_sent_date: '2026-11-21' }]]]);
  const s = await push.getReportSettings(db);
  assert.equal(s.last_sent_date, '2026-11-21');
  assert.match(db.calls[0].sql, /DATE_FORMAT\(last_sent_date, '%Y-%m-%d'\)/);
  assert.equal(push.reportDue(s, new Date('2026-11-21T12:00:00+01:00')), false);
});

test('validateReportSettings accepts clean values and rejects bad ones', () => {
  assert.deepEqual(push.validateReportSettings({ enabled: true, send_time: '07:30', timezone: 'Europe/Berlin', lang: 'en' }), { enabled: true, send_time: '07:30', timezone: 'Europe/Berlin', lang: 'en' });
  assert.equal(push.validateReportSettings({ lang: 'fr' }).lang, 'de');
  assert.throws(() => push.validateReportSettings({ send_time: '7:30' }), /08:00/);
  assert.throws(() => push.validateReportSettings({ timezone: 'Mars/Base' }), /time zone/);
});

test('saving a later time today makes the report due today again, an earlier time does not', async () => {
  const resets = async (time, nowIso) => {
    const db = fakeDb();
    await push.saveReportSettings(db, { enabled: true, send_time: time, timezone: 'Europe/Berlin', lang: 'de' }, 1, new Date(nowIso));
    return db.calls.some((c) => c.sql.startsWith('UPDATE store_report_settings SET last_sent_date = NULL'));
  };
  assert.equal(await resets('12:00', '2026-11-22T11:53:00+01:00'), true);
  assert.equal(await resets('08:20', '2026-11-22T11:53:00+01:00'), false);
  const off = fakeDb();
  await push.saveReportSettings(off, { enabled: false, send_time: '23:00' }, 1, new Date('2026-11-22T11:53:00+01:00'));
  assert.equal(off.calls.some((c) => c.sql.startsWith('UPDATE store_report_settings SET last_sent_date')), false);
});

test('addSubscription only takes https endpoints with keys', async () => {
  const db = fakeDb();
  await push.addSubscription(db, 3, { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123456', keys: { p256dh: 'k', auth: 'a' } }, 'Pixel');
  assert.equal(db.calls.length, 1);
  assert.deepEqual(db.calls[0].params.slice(0, 1), [3]);
  for (const bad of [null, {}, { endpoint: 'http://x.example/aaaaaaaaaaaa', keys: { p256dh: 'k', auth: 'a' } }, { endpoint: 'https://x.example/aaaaaaaaaaaa', keys: {} }]) {
    await assert.rejects(push.addSubscription(db, 3, bad), /Invalid push subscription/);
  }
});

test('sendToAll sends to every device, removes dead ones (410) and counts failures', async () => {
  const subs = [{ id: 1, endpoint: 'https://a', p256dh: 'p', auth: 'a' }, { id: 2, endpoint: 'https://b', p256dh: 'p', auth: 'a' }, { id: 3, endpoint: 'https://c', p256dh: 'p', auth: 'a' }];
  const db = fakeDb([[/FROM store_push_subscriptions$/, subs], [/FROM store_push_keys/, [{ public_key: 'PUB', private_key: 'PRIV' }]]]);
  const wp = fakePush((sub) => { if (sub.endpoint === 'https://b') throw Object.assign(new Error('gone'), { statusCode: 410 }); if (sub.endpoint === 'https://c') throw new Error('network'); });
  const r = await push.sendToAll(db, { title: 'T', body: 'B' }, wp);
  assert.deepEqual(r, { sent: 1, failed: 1, removed: 1, devices: 3 });
  assert.equal(wp.sent[0].body.url, '/store?tab=scrape');
  assert.equal(wp.sent[0].body.renotify, true, 'a second message with the same tag still alerts');
  assert.equal(wp.sent[0].opts.urgency, 'high', 'high priority, so Android does not hold it back in sleep mode');
  assert.ok(db.calls.some((c) => c.sql.startsWith('DELETE FROM store_push_subscriptions WHERE id') && c.params[0] === 2));
  assert.deepEqual(await push.sendToAll(fakeDb(), { title: 'x', body: 'y' }, wp), { sent: 0, failed: 0, removed: 0, devices: 0 });
});

test('tickReport sends once when due and remembers the date before sending', async () => {
  const db = fakeDb([
    [/FROM store_report_settings/, [{ enabled: 1, send_time: '08:00', timezone: 'Europe/Berlin', lang: 'de', last_sent_date: null }]],
    [/FROM store_push_subscriptions$/, [{ id: 1, endpoint: 'https://a', p256dh: 'p', auth: 'a' }]],
    [/FROM store_push_keys/, [{ public_key: 'PUB', private_key: 'PRIV' }]],
  ]);
  const wp = fakePush();
  const r = await push.tickReport(db, { now: new Date('2026-11-21T09:00:00+01:00'), webpush: wp, buildReport: async () => ({}), notificationText: () => ({ title: 'T', body: 'B' }) });
  assert.equal(r.due, true);
  assert.equal(r.sent, 1);
  const upd = db.calls.findIndex((c) => c.sql.startsWith('UPDATE store_report_settings SET last_sent_date'));
  assert.equal(db.calls[upd].params[0], '2026-11-21');
  assert.ok(upd < db.calls.findIndex((c) => c.sql.startsWith('UPDATE store_push_subscriptions SET last_ok_at')), 'date is stored before the sending');
  const off = fakeDb([[/FROM store_report_settings/, [{ enabled: 1, send_time: '08:00', timezone: 'Europe/Berlin', lang: 'de', last_sent_date: '2026-11-21' }]]]);
  assert.deepEqual(await push.tickReport(off, { now: new Date('2026-11-21T22:00:00+01:00') }), { due: false });
});

test('notificationText is short, in German or English, and shows progress, problems and resources', () => {
  const report = {
    maintainers: { read_24h: 4800, pending: 52000, eta_hours: 260 },
    organizations: { organizations: 310, links: 900, pages_done: 400, pages_total: 1270, eta_hours: 20 },
    trouble: { blocked: 0, failed: 2 },
    resources: { node: { rss_mb: 120, cpu_avg_pct: 1.4 }, host: { load1: 0.8, disk_free_gb: 160 }, db: { size_mb: 900 } },
  };
  const de = notificationText(report, 'de');
  assert.equal(de.title, 'PB Hub · Tagesbericht');
  assert.match(de.body, /Projektverantwortliche: 4\.800 Projekte in 24 Std\. gelesen, noch 52\.000 offen \(rund 10,8 Tage\)/);
  assert.match(de.body, /Probleme in 24 Std\.: 0 Sperren, 2 Fehler/);
  assert.match(de.body, /RAM 120 MB, CPU Ø 1,?\.?4 %/);
  const en = notificationText(report, 'en');
  assert.match(en.body, /Maintainers: 4,800 read in 24 h, 52,000 still open \(about 10\.8 days\)/);
  assert.equal(fmtDays(5, 'de'), '5 Std.');
  assert.equal(fmtDays(null, 'de'), '–');
  assert.ok(de.body.split('\n').length <= 5);
});

test('measure returns plausible numbers for the running process', () => {
  const m = measure();
  assert.ok(m.node_rss_mb > 10);
  assert.ok(m.mem_total_mb > 100 && m.mem_used_mb > 0 && m.mem_used_mb <= m.mem_total_mb);
  assert.ok(m.load1 >= 0);
});
