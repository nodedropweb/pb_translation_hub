'use strict';

/**
 * Misst, wie viel der Hub verbraucht, und merkt sich alle 5 Minuten einen Wert (14 Tage lang, Tabelle store_resource_samples).
 * Alles aus dem Server-Prozess heraus, ohne Zugriff auf Docker:
 *  - Node-Prozess des Hubs: Arbeitsspeicher (RSS), CPU in Prozent eines Kerns, Verzögerung der Ereignisschleife (p99).
 *  - Rechner (so wie der Container ihn sieht): Last, belegter und gesamter Arbeitsspeicher, freier Plattenplatz.
 *  - Datenbank: Größe der Tabellen, offene Verbindungen.
 * Nicht erfasst werden der Speicher der Datenbank- und LanguageTool-Container selbst (dafür braucht es Docker-Rechte).
 */

const fs = require('node:fs');
const os = require('node:os');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const KEEP_DAYS = 14;
let loop = null;
let lastCpu = null;

const mb = (bytes) => Math.round(bytes / 1048576);

/** Arbeitsspeicher des Rechners aus /proc/meminfo (MemAvailable zählt Zwischenspeicher als frei); Rückfall: os. */
function readMemory() {
  try {
    const text = fs.readFileSync('/proc/meminfo', 'utf8');
    const get = (key) => Number((new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text) || [])[1]) * 1024;
    const total = get('MemTotal');
    const available = get('MemAvailable');
    if (total > 0 && available >= 0) return { total, used: total - available };
  } catch (e) { /* weiter */ }
  return { total: os.totalmem(), used: os.totalmem() - os.freemem() };
}

function readDisk(path = '/app') {
  try {
    const s = fs.statfsSync(path);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch (e) { return { total: 0, free: 0 }; }
}

/** Ein Messwert (ohne Datenbank). `cpuPct` ist der Durchschnitt seit dem letzten Aufruf. */
function measure(now = Date.now()) {
  if (!loop) { loop = monitorEventLoopDelay({ resolution: 20 }); loop.enable(); }
  const cpu = process.cpuUsage();
  let cpuPct = 0;
  if (lastCpu) {
    const elapsedMicros = (now - lastCpu.at) * 1000;
    if (elapsedMicros > 0) cpuPct = ((cpu.user + cpu.system - lastCpu.user - lastCpu.system) / elapsedMicros) * 100;
  }
  lastCpu = { at: now, user: cpu.user, system: cpu.system };
  const p99 = loop.count ? loop.percentile(99) / 1e6 : 0;
  loop.reset();
  const mem = readMemory();
  const disk = readDisk();
  return {
    node_rss_mb: mb(process.memoryUsage().rss),
    node_cpu_pct: Math.max(0, Math.round(cpuPct * 100) / 100),
    loop_p99_ms: Math.round(p99 * 100) / 100,
    load1: Math.round(os.loadavg()[0] * 100) / 100,
    mem_used_mb: mb(mem.used),
    mem_total_mb: mb(mem.total),
    disk_free_gb: Math.round((disk.free / 1073741824) * 10) / 10,
    disk_total_gb: Math.round((disk.total / 1073741824) * 10) / 10,
  };
}

/** Datenbankgröße und Verbindungen. */
async function measureDb(db) {
  let size = 0;
  let threads = 0;
  try {
    const [[a]] = await db.execute('SELECT COALESCE(SUM(data_length + index_length), 0) AS bytes FROM information_schema.tables WHERE table_schema = DATABASE()');
    size = mb(Number(a.bytes) || 0);
    const [rows] = await db.execute("SHOW GLOBAL STATUS LIKE 'Threads_connected'");
    threads = Number(rows[0] && (rows[0].Value ?? rows[0].value)) || 0;
  } catch (e) { /* ohne Datenbankwerte */ }
  return { db_size_mb: size, db_threads: threads };
}

async function sample(db) {
  const m = { ...measure(), ...(await measureDb(db)) };
  await db.execute(
    `INSERT INTO store_resource_samples (sampled_at, node_rss_mb, node_cpu_pct, loop_p99_ms, load1, mem_used_mb, mem_total_mb, disk_free_gb, disk_total_gb, db_size_mb, db_threads)
     VALUES (NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.node_rss_mb, m.node_cpu_pct, m.loop_p99_ms, m.load1, m.mem_used_mb, m.mem_total_mb, m.disk_free_gb, m.disk_total_gb, m.db_size_mb, m.db_threads],
  );
  await db.execute('DELETE FROM store_resource_samples WHERE sampled_at < DATE_SUB(NOW(), INTERVAL ? DAY)', [KEEP_DAYS]);
  return m;
}

/** Durchschnitt und Spitze der letzten `hours` Stunden, dazu der neueste Wert. */
async function summarize(db, hours = 24) {
  const [[agg]] = await db.execute(
    `SELECT COUNT(*) AS n, AVG(node_rss_mb) AS rss_avg, MAX(node_rss_mb) AS rss_max, AVG(node_cpu_pct) AS cpu_avg, MAX(node_cpu_pct) AS cpu_max,
            MAX(loop_p99_ms) AS loop_max, AVG(load1) AS load_avg, MAX(load1) AS load_max, MAX(mem_used_mb) AS mem_max,
            MIN(disk_free_gb) AS disk_free_min
       FROM store_resource_samples WHERE sampled_at > DATE_SUB(NOW(), INTERVAL ? HOUR)`,
    [hours],
  );
  const [latestRows] = await db.execute('SELECT * FROM store_resource_samples ORDER BY id DESC LIMIT 1');
  const latest = latestRows[0] || null;
  const num = (v, d = 1) => (v == null ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);
  return {
    samples: Number(agg.n) || 0,
    hours,
    cpu_cores: os.cpus().length,
    node: { rss_mb: latest ? Number(latest.node_rss_mb) : null, rss_avg_mb: num(agg.rss_avg, 0), rss_max_mb: num(agg.rss_max, 0), cpu_pct: latest ? Number(latest.node_cpu_pct) : null, cpu_avg_pct: num(agg.cpu_avg, 2), cpu_max_pct: num(agg.cpu_max, 1), loop_p99_max_ms: num(agg.loop_max, 1) },
    host: { load1: latest ? Number(latest.load1) : null, load_avg: num(agg.load_avg, 2), load_max: num(agg.load_max, 2), mem_used_mb: latest ? Number(latest.mem_used_mb) : null, mem_total_mb: latest ? Number(latest.mem_total_mb) : null, mem_max_mb: num(agg.mem_max, 0), disk_free_gb: latest ? Number(latest.disk_free_gb) : null, disk_total_gb: latest ? Number(latest.disk_total_gb) : null, disk_free_min_gb: num(agg.disk_free_min, 1) },
    db: { size_mb: latest ? Number(latest.db_size_mb) : null, threads: latest ? Number(latest.db_threads) : null },
  };
}

module.exports = { measure, measureDb, sample, summarize, readMemory, KEEP_DAYS };
