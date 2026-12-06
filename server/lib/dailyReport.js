'use strict';

/**
 * Tagesbericht über die automatischen Läufe und den Verbrauch des Hubs. `buildReport` liefert die Zahlen (für den Bericht im Store-Bereich
 * unter "Läufe"), `notificationText` macht daraus die kurze Nachricht für das Handy (Deutsch oder Englisch, je nach Einstellung).
 */

const resources = require('./resourceSampler');
const orgScraper = require('./orgScraper');
const scraper = require('./maintainerScraper');
const settings = require('./scrapeSettings');

const PAGE_SIZE = 50;

const n = (v) => Number(v) || 0;

async function buildReport(db) {
  const hours = 24;
  const [sm, so] = await Promise.all([settings.getSettings(db, 'maintainers'), settings.getSettings(db, 'organizations')]);

  const [[read24]] = await db.execute("SELECT COUNT(*) AS c FROM store_scrape_log WHERE kind = 'maintainers' AND scraped_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)");
  const [[people]] = await db.execute('SELECT COUNT(*) AS c, SUM(picture_url IS NULL) AS nopic FROM store_people');
  const pending = await scraper.countCandidates(db);
  const rate = n(read24.c) / hours;
  // Die Maintainer kommen erst nach den Organisationen dran; danach läuft der Takt aus Pause und Abrufdauer (rund 3 Sekunden je Abruf).
  const freeRate = 3600 / (sm.delay_seconds + 3);

  const [runs] = await db.execute("SELECT kind, result FROM store_scrape_runs WHERE ended_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)");
  const trouble = { runs: runs.length, blocked: 0, failed: 0, orgSteps: 0 };
  for (const r of runs) {
    let x = {};
    try { x = JSON.parse(r.result || '{}'); } catch (e) { x = {}; }
    trouble.blocked += n(x.blocked);
    trouble.failed += n(x.failed);
    if (r.kind === 'organizations') trouble.orgSteps += n(x.steps);
  }

  const work = await orgScraper.pendingWork(db);
  const sweeps = await orgScraper.sweepProgress(db);
  const [typeRows] = await db.execute("SELECT JSON_UNQUOTE(JSON_EXTRACT(data, '$.type')) AS t, COUNT(*) AS c FROM projects GROUP BY t");
  const counts = new Map(typeRows.map((r) => [String(r.t).replace('node--', ''), n(r.c)]));
  let pagesTotal = 0;
  let pagesDone = 0;
  for (const s of sweeps) {
    const total = s.pages || Math.max(1, Math.ceil((counts.get(s.type) || 0) / PAGE_SIZE));
    pagesTotal += total;
    pagesDone += s.done ? total : Math.min(s.page, total);
  }
  // Jede Listenseite zieht Abrufe nach sich: etwa 9 Einträge je Seite und für jede neue Organisation zwei Abrufe (Knoten und Logo).
  // Das Verhältnis kommt aus den bisher gelesenen Seiten, sonst gilt ein Erfahrungswert. Nur Seiten zu zählen (wie vorher) ließ
  // die Schätzung bei "noch 2 Stunden" stehen, obwohl Stunde um Stunde Einträge und Organisationen dazukamen.
  const [[itemTotals]] = await db.execute('SELECT COUNT(*) AS c FROM store_org_items');
  const perPage = pagesDone >= 20
    ? 1 + n(itemTotals.c) / pagesDone + (2 * work.organizations) / pagesDone
    : 13;
  const pagesLeft = Math.max(pagesTotal - pagesDone, 0);
  const requestsLeft = Math.round(pagesLeft * perPage) + work.items + work.organizations_missing * 2;
  const orgHours = (requestsLeft * (so.delay_seconds + 1)) / 3600;
  const [[links]] = await db.execute("SELECT COUNT(*) AS c FROM store_project_orgs WHERE source = 'scraped'");

  return {
    generated_at: new Date().toISOString(),
    hours,
    maintainers: {
      enabled: sm.enabled,
      running: scraper.isRunning(),
      pending,
      read_24h: n(read24.c),
      per_hour: Math.round(rate * 10) / 10,
      eta_hours: sm.enabled ? Math.round(((pending / freeRate) + (so.enabled ? orgHours : 0)) * 10) / 10 : null,
      people: n(people.c),
      people_without_picture: n(people.nopic),
    },
    organizations: {
      enabled: so.enabled,
      running: orgScraper.isRunning(),
      projects_read: work.projects_read,
      items_pending: work.items,
      organizations: work.organizations,
      organizations_missing: work.organizations_missing,
      organizations_unreadable: work.organizations_unreadable,
      links: n(links.c),
      pages_done: pagesDone,
      pages_total: pagesTotal,
      requests_left: requestsLeft,
      eta_hours: Math.round(orgHours * 10) / 10,
    },
    trouble: { runs: trouble.runs, blocked: trouble.blocked, failed: trouble.failed },
    resources: await resources.summarize(db, hours),
  };
}

