'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../lib/runControl');
const { chain } = require('../lib/progress');

const order = ['themes', 'organizations', 'maintainers', 'releases'];

test('normalize completes and cleans a stored order', () => {
  assert.deepEqual(c.normalize(null), { order, parallel: 2 });
  assert.deepEqual(c.normalize({ order: ['releases', 'nonsense', 'releases', 'maintainers'], parallel: 1 }), {
    order: ['releases', 'maintainers', 'themes', 'organizations'], parallel: 1,
  });
  assert.equal(c.normalize({ parallel: 7 }).parallel, 2);
});

test('validate wants every run once and one or two at a time', () => {
  assert.deepEqual(c.validate({ order: [...order].reverse(), parallel: '1' }), { order: [...order].reverse(), parallel: 1 });
  assert.throws(() => c.validate({ order: order.slice(1), parallel: 1 }), /every run once/);
  assert.throws(() => c.validate({ order: ['themes', 'themes', 'maintainers', 'releases'], parallel: 1 }), /every run once/);
  assert.throws(() => c.validate({ order, parallel: 3 }), /1 or 2/);
  assert.throws(() => c.validate(null), /every run once/);
});

test('plan follows the order, one run per server', () => {
  const all = [...order];
  assert.deepEqual(c.plan({ order, parallel: 1 }, all), ['themes']);
  assert.deepEqual(c.plan({ order, parallel: 2 }, all), ['themes', 'releases']);
  // Zwei Läufe gegen drupal.org gibt es nie, auch wenn sie oben stehen.
  assert.deepEqual(c.plan({ order, parallel: 2 }, ['organizations', 'maintainers']), ['organizations']);
  assert.deepEqual(c.plan({ order: ['releases', 'maintainers', 'organizations', 'themes'], parallel: 1 }, all), ['releases']);
  // Was fest läuft, behält seinen Platz.
  assert.deepEqual(c.plan({ order, parallel: 1 }, ['organizations'], ['maintainers']), ['maintainers']);
  assert.deepEqual(c.plan({ order, parallel: 2 }, ['organizations', 'releases'], ['maintainers']), ['maintainers', 'releases']);
});

test('restAfter: a stop by hand, a block and errors rest, giving way does not', () => {
  assert.equal(c.restAfter({ stopped: 'yield' }), 0);
  assert.equal(c.restAfter({ stopped: 'time limit' }), 0);
  assert.ok(c.restAfter({ stopped: 'stopped' }) > 0);
  assert.ok(c.restAfter({ stopped: 'blocked' }) > c.restAfter({ stopped: 'errors' }));
  assert.ok(c.restAfter({ idle: true }) > 0);
});

