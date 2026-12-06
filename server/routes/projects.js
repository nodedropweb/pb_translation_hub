'use strict';
const express = require('express');
const { parseCoreRange, coreSql, parseType, typeSql } = require('../lib/coreRange');
const { createStampedCache } = require('../lib/stampedCache');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const { drupalGet } = require('../lib/drupalApi');
const { isReviewer, isAdminUser } = require('../lib/security');
const { normalizeCodeBlocks } = require('../lib/codeBlocks');

const DETAIL_API = 'https://www.drupal.org/jsonapi/node/project_module';

module.exports = (ctx) => {
  const {
    db,
    authenticateToken,
    optionalAuth,
    getFilteredIndex,
    fixDrupalUrl,
    fixRelativeUrls,
    getExcerpt
  } = ctx;
  const router = express.Router();

  const LANGUAGES_FILE = path.join(__dirname, '../languages.json');

  // Get list of supported languages
  router.get('/languages', async (req, res) => {
    if (await fs.pathExists(LANGUAGES_FILE)) res.json(await fs.readJson(LANGUAGES_FILE));
    else res.status(500).json({ error: 'Languages file missing' });
  });

  // Get paginated list of projects with filters and search
  router.get('/projects', optionalAuth, async (req, res) => {
    console.log(`[${new Date().toISOString()}] GET /api/projects - Query:`, req.query);
    let { search, limit = 50, offset = 0, langcode = 'de', filter = 'all', machine_name, prioritize_drupal11, core_version } = req.query;
    const coreVer = parseCoreRange(core_version);
    const type = parseType(req.query.type);
    const isExternal = !req.user;
    // Harte Obergrenze: ohne Anmeldung höchstens 100 Module je Anfrage.
    limit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), isExternal ? 100 : 500);
    offset = Math.min(Math.max(parseInt(offset, 10) || 0, 0), 200000);

    if (isExternal) {
      filter = 'released';
    }
    
    if (typeof search === 'string') search = search.trim();
    
    let machineNamesArray = null;
    let rawMachineName = machine_name;
    if (!rawMachineName) {
      const keys = Object.keys(req.query).filter(k => k.startsWith('machine_name['));
      if (keys.length > 0) {
        rawMachineName = keys.map(k => req.query[k]);
      }
    }

    if (rawMachineName) {
      if (typeof rawMachineName === 'string') {
        machineNamesArray = rawMachineName.split(',').map(s => s.trim());
      } else if (Array.isArray(rawMachineName)) {
        machineNamesArray = rawMachineName;
      } else if (typeof rawMachineName === 'object') {
        machineNamesArray = Object.values(rawMachineName);
      }
    }
    
    if (machineNamesArray) machineNamesArray = machineNamesArray.map(String).slice(0, isExternal ? 100 : 500);
    
    try {
      const paginated = await getFilteredIndex(
        filter,
        search,
        langcode,
        limit,
        offset,
        machineNamesArray,
        prioritize_drupal11 === 'true' || prioritize_drupal11 === true,
        coreVer,
        { type }
      );
      
      let countQuery = `
        SELECT COUNT(*) as total FROM projects p
        WHERE ${filter === 'ignored' ? 'p.machine_name IN (SELECT machine_name FROM ignored_projects)' : 'p.machine_name NOT IN (SELECT machine_name FROM ignored_projects)'}
      `;
      const countParams = [];

      if (filter === 'missing') {
        countQuery += ' AND p.machine_name NOT IN (SELECT machine_name FROM translations WHERE langcode = ?) ';
        countParams.push(langcode);
      } else if (filter === 'translated') {
        countQuery += ' AND p.machine_name IN (SELECT machine_name FROM translations WHERE langcode = ?) ';
        countParams.push(langcode);
      } else if (filter === 'stale') {
        // Gleiche Definition wie die Liste (getFilteredIndex): Quelltext-Hash weicht ab.
        // Vorher: p2.changed > t.updated_at → Gesamtzahl passte nicht zur gelisteten Seite.
        countQuery += " AND p.machine_name IN (SELECT t.machine_name FROM translations t JOIN projects p2 ON t.machine_name = p2.machine_name WHERE t.langcode = ? AND t.source_hash IS NOT NULL AND t.source_hash != '' AND p2.src_hash != t.source_hash) ";
        countParams.push(langcode);
      } else if (filter === 'review') {
        countQuery += ' AND p.machine_name IN (SELECT machine_name FROM translations WHERE langcode = ? AND is_reviewed = FALSE) ';
        countParams.push(langcode);
      } else if (filter === 'released') {
        countQuery += ' AND p.machine_name IN (SELECT machine_name FROM translations WHERE langcode = ? AND is_reviewed = TRUE) ';
        countParams.push(langcode);
      } else if (filter === 'priority') {
        countQuery += ' AND p.machine_name IN (SELECT machine_name FROM priority_projects) AND p.semver_max < 12000000 ';
      }

      if (search) {
        countQuery += ' AND (p.machine_name LIKE ? OR p.title LIKE ? OR p.machine_name IN (SELECT machine_name FROM translations WHERE langcode = ? AND title LIKE ?)) ';
        countParams.push(`%${search}%`, `%${search}%`, langcode, `%${search}%`);
      }
      
      if (machineNamesArray && machineNamesArray.length > 0) {
        const placeholders = machineNamesArray.map(() => '?').join(',');
        countQuery += ` AND p.machine_name IN (${placeholders}) `;
        countParams.push(...machineNamesArray);
      }

      if (coreVer) {
        countQuery += coreSql(coreVer, 'p.');
      }
      countQuery += typeSql(type, 'p.');

      console.log(`[${new Date().toISOString()}] SQL execution finished. Paginated count: ${paginated.length}. Filter: ${filter}`);
      const [countRows] = await db.execute(countQuery, countParams);
      const totalCount = countRows[0].total;
      console.log(`[${new Date().toISOString()}] Total count fetched: ${totalCount} for filter: ${filter}`);
      
      // Themes: Die Zahl der Websites steht in einer eigenen Tabelle (lib/orgScraper.js).
      const themeNames = paginated.filter((m) => m.data && m.data.includes('node--project_theme')).map((m) => m.machineName);
      const installs = new Map();
      if (themeNames.length) {
        const [rows] = await db.query('SELECT machine_name, installs FROM store_theme_usage WHERE machine_name IN (?)', [themeNames]);
        rows.forEach((r) => installs.set(r.machine_name, Number(r.installs)));
      }
      const enrichedData = [];
      let i = 0;
      for (const match of paginated) {
        i++;
        if (i % 10 === 0) console.log(`[${new Date().toISOString()}] Processing record ${i}/${paginated.length}`);
        if (!match.data) continue;
        
        const item = JSON.parse(match.data);
        let status = 'missing';

        if (match.t_title !== null) {
          if (isExternal && match.is_reviewed !== 1) {
            // Serve English source only — no translation overlay
          } else {
            status = 'translated';

            if (match.t_source_hash) {
              const source = item.attributes.title + (item.attributes.body?.summary || '') + (item.attributes.body?.value || '');
              const sourceHash = crypto.createHash('md5').update(source).digest('hex');
              if (match.t_source_hash !== sourceHash) {
                status = 'stale';
              } else {
                status = match.is_reviewed === 1 ? 'released' : 'review';
              }
            } else if (match.p_changed && match.t_updated_at && new Date(match.p_changed) > new Date(match.t_updated_at)) {
              status = 'stale';
            } else if (match.is_reviewed === 1) {
              status = 'released';
            } else {
              status = 'review';
            }

            item.meta = item.meta || {};
            item.meta.translation = {
              title: match.t_title,
              summary: match.t_summary,
              body: match.t_body,
              status: status
            };
          }
        }

        if (!item.attributes.body?.summary && item.attributes.body?.value) {
          item.attributes.body.summary = getExcerpt(item.attributes.body.value);
        }

        if (item.attributes?.body?.summary) {
          item.attributes.body.summary = fixRelativeUrls(item.attributes.body.summary);
        }
        if (item.attributes?.body?.value) {
          item.attributes.body.value = fixRelativeUrls(normalizeCodeBlocks(item.attributes.body.value));
        }
        if (item.meta?.translation?.summary) {
          item.meta.translation.summary = fixRelativeUrls(item.meta.translation.summary);
        }
        if (item.meta?.translation?.body) {
          item.meta.translation.body = fixRelativeUrls(normalizeCodeBlocks(item.meta.translation.body));
        }

        let logoUrl = null;
        if (item.attributes?.field_logo_url?.uri) logoUrl = fixDrupalUrl(item.attributes.field_logo_url.uri);
        else if (item.attributes?.field_project_logo?.uri) logoUrl = fixDrupalUrl(item.attributes.field_project_logo.uri);
        else if (item.meta?.screenshot_urls?.length > 0) logoUrl = item.meta.screenshot_urls[0].url;
        if (!logoUrl) {
          const mn = item.attributes?.field_project_machine_name || match?.machineName;
          if (mn) logoUrl = `https://git.drupalcode.org/project/${mn}/-/avatar`;
        }

        if (!item.attributes.title || item.attributes.title === match.machineName) {
          item.attributes.title = match.title || item.attributes.title;
        }

        item.meta = item.meta || {};
        item.meta.translation_status = status;
        item.meta.logo_url = logoUrl;
        if (installs.has(match.machineName)) item.meta.installs = installs.get(match.machineName);

        if (item.relationships) {
          delete item.relationships.field_project_images;
        }

        enrichedData.push(item);
      }

      res.json({ 
        data: enrichedData, 
        included: [],
        meta: { count: totalCount },
        jsonapi: { version: "1.0" }
      });
    } catch (error) {
      console.error('Fetch projects list error:', error);
      res.status(500).json({ error: 'Failed to fetch projects' });
    }
  });

  // Nur die Modulnamen der ersten N Treffer eines Filters (für Mehrfach-Übersetzung, bis 500).
  // Muss VOR /projects/:machine_name stehen, sonst würde „names“ als Modulname gelesen.
  router.get('/projects/names', authenticateToken, async (req, res) => {
    const { langcode = 'de', filter = 'missing', search = '', core_version } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 2000);
    try {
      const list = await getFilteredIndex(filter, search, langcode, limit, 0, null, false, parseCoreRange(core_version), { type: parseType(req.query.type) });
      res.json({ machineNames: list.map((p) => p.machineName) });
    } catch (e) {
      console.error('Project names error:', e);
      res.status(500).json({ error: 'Failed to fetch project names' });
    }
  });

  // Get project count by translation status filters
  // Kurzer In-Memory-Cache: Die Zähler werden bei jedem Seitenaufruf abgefragt. Der Cache gilt nur, solange sich nichts
  // geändert hat: Ein billiger "Stempel" (letzte Änderung und Zahl der Übersetzungen, Zahl der Freigaben, ignorierte und
  // alle Projekte) wird bei jeder Anfrage geprüft. Wird etwas gespeichert, freigegeben oder zurückgezogen, ändert sich der
  // Stempel und der Zähler ist sofort richtig (vorher blieb er bis zu 20 s stehen, die Review-Zahl in der Navigation hinkte hinterher).
  // Die Zeit ist nur noch die Obergrenze für Änderungen, die der Stempel nicht sieht (zum Beispiel die Prioritätsliste).
  const filterCountsCache = createStampedCache(60000);
  async function countsStamp() {
    const [[r]] = await db.execute(
      `SELECT (SELECT MAX(updated_at) FROM translations) AS a, (SELECT COUNT(*) FROM translations) AS b,
              (SELECT COALESCE(SUM(is_reviewed), 0) FROM translations) AS r, (SELECT COUNT(*) FROM ignored_projects) AS c,
              (SELECT COUNT(*) FROM projects) AS d`);
    return `${r.a}|${r.b}|${r.r}|${r.c}|${r.d}`;
  }

  router.get('/projects/filter-counts', async (req, res) => {
    const { langcode = 'de', core_version } = req.query;
    const coreVer = parseCoreRange(core_version);
    const type = parseType(req.query.type);

    const cacheKey = `${langcode}|${coreVer ? (coreVer.none ? 'none' : coreVer.vMin + '-' + coreVer.vMax) : ''}|${type || ''}`;
    let stamp = '';
    try { stamp = await countsStamp(); } catch (e) { stamp = ''; }
    const hit = filterCountsCache.get(cacheKey, stamp);
    if (hit) return res.json(hit);

    // Build optional SQL snippets using the indexed generated columns semver_min/semver_max.
    const vSnippet = coreSql(coreVer, '') + typeSql(type, '');
    // Same snippet but using table alias 'p'
    const vSnippetP = coreSql(coreVer, 'p.') + typeSql(type, 'p.');

    try {
      const [[allRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM projects WHERE machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippet}`
      );
      // Priority: priority-listed modules not yet Drupal-12-compatible.
      // Driven from projects p (joined, not a separate priority_projects
      // count) so it can never show a nonzero count with an empty list —
      // unlike the old "priority-listed AND untranslated" definition, which
      // silently dropped priority modules never synced into `projects`.
      const [[priorityRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM projects p
         JOIN priority_projects pp ON pp.machine_name = p.machine_name
         WHERE p.semver_max < 12000000
         AND p.machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippetP}`
      );
      const [[missingRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM projects WHERE machine_name NOT IN (SELECT machine_name FROM translations WHERE langcode = ?) AND machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippet}`,
        [langcode]
      );
      const [[reviewRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM projects WHERE machine_name IN (SELECT machine_name FROM translations WHERE langcode = ? AND is_reviewed = FALSE) AND machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippet}`,
        [langcode]
      );
      const [[releasedRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM projects WHERE machine_name IN (SELECT machine_name FROM translations WHERE langcode = ? AND is_reviewed = TRUE) AND machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippet}`,
        [langcode]
      );
      const [[staleRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM translations t
         JOIN projects p ON t.machine_name = p.machine_name
         WHERE t.langcode = ?
           AND t.source_hash IS NOT NULL AND t.source_hash != ''
           AND p.src_hash != t.source_hash
           AND t.machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippetP}`,
        [langcode]
      );
      const [[translatedRes]] = await db.execute(
        `SELECT COUNT(*) as count FROM projects WHERE machine_name IN (SELECT machine_name FROM translations WHERE langcode = ?) AND machine_name NOT IN (SELECT machine_name FROM ignored_projects)${vSnippet}`,
        [langcode]
      );
      const [[ignoredRes]] = await db.execute('SELECT COUNT(*) as count FROM ignored_projects');

      // Per-version breakdown — single aggregation query using indexed generated columns.
      const [[vcRow]] = await db.execute(
        `SELECT
          SUM(CASE WHEN p.semver_min <= 9999999  AND p.semver_max >= 9000000  THEN 1 ELSE 0 END) AS v9_all,
          SUM(CASE WHEN p.semver_min <= 10999999 AND p.semver_max >= 10000000 THEN 1 ELSE 0 END) AS v10_all,
          SUM(CASE WHEN p.semver_min <= 11999999 AND p.semver_max >= 11000000 THEN 1 ELSE 0 END) AS v11_all,
          SUM(CASE WHEN p.semver_min <= 12999999 AND p.semver_max >= 12000000 THEN 1 ELSE 0 END) AS v12_all,
          SUM(CASE WHEN p.semver_min <= 9999999  AND p.semver_max >= 9000000  AND t.machine_name IS NULL THEN 1 ELSE 0 END) AS v9_missing,
          SUM(CASE WHEN p.semver_min <= 10999999 AND p.semver_max >= 10000000 AND t.machine_name IS NULL THEN 1 ELSE 0 END) AS v10_missing,
          SUM(CASE WHEN p.semver_min <= 11999999 AND p.semver_max >= 11000000 AND t.machine_name IS NULL THEN 1 ELSE 0 END) AS v11_missing,
          SUM(CASE WHEN p.semver_min <= 12999999 AND p.semver_max >= 12000000 AND t.machine_name IS NULL THEN 1 ELSE 0 END) AS v12_missing,
          SUM(CASE WHEN p.semver_min <= 9999999  AND p.semver_max >= 9000000  AND t.is_reviewed = 0 THEN 1 ELSE 0 END) AS v9_review,
          SUM(CASE WHEN p.semver_min <= 10999999 AND p.semver_max >= 10000000 AND t.is_reviewed = 0 THEN 1 ELSE 0 END) AS v10_review,
          SUM(CASE WHEN p.semver_min <= 11999999 AND p.semver_max >= 11000000 AND t.is_reviewed = 0 THEN 1 ELSE 0 END) AS v11_review,
          SUM(CASE WHEN p.semver_min <= 12999999 AND p.semver_max >= 12000000 AND t.is_reviewed = 0 THEN 1 ELSE 0 END) AS v12_review,
          SUM(CASE WHEN p.semver_min <= 9999999  AND p.semver_max >= 9000000  AND t.is_reviewed = 1 THEN 1 ELSE 0 END) AS v9_released,
          SUM(CASE WHEN p.semver_min <= 10999999 AND p.semver_max >= 10000000 AND t.is_reviewed = 1 THEN 1 ELSE 0 END) AS v10_released,
          SUM(CASE WHEN p.semver_min <= 11999999 AND p.semver_max >= 11000000 AND t.is_reviewed = 1 THEN 1 ELSE 0 END) AS v11_released,
          SUM(CASE WHEN p.semver_min <= 12999999 AND p.semver_max >= 12000000 AND t.is_reviewed = 1 THEN 1 ELSE 0 END) AS v12_released
        FROM projects p
        LEFT JOIN translations t ON t.machine_name = p.machine_name AND t.langcode = ?
        LEFT JOIN ignored_projects ig ON ig.machine_name = p.machine_name
        WHERE ig.machine_name IS NULL${typeSql(type, 'p.')}`,
        [langcode]
      );
      const versionCounts = {};
      for (const v of [9, 10, 11, 12]) {
        versionCounts[v] = {
          all:      vcRow[`v${v}_all`]      ?? 0,
          missing:  vcRow[`v${v}_missing`]  ?? 0,
          review:   vcRow[`v${v}_review`]   ?? 0,
          released: vcRow[`v${v}_released`] ?? 0,
        };
      }

      const body = {
        all: allRes.count,
        priority: priorityRes.count,
        missing: missingRes.count,
        review: reviewRes.count,
        released: releasedRes.count,
        stale: staleRes.count,
        translated: translatedRes.count,
        ignored: ignoredRes.count,
        version_counts: versionCounts,
      };
      filterCountsCache.set(cacheKey, stamp, body);
      res.json(body);
    } catch (error) {
      console.error('Filter counts error:', error);
      res.status(500).json({ error: 'Failed to fetch filter counts' });
    }
  });

  // Get statistics on total projects vs translated projects
  router.get('/stats', async (req, res) => {
    try {
      const [pCount] = await db.execute('SELECT COUNT(*) as total FROM projects WHERE machine_name NOT IN (SELECT machine_name FROM ignored_projects)');
      const [tCount] = await db.execute('SELECT langcode, COUNT(*) as count FROM translations WHERE machine_name NOT IN (SELECT machine_name FROM ignored_projects) GROUP BY langcode');
      
      const translationCounts = {};
      tCount.forEach(r => translationCounts[r.langcode] = r.count);
      
      res.json({
        projects: pCount[0].total,
        translations: translationCounts
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch stats' });
    }
  });

  // Get detailed project data and its translation overlay
  router.get('/projects/:machine_name', optionalAuth, async (req, res) => {
    const { machine_name } = req.params;
    const { langcode = 'de', filter = 'all', search = '' } = req.query;
    const type = parseType(req.query.type);

    try {
      let item;
      const [pRows] = await db.execute(`
        SELECT 
          p.data,
          t.title as t_title,
          t.summary as t_summary,
          t.body as t_body,
          t.screenshot_alts as t_screenshot_alts,
          t.source_hash as t_source_hash,
          t.updated_at as t_updated_at,
          t.is_reviewed
        FROM projects p
        LEFT JOIN translations t ON p.machine_name = t.machine_name AND t.langcode = ?
        WHERE p.machine_name = ?
      `, [langcode, machine_name]);

      if (pRows.length > 0) {
        item = JSON.parse(pRows[0].data);
        let status = 'missing';

        const isExternal = !req.user;
        const canSeeTranslation = pRows[0].t_title !== null && (!isExternal || pRows[0].is_reviewed === 1);

        if (canSeeTranslation) {
          status = 'translated';
          let isStale = false;
          if (pRows[0].t_source_hash) {
            const source = item.attributes.title + (item.attributes.body?.summary || '') + (item.attributes.body?.value || '');
            const sourceHash = crypto.createHash('md5').update(source).digest('hex');
            if (pRows[0].t_source_hash !== sourceHash) isStale = true;
          }

          if (isStale) {
            status = 'stale';
          } else {
            status = pRows[0].is_reviewed === 1 ? 'released' : 'review';
          }

          item.meta = item.meta || {};
          item.meta.translation = {
            title: pRows[0].t_title,
            summary: pRows[0].t_summary,
            body: pRows[0].t_body,
            screenshot_alts: JSON.parse(pRows[0].t_screenshot_alts || '{}'),
            status: status,
            is_reviewed: pRows[0].is_reviewed === 1
          };
        }
      }

      let included = [];
      // Ein unbekanntes Modul holt der Hub nur für Angemeldete live bei drupal.org.
      if (!item && req.user && /^[a-z0-9_]{1,128}$/.test(machine_name)) {
        const response = await drupalGet(DETAIL_API, { 'filter[field_project_machine_name]': machine_name, 'include': 'field_module_categories,field_maintenance_status,field_development_status,uid,field_project_images' }, { maxRetries: 1 });
        item = response.data.data[0];
        included = response.data.included || [];
      }

      if (!item) return res.status(404).json({ error: 'Project not found' });

      if (item.attributes?.body) {
        if (!item.attributes.body.summary && item.attributes.body.value) {
          item.attributes.body.summary = getExcerpt(item.attributes.body.value);
          // Merken: Das Original hat keine Kurzbeschreibung, der Auszug ist nur abgeleitet
          // (genau wie im Project Browser: erste 200 Zeichen der Beschreibung).
          item.meta = item.meta || {};
          item.meta.summary_generated = true;
        }
        if (item.attributes.body.value) {
          item.attributes.body.value = fixRelativeUrls(normalizeCodeBlocks(item.attributes.body.value));
        }
        if (item.attributes.body.summary) {
          item.attributes.body.summary = fixRelativeUrls(item.attributes.body.summary);
        }
      }

      if (item.meta?.translation?.body) {
        item.meta.translation.body = fixRelativeUrls(normalizeCodeBlocks(item.meta.translation.body));
      }
      if (item.meta?.translation?.summary) {
        item.meta.translation.summary = fixRelativeUrls(item.meta.translation.summary);
      }

      let status = item.meta?.translation ? item.meta.translation.status : 'missing';

      let logoUrl = null;
      if (item.attributes?.field_logo_url?.uri) logoUrl = fixDrupalUrl(item.attributes.field_logo_url.uri);
      else if (item.attributes?.field_project_logo?.uri) logoUrl = fixDrupalUrl(item.attributes.field_project_logo.uri);
      else if (item.meta?.screenshot_urls?.length > 0) logoUrl = item.meta.screenshot_urls[0].url;
      if (!logoUrl) {
        const mn = item.attributes?.field_project_machine_name || machine_name;
        if (mn) logoUrl = `https://git.drupalcode.org/project/${mn}/-/avatar`;
      }

      const [ignoredRows] = await db.execute('SELECT 1 FROM ignored_projects WHERE machine_name = ?', [machine_name]);
      const isIgnored = ignoredRows.length > 0;

      item.meta = item.meta || {};
      item.meta.translation_status = status;
      item.meta.logo_url = logoUrl;
      item.meta.is_ignored = isIgnored;

      // "Nächstes Modul" und Anzahl nur für die Redaktion, und ohne die Liste zu laden.
      let nextMachineName = null;
      let filterCount = 0;
      if (req.user) {
        const list = (options) => getFilteredIndex(filter, search, langcode, options.countOnly ? null : 1, 0, null, false, null, { ...options, type });
        filterCount = await list({ countOnly: true });
        if (search || type === 'theme') {
          // Die Suche sortiert nach Treffergüte, die Themes nach Nutzung: dort in der Namensliste suchen.
          const names = (await getFilteredIndex(filter, search, langcode, null, 0, null, false, null, { type })).map((p) => p.machineName);
          const at = names.indexOf(machine_name);
          // Schon aus dem Filter gefallen (zum Beispiel eben übersetzt): bei den Themes das erste offene.
          const fallback = type === 'theme' && !search ? names[0] : names.find((n) => n.localeCompare(machine_name) > 0);
          nextMachineName = (at !== -1 ? names[at + 1] : fallback) || null;
        } else {
          const [following] = await list({ after: machine_name });
          nextMachineName = following ? following.machineName : null;
        }
      }
      item.meta.next_machine_name = nextMachineName;
      item.meta.filter_count = filterCount;

      if (langcode) {
        const [revRows] = await db.execute('SELECT COUNT(*) as count FROM translations WHERE langcode = ? AND is_reviewed = FALSE', [langcode]);
        item.meta.review_count = revRows[0].count;
      }

      if (item.relationships && included.length === 0) {
        delete item.relationships.field_project_images;
      }

      res.json({
        data: item,
        included: included
      });
    } catch (error) {
      console.error('Fetch project detail error:', error);
      res.status(500).json({ error: 'Failed to fetch project details' });
    }
  });

  // Ignore a project (permanently hide from review/missing lists)
  router.post('/projects/:machine_name/ignore', authenticateToken, async (req, res) => {
    const { machine_name } = req.params;
    if (!isReviewer(req.user)) return res.status(403).json({ error: 'Nur Reviewer und Admins können Module ignorieren.' });
    try {
      await db.execute(
        'INSERT INTO ignored_projects (machine_name) VALUES (?) ON DUPLICATE KEY UPDATE machine_name = VALUES(machine_name)',
        [machine_name]
      );
      console.log(`[Projects] Project ignored: ${machine_name}`);
      res.json({ success: true });
    } catch (error) {
      console.error('Ignore project error:', error);
      res.status(500).json({ error: 'Failed to ignore project' });
    }
  });

  // Unignore a project
  router.delete('/projects/:machine_name/ignore', authenticateToken, async (req, res) => {
    const { machine_name } = req.params;
    if (!isReviewer(req.user)) return res.status(403).json({ error: 'Nur Reviewer und Admins können Module wieder aufnehmen.' });
    try {
      await db.execute('DELETE FROM ignored_projects WHERE machine_name = ?', [machine_name]);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to unignore project' });
    }
  });

  // Unignore all ignored projects at once
  router.delete('/projects/ignore-all', authenticateToken, async (req, res) => {
    if (!isAdminUser(req.user)) return res.status(403).json({ error: 'Admin access required' });
    try {
      const [result] = await db.execute('DELETE FROM ignored_projects');
      console.log(`[Projects] All ignored projects unignored (${result.affectedRows} rows)`);
      res.json({ success: true, count: result.affectedRows });
    } catch (error) {
      console.error('Unignore-all error:', error);
      res.status(500).json({ error: 'Failed to unignore all projects' });
    }
  });

  // ── Public configuration ─────────────────────────────────────────────────
  // Returns URLs for the help screen tutorial videos.
  // Set HELP_VIDEO_DE and HELP_VIDEO_EN in server/.env to enable the video panel.
  // Accepts both https://youtu.be/<ID> and https://www.youtube.com/watch?v=<ID> formats.
  // Returns null for each key when the env variable is not set.
  router.get('/config/help-videos', (req, res) => {
    res.json({
      de: process.env.HELP_VIDEO_DE || null,
      en: process.env.HELP_VIDEO_EN || null,
    });
  });

  return router;
};
