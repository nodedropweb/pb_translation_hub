'use strict';

/**
 * dataExchange.js — Datenabgleich zwischen Hubs.
 *
 * Ein Hub kann seine inhaltlichen Daten als Paket bereitstellen (je Tabelle eine Datei `*.ndjson.gz` und eine
 * `manifest.json`), ein anderer kann sie von dort holen. Übertragen werden nur Inhalte: keine Konten, E-Mail-Adressen,
 * Schlüssel, Namen von Betreuern, Bewertungen, Nutzungszahlen der Websites, Push-Daten oder Rechtstexte, und auch nicht,
 * wer etwas übersetzt hat.
 *
 * Beim Einlesen gilt:
 *  - Was fehlt, wird ergänzt.
 *  - Was seit dem letzten Einlesen unverändert ist, wird durch den neuen Stand ersetzt.
 *  - Ein neuerer KI-Text ersetzt einen älteren KI-Text.
 *  - Was hier von Hand geschrieben, geändert, freigegeben oder gelöscht wurde, bleibt.
 */

const crypto = require('crypto');
const fs = require('fs-extra');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { once } = require('events');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const axios = require('axios');
const { isLangcode, isMachineName } = require('./security');
const { cleanHtml, cleanText, cleanAlts } = require('./sanitizeContent');

const FORMAT = 1;
const BATCH = 200;
const MAX_FILE_BYTES = 600 * 1024 * 1024;
const MAX_ERRORS = 200;
const DEFAULT_SOURCE = 'https://pb.drupaltutorials.de';

/**
 * key:    Spalten, die einen Eintrag (oder eine Gruppe von Zeilen) benennen
 * item:   weitere Schlüsselspalten innerhalb einer Gruppe (dann wird die Gruppe als Ganzes behandelt)
 * cols:   Inhalt, an dem Änderungen erkannt werden
 * time:   Zeitstempel, der mitreist, aber allein keine Änderung ist ('stamp') bzw. zum Inhalt gehört ('dates')
 * now:    Pflichtspalten ohne Vorgabe, die beim Schreiben die aktuelle Zeit bekommen
 */
const SPECS = [
  { name: 'projects', table: 'projects', key: ['machine_name'], cols: ['title', 'data', 'changed'], policy: 'changed' },
  { name: 'translations', table: 'translations', key: ['machine_name', 'langcode'], cols: ['title', 'summary', 'body', 'screenshot_alts', 'source_hash', 'is_reviewed'], stamp: 'updated_at', policy: 'translation' },
  { name: 'module_docs', table: 'store_module_docs', key: ['machine_name'], cols: ['version', 'short_summary', 'long_summary', 'use_cases', 'keywords', 'source_commit'] },
  { name: 'module_docs_i18n', table: 'store_module_docs_i18n', key: ['machine_name', 'lang'], cols: ['keywords', 'use_cases', 'source'], stamp: 'translated_at', policy: 'docs' },
  { name: 'module_keywords', table: 'store_module_keywords', key: ['machine_name'], item: ['keyword'], cols: [] },
  { name: 'module_requires', table: 'store_module_requires', key: ['machine_name'], item: ['requires_name'], cols: [] },
  { name: 'package_aliases', table: 'store_package_aliases', key: ['package_name'], cols: ['project_name'] },
  { name: 'dependency_state', table: 'store_dependency_state', key: ['machine_name'], cols: ['version', 'status', 'released_at'] },
  { name: 'ecosystem', table: 'store_project_ecosystem', key: ['machine_name'], item: ['target_nid'], cols: [] },
  { name: 'organizations', table: 'store_organizations', key: ['name'], cols: ['nid', 'url', 'logo_url', 'source', 'locked', 'description', 'headquarters', 'homepage_url'] },
  { name: 'project_orgs', table: 'store_project_orgs', key: ['machine_name'], item: ['org'], cols: ['position', 'source'], orgs: true },
  { name: 'project_meta', table: 'store_project_meta', key: ['machine_name'], cols: ['logo_url', 'banner_url', 'license', 'homepage_url', 'docs_url', 'issues_url', 'source_url', 'donate_url', 'demo_url', 'hidden', 'field_sources'] },
  { name: 'project_texts', table: 'store_project_texts', key: ['machine_name', 'langcode'], cols: ['tagline'] },
  { name: 'picks', table: 'store_picks', key: ['machine_name'], cols: ['position', 'banner_url', 'active'] },
  { name: 'pick_texts', table: 'store_pick_texts', key: ['machine_name', 'langcode'], cols: ['headline', 'text'] },
  { name: 'category_texts', table: 'store_category_texts', key: ['category_uuid', 'langcode'], cols: ['description'] },
  { name: 'glossary', table: 'glossary_terms', key: ['lang_code', 'source_word'], item: ['preferred_word'], cols: ['word_forms', 'explanation'] },
  { name: 'ignored_projects', table: 'ignored_projects', key: ['machine_name'], cols: [] },
  { name: 'priority_projects', table: 'priority_projects', key: ['machine_name'], cols: ['list_name'] },
  { name: 'themes', table: 'store_themes', key: ['machine_name'], cols: ['title', 'summary', 'body_text', 'covered', 'revoked', 'maintained', 'active'], dates: { created: 'datetime' }, now: ['seen_at'] },
  { name: 'theme_releases', table: 'store_theme_releases', key: ['machine_name'], cols: ['version', 'status', 'semver_min', 'semver_max', 'released_at'], now: ['checked_at'] },
  { name: 'theme_usage', table: 'store_theme_usage', key: ['machine_name'], cols: ['installs'], now: ['updated_at'] },
  { name: 'install_snapshots', table: 'project_install_snapshots', key: ['machine_name', 'day'], cols: ['installs'], dates: { day: 'date' } },
  { name: 'usage_history', table: 'store_usage_history', key: ['machine_name', 'week_start'], cols: ['installs'], dates: { week_start: 'date' } },
];

