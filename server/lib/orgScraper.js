'use strict';

/**
 * Holt die Unterstützer-Organisationen aller Projekte von drupal.org (für pb_store, siehe STORE_DATA.md).
 *
 * Quelle: die öffentliche Schnittstelle api-d7, kein Seiten-Scraping. Es gibt drei Schritte, jeder mit der Pause von
 * mindestens 10 Sekunden zwischen zwei Abrufen (Crawl-delay der robots.txt) und demselben ehrlichen User-Agent:
 *  1. Listen: node.json?type=project_…&limit=50 liefert je Abruf 50 Projekte samt Verweisen auf ihre Organisations-Einträge.
 *     Ein Durchlauf über alle Projekte braucht etwa 1.300 Abrufe; der Stand (Seite je Typ) wird gespeichert und ist nach
 *     einem Neustart fortsetzbar. Nach 7 Tagen beginnt ein neuer Durchlauf.
 *  2. Einträge: field_collection_item/<id>.json nennt die Organisation (Knotennummer). Nur Einträge, die es gibt.
 *  3. Organisationen: node/<nid>.json (Name, Adresse, Logo-Datei) und file/<fid>.json (Adresse des Logos), je Organisation
 *     einmal und danach alle 30 Tage. Nur Verweise, keine Bild-Kopien.
 * Aus denselben Listen kommt ohne weitere Abrufe, welchen Projekten die Betreuer ein Projekt zuordnen
 * (field_project_ecosystem, Tabelle store_project_ecosystem; für "Erweiterungen" im Store) und wie viele Websites ein
 * Theme nutzen. Die Liste der Themes liest der Theme-Lauf wöchentlich auch allein (runThemeUsage), gleicher Stand.
 * Von Hand gepflegte Organisationen und Verweise eines Projekts werden nie angefasst. Wird der Hub gebremst (429/403),
 * wartet er mit wachsender Pause (15 Minuten bis 6 Stunden). An/aus, Zeitfenster und Pause stehen im Store-Bereich unter "Läufe" (lib/scrapeSettings.js).
 */

const API = 'https://www.drupal.org/api-d7';
const TYPES = ['project_module', 'project_theme', 'project_distribution', 'project_core', 'project_theme_engine', 'project_drupalorg', 'project_general', 'project_translation'];
const PAGE_SIZE = 50;
const MIN_DELAY_MS = 10000;
const SWEEP_EVERY_DAYS = 7;
const ORG_RECHECK_DAYS = 30;
/** So lange wird eine Organisation, die drupal.org nicht öffentlich zeigt, nicht erneut abgefragt. */
const ORG_UNAVAILABLE_DAYS = 7;
const BLOCK_PAUSE_MIN_MS = 15 * 60 * 1000;
const BLOCK_PAUSE_MAX_MS = 6 * 60 * 60 * 1000;
const FILES_PREFIX = 'https://www.drupal.org/files/';
const THEME_TYPE = 'project_theme';
/** store_scan_state: wann die Zahl der Websites aller Themes zuletzt vollständig gelesen war. */
const THEME_USAGE_READ = 'theme_usage_read';

const isCancel = (err) => !!err && (err.code === 'ERR_CANCELED' || err.name === 'CanceledError' || err.name === 'AbortError');
const refId = (ref) => {
  const id = ref && typeof ref === 'object' ? Number(ref.id) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
};
const httpsUrl = (u, prefix) => (typeof u === 'string' && u.startsWith(prefix || 'https://www.drupal.org/') && u.length <= 500 ? u : null);

let running = false;
let lastRun = null;
let progress = null;
let pause = null;
let stopController = null;

const ECOSYSTEM_MAX = 50;

/** Zahl der Websites aus "project_usage" (je Release-Zweig eine Zahl); null, wenn die Antwort das Feld nicht enthält. */
function usageOf(value) {
  if (Array.isArray(value)) return value.length ? null : 0; // drupal.org schreibt ein leeres Verzeichnis als []
  if (!value || typeof value !== 'object') return null;
  return Object.values(value).reduce((sum, v) => sum + (Math.max(0, Math.floor(Number(v))) || 0), 0);
}

