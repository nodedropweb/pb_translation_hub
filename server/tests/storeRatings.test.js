'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { normalizeRating, summarize, siteHash, isSiteId, MIN_VOTES } = require('../lib/storeRatings');

const id = crypto.randomUUID();

test('normalizeRating accepts a whole star count, a module name and a v4 id, and stores only the hash', () => {
  const r = normalizeRating({ machine_name: 'metatag', stars: 4, site_id: id });
  assert.equal(r.ok, true);
  assert.equal(r.rating.stars, 4);
  assert.equal(r.rating.site_hash, siteHash(id));
  assert.match(r.rating.site_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(r.rating).includes(id), 'the id itself is not kept');
  assert.equal(siteHash(id.toUpperCase()), siteHash(id), 'case does not make a second site');
});

test('normalizeRating rejects bad input', () => {
  assert.equal(normalizeRating({ machine_name: 'Bad Name', stars: 3, site_id: id }).ok, false);
  for (const stars of [0, 6, 3.5, '4', null, NaN]) assert.equal(normalizeRating({ machine_name: 'a', stars, site_id: id }).ok, false, String(stars));
  assert.equal(normalizeRating({ machine_name: 'a', stars: 3, site_id: 'not-a-uuid' }).ok, false);
  assert.equal(normalizeRating({ machine_name: 'a', stars: 3, site_id: '11111111-1111-1111-1111-111111111111' }).ok, false, 'must be version 4');
  assert.equal(normalizeRating(null).ok, false);
  assert.equal(isSiteId(id), true);
});

test('summarize shows the average only from the minimum number of votes', () => {
  const s = summarize([
    { machine_name: 'few', count: MIN_VOTES - 1, average: 5 },
    { machine_name: 'enough', count: MIN_VOTES, average: 4.26 },
    { machine_name: 'none', count: 0, average: null },
  ]);
  assert.deepEqual(s.few, { count: MIN_VOTES - 1, average: null });
  assert.deepEqual(s.enough, { count: MIN_VOTES, average: 4.3 });
  assert.equal('none' in s, false);
  assert.equal(summarize([{ machine_name: 'x', count: 2, average: 3 }], 2).x.average, 3);
});