const sha = (algo, text) => crypto.createHash(algo).update(text).digest('hex');
const q = (name) => `\`${name}\``;

/** Spalten in der Reihenfolge, in der sie in der Datei stehen (ohne die Schlüsselspalten). */
const rowCols = (spec) => [...(spec.item || []), ...spec.cols, ...Object.keys(spec.dates || {}).filter((c) => !spec.key.includes(c)), ...(spec.stamp ? [spec.stamp] : [])];

/** Ausdruck für SELECT: Zeiten wandern als Zahl (Sekunden) bzw. Datum als Text, unabhängig von Zeitzonen. */
function selectExpr(spec, col, alias = 't') {
  const column = `${alias}.${q(col)}`;
  if (spec.dates?.[col] === 'date') return `DATE_FORMAT(${column}, '%Y-%m-%d') AS ${q(col)}`;
  if (spec.stamp === col || spec.dates?.[col] === 'datetime') return `UNIX_TIMESTAMP(${column}) AS ${q(col)}`;
  return `${column} AS ${q(col)}`;
}

const placeholder = (spec, col) => (spec.stamp === col || spec.dates?.[col] === 'datetime' ? 'FROM_UNIXTIME(?)' : '?');

/** Prüfsumme über den Inhalt einer Gruppe: gleich auf MariaDB und MySQL, ohne den Zeitstempel. */
function contentHash(spec, rows) {
  const cols = rowCols(spec).filter((c) => c !== spec.stamp);
  const list = rows.map((r) => JSON.stringify(cols.map((c) => (r[c] === null || r[c] === undefined ? null : String(r[c])))));
  list.sort();
  return sha('sha256', list.join('\n'));
}

/**
 * Was soll mit einem Eintrag geschehen? Reine Funktion.
 * @returns {'insert'|'update'|'same'|'keep'}
 */