/**
 * Eine Seite der Projektliste: je Projekt Knotennummer, Kennung, die Nummern der Organisations-Einträge und die der
 * Projekte, denen die Betreuer es zuordnen (null, wenn die Antwort das Feld nicht enthält). Bei Themes dazu die Zahl der
 * Websites (`usage`); bei Modulen nennt sie schon die Projektliste der JSON:API.
 */
function parseListPage(json) {
  const list = json && Array.isArray(json.list) ? json.list : null;
  if (!list) return null;
  const out = [];
  for (const n of list) {
    const nid = Number(n && n.nid);
    const name = n && typeof n.field_project_machine_name === 'string' ? n.field_project_machine_name : '';
    if (!Number.isInteger(nid) || nid <= 0 || !/^[a-z0-9_]{1,64}$/.test(name)) continue;
    const items = Array.isArray(n.field_supporting_organizations) ? n.field_supporting_organizations.map(refId).filter(Boolean) : [];
    const related = n.field_project_ecosystem;
    const ecosystem = Array.isArray(related) ? [...new Set(related.map(refId).filter((id) => id && id !== nid))].slice(0, ECOSYSTEM_MAX) : null;
    const usage = n.type === 'project_theme' ? usageOf(n.project_usage) : null;
    out.push({ nid, machine_name: name, items: [...new Set(items)], ecosystem, ...(usage === null ? {} : { usage }) });
  }
  return out;
}

const DESCRIPTION_MAX = 900;

/** HTML in reinen Text: Tags weg, Entitäten decodiert, Leerraum geglättet. */
function htmlToText(html) {
  return String(html || '')
    .replace(/<\/(p|h[1-6]|li|ul|ol|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d{1,6}|#x[0-9a-f]{1,5}|[a-z]{2,8});/gi, (m, e) => {
      const named = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', hellip: '…', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 31 && code < 0x110000 ? String.fromCodePoint(code) : '';
      }
      return Object.prototype.hasOwnProperty.call(named, e) ? named[e] : m;
    })
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** Kurzbeschreibung: der Teil des Textes bis zur Rubrik "History", als reiner Text, am Satzende gekürzt. */
function descriptionFrom(json) {
  const body = json && json.body && typeof json.body === 'object' ? json.body.value : '';
  const head = String(body || '').split(/<h[2-4][^>]*>\s*History\b/i)[0];
  let text = htmlToText(head).replace(/^Mission\s*\n/i, '');
  if (!text) return null;
  if (text.length > DESCRIPTION_MAX) {
    const cut = text.slice(0, DESCRIPTION_MAX);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
    text = end > 300 ? cut.slice(0, end + 1) : `${cut.trimEnd()} …`;
  }
  return text;
}

/** Organisations-Knoten: Name, Adresse, Nummer der Logo-Datei, Profilfelder. */
function parseOrgNode(json) {
  if (!json || typeof json !== 'object' || json.type !== 'organization') return null;
  const title = typeof json.title === 'string' ? json.title.trim() : '';
  if (!title || title.length > 190) return null;
  const logo = json.field_logo && typeof json.field_logo === 'object' ? json.field_logo : null;
  const hq = typeof json.field_organization_headquarters === 'string' ? json.field_organization_headquarters.trim() : '';
  const link = json.field_link && typeof json.field_link === 'object' ? json.field_link.url : null;
  return {
    name: title,
    url: httpsUrl(json.url),
    logo_fid: logo ? refId(logo.file) : null,
    description: descriptionFrom(json),
    headquarters: hq && hq.length <= 190 ? hq : null,
    homepage_url: typeof link === 'string' && /^https:\/\//.test(link) && link.length <= 500 ? link : null,
  };
}

const delayFrom = (ms) => Math.max(Number(ms) || MIN_DELAY_MS, MIN_DELAY_MS);

