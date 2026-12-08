'use strict';

/**
 * Ressourcenmonitor: Was braucht der Hub über Monate wirklich?
 *
 *  - Hub-App ("app"): alle 5 Sekunden aus den cgroup-Zahlen des eigenen Containers (Arbeitsspeicher ohne verwerfbaren
 *    Dateicache, wie "docker stats"; CPU; Netzverkehr). Läuft so auch in der Cloudron-App, ohne Docker-Rechte.
 *  - Datenbank, LanguageTool, Webserver: nur, wenn ein Skript auf dem Host die Zahlen in data/host-stats/containers.json
 *    ablegt (scripts/container-stats.sh). Der Hub bekommt dafür keinen Zugriff auf Docker.
 *  - Alle 5 Minuten werden Durchschnitt und Spitze gespeichert (Tabelle store_resource_history, 400 Tage), einmal am
 *    Tag der belegte Platz (store_resource_sizes). Die letzten 30 Minuten liegen für die Live-Ansicht im Speicher.
 */

const fs = require('node:fs');
const path = require('node:path');

const TICK_MS = 5000;
const STORE_EVERY_MS = 5 * 60 * 1000;
const SIZES_EVERY_MS = 6 * 60 * 60 * 1000;
const LIVE_POINTS = 360;
const KEEP_DAYS = 400;
const HOST_MAX_AGE_MS = 150 * 1000;
const COMPONENTS = ['app', 'db', 'languagetool', 'client'];
/** Zeitraum → Sekunden und Breite eines Punktes im Diagramm (höchstens etwa 360 Punkte). */
const RANGES = {
  '24h': { seconds: 86400, step: 300 },
  '7d': { seconds: 7 * 86400, step: 1800 },
  '30d': { seconds: 30 * 86400, step: 7200 },
  '90d': { seconds: 90 * 86400, step: 21600 },
};

const DATA_DIR = path.join(__dirname, '../data');
const UPLOADS_DIR = path.join(__dirname, '../uploads');
const HOST_FILE = path.join(DATA_DIR, 'host-stats', 'containers.json');

const MB = 1048576;
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const read = (file) => {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
};

/** cgroup v2: belegter Arbeitsspeicher in MB und verbrauchte CPU-Zeit in Mikrosekunden; null, wenn nicht vorhanden. */
function readCgroup(readFile = read) {
  const current = Number(readFile('/sys/fs/cgroup/memory.current'));
  const usage = /^usage_usec (\d+)/m.exec(readFile('/sys/fs/cgroup/cpu.stat') || '');
  if (!current || !usage) return null;
  const inactive = /^inactive_file (\d+)/m.exec(readFile('/sys/fs/cgroup/memory.stat') || '');
  return { memMb: (current - (inactive ? Number(inactive[1]) : 0)) / MB, cpuUsec: Number(usage[1]) };
}

/** Empfangene und gesendete Bytes aller Netzschnittstellen außer "lo". */
function readNet(readFile = read) {
  let rx = 0;
  let tx = 0;
  for (const line of String(readFile('/proc/net/dev') || '').split('\n')) {
    const [name, rest] = line.split(':');
    if (!rest || name.trim() === 'lo') continue;
    const f = rest.trim().split(/\s+/).map(Number);
    rx += f[0] || 0;
    tx += f[8] || 0;
  }
  return { rx, tx };
}

/** Zahlen des Host-Skripts: { db: {mem, cpu}, … }; null, wenn die Datei fehlt oder veraltet ist. */
function readHost(now = Date.now(), readFile = read, file = HOST_FILE) {
  let json;
  try { json = JSON.parse(readFile(file)); } catch (e) { return null; }
  if (!json || !(now - Number(json.at) * 1000 < HOST_MAX_AGE_MS)) return null;
  const out = {};
  for (const name of COMPONENTS.slice(1)) {
    const c = json.containers && json.containers[name];
    if (c && Number.isFinite(Number(c.mem_mb))) out[name] = { mem: Number(c.mem_mb), cpu: Number(c.cpu_pct) || 0 };
  }
  return out;
}

let last = null;
const live = [];
let bucket = {};