function decide(spec, { local, incoming, state, localIsAi = false }) {
  const next = contentHash(spec, incoming);
  if (!local.length) return state === next ? 'keep' : 'insert'; // hier gelöscht: erst ein neuer Stand bringt es zurück
  const mine = contentHash(spec, local);
  if (mine === next) return 'same';
  if (state && mine === state) return 'update';
  const [a, b] = [local[0], incoming[0]];
  if (spec.policy === 'changed') return Date.parse(b.changed) > Date.parse(a.changed) ? 'update' : 'keep';
  if (spec.policy === 'docs') {
    if (a.source === 'human') return 'keep';
    if (b.source === 'human') return 'update';
    return Number(b.translated_at) > Number(a.translated_at) ? 'update' : 'keep';
  }
  if (spec.policy === 'translation') {
    if (Number(a.is_reviewed) === 1 || !localIsAi) return 'keep';
    return Number(b.updated_at) > Number(a.updated_at) ? 'update' : 'keep';
  }
  return 'keep';
}

const httpOnly = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

/** Eingehende Werte prüfen und säubern; null heißt: diese Gruppe überspringen. */
function sanitize(spec, key, rows) {
  const k = Object.fromEntries(spec.key.map((c, i) => [c, key[i]]));
  if (spec.key.some((c) => typeof k[c] !== 'string' || !k[c])) return null;
  if (k.machine_name !== undefined && !isMachineName(k.machine_name)) return null;
  for (const c of ['langcode', 'lang', 'lang_code']) if (k[c] !== undefined && !isLangcode(k[c])) return null;
  return rows.map((row) => {
    const out = { ...row };
    for (const c of Object.keys(out)) {
      if (out[c] !== null && typeof out[c] === 'object') out[c] = JSON.stringify(out[c]);
      if (/_url$|^url$/.test(c) && out[c] !== null) out[c] = httpOnly(out[c]);
    }
    if (spec.name === 'translations') {
      out.title = cleanText(out.title || '');
      out.summary = cleanHtml(out.summary || '');
      out.body = cleanHtml(out.body || '');
      let alts = {};
      try { alts = JSON.parse(out.screenshot_alts || '{}'); } catch (e) { alts = {}; }
      out.screenshot_alts = JSON.stringify(cleanAlts(alts));
    }
    return out;
  });
}

// ── Bereitstellen ───────────────────────────────────────────────────────────

/** Alle Zeilen einer Tabelle, geordnet, als Strom (die großen Tabellen passen nicht am Stück in den Speicher). */
async function* readTable(db, spec) {
  const cols = rowCols(spec);
  const select = spec.orgs
    ? 't.machine_name, o.name AS `org`, t.position, t.source'
    : [...spec.key, ...cols.filter((c) => !spec.key.includes(c))].map((c) => selectExpr(spec, c)).join(', ');
  const from = spec.orgs ? 'store_project_orgs t JOIN store_organizations o ON o.id = t.org_id' : `${q(spec.table)} t`;
  const order = [...spec.key.map((c) => `t.${q(c)}`), ...(spec.orgs ? ['o.name'] : (spec.item || []).map((c) => `t.${q(c)}`))].join(', ');
  const conn = await db.getConnection();
  let complete = false;
  try {
    yield* conn.connection.query(`SELECT ${select} FROM ${from} ORDER BY ${order}`).stream();
    complete = true;
  } finally {
    // Eine halb gelesene Abfrage macht die Verbindung unbrauchbar.
    if (complete) conn.release(); else conn.destroy();
  }
}

/** Zeilen mit gleichem Schlüssel zusammenfassen. */
async function* groups(spec, rows) {
  const cols = rowCols(spec);
  let current = null;
  for await (const row of rows) {
    const key = spec.key.map((c) => String(row[c]));
    const id = JSON.stringify(key);
    if (!current || current.id !== id) {
      if (current) yield current;
      current = { id, k: key, r: [] };
    }
    current.r.push(cols.map((c) => row[c] ?? null));
  }
  if (current) yield current;
}

async function writeFile(db, spec, dir) {
  const tmp = path.join(dir, `${spec.name}.tmp`);
  const gzip = zlib.createGzip({ level: 6 });
  const done = pipeline(gzip, fs.createWriteStream(tmp));
  let count = 0;
  const write = async (value) => { if (!gzip.write(`${JSON.stringify(value)}\n`)) await once(gzip, 'drain'); };
  await write({ table: spec.name, cols: rowCols(spec) });
  for await (const g of groups(spec, readTable(db, spec))) {
    await write({ k: g.k, r: g.r });
    count += 1;
  }
  gzip.end();
  await done;
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(tmp), hash);
  const sha256 = hash.digest('hex');
  const file = `${spec.name}-${sha256.slice(0, 12)}.ndjson.gz`;
  await fs.move(tmp, path.join(dir, file), { overwrite: true });
  return { name: spec.name, file, sha256, bytes: (await fs.stat(path.join(dir, file))).size, count };
}