async function getState(db, name) {
  const [rows] = await db.execute('SELECT value, updated_at FROM store_org_state WHERE name = ?', [name]);
  return rows[0] || null;
}
async function setState(db, name, value) {
  await db.execute(
    'INSERT INTO store_org_state (name, value, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = NOW()',
    [name, String(value).slice(0, 200)],
  );
}

/** Letzte Seite einer Liste aus dem Verweis "last" (…&page=1139), sonst null. */
function parseLastPage(json) {
  const m = json && typeof json.last === 'string' ? /[?&]page=(\d+)/.exec(json.last) : null;
  return m ? Number(m[1]) : null;
}

/** Welcher Durchlauf ist dran? { type, page } oder null, wenn alle Typen frisch sind. */
async function nextSweep(db) {
  for (const type of TYPES) {
    const st = await getState(db, `sweep:${type}`);
    if (!st) return { type, page: 0 };
    let v;
    try { v = JSON.parse(st.value); } catch (e) { v = { page: 0 }; }
    if (v.done) {
      const [[age]] = await db.execute('SELECT (? < DATE_SUB(NOW(), INTERVAL ? DAY)) AS old', [st.updated_at, SWEEP_EVERY_DAYS]);
      if (!Number(age.old)) continue;
      return { type, page: 0 };
    }
    return { type, page: Number(v.page) || 0 };
  }
  return null;
}

/** Verweise der Projekte neu schreiben (nur automatisch angelegte, nur Projekte ohne von Hand gesetzte Organisationen). */
async function rebuildLinks(db) {
  await db.execute(
    `DELETE po FROM store_project_orgs po
       JOIN store_scrape_log l ON l.machine_name = po.machine_name AND l.kind = 'orgs'
      WHERE po.source = 'scraped'
        AND NOT EXISTS (SELECT 1 FROM store_org_items i JOIN store_organizations o ON o.nid = i.org_nid
                         WHERE i.machine_name = po.machine_name AND i.status = 'ok' AND o.id = po.org_id)`,
  );
  await db.execute(
    `INSERT IGNORE INTO store_project_orgs (machine_name, org_id, position, source)
     SELECT i.machine_name, o.id, i.position, 'scraped'
       FROM store_org_items i
       JOIN store_organizations o ON o.nid = i.org_nid
       JOIN store_scrape_log l ON l.machine_name = i.machine_name AND l.kind = 'orgs'
      WHERE i.status = 'ok'
        AND NOT EXISTS (SELECT 1 FROM store_project_orgs m WHERE m.machine_name = i.machine_name AND m.source = 'manual')`,
  );
}

/** Eine Seite der Liste verarbeiten: Einträge merken, Projekte als gelesen vermerken. */
async function processListPage(db, entries) {
  if (!entries.length) return;
  const marks = entries.map(() => '?').join(', ');
  const [known] = await db.execute(`SELECT machine_name FROM projects WHERE machine_name IN (${marks})`, entries.map((e) => e.machine_name));
  const inHub = new Set(known.map((r) => r.machine_name));
  for (const e of entries) {
    // Auch für Themes, die der Hub noch nicht kennt: Der tägliche Theme-Abgleich holt sie später.
    if (e.usage !== undefined) {
      await db.execute('REPLACE INTO store_theme_usage (machine_name, installs, updated_at) VALUES (?, ?, NOW())', [e.machine_name, e.usage]);
    }
    if (!inHub.has(e.machine_name)) continue;
    // Ohne das Feld in der Antwort bleibt der alte Stand.
    if (e.ecosystem) {
      await db.execute('DELETE FROM store_project_ecosystem WHERE machine_name = ?', [e.machine_name]);
      for (const target of e.ecosystem) {
        await db.execute('INSERT IGNORE INTO store_project_ecosystem (machine_name, target_nid) VALUES (?, ?)', [e.machine_name, target]);
      }
    }
    const keep = e.items.length ? e.items.map(() => '?').join(', ') : null;
    await db.execute(
      `DELETE FROM store_org_items WHERE machine_name = ?${keep ? ` AND item_id NOT IN (${keep})` : ''}`,
      [e.machine_name, ...e.items],
    );
    for (const [i, id] of e.items.entries()) {
      await db.execute(
        `INSERT INTO store_org_items (item_id, project_nid, machine_name, position, status) VALUES (?, ?, ?, ?, 'pending')
         ON DUPLICATE KEY UPDATE project_nid = VALUES(project_nid), machine_name = VALUES(machine_name), position = VALUES(position)`,
        [id, e.nid, e.machine_name, i],
      );
    }
    await db.execute(
      `INSERT INTO store_scrape_log (machine_name, kind, scraped_at, node_changed, status, people_count)
       VALUES (?, 'orgs', NOW(), NULL, 'ok', ?)
       ON DUPLICATE KEY UPDATE scraped_at = NOW(), status = 'ok', people_count = VALUES(people_count)`,
      [e.machine_name, e.items.length],
    );
  }
}

