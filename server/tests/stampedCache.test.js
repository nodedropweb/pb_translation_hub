'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStampedCache } = require('../lib/stampedCache');

test('an entry counts only while the stamp is the same and the time has not run out', () => {
  let now = 1000;
  const cache = createStampedCache(60000, () => now);
  assert.equal(cache.get('de|', 'A'), null);
  cache.set('de|', 'A', { review: 3 });
  assert.deepEqual(cache.get('de|', 'A'), { review: 3 });
  assert.equal(cache.get('de|', 'B'), null, 'something was saved or approved: the count is read again at once');
  assert.equal(cache.get('en|', 'A'), null, 'another key');
  now += 59999;
  assert.deepEqual(cache.get('de|', 'A'), { review: 3 });
  now += 2;
  assert.equal(cache.get('de|', 'A'), null, 'the time is only the upper limit');
});

test('without a stamp (check failed) nothing is answered from the cache', () => {
  const cache = createStampedCache(60000);
  cache.set('k', '', { x: 1 });
  assert.equal(cache.get('k', ''), null);
  cache.set('k', 'S', { x: 1 });
  assert.equal(cache.get('k', ''), null);
});