let building = null;

/** Das Datenpaket neu erzeugen. Läuft nie zweimal gleichzeitig. */
function build(db, dir, { specs = SPECS, log = console } = {}) {
  building ||= (async () => {
    await fs.ensureDir(dir);
    const files = [];
    for (const spec of specs) files.push(await writeFile(db, spec, dir));
    const previous = await readManifest(dir);
    const manifest = { format: FORMAT, created: new Date().toISOString(), files };
    await fs.writeJson(path.join(dir, 'manifest.tmp'), manifest);
    await fs.move(path.join(dir, 'manifest.tmp'), path.join(dir, 'manifest.json'), { overwrite: true });
    // Die vorige Fassung bleibt noch einen Tag liegen, falls gerade jemand sie lädt.
    const keep = new Set(['manifest.json', ...files.map((f) => f.file), ...((previous && previous.files) || []).map((f) => f.file)]);
    for (const name of await fs.readdir(dir)) if (!keep.has(name)) await fs.remove(path.join(dir, name));
    log.log(`[Abgleich] Datenpaket erzeugt: ${Math.round(files.reduce((s, f) => s + f.bytes, 0) / 1048576)} MB`);
    return manifest;
  })().finally(() => { building = null; });
  return building;
}

const readManifest = (dir) => fs.readJson(path.join(dir, 'manifest.json')).catch(() => null);

// ── Holen ───────────────────────────────────────────────────────────────────

/** Nur https (http nur für den eigenen Rechner). Gibt die Basisadresse ohne Schrägstrich am Ende zurück oder null. */
function sourceUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch (e) { return null; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, '').replace(/\/api$/, '');
}

async function localRows(db, spec, key) {
  const cols = rowCols(spec);
  if (spec.orgs) {
    const [rows] = await db.query('SELECT o.name AS `org`, t.position, t.source FROM store_project_orgs t JOIN store_organizations o ON o.id = t.org_id WHERE t.machine_name = ?', key);
    return rows;
  }
  const where = spec.key.map((c) => `t.${q(c)} = ?`).join(' AND ');
  const [rows] = await db.query(`SELECT ${cols.filter((c) => !spec.key.includes(c)).map((c) => selectExpr(spec, c)).join(', ') || '1 AS present'} FROM ${q(spec.table)} t WHERE ${where}`, key);
  // Schlüsselspalten, die auch Inhalt sind (z. B. der Tag), wieder dazulegen
  return rows.map((r) => ({ ...Object.fromEntries(spec.key.map((c, i) => [c, key[i]])), ...r }));
}

async function insertRow(db, table, values, { upsert = [], now = [], spec }) {
  const cols = Object.keys(values);
  const names = [...cols, ...now].map(q).join(', ');
  const marks = [...cols.map((c) => placeholder(spec, c)), ...now.map(() => 'NOW()')].join(', ');
  const update = upsert.length ? ` ON DUPLICATE KEY UPDATE ${[...upsert, ...now].map((c) => `${q(c)} = VALUES(${q(c)})`).join(', ')}` : '';
  await db.query(`INSERT INTO ${q(table)} (${names}) VALUES (${marks})${update}`, cols.map((c) => values[c]));
}

async function writeGroup(db, spec, key, rows) {
  const keys = Object.fromEntries(spec.key.map((c, i) => [c, key[i]]));
  if (spec.item) {
    const where = spec.key.map((c) => `${q(c)} = ?`).join(' AND ');
    await db.query(`DELETE FROM ${q(spec.table)} WHERE ${where}`, key);
    for (const row of rows) {
      const values = { ...keys, ...row };
      if (spec.orgs) {
        const [[org]] = await db.query('SELECT id FROM store_organizations WHERE name = ?', [row.org]);
        if (!org) continue;
        delete values.org;
        values.org_id = org.id;
      }
      await insertRow(db, spec.table, values, { spec });
    }
    return;
  }
  const values = { ...rows[0], ...keys };
  const upsert = Object.keys(values).filter((c) => !spec.key.includes(c));
  await insertRow(db, spec.table, values, { spec, upsert: upsert.length ? upsert : spec.key, now: spec.now || [] });
}

