'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { tierOf, percent, rankByGap } = require('../lib/auditDashboard');

test('Rangstufen', () => {
  assert.strictEqual(tierOf(1), 'top50');
  assert.strictEqual(tierOf(50), 'top50');
  assert.strictEqual(tierOf(51), 'top250');
  assert.strictEqual(tierOf(1000), 'top1000');
  assert.strictEqual(tierOf(5001), 'rest');
});

test('Prozent', () => {
  assert.strictEqual(percent(0, 0), 0);
  assert.strictEqual(percent(1, 3), 33);
  assert.strictEqual(percent(729, 750), 97);
});

test('Kategorien mit dem größten Rückstand zuerst', () => {
  const r = rankByGap([{ uuid: 'b', total: 10, translated: 9 }, { uuid: 'a', total: 100, translated: 50 }, { uuid: 'c', total: 10, translated: 9 }]);
  assert.deepStrictEqual(r.map((x) => x.uuid), ['a', 'b', 'c']);
});