/** Organisation schreiben. Von Hand gepflegte oder geschützte Datensätze behalten ihre Werte. */
async function saveOrganization(db, nid, org, logoUrl) {
  const [byNidRows] = await db.execute('SELECT id, source, locked FROM store_organizations WHERE nid = ?', [nid]);
  const byNid = byNidRows[0];
  if (byNid) {
    if (byNid.source === 'scraped' && !Number(byNid.locked)) {
      await db.execute(
        'UPDATE store_organizations SET name = ?, url = ?, logo_url = ?, description = ?, headquarters = ?, homepage_url = ?, checked_at = NOW() WHERE id = ?',
        [org.name, org.url, logoUrl, org.description ?? null, org.headquarters ?? null, org.homepage_url ?? null, byNid.id],
      );
    } else {
      await db.execute('UPDATE store_organizations SET checked_at = NOW() WHERE id = ?', [byNid.id]);
    }
    return;
  }
  // Gleicher Name von Hand angelegt: Knotennummer nur ergänzen, Werte bleiben.
  const [byName] = await db.execute('SELECT id FROM store_organizations WHERE name = ? AND nid IS NULL', [org.name]);
  if (byName.length) {
    await db.execute('UPDATE store_organizations SET nid = ?, checked_at = NOW() WHERE id = ?', [nid, byName[0].id]);
    return;
  }
  try {
    await db.execute(
      "INSERT INTO store_organizations (nid, name, url, logo_url, description, headquarters, homepage_url, source, locked, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'scraped', 0, NOW())",
      [nid, org.name, org.url, logoUrl, org.description ?? null, org.headquarters ?? null, org.homepage_url ?? null],
    );
  } catch (err) {
    if (!err || err.code !== 'ER_DUP_ENTRY') throw err;
    await db.execute(
      "INSERT INTO store_organizations (nid, name, url, logo_url, description, headquarters, homepage_url, source, locked, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'scraped', 0, NOW())",
      [nid, `${org.name} (${nid})`.slice(0, 190), org.url, logoUrl, org.description ?? null, org.headquarters ?? null, org.homepage_url ?? null],
    );
  }
}

/**
 * Ein Arbeitsschritt: ein Abruf bei drupal.org. Gibt zurück, was getan wurde, oder null, wenn nichts mehr offen ist.
 * Reihenfolge: offene Einträge, fehlende oder veraltete Organisationen, dann der nächste Listenabschnitt.
 */