/** Ein Messpunkt. `deps` nur zum Testen. */
function tick(now = Date.now(), deps = {}) {
  const cg = (deps.cgroup || readCgroup)();
  const cpuUsec = cg ? cg.cpuUsec : process.cpuUsage().user + process.cpuUsage().system;
  const mem = cg ? cg.memMb : process.memoryUsage().rss / MB;
  const net = (deps.net || readNet)();
  const prev = last;
  last = { now, cpuUsec, net };
  if (!prev || now <= prev.now) return null; // erst ab dem zweiten Punkt gibt es CPU und Netz
  const secs = (now - prev.now) / 1000;
  const parts = { app: { mem: round(mem), cpu: round(Math.max(0, (cpuUsec - prev.cpuUsec) / (secs * 1e4)), 2) }, ...((deps.host || readHost)(now) || {}) };
  const rx = Math.max(0, net.rx - prev.net.rx);
  const tx = Math.max(0, net.tx - prev.net.tx);
  const point = { t: Math.round(now / 1000), parts, rx_kbs: round(rx / 1024 / secs, 2), tx_kbs: round(tx / 1024 / secs, 2) };
  live.push(point);
  if (live.length > LIVE_POINTS) live.shift();
  for (const [name, v] of Object.entries(parts)) {
    const b = (bucket[name] ||= { n: 0, mem: 0, memMax: 0, cpu: 0, cpuMax: 0, rx: 0, tx: 0 });
    b.n += 1;
    b.mem += v.mem;
    b.cpu += v.cpu;
    b.memMax = Math.max(b.memMax, v.mem);
    b.cpuMax = Math.max(b.cpuMax, v.cpu);
    if (name === 'app') { b.rx += rx; b.tx += tx; }
  }
  return point;
}

/** Den gesammelten Abschnitt speichern und Altes löschen. */
async function store(db) {
  const done = bucket;
  bucket = {};
  for (const [name, b] of Object.entries(done)) {
    await db.execute(
      `INSERT INTO store_resource_history (sampled_at, component, mem_avg_mb, mem_max_mb, cpu_avg_pct, cpu_max_pct, rx_kb, tx_kb)
       VALUES (NOW(), ?, ?, ?, ?, ?, ?, ?)`,
      [name, Math.round(b.mem / b.n), Math.round(b.memMax), round(b.cpu / b.n, 2), round(b.cpuMax, 2),
        name === 'app' ? Math.round(b.rx / 1024) : null, name === 'app' ? Math.round(b.tx / 1024) : null]);
  }
  await db.execute(`DELETE FROM store_resource_history WHERE sampled_at < DATE_SUB(NOW(), INTERVAL ${KEEP_DAYS} DAY)`);
}

/** Größe eines Ordners in Bytes, ohne die Ereignisschleife zu blockieren. */
async function dirSize(dir) {
  let sum = 0;
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sum += await dirSize(p);
    else if (e.isFile()) sum += (await fs.promises.stat(p).catch(() => ({ size: 0 }))).size;
  }
  return sum;
}

async function storeSizes(db) {
  const [[a]] = await db.execute('SELECT COALESCE(SUM(data_length + index_length), 0) AS bytes FROM information_schema.tables WHERE table_schema = DATABASE()');
  const values = [Math.round(Number(a.bytes) / MB), Math.round((await dirSize(DATA_DIR)) / MB), Math.round((await dirSize(UPLOADS_DIR)) / MB)];
  await db.execute(
    `INSERT INTO store_resource_sizes (day, db_mb, files_mb, uploads_mb) VALUES (CURRENT_DATE, ?, ?, ?)
     ON DUPLICATE KEY UPDATE db_mb = VALUES(db_mb), files_mb = VALUES(files_mb), uploads_mb = VALUES(uploads_mb)`, values);
}

/** Wert, unter dem `p` Prozent der Werte liegen (nächster Rang). */
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/** Durchschnitt, 95-%-Wert und Spitze je Bestandteil aus den gespeicherten 5-Minuten-Werten. */
function summarize(rows) {
  const out = {};
  const avg = (list) => list.reduce((s, v) => s + v, 0) / list.length;
  const stats = (own) => {
    const mem = own.map((r) => Number(r.mem_avg_mb));
    const cpu = own.map((r) => Number(r.cpu_avg_pct));
    return {
      samples: own.length,
      mem_avg_mb: Math.round(avg(mem)), mem_p95_mb: percentile(mem, 95), mem_max_mb: Math.max(...own.map((r) => Number(r.mem_max_mb))),
      cpu_avg_pct: round(avg(cpu), 2), cpu_p95_pct: round(percentile(cpu, 95), 2), cpu_max_pct: round(Math.max(...own.map((r) => Number(r.cpu_max_pct))), 1),
    };
  };
  // Zusammen: je 5-Minuten-Abschnitt addiert (die Spitze ist so eher zu hoch als zu niedrig).
  const sums = new Map();
  for (const r of rows) {
    const key = Math.round(Number(r.t) / (STORE_EVERY_MS / 1000));
    const s = sums.get(key) || sums.set(key, { mem_avg_mb: 0, mem_max_mb: 0, cpu_avg_pct: 0, cpu_max_pct: 0 }).get(key);
    for (const f of Object.keys(s)) s[f] += Number(r[f]);
  }
  for (const name of COMPONENTS) {
    const own = rows.filter((r) => r.component === name);
    if (own.length) out[name] = stats(own);
  }
  if (sums.size) out.total = stats([...sums.values()]);
  return out;
}

