'use strict';

/**
 * Suche für den Store (pb_store): ein eigener Index im Hub statt der Volltextsuche von drupal.org.
 *
 * Warum: Die drupal.org-Suche kennt nur englische Texte, liefert bei "form" 8.600 Treffer in beliebiger Reihenfolge
 * (nach Installzahl sortiert) und braucht 1-2 Sekunden. Hier steht Relevanz vor Beliebtheit: Treffer im Titel und im
 * Kurznamen zählen am meisten, dann die Zusammenfassung, dann der Text; ein genauer Name steht immer oben.
 *
 * Reine Funktionen (Texte, Suchbegriffe) und Datenbankzugriff getrennt, damit sich die Logik mit `node --test` prüfen lässt.
 */

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&nbsp;': ' ' };
const BODY_MAX = 4000;
/** Spalten von store_search_meta, nach denen der Store filtern darf (Parameter covered, maintained, active). */
const FILTER_COLUMNS = ['covered', 'maintained', 'active'];
const agentDocs = require('./agentDocs');
const storeOrgs = require('./storeOrgs');
const storeTopics = require('./storeTopics');
const MIN_TOKEN = 3; // InnoDB-FULLTEXT ignoriert kürzere Wörter
const MAX_TOKENS = 6;
const CHUNK = 500;