/** Ist die hiesige Übersetzung unverändert das, was eine KI geliefert hat? */
async function isAiTranslation(db, key, row) {
  const [hit] = await db.query(
    "SELECT 1 FROM translation_suggestions WHERE machine_name = ? AND langcode = ? AND suggestion_type IN ('ai','deepl') AND summary <=> ? AND body <=> ? LIMIT 1",
    [...key, row.summary, row.body]);
  return hit.length > 0;
}

/** Die JSON-Datei, aus der die Schnittstelle die Übersetzung ausliefert. */
async function writeTranslationFile(dir, [machineName, langcode], row) {
  await fs.ensureDir(path.join(dir, langcode));
  await fs.writeJson(path.join(dir, langcode, `${machineName}.json`), {
    machine_name: machineName,
    title: row.title,
    body: { value: row.body, summary: row.summary },
    screenshot_alts: JSON.parse(row.screenshot_alts || '{}'),
    is_reviewed: Number(row.is_reviewed) === 1,
    source_hash: row.source_hash || '',
    updated: Number(row.updated_at) || Math.floor(Date.now() / 1000),
  }, { spaces: 2 });
}

const EMPTY = () => ({ added: 0, updated: 0, same: 0, kept: 0, skipped: 0, errors: 0 });

/** Einen Eintrag (oder eine Gruppe) aus der Datei verarbeiten. */
async function importGroup(db, spec, header, data, { translationsDir, totals }) {
  const known = rowCols(spec);
  // Nur bekannte Spalten übernehmen: Die Namen stammen aus der eigenen Beschreibung, nie aus der Datei.
  const raw = data.r.map((values) => Object.fromEntries(known.map((c) => [c, values[header.indexOf(c)] ?? null])));
  const incoming = sanitize(spec, data.k, raw);
  // Ungültige Namen (es gibt eine Handvoll mit Leerzeichen) werden ausgelassen; das ist kein Fehler des Laufs.
  if (!incoming) { totals.skipped += 1; return; }
  const keyed = incoming.map((r) => ({ ...Object.fromEntries(spec.key.map((c, i) => [c, data.k[i]])), ...r }));
  const id = sha('sha1', JSON.stringify(data.k));
  const local = await localRows(db, spec, data.k);
  const [[seen]] = await db.query('SELECT hash FROM store_exchange_state WHERE kind = ? AND item_key = ?', [spec.name, id]);
  const next = contentHash(spec, keyed);
  const differs = local.length && contentHash(spec, local) !== next;
  const localIsAi = spec.policy === 'translation' && differs ? await isAiTranslation(db, data.k, local[0]) : false;
  const action = decide(spec, { local, incoming: keyed, state: seen?.hash, localIsAi });
  if (action === 'insert' || action === 'update') {
    await writeGroup(db, spec, data.k, incoming);
    if (spec.name === 'translations' && translationsDir) await writeTranslationFile(translationsDir, data.k, incoming[0]);
    totals[action === 'insert' ? 'added' : 'updated'] += 1;
  } else totals[action === 'same' ? 'same' : 'kept'] += 1;
  if (action !== 'keep' && seen?.hash !== next) {
    await db.query('INSERT INTO store_exchange_state (kind, item_key, hash) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE hash = VALUES(hash)', [spec.name, id, next]);
  }
}

