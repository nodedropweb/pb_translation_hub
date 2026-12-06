'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseUsageHistory, parseWeekLabel, growthPercent } = require('../lib/usageHistory');

const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'usage-token.html'), 'utf8');

test('liest die Wochentabelle, neueste Woche zuerst', () => {
  const rows = parseUsageHistory(html);
  assert.strictEqual(rows.length, 8);
  assert.deepStrictEqual(rows[0], { week_start: '2026-11-08', installs: 531667 });
  assert.deepStrictEqual(rows[1], { week_start: '2026-11-01', installs: 558731 });
});

test('Wochenbezeichnungen mit st/nd/rd/th', () => {
  assert.strictEqual(parseWeekLabel('October 2nd, 2026'), '2026-10-02');
  assert.strictEqual(parseWeekLabel('March 23rd, 2026'), '2026-03-23');
  assert.strictEqual(parseWeekLabel('Smarch 1st, 2026'), null);
});

test('geänderte Seite ergibt eine leere Liste', () => {
  assert.deepStrictEqual(parseUsageHistory('<html>nichts</html>'), []);
  assert.deepStrictEqual(parseUsageHistory(null), []);
});

test('Zuwachs in Prozent', () => {
  const h = [{ installs: 110 }, { installs: 105 }, { installs: 102 }, { installs: 101 }, { installs: 100 }];
  assert.strictEqual(growthPercent(h, 4), 10);
  assert.strictEqual(growthPercent(h.slice(0, 3), 4), null);
});
