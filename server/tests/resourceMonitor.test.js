'use strict';
const test = require('node:test');
const assert = require('node:assert');
const m = require('../lib/resourceMonitor');

const files = (map) => (file) => (file in map ? map[file] : null);

test('cgroup: Speicher ohne verwerfbaren Dateicache, CPU-Zeit', () => {
  const cg = m.readCgroup(files({
    '/sys/fs/cgroup/memory.current': String(300 * 1048576),
    '/sys/fs/cgroup/memory.stat': `anon 1\ninactive_file ${100 * 1048576}\n`,
    '/sys/fs/cgroup/cpu.stat': 'usage_usec 5000000\nuser_usec 1\n',
  }));
  assert.deepStrictEqual(cg, { memMb: 200, cpuUsec: 5000000 });
  assert.strictEqual(m.readCgroup(files({})), null);
});

test('Netz: alle Schnittstellen außer lo', () => {
  const net = m.readNet(files({ '/proc/net/dev': 'Inter-|\n face |bytes\n    lo: 999 0 0 0 0 0 0 0 999 0\n  eth0: 100 1 0 0 0 0 0 0 40 1\n' }));
  assert.deepStrictEqual(net, { rx: 100, tx: 40 });
});

test('Host-Datei: nur frische und bekannte Bestandteile', () => {
  const body = JSON.stringify({ at: 1000, containers: { db: { mem_mb: 1500, cpu_pct: 2 }, fremd: { mem_mb: 1 } } });
  assert.deepStrictEqual(m.readHost(1000 * 1000 + 60000, () => body), { db: { mem: 1500, cpu: 2 } });
  assert.strictEqual(m.readHost(1000 * 1000 + 600000, () => body), null);
  assert.strictEqual(m.readHost(0, () => null), null);
});

test('Messpunkt, Speichern: Mittel und Spitze je Bestandteil', async () => {
  let usec = 0;
  let rx = 0;
  const mem = [200, 400];
  const deps = (i) => ({ cgroup: () => ({ memMb: mem[i], cpuUsec: usec }), net: () => ({ rx, tx: 0 }), host: () => null });
  m.tick(1000, { ...deps(0) });
  usec = 500000; rx = 10240;
  const p = m.tick(6000, deps(0));
  assert.deepStrictEqual(p.parts.app, { mem: 200, cpu: 10 });
  assert.strictEqual(p.rx_kbs, 2);
  m.tick(11000, deps(1));
  const calls = [];
  await m.store({ execute: async (sql, args) => { calls.push(args); return [[]]; } });
  assert.deepStrictEqual(calls[0].slice(0, 5), ['app', 300, 400, 5, 10]);
});

test('Zusammenfassung und Punkte', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ t: i * 300, component: 'app', mem_avg_mb: i + 1, mem_max_mb: i + 2, cpu_avg_pct: 1, cpu_max_pct: 9, rx_kb: 300, tx_kb: 0 }));
  const s = m.summarize(rows).app;
  assert.deepStrictEqual([s.mem_avg_mb, s.mem_p95_mb, s.mem_max_mb, s.cpu_max_pct], [11, 19, 21, 9]);
  const both = m.summarize([...rows, ...rows.map((r) => ({ ...r, component: 'db' }))]);
  assert.deepStrictEqual([both.total.mem_avg_mb, both.total.mem_max_mb, both.total.samples], [21, 42, 20]);
  const pts = m.toPoints(rows, 3000);
  assert.strictEqual(pts.length, 2);
  assert.deepStrictEqual(pts[0].parts.app, { mem: 6, cpu: 1 });
  assert.strictEqual(pts[0].rx_kbs, 1);
});