/** Eine heruntergeladene Datei einlesen, in Blöcken zu je einer Transaktion. */
async function importFile(db, spec, file, { translationsDir, totals = EMPTY() } = {}) {
  const conn = await db.getConnection();
  let header = null;
  let open = 0;
  try {
    await conn.beginTransaction();
    // Erst hier öffnen: readline darf keine Zeilen liefern, bevor die Schleife zuhört.
    const source = fs.createReadStream(file);
    const gunzip = zlib.createGunzip();
    source.on('error', (e) => gunzip.destroy(e));
    for await (const line of readline.createInterface({ input: source.pipe(gunzip), crlfDelay: Infinity })) {
      if (!line) continue;
      const data = JSON.parse(line);
      if (!header) {
        if (data.table !== spec.name || !Array.isArray(data.cols)) throw new Error(`Datei passt nicht zu ${spec.name}`);
        header = data.cols;
        continue;
      }
      try {
        // Eine Gruppe wird ganz oder gar nicht ersetzt.
        if (spec.item) await conn.query('SAVEPOINT eintrag');
        await importGroup(conn, spec, header, data, { translationsDir, totals });
      } catch (err) {
        if (spec.item) await conn.query('ROLLBACK TO SAVEPOINT eintrag');
        totals.errors += 1;
        if (totals.errors <= 3) console.error(`[Abgleich] ${spec.name} ${JSON.stringify(data.k)}: ${err.message}`);
        if (totals.errors > MAX_ERRORS) throw new Error(`Zu viele Fehler beim Einlesen von ${spec.name}: ${err.message}`);
      }
      if (++open >= BATCH) {
        await conn.commit();
        await conn.beginTransaction();
        open = 0;
      }
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  return totals;
}

const status = { running: false, step: '', done: 0, total: 0 };

const get = (url, options = {}) => axios.get(url, { timeout: 60000, maxRedirects: 0, ...options });

async function download(url, target, expected) {
  const res = await get(url, { responseType: 'stream', timeout: 15 * 60000 });
  const hash = crypto.createHash('sha256');
  let size = 0;
  const check = new Transform({
    transform(chunk, enc, done) {
      size += chunk.length;
      hash.update(chunk);
      done(size > MAX_FILE_BYTES ? new Error('Datei zu groß') : null, chunk);
    },
  });
  await pipeline(res.data, check, fs.createWriteStream(target));
  if (hash.digest('hex') !== expected) throw new Error('Prüfsumme stimmt nicht');
}

/**
 * Alles holen, was sich seit dem letzten Mal geändert hat.
 * @returns {Promise<{at, source, files, added, updated, same, kept, errors, error?}>}
 */
async function pull(db, { source, workDir, translationsDir, specs = SPECS, log = console }) {
  if (status.running) throw new Error('Der Abgleich läuft schon.');
  const base = sourceUrl(source);
  if (!base) throw new Error('Die Adresse muss mit https:// beginnen.');
  Object.assign(status, { running: true, step: 'manifest', done: 0, total: 0 });
  const totals = EMPTY();
  let files = 0;
  try {
    const { data: manifest } = await get(`${base}/api/exchange/manifest`);
    if (manifest?.format !== FORMAT || !Array.isArray(manifest.files)) throw new Error('Dieser Hub liefert kein passendes Datenpaket.');
    await fs.ensureDir(workDir);
    const todo = [];
    for (const spec of specs) {
      const entry = manifest.files.find((f) => f.name === spec.name);
      if (!entry || !/^[a-z0-9_]+-[0-9a-f]{12}\.ndjson\.gz$/.test(entry.file)) continue;
      const id = sha('sha1', `${base} ${spec.name}`);
      const [[seen]] = await db.query("SELECT hash FROM store_exchange_state WHERE kind = '_file' AND item_key = ?", [id]);
      if (seen?.hash !== entry.sha256) todo.push({ spec, entry, id });
    }
    status.total = todo.length;
    for (const { spec, entry, id } of todo) {
      status.step = spec.name;
      const target = path.join(workDir, entry.file);
      try {
        await download(`${base}/api/exchange/files/${entry.file}`, target, entry.sha256);
        const before = totals.errors;
        await importFile(db, spec, target, { translationsDir, totals });
        // Nur eine fehlerfrei gelesene Datei gilt als erledigt; sonst versucht es der nächste Lauf noch einmal.
        if (totals.errors === before) {
          await db.query("INSERT INTO store_exchange_state (kind, item_key, hash) VALUES ('_file', ?, ?) ON DUPLICATE KEY UPDATE hash = VALUES(hash)", [id, entry.sha256]);
        }
      } finally {
        await fs.remove(target);
      }
      files += 1;
      status.done = files;
    }
    log.log(`[Abgleich] ${files} Dateien gelesen: ${totals.added} neu, ${totals.updated} ersetzt, ${totals.kept} behalten, ${totals.errors} Fehler`);
    return { at: new Date().toISOString(), source: base, created: manifest.created, files, ...totals };
  } finally {
    status.running = false;
  }
}

// ── Einstellungen und Zeitplan ──────────────────────────────────────────────

const SETTING_KEYS = { publish: 'exchange_publish', fetch: 'exchange_fetch', source: 'exchange_source' };

async function getSettings(db) {
  const [rows] = await db.query('SELECT setting_key, setting_value FROM site_settings WHERE setting_key IN (?, ?, ?)', Object.values(SETTING_KEYS));
  const map = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  return {
    publish: map[SETTING_KEYS.publish] === '1',
    fetch: map[SETTING_KEYS.fetch] === '1',
    source: map[SETTING_KEYS.source] || process.env.HUB_DATA_SOURCE || DEFAULT_SOURCE,
  };
}

async function saveSettings(db, input) {
  const next = { ...(await getSettings(db)) };
  if (input.publish !== undefined) next.publish = input.publish === true;
  if (input.fetch !== undefined) next.fetch = input.fetch === true;
  if (input.source !== undefined) {
    const url = sourceUrl(input.source);
    if (!url || url.length > 250) throw new Error('Die Adresse muss mit https:// beginnen.');
    next.source = url;
  }
  for (const [name, key] of Object.entries(SETTING_KEYS)) {
    const value = typeof next[name] === 'boolean' ? (next[name] ? '1' : '0') : next[name];
    await db.query('INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [key, value]);
  }
  return next;
}

const dirs = (dataDir) => ({ outDir: path.join(dataDir, 'exchange'), workDir: path.join(dataDir, 'exchange-in'), last: path.join(dataDir, 'exchange-last.json') });

/** Jetzt holen und das Ergebnis merken. Danach wird der Suchindex neu gebaut, wenn sich etwas geändert hat. */
async function run(db, { dataDir, translationsDir, log = console }) {
  const { source } = await getSettings(db);
  const { workDir, last } = dirs(dataDir);
  let result;
  try {
    result = await pull(db, { source, workDir, translationsDir, log });
  } catch (err) {
    if (status.running) throw err;
    const message = err.response ? `Antwort ${err.response.status} vom Ausgangs-Hub` : err.message;
    result = { at: new Date().toISOString(), source, error: message };
    log.error('[Abgleich] Fehlgeschlagen:', message);
  }
  await fs.writeJson(last, result);
  if (result.added || result.updated) require('./storeSearch').rebuildInBackground(db, 'Datenabgleich');
  return result;
}

const STALE_MS = 22 * 3600 * 1000;

/** Jede Stunde nachsehen: Paket älter als einen Tag? Letzter Abgleich älter als einen Tag? */
function start(db, { dataDir, translationsDir, log = console }) {
  const { outDir, last } = dirs(dataDir);
  const check = async () => {
    try {
      const settings = await getSettings(db);
      const old = (at) => !at || Date.now() - Date.parse(at) > STALE_MS;
      if (settings.publish && old((await readManifest(outDir))?.created)) await build(db, outDir, { log });
      if (settings.fetch && !status.running && old((await fs.readJson(last).catch(() => null))?.at)) await run(db, { dataDir, translationsDir, log });
    } catch (err) {
      log.error('[Abgleich] Zeitplan:', err.message);
    }
  };
  setTimeout(check, 3 * 60 * 1000).unref();
  setInterval(check, 3600 * 1000).unref();
}

module.exports = {
  SPECS, DEFAULT_SOURCE, rowCols, contentHash, decide, sanitize, groups, sourceUrl, build, readManifest, importFile, pull, run, start,
  getSettings, saveSettings, dirs, status: () => ({ ...status }),
};