/** HTML → Klartext (ohne Tags, Entitäten aufgelöst, Leerraum zusammengezogen), höchstens `max` Zeichen. */
function htmlToText(html, max = BODY_MAX) {
  const text = String(html ?? '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#0?39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * Hängt Anwendungsfälle und Stichwörter (store_module_docs) an den Text, den der Index durchsucht.
 * `extra` ist die Map aus agentDocs.loadSearchTexts(); ohne Eintrag bleibt der Text, wie er ist.
 */
function withDocs(body, extra, machineName) {
  const more = extra && extra.get(machineName);
  return more ? `${body} ${more}` : body;
}

/** Kennung (UUID) des Zielobjekts einer Beziehung der Projekt-Rohdaten, oder ''. */
function relId(node, field) {
  const d = ((node.relationships || {})[field] || {}).data;
  return d && typeof d.id === 'string' ? d.id : '';
}

/**
 * Welche Statuswerte drupal.org als "gepflegt" und "in aktiver Entwicklung" zählt (dieselbe Liste wie der Project Browser).
 * Gibt null zurück, wenn drupal.org nicht antwortet; der Index behält dann die bisherigen Werte.
 */
async function loadFilterSets() {
  try {
    const { drupalGet } = require('./drupalApi'); // erst hier: braucht axios, die reinen Funktionen oben nicht
    const res = await drupalGet('https://www.drupal.org/drupalorg-api/project-browser-filters', { drupal_version: '11.2.0' }, { timeout: 20000, maxRetries: 2 });
    const data = res && res.data;
    if (!data || !Array.isArray(data.maintained) || !Array.isArray(data.active)) return null;
    return { maintained: new Set(data.maintained), active: new Set(data.active) };
  } catch (e) {
    return null;
  }
}

/** Zeile in store_search_meta schreiben; unbekannte Statuswerte (null) überschreiben bekannte nicht. */
async function upsertMeta(conn, doc) {
  await conn.execute(
    `INSERT INTO store_search_meta (machine_name, installs, semver_min, semver_max, revoked, created, covered, maintained, active, built_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE installs = VALUES(installs), semver_min = VALUES(semver_min), semver_max = VALUES(semver_max),
       revoked = VALUES(revoked), created = VALUES(created), covered = VALUES(covered),
       maintained = COALESCE(VALUES(maintained), maintained), active = COALESCE(VALUES(active), active), built_at = NOW()`,
    [doc.machine_name, doc.installs, doc.semver_min, doc.semver_max, doc.revoked, doc.created, doc.covered, doc.maintained, doc.active]);
}

/** Aus der Rohdatei eines Projekts (drupal.org JSON:API) die Suchzeilen bauen. Gibt null zurück, wenn es nicht in den Store gehört. */
function buildDoc(machineName, data, sets = null) {
  const node = typeof data === 'string' ? JSON.parse(data) : data;
  const a = (node && node.attributes) || {};
  if (!node || node.type !== 'node--project_module') return null;
  if (a.status === false || a.field_project_has_releases === false) return null;
  const body = a.body || {};
  const cats = ((node.relationships || {}).field_module_categories || {}).data || [];
  const sum = typeof body.summary === 'string' ? body.summary.trim() : '';
  return {
    machine_name: machineName,
    title: String(a.title || machineName).slice(0, 255),
    name_words: machineName.replace(/[_-]+/g, ' ').slice(0, 255),
    summary: htmlToText(sum, 1000),
    body_text: htmlToText(body.value || '', BODY_MAX),
    installs: Number.isFinite(Number(a.field_active_installs_total)) ? Number(a.field_active_installs_total) : 0,
    semver_min: Number(a.field_core_semver_minimum) || 0,
    semver_max: Number(a.field_core_semver_maximum) || 0,
    revoked: a.field_security_advisory_coverage === 'revoked' ? 1 : 0,
    covered: a.field_security_advisory_coverage === 'covered' ? 1 : 0,
    // Pflege- und Entwicklungsstatus: nur bekannt, wenn die Statuslisten von drupal.org da waren (sonst null).
    maintained: sets ? Number(sets.maintained.has(relId(node, 'field_maintenance_status'))) : null,
    active: sets ? Number(sets.active.has(relId(node, 'field_development_status'))) : null,
    created: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(String(a.created || '')) ? String(a.created).slice(0, 19).replace('T', ' ') : null,
    categories: cats.map((c) => c && c.id).filter((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)),
  };
}

/** Suchbegriffe: Wörter aus Buchstaben und Ziffern, klein geschrieben, höchstens MAX_TOKENS. */
function parseQuery(q) {
  const words = String(q ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const uniq = [...new Set(words)].slice(0, MAX_TOKENS);
  return { words: uniq, long: uniq.filter((w) => w.length >= MIN_TOKEN), short: uniq.filter((w) => w.length < MIN_TOKEN) };
}

/**
 * Boolean-Ausdruck für MariaDB: "and" = alle Wörter müssen vorkommen (jeweils als Wortanfang), "or" = eines genügt.
 */
function booleanQuery(words, mode = 'and') {
  const prefix = mode === 'and' ? '+' : '';
  return words.map((w) => `${prefix}${w}*`).join(' ');
}

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

/**
 * Grober Wortstamm, damit "Formulare" auch "Formular" findet (und "forms" auch "form"). Kein echter Stemmer:
 * Er schneidet nur die häufigsten Endungen ab und lässt mindestens 4 Zeichen stehen. Der Index sucht danach als Wortanfang.
 */
function stem(word, lang = 'en') {
  const suffixes = lang === 'en' ? ['s'] : ['ungen', 'ung', 'en', 'er', 'es', 'e', 'n', 's'];
  for (const suf of suffixes) {
    if (word.length - suf.length >= 4 && word.endsWith(suf) && !word.endsWith('ss')) return word.slice(0, -suf.length);
  }
  return word;
}

let synCache = { at: 0, byLang: {} };

/** Synonyme je Sprache (Suchwort → Wörter), 5 Minuten zwischengespeichert. */
async function loadSynonyms(db) {
  if (Date.now() - synCache.at < 300000) return synCache.byLang;
  const byLang = {};
  try {
    const [rows] = await db.execute('SELECT lang, term, expansion FROM store_search_synonyms');
    for (const r of rows) {
      (byLang[r.lang] ||= {})[String(r.term).toLowerCase()] = String(r.expansion);
    }
  } catch (e) { /* Tabelle fehlt noch: ohne Synonyme suchen */ }
  synCache = { at: Date.now(), byLang };
  return byLang;
}

/** Erweiterungswörter für die Suchwörter (nach Wort und Wortstamm), ohne die Suchwörter selbst. */
function expandWords(words, lang, table = {}) {
  const out = new Set();
  const t = table[lang] || {};
  for (const w of words) {
    const hit = t[w] || t[stem(w, lang)];
    if (hit) hit.toLowerCase().match(/[\p{L}\p{N}_]+/gu)?.forEach((x) => { if (x.length >= MIN_TOKEN && !words.includes(x)) out.add(x); });
  }
  return [...out].slice(0, 12);
}

/** Lädt die Startliste, wenn die Tabelle leer ist. */
async function seedSynonyms(db) {
  const [[{ n }]] = await db.execute('SELECT COUNT(*) AS n FROM store_search_synonyms');
  if (n) return 0;
  const rows = require('./searchSynonymsSeed.json');
  for (const r of rows) {
    await db.execute('INSERT IGNORE INTO store_search_synonyms (lang, term, expansion) VALUES (?, ?, ?)', [r.lang, r.term, r.expansion]);
  }
  synCache.at = 0;
  return rows.length;
}

/**
 * Sucht. Gibt { total, results: [{ machine_name, score }] } zurück.
 *
 * Jedes Suchwort muss vorkommen (als Wortanfang im Index, bei längeren Wörtern auch mitten im Titel oder in der
 * Zusammenfassung: "formular" findet "Kontaktformular"); findet das nichts, genügt eines. Bei einer anderen Sprache als
 * Englisch zählen deren Texte, die englischen suchen mit. Synonyme (z. B. "kontaktformular" → "webform contact form")
 * erweitern die Suche, ohne die genauen Treffer zu verdrängen.
 */
/** Das Datum des neuesten Releases; die Tabellen haben verschiedene Sortierfolgen. */
const RELEASED_JOIN = 'LEFT JOIN store_dependency_state d ON d.machine_name = m.machine_name COLLATE utf8mb4_unicode_ci';
const releasedOf = (row) => (Number(row.released_at) > 0 ? { released: Number(row.released_at) } : {});

/**
 * Bedingung "nur diese Module" (Organisation, Stichwort, oder beides): null ohne Filter, [] wenn keines passt.
 */
async function pickedNames(db, org, topic) {
  const given = (v) => v !== undefined && v !== null && v !== '';
  let names = given(org) ? await storeOrgs.moduleNames(db, org) : null;
  if (given(topic)) {
    const withTopic = await storeTopics.moduleNames(db, topic);
    names = names === null ? withTopic : names.filter((n) => withTopic.includes(n));
  }
  return names;
}

async function search(db, { q, lang = 'en', core = 0, category = '', limit = 24, offset = 0, flags = {}, org = '', topic = '', sort = '' } = {}) {
  // sort=updated: die Treffer nach dem Datum des neuesten Releases statt nach Rang.
  const updated = sort === 'updated';
  const { words } = parseQuery(q);
  if (!words.length) return { total: 0, results: [] };
  limit = Math.min(Math.max(parseInt(limit, 10) || 24, 1), 50);
  offset = Math.max(parseInt(offset, 10) || 0, 0);
  const coreNum = Number(core) || 0;
  const joined = words.join(' ');
  const langs = lang === 'en' ? ['en'] : [lang, 'en'];
  const stems = words.map((w) => stem(w, lang));
  const syn = expandWords(words, lang, await loadSynonyms(db));

  const filters = [];
  const fparams = [];
  const names = await pickedNames(db, org, topic);
  if (names) {
    if (!names.length) return { total: 0, results: [] };
    filters.push(`m.machine_name IN (${names.map(() => '?').join(',')})`);
    fparams.push(...names);
  }
  if (coreNum > 0) { filters.push('m.semver_min <= ? AND m.semver_max >= ?'); fparams.push(coreNum, coreNum); }
  filters.push('m.revoked = 0');
  for (const col of FILTER_COLUMNS) if (flags[col]) filters.push(`m.${col} = 1`);
  if (/^[0-9a-f-]{36}$/i.test(category)) {
    filters.push('EXISTS (SELECT 1 FROM store_search_categories c WHERE c.machine_name = t.machine_name AND c.category_uuid = ?)');
    fparams.push(category);
  }

  // Bedingung je Suchwort
  const wordCond = (st) => {
    const parts = []; const ps = [];
    if (st.length >= MIN_TOKEN && updated) {
      // Nach Datum sortiert zählt kein Rang: dann nur Treffer in Titel, Name oder Zusammenfassung.
      parts.push('MATCH(t.title, t.name_words) AGAINST (? IN BOOLEAN MODE)', 'MATCH(t.summary) AGAINST (? IN BOOLEAN MODE)');
      ps.push(`${st}*`, `${st}*`);
    } else if (st.length >= MIN_TOKEN) {
      parts.push('MATCH(t.title, t.name_words, t.summary, t.body_text) AGAINST (? IN BOOLEAN MODE)');
      ps.push(`${st}*`);
    } else {
      parts.push('t.title LIKE ?', 't.name_words LIKE ?');
      ps.push(`%${escapeLike(st)}%`, `%${escapeLike(st)}%`);
    }
    if (st.length >= 5) {
      parts.push('t.title LIKE ?', 't.summary LIKE ?');
      ps.push(`%${escapeLike(st)}%`, `%${escapeLike(st)}%`);
    }
    return { sql: `(${parts.join(' OR ')})`, ps };
  };

  const langMarks = langs.map(() => '?').join(',');
  const longStems = stems.filter((x) => x.length >= MIN_TOKEN);
  const orBq = booleanQuery(longStems, 'or');
  const synBq = syn.length ? booleanQuery(syn, 'or') : '';

  for (const mode of ['and', 'or']) {
    const conds = stems.map(wordCond);
    const joiner = mode === 'and' ? ' AND ' : ' OR ';
    let cond = `(${conds.map((c) => c.sql).join(joiner)})`;
    const cparams = conds.flatMap((c) => c.ps);
    if (synBq) {
      cond = `(${cond} OR MATCH(t.title, t.name_words) AGAINST (? IN BOOLEAN MODE) OR MATCH(t.summary) AGAINST (? IN BOOLEAN MODE))`;
      cparams.push(synBq, synBq);
    }
    const where = `t.lang IN (${langMarks}) AND ${cond} AND ${filters.join(' AND ')}`;
    const wparams = [...langs, ...cparams, ...fparams];

    const [[{ n }]] = await db.execute(
      `SELECT COUNT(DISTINCT t.machine_name) AS n FROM store_search_text t JOIN store_search_meta m ON m.machine_name = t.machine_name WHERE ${where}`, wparams);
    if (!n && mode === 'and' && stems.length > 1) continue; // erst noch die Oder-Suche versuchen
    if (!n) return { total: 0, results: [] };

    let score = '(0';
    const sparams = [];
    if (longStems.length) {
      score = `(MATCH(t.title, t.name_words) AGAINST (? IN BOOLEAN MODE) * 6
          + MATCH(t.summary) AGAINST (? IN BOOLEAN MODE) * 2
          + MATCH(t.body_text) AGAINST (? IN BOOLEAN MODE)`;
      sparams.push(orBq, orBq, orBq);
    }
    if (synBq) {
      score += ' + MATCH(t.title, t.name_words) AGAINST (? IN BOOLEAN MODE) * 4 + MATCH(t.summary) AGAINST (? IN BOOLEAN MODE) * 1.5';
      sparams.push(synBq, synBq);
      // Ein Modul, das genau so heißt wie eines der Synonyme (z. B. "redirect" für "weiterleitung"), steht oben.
      score += ` + (t.machine_name IN (${syn.map(() => '?').join(',')})) * 45`;
      sparams.push(...syn);
    }
    const nameKey = joined.replace(/ /g, '_');
    const [rows] = await db.execute(
      `SELECT x.machine_name, MAX(x.score) AS score, MAX(x.installs) AS installs${updated ? ', MAX(d.released_at) AS released_at' : ''} FROM (
         SELECT t.machine_name, m.installs,
                ${score}
                  + (t.machine_name = ?) * 60 + (t.machine_name LIKE ?) * 12 + (t.title = ?) * 40 + (t.title LIKE ?) * 8
                  + (t.lang = ?) * 1.5
                  + LOG10(m.installs + 1) * 4) AS score
           FROM store_search_text t JOIN store_search_meta m ON m.machine_name = t.machine_name
          WHERE ${where}
       ) x
       ${updated ? RELEASED_JOIN.replace('m.machine_name', 'x.machine_name') : ''}
       GROUP BY x.machine_name
       ORDER BY ${updated ? 'MAX(d.released_at) DESC, ' : ''}score DESC, installs DESC, x.machine_name ASC
       LIMIT ${limit} OFFSET ${offset}`,
      [...sparams, nameKey, `${escapeLike(nameKey)}%`, joined, `${escapeLike(joined)}%`, langs[0], ...wparams]);
    const results = rows.map((r) => ({ machine_name: r.machine_name, score: Math.round(Number(r.score) * 100) / 100, ...releasedOf(r) }));
    return { total: n, results, ...(updated ? { sort } : {}) };
  }
  return { total: 0, results: [] };
}

/**
 * Liste ohne Suchwort: alle Module der Kategorie (oder alle), für die Drupal-Version `core`, ohne entzogene Sicherheitsabdeckung,
 * sortiert nach Beliebtheit (installs), Anlagedatum (new) oder Titel (az). Entspricht dem, was der Store sonst bei drupal.org
 * erfragt (mehrere Sekunden), kommt hier aber in Millisekunden aus dem Index.
 * @returns {{total: number, results: {machine_name: string, score: number}[]}}
 */
const BROWSE_SORTS = ['popular', 'new', 'az', 'updated'];
async function browse(db, { core = 0, category = '', sort = 'popular', limit = 24, offset = 0, flags = {}, org = '', topic = '' } = {}) {
  limit = Math.min(Math.max(parseInt(limit, 10) || 24, 1), 50);
  offset = Math.max(parseInt(offset, 10) || 0, 0);
  if (!BROWSE_SORTS.includes(sort)) sort = 'popular';
  const coreNum = Number(core) || 0;
  const filters = ['m.revoked = 0'];
  for (const col of FILTER_COLUMNS) if (flags[col]) filters.push(`m.${col} = 1`);
  const params = [];
  const names = await pickedNames(db, org, topic);
  if (names) {
    if (!names.length) return { total: 0, results: [] };
    filters.push(`m.machine_name IN (${names.map(() => '?').join(',')})`);
    params.push(...names);
  }
  if (coreNum > 0) { filters.push('m.semver_min <= ? AND m.semver_max >= ?'); params.push(coreNum, coreNum); }
  if (/^[0-9a-f-]{36}$/i.test(category)) {
    filters.push('EXISTS (SELECT 1 FROM store_search_categories c WHERE c.machine_name = m.machine_name AND c.category_uuid = ?)');
    params.push(category);
  }
  const where = filters.join(' AND ');
  const [[{ n }]] = await db.execute(`SELECT COUNT(*) AS n FROM store_search_meta m WHERE ${where}`, params);
  if (!n) return { total: 0, results: [] };
  const order = {
    popular: 'm.installs DESC, m.machine_name ASC',
    new: 'm.created IS NULL, m.created DESC, m.installs DESC, m.machine_name ASC',
    az: 't.title COLLATE utf8mb4_bin ASC, m.machine_name ASC', // wie drupal.org: nach Zeichencode ("A11Y" vor "A11y", Großbuchstaben vor Kleinbuchstaben)
    updated: 'd.released_at DESC, m.installs DESC, m.machine_name ASC', // ohne bekanntes Release am Ende
  }[sort];
  const join = { az: "JOIN store_search_text t ON t.machine_name = m.machine_name AND t.lang = 'en'", updated: RELEASED_JOIN }[sort] || '';
  const [rows] = await db.execute(
    `SELECT m.machine_name, m.installs${sort === 'updated' ? ', d.released_at' : ''} FROM store_search_meta m ${join} WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params);
  const results = rows.map((r, i) => ({ machine_name: r.machine_name, score: Math.max(0, Number(n) - offset - i), ...releasedOf(r) }));
  // Die Antwort nennt die Sortierung: so merkt das Modul, ob der Hub sie kennt.
  return { total: Number(n), results, ...(sort === 'updated' ? { sort } : {}) };
}

/**
 * Zahl der Module je Kategorie (nur die, die der Store zeigt: Sicherheitsabdeckung nicht entzogen, zur Drupal-Version `core`
 * passend), mit denselben Filtern wie die Liste (flags: covered, maintained, active). Ohne Filter ist es die Zahl, die die
 * Seitenleiste des Stores zeigt; mit Filtern passt sie zu den Treffern einer Kategorie.
 * @returns {Promise<Object<string, number>>} Kategorie-UUID → Zahl
 */
async function categoryCounts(db, { core = 0, flags = {} } = {}) {
  const coreNum = Number(core) || 0;
  const filters = ['m.revoked = 0'];
  const params = [];
  if (coreNum > 0) { filters.push('m.semver_min <= ? AND m.semver_max >= ?'); params.push(coreNum, coreNum); }
  for (const col of FILTER_COLUMNS) if (flags[col]) filters.push(`m.${col} = 1`);
  const [rows] = await db.execute(
    `SELECT c.category_uuid AS uuid, COUNT(*) AS n FROM store_search_categories c
       JOIN store_search_meta m ON m.machine_name = c.machine_name
      WHERE ${filters.join(' AND ')} GROUP BY c.category_uuid`, params);
  return Object.fromEntries(rows.map((r) => [r.uuid, Number(r.n)]));
}

/** Baut den Index neu auf (alle Module auf Englisch, dazu die übersetzten Texte). Läuft in Blöcken; gibt eine Zusammenfassung zurück. */
async function rebuild(db, { log = () => {} } = {}) {
  const started = Date.now();
  let cursor = '';
  let docs = 0;
  const seen = [];
  const filterSets = await loadFilterSets();
  const docsEn = await agentDocs.loadSearchTexts(db);
  for (;;) {
    const [rows] = await db.execute(
      `SELECT machine_name, data FROM projects WHERE machine_name > ? ORDER BY machine_name LIMIT ${CHUNK}`, [cursor]);
    if (!rows.length) break;
    cursor = rows[rows.length - 1].machine_name;
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      for (const r of rows) {
        let doc = null;
        try { doc = buildDoc(r.machine_name, r.data, filterSets); } catch (e) { doc = null; }
        if (!doc) continue;
        seen.push(doc.machine_name);
        await conn.execute(
          `REPLACE INTO store_search_text (machine_name, lang, title, name_words, summary, body_text) VALUES (?, 'en', ?, ?, ?, ?)`,
          [doc.machine_name, doc.title, doc.name_words, doc.summary, withDocs(doc.body_text, docsEn, doc.machine_name)]);
        await upsertMeta(conn, doc);
        await conn.execute('DELETE FROM store_search_categories WHERE machine_name = ?', [doc.machine_name]);
        for (const uuid of doc.categories) {
          await conn.execute('INSERT IGNORE INTO store_search_categories (machine_name, category_uuid) VALUES (?, ?)', [doc.machine_name, uuid]);
        }
        docs += 1;
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    log(`${docs} Module im Index`);
  }
  // Übersetzte Texte (Sprachen mit mindestens 100 Übersetzungen) für die Module, die im Index sind.
  const known = new Set(seen);
  let translated = 0;
  const [langRows] = await db.execute("SELECT langcode FROM translations WHERE COALESCE(body, '') <> '' GROUP BY langcode HAVING COUNT(*) >= 100");
  for (const { langcode } of langRows) {
    const docsLang = await agentDocs.loadSearchTexts(db, langcode);
    let tc = '';
    for (;;) {
      const [rows] = await db.execute(
        `SELECT machine_name, title, summary, body FROM translations WHERE langcode = ? AND machine_name > ? ORDER BY machine_name LIMIT ${CHUNK}`,
        [langcode, tc]);
      if (!rows.length) break;
      tc = rows[rows.length - 1].machine_name;
      // Ein Block pro Transaktion: viele einzelne Schreibvorgänge wären mit den vier FULLTEXT-Indizes sehr langsam.
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        for (const r of rows) {
          if (!known.has(r.machine_name)) continue;
          await conn.execute(
            `REPLACE INTO store_search_text (machine_name, lang, title, name_words, summary, body_text) VALUES (?, ?, ?, ?, ?, ?)`,
            [r.machine_name, langcode, String(r.title || r.machine_name).slice(0, 255), r.machine_name.replace(/[_-]+/g, ' ').slice(0, 255),
              htmlToText(r.summary || '', 1000), withDocs(htmlToText(r.body || '', BODY_MAX), docsLang, r.machine_name)]);
          translated += 1;
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      log(`${docs} Module, ${translated} Übersetzungen im Index`);
    }
  }
  // Was nicht mehr im Store ist, verschwindet aus dem Index.
  await db.execute('DELETE t FROM store_search_text t LEFT JOIN store_search_meta m ON m.machine_name = t.machine_name WHERE m.built_at < DATE_SUB(NOW(), INTERVAL 1 DAY)');
  await db.execute('DELETE FROM store_search_meta WHERE built_at < DATE_SUB(NOW(), INTERVAL 1 DAY)');
  await db.execute('DELETE c FROM store_search_categories c LEFT JOIN store_search_meta m ON m.machine_name = c.machine_name WHERE m.machine_name IS NULL');
  return { modules: docs, translated, seconds: Math.round((Date.now() - started) / 100) / 10 };
}

/**
 * Daten für die Karten in der Trefferliste, im Format von drupal.org (JSON:API), damit das Modul sie ohne weitere
 * Anfrage an drupal.org anzeigen kann. Die Beschreibung wird weggelassen: nur die Zusammenfassung (höchstens 200 Zeichen).
 * Die Detailseite holt ihre Daten wie bisher.
 */
async function cardItems(db, names) {
  if (!names.length) return {};
  const marks = names.map(() => '?').join(',');
  const [rows] = await db.execute(
    `SELECT p.machine_name, p.data, t.summary, t.body_text
       FROM projects p LEFT JOIN store_search_text t ON t.machine_name = p.machine_name COLLATE utf8mb4_unicode_ci AND t.lang = 'en'
      WHERE p.machine_name IN (${marks})`, names);
  const out = {};
  for (const r of rows) {
    let node;
    try { node = typeof r.data === 'string' ? JSON.parse(r.data) : r.data; } catch (e) { continue; }
    const a = (node && node.attributes) || {};
    let summary = (r.summary || '').trim();
    if (!summary) summary = String(r.body_text || '').slice(0, 220).trim();
    out[r.machine_name] = {
      type: node.type,
      id: node.id,
      attributes: {
        title: a.title,
        field_project_machine_name: r.machine_name,
        changed: a.changed,
        drupal_internal__nid: a.drupal_internal__nid,
        field_active_installs_total: a.field_active_installs_total,
        field_composer_namespace: a.field_composer_namespace,
        field_logo_url: a.field_logo_url,
        field_core_semver_minimum: a.field_core_semver_minimum,
        field_core_semver_maximum: a.field_core_semver_maximum,
        field_security_advisory_coverage: a.field_security_advisory_coverage,
        body: { value: '', summary },
      },
      relationships: {
        field_module_categories: ((node.relationships || {}).field_module_categories) || { data: [] },
      },
    };
  }
  return out;
}

/**
 * Nimmt Änderungen seit `since` (ein Zeitpunkt aus der Datenbank) in den Index auf, ohne alles neu zu bauen: geänderte Beschreibungen und Installzahlen
 * (projects) und neue oder geänderte Übersetzungen (translations). So erscheint eine neue Übersetzung nach höchstens
 * ein paar Minuten in der Suche. Entfernte Module und Übersetzungen räumt der nächtliche Neuaufbau auf.
 */
async function refreshChanged(db, since) {
  const out = { modules: 0, translations: 0 };
  const stamp = since;
  // Geänderte Projekte
  const [prows] = await db.execute('SELECT machine_name, data FROM projects WHERE updated_at > ? LIMIT 3000', [stamp]);
  const known = new Set();
  const filterSets = prows.length ? await loadFilterSets() : null;
  const docsNow = await agentDocs.loadSearchTexts(db, null, prows.map((r) => r.machine_name));
  for (const r of prows) {
    let doc = null;
    try { doc = buildDoc(r.machine_name, r.data, filterSets); } catch (e) { doc = null; }
    if (!doc) continue;
    known.add(doc.machine_name);
    await db.execute(
      `REPLACE INTO store_search_text (machine_name, lang, title, name_words, summary, body_text) VALUES (?, 'en', ?, ?, ?, ?)`,
      [doc.machine_name, doc.title, doc.name_words, doc.summary, withDocs(doc.body_text, docsNow, doc.machine_name)]);
    await upsertMeta(db, doc);
    await db.execute('DELETE FROM store_search_categories WHERE machine_name = ?', [doc.machine_name]);
    for (const uuid of doc.categories) {
      await db.execute('INSERT IGNORE INTO store_search_categories (machine_name, category_uuid) VALUES (?, ?)', [doc.machine_name, uuid]);
    }
    out.modules += 1;
  }
  // Neue oder geänderte Übersetzungen (nur Module, die im Index sind)
  const [trows] = await db.execute(
    "SELECT machine_name, langcode, title, summary, body FROM translations WHERE updated_at > ? AND COALESCE(body, '') <> '' LIMIT 3000", [stamp]);
  if (trows.length) {
    const names = [...new Set(trows.map((r) => r.machine_name))];
    const marks = names.map(() => '?').join(',');
    const [mrows] = await db.execute(`SELECT machine_name FROM store_search_meta WHERE machine_name IN (${marks})`, names);
    const inIndex = new Set(mrows.map((r) => r.machine_name));
    const docsByLang = new Map();
    for (const lang of new Set(trows.map((r) => r.langcode))) docsByLang.set(lang, await agentDocs.loadSearchTexts(db, lang, names));
    for (const r of trows) {
      if (!inIndex.has(r.machine_name)) continue;
      await db.execute(
        `REPLACE INTO store_search_text (machine_name, lang, title, name_words, summary, body_text) VALUES (?, ?, ?, ?, ?, ?)`,
        [r.machine_name, r.langcode, String(r.title || r.machine_name).slice(0, 255), r.machine_name.replace(/[_-]+/g, ' ').slice(0, 255),
          htmlToText(r.summary || '', 1000), withDocs(htmlToText(r.body || '', BODY_MAX), docsByLang.get(r.langcode), r.machine_name)]);
      out.translations += 1;
    }
  }
  return out;
}

const state = { running: false, last: null };

/** Baut im Hintergrund neu auf (nie zweimal gleichzeitig). */
async function rebuildInBackground(db, why = 'manuell') {
  if (state.running) return false;
  state.running = true;
  try {
    const r = await rebuild(db);
    state.last = { at: new Date().toISOString(), ...r };
    console.log(`[Suche] Index neu gebaut (${why}): ${r.modules} Module in ${r.seconds} s`);
  } catch (err) {
    state.last = { at: new Date().toISOString(), error: err.message };
    console.error('[Suche] Neuaufbau fehlgeschlagen:', err.message);
  } finally {
    state.running = false;
  }
  return true;
}

/** Zeitplan: beim Start bauen, wenn der Index leer ist, danach einmal am Tag. */
function startScheduler(db, { intervalMs = 24 * 3600 * 1000 } = {}) {
  seedSynonyms(db).then((n) => { if (n) console.log(`[Suche] ${n} Synonyme geladen`); }).catch((err) => console.error('[Suche] Synonyme:', err.message));
  setTimeout(async () => {
    try {
      const [[{ n }]] = await db.execute('SELECT COUNT(*) AS n FROM store_search_meta');
      if (!n) await rebuildInBackground(db, 'leer beim Start');
    } catch (err) { console.error('[Suche] Prüfung beim Start fehlgeschlagen:', err.message); }
  }, 60 * 1000).unref();
  setInterval(() => rebuildInBackground(db, 'täglich'), intervalMs).unref();
  // Alle 10 Minuten die Änderungen seit dem letzten Lauf nachziehen (nie gleichzeitig mit einem Neuaufbau).
  // Die Zeit kommt aus der Datenbank (nicht von Node), damit Zeitzonen nicht stören.
  let lastRefresh = null;
  const dbNow = async () => (await db.execute('SELECT DATE_SUB(NOW(), INTERVAL 5 SECOND) AS t'))[0][0].t;
  setInterval(async () => {
    if (state.running) return;
    const from = lastRefresh || await dbNow();
    try {
      lastRefresh = await dbNow();
      const r = await refreshChanged(db, from);
      if (r.modules || r.translations) console.log(`[Suche] Nachgezogen: ${r.modules} Module, ${r.translations} Übersetzungen`);
    } catch (err) {
      console.error('[Suche] Nachziehen fehlgeschlagen:', err.message);
      lastRefresh = from;
    }
  }, 10 * 60 * 1000).unref();
}

module.exports = {
  browse, BROWSE_SORTS, FILTER_COLUMNS, categoryCounts, withDocs, relId, loadFilterSets,
  htmlToText, buildDoc, parseQuery, booleanQuery, stem, expandWords, seedSynonyms, search, cardItems, refreshChanged, rebuild, rebuildInBackground, startScheduler,
  status: () => ({ ...state }), MIN_TOKEN,
};