/** Zeilen zu Punkten fester Breite zusammenfassen: Speicher und CPU als Mittel, Netz als KB je Sekunde. */
function toPoints(rows, step) {
  const buckets = new Map();
  for (const r of rows) {
    const t = Math.floor(Number(r.t) / step) * step;
    const b = buckets.get(t) || buckets.set(t, { t, parts: {}, rx: 0, tx: 0, netRows: 0 }).get(t);
    const p = (b.parts[r.component] ||= { n: 0, mem: 0, cpu: 0 });
    p.n += 1;
    p.mem += Number(r.mem_avg_mb);
    p.cpu += Number(r.cpu_avg_pct);
    if (r.rx_kb != null) { b.rx += Number(r.rx_kb); b.tx += Number(r.tx_kb); b.netRows += 1; }
  }
  const seconds = STORE_EVERY_MS / 1000;
  return [...buckets.values()].sort((a, b) => a.t - b.t).map((b) => ({
    t: b.t,
    parts: Object.fromEntries(Object.entries(b.parts).map(([name, p]) => [name, { mem: Math.round(p.mem / p.n), cpu: round(p.cpu / p.n, 2) }])),
    rx_kbs: b.netRows ? round(b.rx / (b.netRows * seconds), 2) : null,
    tx_kbs: b.netRows ? round(b.tx / (b.netRows * seconds), 2) : null,
  }));
}

/** Alles für die Ansicht. `range`: 'live' oder ein Schlüssel von RANGES. */
async function overview(db, range) {
  const key = range === 'live' || RANGES[range] ? range : '24h';
  const { seconds, step } = RANGES[key] || RANGES['24h'];
  const [rows] = await db.execute(
    `SELECT UNIX_TIMESTAMP(sampled_at) AS t, component, mem_avg_mb, mem_max_mb, cpu_avg_pct, cpu_max_pct, rx_kb, tx_kb
       FROM store_resource_history WHERE sampled_at > DATE_SUB(NOW(), INTERVAL ${seconds} SECOND)`);
  const [[first]] = await db.execute('SELECT UNIX_TIMESTAMP(MIN(sampled_at)) AS t FROM store_resource_history');
  const [sizes] = await db.execute(
    `SELECT UNIX_TIMESTAMP(day) AS t, db_mb, files_mb, uploads_mb FROM store_resource_sizes
      WHERE day > DATE_SUB(CURRENT_DATE, INTERVAL ${Math.max(90, Math.ceil(seconds / 86400))} DAY) ORDER BY day`);
  return {
    range: key,
    since: first && first.t ? Number(first.t) : null,
    cgroup: !!readCgroup(),
    points: key === 'live' ? live : toPoints(rows, step),
    summary: summarize(rows),
    sizes: sizes.map((s) => ({ t: Number(s.t), db_mb: Number(s.db_mb), files_mb: Number(s.files_mb), uploads_mb: Number(s.uploads_mb) })),
  };
}

function start(db, log = console) {
  let stored = Date.now();
  let sized = 0;
  let busy = false;
  tick();
  setInterval(async () => {
    try {
      tick();
      if (busy) return;
      busy = true;
      if (Date.now() - stored >= STORE_EVERY_MS) { stored = Date.now(); await store(db); }
      if (Date.now() - sized >= SIZES_EVERY_MS) { sized = Date.now(); await storeSizes(db); }
      busy = false;
    } catch (err) {
      busy = false;
      log.error('[Ressourcen] Fehler:', err.message);
    }
  }, TICK_MS).unref();
}

module.exports = { readCgroup, readNet, readHost, tick, store, storeSizes, percentile, summarize, toPoints, overview, start, RANGES, COMPONENTS };