async function step(db, deps, signal) {
  const { getJson } = deps;
  const [itemRows] = await db.execute("SELECT item_id FROM store_org_items WHERE status = 'pending' ORDER BY item_id LIMIT 1");
  const item = itemRows[0];
  if (item) {
    const json = await getJson(`${API}/field_collection_item/${item.item_id}.json`, undefined, signal);
    const orgNid = json && Number(json.archived) !== 1 ? refId(json.field_supporting_organization) : null;
    await db.execute('UPDATE store_org_items SET org_nid = ?, status = ? WHERE item_id = ?', [orgNid, orgNid ? 'ok' : 'gone', item.item_id]);
    return { did: 'item' };
  }

  const [todoRows] = await db.execute(
    `SELECT i.org_nid AS nid FROM store_org_items i
       LEFT JOIN store_organizations o ON o.nid = i.org_nid
       LEFT JOIN store_org_state s ON s.name = CONCAT('orgfail:', i.org_nid) AND s.updated_at > DATE_SUB(NOW(), INTERVAL ${ORG_UNAVAILABLE_DAYS} DAY)
      WHERE i.status = 'ok' AND i.org_nid IS NOT NULL AND o.id IS NULL AND s.name IS NULL LIMIT 1`,
  );
  const todo = todoRows[0];
  let stale = null;
  if (!todo) {
    const [staleRows] = await db.execute(
      `SELECT nid FROM store_organizations
        WHERE nid IS NOT NULL AND (checked_at IS NULL OR checked_at < DATE_SUB(NOW(), INTERVAL ${ORG_RECHECK_DAYS} DAY)) LIMIT 1`,
    );
    stale = staleRows[0] || null;
  }
  const orgNid = todo ? Number(todo.nid) : stale ? Number(stale.nid) : null;
  if (orgNid) {
    const org = parseOrgNode(await getJson(`${API}/node/${orgNid}.json`, undefined, signal));
    if (!org) {
      // drupal.org antwortet für nicht öffentliche (zum Beispiel nicht freigegebene oder gelöschte) Organisationen mit einer leeren
      // Hülle: kein Fehler des Hubs. Der Stand wird nur selten neu versucht.
      await setState(db, `orgfail:${orgNid}`, 'unreadable');
      return { did: 'org-unavailable' };
    }
    let logo = null;
    if (org.logo_fid) {
      await deps.sleep(delayFrom(deps.delayMs), signal);
      const file = await getJson(`${API}/file/${org.logo_fid}.json`, undefined, signal);
      logo = httpsUrl(file && file.url, FILES_PREFIX);
    }
    await saveOrganization(db, orgNid, org, logo);
    return { did: 'org', requests: org.logo_fid ? 2 : 1 };
  }

  const sweep = await nextSweep(db);
  if (!sweep) return null;
  return listStep(db, getJson, sweep, signal);
}

/**
 * Eine Seite der Projektliste eines Typs holen und verarbeiten. Bei den Themes wird dazu vermerkt, wann ihre Zahlen
 * vollständig gelesen waren. Hinter der letzten Seite antwortet api-d7 mit 404 (getJson: null); bei den Themes gilt eine
 * unlesbare Antwort nur dort als Ende der Liste, nicht mittendrin.
 */
async function listStep(db, getJson, sweep, signal) {
  const themeList = sweep.type === THEME_TYPE;
  const json = await getJson(`${API}/node.json`, { type: sweep.type, limit: PAGE_SIZE, sort: 'nid', direction: 'ASC', page: sweep.page }, signal);
  const entries = parseListPage(json);
  if (entries === null && themeList && !(await pastTheEnd(db, sweep))) throw new Error('drupal.org: unreadable project list');
  // Ende ist eine leere Liste; eine Seite, auf der nur unbrauchbare Einträge stehen, beendet den Durchlauf nicht.
  if (entries === null || !json.list.length) {
    // Ende der Liste (oder der Typ ist leer): der Durchlauf ist fertig, Verweise neu schreiben.
    await setState(db, `sweep:${sweep.type}`, JSON.stringify({ done: true }));
    if (themeList && sweep.page > 0) {
      await db.execute('REPLACE INTO store_scan_state (name, value) VALUES (?, ?)', [THEME_USAGE_READ, String(Date.now())]);
    }
    await rebuildLinks(db);
    return { did: 'sweep-done', type: sweep.type };
  }
  await processListPage(db, entries);
  await setState(db, `sweep:${sweep.type}`, JSON.stringify({ page: sweep.page + 1, pages: (parseLastPage(json) ?? 0) + 1 }));
  return { did: 'page', type: sweep.type, page: sweep.page };
}

