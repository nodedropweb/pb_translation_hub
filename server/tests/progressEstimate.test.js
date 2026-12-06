'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateRemainingSeconds } = require('../lib/progressEstimate');

test('uses the assumed time per item until something is done', () => {
  assert.equal(estimateRemainingSeconds({ done: 0, total: 10, elapsedSeconds: 5 }), 300);
  assert.equal(estimateRemainingSeconds({ done: 0, total: 10, elapsedSeconds: 0, defaultSecondsPerItem: 20 }), 200);
});

test('when the first item already takes longer than assumed, that duration is the floor', () => {
  assert.equal(estimateRemainingSeconds({ done: 0, total: 4, elapsedSeconds: 90 }), 360);
  assert.equal(estimateRemainingSeconds({ done: 0, total: 4, elapsedSeconds: 10 }), 120);
});

test('uses the measured pace afterwards', () => {
  // 4 von 10 in 120 s -> 30 s je Eintrag -> 6 offen -> 180 s
  assert.equal(estimateRemainingSeconds({ done: 4, total: 10, elapsedSeconds: 120 }), 180);
  assert.equal(estimateRemainingSeconds({ done: 5, total: 10, elapsedSeconds: 50 }), 50);
});

test('is 0 when finished and null for nonsense', () => {
  assert.equal(estimateRemainingSeconds({ done: 10, total: 10, elapsedSeconds: 99 }), 0);
  assert.equal(estimateRemainingSeconds({ done: 12, total: 10, elapsedSeconds: 99 }), 0);
  assert.equal(estimateRemainingSeconds({ done: 0, total: 0, elapsedSeconds: 1 }), null);
  assert.equal(estimateRemainingSeconds({ done: -1, total: 5, elapsedSeconds: 1 }), null);
  assert.equal(estimateRemainingSeconds({ done: NaN, total: 5, elapsedSeconds: 1 }), null);
});