/** Läufe, die erst enden, wenn der Test es sagt oder ihr Tor "aufhören" antwortet. */
function harness(control, work = {}, off = {}) {
  const runners = {};
  const live = {};
  const records = [];
  for (const id of order) {
    runners[id] = {
      hasWork: async () => !!work[id],
      run: (gate, options) => new Promise((resolve) => {
        live[id] = {
          options,
          step: async () => { const why = await gate(); if (why) { delete live[id]; resolve({ steps: 1, stopped: why }); } return why; },
          end: (result = { steps: 1 }) => { delete live[id]; resolve(result); },
        };
      }),
    };
  }
  const controller = c.createController({
    runners,
    getControl: async () => control,
    getSettings: async (id) => ({ kind: id, enabled: !off[id], mode: 'always', delay_seconds: 10, batch: 200 }),
    record: async (id, trigger, startedAt, result) => records.push([id, trigger, result.stopped || null]),
    log: { log() {}, error() {} },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { controller, live, records, work, off, control, settle, running: () => Object.keys(live).sort() };
}

test('the controller starts the top run and lets a lower one give way', async () => {
  const h = harness({ order, parallel: 2 }, { maintainers: true, releases: true });
  let view = await h.controller.tick();
  assert.deepEqual(h.running(), ['maintainers', 'releases']);
  assert.deepEqual(view.map((r) => [r.id, r.state]), [['themes', 'idle'], ['organizations', 'idle'], ['maintainers', 'running'], ['releases', 'running']]);

  h.work.organizations = true;
  view = await h.controller.tick();
  assert.deepEqual(h.running(), ['maintainers', 'releases'], 'the place is not free yet');
  assert.deepEqual(view.find((r) => r.id === 'organizations'), { id: 'organizations', server: 'drupal.org', state: 'next', waits_for: 'maintainers' });
  assert.equal(await h.live.maintainers.step(), 'yield');
  await h.settle();
  await h.controller.tick();
  assert.deepEqual(h.running(), ['organizations', 'releases']);
  assert.deepEqual(h.records, [['maintainers', 'auto', 'yield']], 'the history says why it stopped');
});

test('one at a time: the others wait, switching to one stops the lower run', async () => {
  const control = { order, parallel: 2 };
  const h = harness(control, { organizations: true, maintainers: true, releases: true });
  await h.controller.tick();
  assert.deepEqual(h.running(), ['organizations', 'releases']);
  control.parallel = 1;
  const view = await h.controller.tick();
  assert.equal(await h.live.organizations.step(), null);
  assert.equal(await h.live.releases.step(), 'yield');
  await h.settle();
  assert.deepEqual(h.running(), ['organizations']);
  assert.equal(view.find((r) => r.id === 'maintainers').state, 'next');
});

test('switched off runs stop and do not start', async () => {
  const h = harness({ order, parallel: 1 }, { organizations: true, maintainers: true });
  await h.controller.tick();
  h.off.organizations = true;
  assert.equal(await h.live.organizations.step(), 'disabled');
  await h.settle();
  const view = await h.controller.tick();
  assert.deepEqual(h.running(), ['maintainers']);
  assert.equal(view.find((r) => r.id === 'organizations').state, 'off');
});

test('a run started by hand keeps its place, ignores "off" and can be stopped', async () => {
  const h = harness({ order, parallel: 1 }, { organizations: true }, { maintainers: true });
  assert.equal(await h.controller.startManual('maintainers', { batch: 5 }), 'started');
  assert.equal(h.live.maintainers.options.batch, 5);
  assert.equal(await h.controller.startManual('maintainers'), 'running');
  assert.equal(await h.controller.startManual('organizations'), 'busy');
  await h.controller.tick();
  assert.equal(await h.live.maintainers.step(), null);
  assert.deepEqual(h.running(), ['maintainers']);
  assert.equal(h.controller.stop('maintainers'), true);
  assert.equal(await h.live.maintainers.step(), 'stopped');
  await h.settle();
  assert.equal(h.controller.stop('maintainers'), false);
  assert.deepEqual(h.records, [['maintainers', 'manual', 'stopped']]);
});

test('a run that was stopped rests, so the next one gets its turn', async () => {
  const h = harness({ order, parallel: 1 }, { organizations: true, maintainers: true });
  await h.controller.tick();
  h.live.organizations.end({ steps: 1, stopped: 'errors' });
  await h.settle();
  const view = await h.controller.tick();
  assert.deepEqual(h.running(), ['maintainers']);
  assert.equal(view.find((r) => r.id === 'organizations').state, 'rest');
});

test('chain adds up the time of the runs that come first', () => {
  const own = { organizations: 4, maintainers: 100, releases: 12 };
  assert.deepEqual(chain({ order, parallel: 2 }, own), { themes: 0, organizations: 4, maintainers: 104, releases: 12 });
  assert.deepEqual(chain({ order, parallel: 1 }, own), { themes: 0, organizations: 4, maintainers: 104, releases: 116 });
  assert.deepEqual(chain({ order: ['maintainers', 'themes', 'organizations', 'releases'], parallel: 2 }, own), {
    maintainers: 100, themes: 0, organizations: 104, releases: 12,
  });
});
