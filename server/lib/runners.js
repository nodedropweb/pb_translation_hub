'use strict';

/**
 * Die Läufe, die lib/runControl.js steuert: je Lauf "gibt es Arbeit?" und "ein Abschnitt davon".
 * deps: { scrape (maintainerScraper.createHttpDeps), themes (getPage, savePage, filterSets, pause, busy),
 *         packages (fetchPackage, fetchChanges), log }
 */

const maintainers = require('./maintainerScraper');
const orgs = require('./orgScraper');
const profiles = require('./profileRefresh');
const themes = require('./themes');
const dependencies = require('./dependencyScraper');

const SLICE_MS = 3 * 60 * 60 * 1000;
const FEED_EVERY_MS = 60 * 60 * 1000;
/** So kleine Abschnitte (der stündliche Änderungsdienst) kommen nicht in den Verlauf, sonst verdrängen sie alles andere. */
const QUIET_BELOW = 100;

/** `idle`: nichts gelesen, obwohl Arbeit erwartet wurde; `quiet`: zu klein für den Verlauf. */
const finish = (total) => ({
  ...total,
  idle: !total.checked && !total.failed && !total.stopped,
  quiet: total.checked < QUIET_BELOW && !['blocked', 'errors', 'stopped'].includes(total.stopped),
});

function createRunners(db, deps, { now = () => Date.now(), log = console } = {}) {
  let feedAt = 0;
  const readThemeReleases = (options) => themes.runThemeReleases(db, deps.packages, options);

  return {
    themes: {
      hasWork: async () => (await themes.syncDue(db)) || orgs.themeUsageDue(db),
      run: async (gate, { delayMs, manual } = {}) => {
        // Täglich die Liste mit Titeln und Texten, wöchentlich dazu die Zahl der Websites.
        let total = { pages: 0, themes: 0, removed: 0, stopped: null };
        if (manual || await themes.syncDue(db)) {
          const r = await themes.syncThemes(db, { ...deps.themes, shouldContinue: gate });
          if (r.skipped) return r;
          log.log(`[Themes] ${r.themes} Themes abgeglichen (${r.pages} Seiten, entfernt ${r.removed})${r.stopped ? `, Ende: ${r.stopped}` : ''}`);
          if (r.stopped) return r;
          total = r;
        }
        if (await orgs.themeUsageDue(db)) {
          const u = await orgs.runThemeUsage(db, { ...deps.scrape, delayMs }, { shouldContinue: gate });
          log.log(`[Themes] Zahl der Websites: ${u.usage_pages} Listenseiten gelesen${u.stopped ? `, Ende: ${u.stopped}` : ''}`);
          total = { ...total, ...u };
        }
        return total;
      },
    },
    organizations: {
      hasWork: () => orgs.hasWork(db),
      stop: () => orgs.requestStop(),
      run: async (gate, { delayMs }) => {
        const r = await orgs.runOrgScan(db, { ...deps.scrape, delayMs }, { maxMs: SLICE_MS, shouldContinue: gate });
        if (!r.skipped && r.steps) log.log(`[Organisationen] ${r.steps} Abrufe (Einträge ${r.items}, Organisationen ${r.orgs}, Listenseiten ${r.pages}, gebremst ${r.blocked})`);
        return r.skipped ? r : { ...r, idle: !r.steps && !r.stopped };
      },
    },
    maintainers: {
      hasWork: async () => (await maintainers.countCandidates(db, { renewLimit: await maintainers.renewBudget(db) })) > 0 || (await profiles.selectDue(db, 1)).length > 0,
      stop: () => maintainers.requestStop(),
      run: async (gate, { delayMs, batch, manual }) => {
        // Erst Profile auffrischen (gemeldete zuerst, dann reihum), danach die Projekte.
        let refreshed = 0;
        if (!manual) {
          const p = await profiles.runProfileRefresh(db, { ...deps.scrape, delayMs }, { limit: 50, shouldContinue: gate });
          if (!p.skipped && (p.checked || p.blocked)) log.log(`[Profile] ${p.checked} gelesen (geändert ${p.updated}, unlesbar ${p.unreadable}, fehlgeschlagen ${p.failed}, gebremst ${p.blocked})`);
          if (!p.skipped) refreshed = p.checked;
          const why = await gate();
          if (why) return { projects: 0, checked: refreshed, stopped: why };
        }
        const r = await maintainers.runMaintainerScrape(db, { ...deps.scrape, delayMs }, { limit: batch, maxMs: SLICE_MS, shouldContinue: gate, ...(manual ? {} : { renewLimit: await maintainers.renewBudget(db) }) });
        if (r.skipped) return r;
        log.log(`[Maintainer] ${r.projects} Projekte gelesen (ok ${r.ok}, leer ${r.empty}, fehlgeschlagen ${r.failed}, gebremst ${r.blocked})`);
        return { ...r, idle: !r.projects && !refreshed && !r.stopped };
      },
    },
    releases: {
      hasWork: async () => now() - feedAt >= FEED_EVERY_MS || (await themes.releasesDue(db)) || dependencies.hasDue(db),
      run: async (gate) => {
        const total = { checked: 0, failed: 0, stopped: null };
        const add = (r) => {
          if (r.skipped) return false;
          total.checked += r.checked || 0;
          total.failed += r.failed || 0;
          if (r.stopped === 'blocked' || r.stopped === 'errors') total.stopped = r.stopped;
          return true;
        };
        // 1. Neue Releases laut Änderungsdienst (stündlich), 2. fällige Themes, 3. fällige Module.
        if (now() - feedAt >= FEED_EVERY_MS) {
          const r = await dependencies.runChangeFeed(db, { ...deps.packages, otherChanged: (names) => readThemeReleases({ only: names }) });
          if (add(r)) {
            feedAt = now();
            if (r.checked || r.failed || r.stopped) log.log(`[Releases] ${r.checked} Module neu gelesen (fehlgeschlagen ${r.failed})${r.stopped ? `, Ende: ${r.stopped}` : ''}`);
          }
        }
        for (const step of [
          () => readThemeReleases({ limit: 500, shouldContinue: gate }),
          () => dependencies.runDependencyScan(db, deps.packages, { limit: 2000, shouldContinue: gate }),
        ]) {
          const why = total.stopped || await gate();
          if (why) return finish({ ...total, stopped: why });
          const r = await step();
          add(r);
          if (!r.skipped && (r.checked || r.failed)) log.log(`[Releases] ${r.checked} Pakete gelesen (fehlgeschlagen ${r.failed})${r.stopped ? `, Ende: ${r.stopped}` : ''}`);
        }
        return finish(total);
      },
    },
  };
}

module.exports = { createRunners };