/** Liegt die Seite hinter der letzten, die die Liste zuletzt genannt hat? */
async function pastTheEnd(db, sweep) {
  const state = await getState(db, `sweep:${sweep.type}`);
  let pages = 0;
  if (state) { try { pages = Number(JSON.parse(state.value).pages) || 0; } catch (e) { pages = 0; } }
  return pages > 0 && sweep.page >= pages;
}

// --- Zahl der Websites je Theme ---------------------------------------------------------------------------------------

/** Stand der Theme-Liste: { read_at (zuletzt vollständig gelesen) | null, page, pages }. */
async function themeUsageState(db) {
  const [read] = await db.execute('SELECT value FROM store_scan_state WHERE name = ?', [THEME_USAGE_READ]);
  const sweep = await getState(db, `sweep:${THEME_TYPE}`);
  let v = {};
  if (sweep) { try { v = JSON.parse(sweep.value); } catch (e) { v = {}; } }
  return {
    read_at: read.length ? new Date(Number(read[0].value)).toISOString() : null,
    page: Number(v.page) || 0,
    pages: Number(v.pages) || null,
  };
}

/** Ist es Zeit, die Zahlen aller Themes (neu) zu lesen? */
async function themeUsageDue(db) {
  const { read_at: readAt } = await themeUsageState(db);
  return !readAt || Date.now() - Date.parse(readAt) >= SWEEP_EVERY_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Liest nur die Projektliste der Themes, damit ihre Zahlen nicht auf den ganzen Durchlauf warten (die Module kommen dort
 * zuerst). Gleicher Stand wie beim Organisations-Lauf: Was hier gelesen ist, holt jener nicht noch einmal, und ein
 * abgebrochener Durchlauf wird fortgesetzt. Vor jedem Abruf die übliche Pause.
 * @returns {Promise<{usage_pages:number, stopped:string|null}>}
 */
async function runThemeUsage(db, deps, { shouldContinue = null } = {}) {
  const result = { usage_pages: 0, stopped: null };
  const delayMs = delayFrom(deps.delayMs);
  let errors = 0;
  for (;;) {
    await deps.sleep(delayMs);
    const why = shouldContinue ? await shouldContinue() : null;
    if (why) { result.stopped = why; break; }
    const state = await getState(db, `sweep:${THEME_TYPE}`);
    let v = {};
    if (state) { try { v = JSON.parse(state.value); } catch (e) { v = {}; } }
    try {
      const r = await listStep(db, deps.getJson, { type: THEME_TYPE, page: v.done ? 0 : Number(v.page) || 0 });
      errors = 0;
      if (r.did === 'sweep-done') break;
      result.usage_pages += 1;
    } catch (err) {
      // Gebremst: aufhören, die Steuerung der Läufe lässt dann länger ruhen.
      if (err && err.blocked) { result.stopped = 'blocked'; break; }
      errors += 1;
      if (errors >= 3) { result.stopped = 'errors'; break; }
    }
  }
  return result;
}

/** Knotennummer aus einer Eingabe: "2930483" oder ein Link auf drupal.org (api-d7 braucht die Nummer). */
function parseOrgRef(input) {
  const text = String(input || '').trim();
  if (/^\d{1,10}$/.test(text)) return Number(text);
  const m = /^https:\/\/(?:www|new)\.drupal\.org\/node\/(\d{1,10})\/?$/.exec(text);
  return m ? Number(m[1]) : null;
}

/**
 * Einzelne Organisationen gezielt einlesen, auch wenn kein Projekt sie als Unterstützer nennt (zum Beispiel der Drupal e. V.).
 * Je Organisation zwei Abrufe (Knoten, Logo) mit der üblichen Pause. Von Hand gepflegte oder geschützte Datensätze
 * behalten ihre Werte (saveOrganization).
 * @param {number[]} nids Knotennummern der Organisationen auf drupal.org
 * @returns {Promise<{nid:number, ok:boolean, name?:string}[]>}
 */
async function importOrganizations(db, deps, nids) {
  const results = [];
  const delayMs = delayFrom(deps.delayMs);
  let first = true;
  for (const nid of [...new Set(nids)].filter((n) => Number.isInteger(n) && n > 0)) {
    if (!first) await deps.sleep(delayMs);
    first = false;
    const org = parseOrgNode(await deps.getJson(`${API}/node/${nid}.json`));
    if (!org) {
      results.push({ nid, ok: false });
      continue;
    }
    let logo = null;
    if (org.logo_fid) {
      await deps.sleep(delayMs);
      const file = await deps.getJson(`${API}/file/${org.logo_fid}.json`);
      logo = httpsUrl(file && file.url, FILES_PREFIX);
    }
    await saveOrganization(db, nid, org, logo);
    results.push({ nid, ok: true, name: org.name });
  }
  return results;
}

/** Stand der Listendurchläufe je Projekttyp (für die Anzeige): Seite, Seitenzahl, fertig, zuletzt. */
async function sweepProgress(db) {
  const [rows] = await db.execute("SELECT name, value, updated_at FROM store_org_state WHERE name LIKE 'sweep:%'");
  const by = new Map(rows.map((r) => [r.name.slice(6), r]));
  return TYPES.map((type) => {
    const r = by.get(type);
    let v = {};
    if (r) { try { v = JSON.parse(r.value); } catch (e) { v = {}; } }
    return { type, page: Number(v.page) || 0, pages: Number(v.pages) || null, done: !!v.done, updated_at: r ? r.updated_at : null };
  });
}

/** Neuen Durchlauf über alle Projekte beginnen lassen. */
async function restartSweep(db) {
  await db.execute("DELETE FROM store_org_state WHERE name LIKE 'sweep:%'");
}

/** Gibt es etwas zu tun? Dieselben Fragen, die `step` der Reihe nach stellt. */
async function hasWork(db) {
  const [items] = await db.execute("SELECT 1 FROM store_org_items WHERE status = 'pending' LIMIT 1");
  if (items.length) return true;
  const [todo] = await db.execute(
    `SELECT 1 FROM store_org_items i
       LEFT JOIN store_organizations o ON o.nid = i.org_nid
       LEFT JOIN store_org_state s ON s.name = CONCAT('orgfail:', i.org_nid) AND s.updated_at > DATE_SUB(NOW(), INTERVAL ${ORG_UNAVAILABLE_DAYS} DAY)
      WHERE i.status = 'ok' AND i.org_nid IS NOT NULL AND o.id IS NULL AND s.name IS NULL LIMIT 1`);
  if (todo.length) return true;
  const [stale] = await db.execute(
    `SELECT 1 FROM store_organizations
      WHERE nid IS NOT NULL AND (checked_at IS NULL OR checked_at < DATE_SUB(NOW(), INTERVAL ${ORG_RECHECK_DAYS} DAY)) LIMIT 1`);
  return stale.length > 0 || !!(await nextSweep(db));
}

/** Wie viel ist noch offen (für die Anzeige)? */
async function pendingWork(db) {
  const [[a]] = await db.execute("SELECT COUNT(*) AS n FROM store_org_items WHERE status = 'pending'");
  // Organisationen, die sich nicht lesen ließen (orgfail:), werden nur alle ORG_UNAVAILABLE_DAYS Tage neu versucht, sind aber keine offene Arbeit:
  // sonst bleibt die Restzeit für immer bei "unter einer Stunde" stehen.
  const [[b]] = await db.execute(
    `SELECT COUNT(DISTINCT CASE WHEN s.name IS NULL THEN i.org_nid END) AS n,
            COUNT(DISTINCT CASE WHEN s.name IS NOT NULL THEN i.org_nid END) AS unreadable
       FROM store_org_items i
       LEFT JOIN store_organizations o ON o.nid = i.org_nid
       LEFT JOIN store_org_state s ON s.name = CONCAT('orgfail:', i.org_nid)
      WHERE i.status = 'ok' AND i.org_nid IS NOT NULL AND o.id IS NULL`,
  );
  const [[c]] = await db.execute('SELECT COUNT(*) AS n FROM store_organizations WHERE nid IS NOT NULL');
  const [[d]] = await db.execute('SELECT COUNT(*) AS n FROM store_scrape_log WHERE kind = \'orgs\'');
  return { items: Number(a.n) || 0, organizations_missing: Number(b.n) || 0, organizations_unreadable: Number(b.unreadable) || 0, organizations: Number(c.n) || 0, projects_read: Number(d.n) || 0 };
}

/**
 * Ein Lauf: arbeitet Schritt für Schritt, bis nichts mehr offen ist oder die Zeit um ist. Höchstens einer gleichzeitig.
 * @returns {Promise<{steps:number, items:number, orgs:number, pages:number, unavailable:number, failed:number, blocked:number, moreWork:boolean, stopped:string|null}|{skipped:true}>}
 */
async function runOrgScan(db, deps, options = {}) {
  if (running) return { skipped: true };
  running = true;
  const started = Date.now();
  const delayMs = delayFrom(deps.delayMs);
  const maxMs = options.maxMs || 3 * 60 * 60 * 1000;
  const result = { steps: 0, items: 0, orgs: 0, pages: 0, unavailable: 0, failed: 0, blocked: 0, moreWork: false, stopped: null };
  stopController = new AbortController();
  const signal = options.signal || stopController.signal;
  progress = { started_at: new Date(started).toISOString(), steps: 0 };
  let blocks = 0;
  let errors = 0;
  try {
    let first = true;
    for (;;) {
      if (signal.aborted) { result.stopped = 'stopped'; result.moreWork = true; break; }
      if (Date.now() - started > maxMs) { result.stopped = 'time limit'; result.moreWork = true; break; }
      const why = options.shouldContinue ? await options.shouldContinue() : null;
      if (why) { result.stopped = why; result.moreWork = true; break; }
      try {
        if (!first) await deps.sleep(delayMs, signal);
        first = false;
        const r = await step(db, { ...deps, delayMs }, signal);
        if (!r) break; // nichts mehr offen
        blocks = 0; errors = 0;
        result.steps += 1;
        progress.steps = result.steps;
        if (r.did === 'item') result.items += 1;
        else if (r.did === 'org') result.orgs += 1;
        else if (r.did === 'page' || r.did === 'sweep-done') result.pages += 1;
        else if (r.did === 'org-unavailable') result.unavailable += 1;
        else result.failed += 1;
      } catch (err) {
        if (isCancel(err)) { result.stopped = 'stopped'; result.moreWork = true; break; }
        if (err && err.blocked) {
          blocks += 1;
          result.blocked += 1;
          const wait = Math.min(Math.max(BLOCK_PAUSE_MIN_MS * 2 ** (blocks - 1), err.retryAfterMs || 0), BLOCK_PAUSE_MAX_MS);
          pause = { until: new Date(Date.now() + wait).toISOString(), reason: 'drupal.org hat den Hub gebremst (429/403)', count: blocks };
          try { await deps.sleep(wait, signal); } finally { pause = null; }
          continue;
        }
        errors += 1;
        result.failed += 1;
        if (errors >= 3) { result.stopped = 'errors'; result.moreWork = true; break; }
      }
    }
    if (result.steps) await rebuildLinks(db);
    return result;
  } finally {
    running = false;
    progress = null;
    pause = null;
    stopController = null;
    lastRun = { at: new Date().toISOString(), ...result };
  }
}

function requestStop() {
  if (!running || !stopController) return false;
  stopController.abort();
  return true;
}

module.exports = {
  runOrgScan, runThemeUsage, themeUsageDue, themeUsageState, importOrganizations,parseOrgRef, descriptionFrom, step, hasWork, pendingWork, sweepProgress, restartSweep, parseLastPage, rebuildLinks, parseListPage, parseOrgNode, saveOrganization, processListPage, nextSweep,
  isRunning: () => running, lastRun: () => lastRun, progress: () => progress, pause: () => pause, requestStop, TYPES, MIN_DELAY_MS,
};