const fmtDays = (hours, lang) => {
  if (hours == null) return '–';
  if (hours < 48) return lang === 'en' ? `${Math.round(hours)} h` : `${Math.round(hours)} Std.`;
  return lang === 'en' ? `${(hours / 24).toFixed(1)} days` : `${(hours / 24).toFixed(1).replace('.', ',')} Tage`;
};
const nfmt = (v, lang) => new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'de-DE').format(v);

/** Kurze Nachricht fürs Handy. */
function notificationText(r, lang = 'de') {
  const L = lang === 'en' ? 'en' : 'de';
  const m = r.maintainers;
  const o = r.organizations;
  const x = r.resources;
  const t = {
    de: {
      title: 'PB Hub · Tagesbericht',
      m: `Projektverantwortliche: ${nfmt(m.read_24h, L)} Projekte in 24 Std. gelesen, noch ${nfmt(m.pending, L)} offen (${m.eta_hours == null ? 'Dauer offen' : 'rund ' + fmtDays(m.eta_hours, L)})`,
      o: `Organisationen: ${nfmt(o.organizations, L)} erfasst, ${nfmt(o.links, L)} Verweise, Listen ${nfmt(o.pages_done, L)}/${nfmt(o.pages_total, L)} (rund ${fmtDays(o.eta_hours, L)})`,
      p: `Probleme in 24 Std.: ${r.trouble.blocked} Sperren, ${r.trouble.failed} Fehler`,
      h: `Hub: RAM ${x.node.rss_mb ?? '–'} MB, CPU Ø ${x.node.cpu_avg_pct ?? '–'} %, Last ${x.host.load1 ?? '–'}, DB ${x.db.size_mb ?? '–'} MB, frei ${x.host.disk_free_gb ?? '–'} GB`,
    },
    en: {
      title: 'PB Hub · daily report',
      m: `Maintainers: ${nfmt(m.read_24h, L)} read in 24 h, ${nfmt(m.pending, L)} still open (${m.eta_hours == null ? 'time unknown' : 'about ' + fmtDays(m.eta_hours, L)})`,
      o: `Organizations: ${nfmt(o.organizations, L)} collected, ${nfmt(o.links, L)} links, lists ${nfmt(o.pages_done, L)}/${nfmt(o.pages_total, L)} (about ${fmtDays(o.eta_hours, L)})`,
      p: `Problems in 24 h: ${r.trouble.blocked} blocks, ${r.trouble.failed} errors`,
      h: `Hub: RAM ${x.node.rss_mb ?? '–'} MB, CPU avg ${x.node.cpu_avg_pct ?? '–'} %, load ${x.host.load1 ?? '–'}, DB ${x.db.size_mb ?? '–'} MB, free ${x.host.disk_free_gb ?? '–'} GB`,
    },
  }[L];
  return { title: t.title, body: [t.m, t.o, t.p, t.h].join('\n') };
}

module.exports = { buildReport, notificationText, fmtDays };
