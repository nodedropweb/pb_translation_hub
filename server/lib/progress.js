'use strict';

/**
 * Kompakter Überblick über die automatischen Läufe: wo stehen sie, wie lange dauert es noch, gibt es Probleme.
 * Für den Knopf "Fortschritt" im Store-Bereich, damit man auf einen Blick sieht, wie es steht, ohne die Läufe-Seite zu lesen.
 * Die Zahlen kommen aus dem Tagesbericht (lib/dailyReport.js), dazu der Zustand der Läufe.
 */

const settings = require('./scrapeSettings');
const scraper = require('./maintainerScraper');
const orgScraper = require('./orgScraper');
const dependencies = require('./dependencyScraper');
const runControl = require('./runControl');
const themes = require('./themes');
const { buildReport } = require('./dailyReport');

const pct = (done, total) => (total > 0 ? Math.min(100, Math.round((done / total) * 1000) / 10) : 0);

/** Erfahrungswert, solange noch kein Tempo gemessen ist (Pause und Abruf bei packages.drupal.org). */
const SECONDS_PER_MODULE = 1;
/** So wenige offene Module erledigt der tägliche Lauf nebenbei: dafür keine Restzeit anzeigen. */
const ROUTINE_LEFT = 100;

/** Der Lauf für Releases und Abhängigkeiten (läuft neben den anderen, anderer Server). */
/** Sekunden je Paket aus der letzten Viertelstunde, sonst der Erfahrungswert. */
const paceOf = (x) => (x.recent >= 30 && x.span > 0 ? x.span / (x.recent - 1) : SECONDS_PER_MODULE);

function releaseRun(x, enabled) {
  const left = x.pending > (x.running ? 0 : ROUTINE_LEFT) ? x.pending : 0;
  const pace = paceOf(x);
  let state = 'ready';
  if (x.running) state = 'running';
  else if (!enabled) state = 'off';
  else if (!left) state = 'done';
  else if (x.halted) state = 'pause';
  return {
    id: 'releases',
    state,
    done: x.done,
    total: x.total,
    percent: pct(x.done, x.total),
    eta_hours: enabled ? Math.round(((left * pace) / 3600) * 10) / 10 : 0,
  };
}

/**
 * Restzeit bis zum Ende jedes Laufs: Die eigene Dauer plus die der Läufe, die vorher dran sind (bei `parallel` 2 nur die
 * gegen denselben Server). `own`: Stunden je Lauf; ein Lauf ohne Arbeit hat keine Restzeit.
 */
function chain(control, own) {
  const sum = {};
  const out = {};
  for (const id of control.order) {
    const hours = own[id] || 0;
    const slot = control.parallel === 1 ? 'all' : runControl.RUNS[id].server;
    if (hours > 0) sum[slot] = (sum[slot] || 0) + hours;
    out[id] = hours > 0 ? Math.round(sum[slot] * 10) / 10 : 0;
  }
  return out;
}

/**
 * Die Zeile der Themes: Liste und Releases zusammen. Gezählt sind die Themes, deren Releases gelesen sind; das erledigt der
 * Lauf für die Release-Daten, in dessen Zahlen sie auch stecken (deshalb zählt diese Zeile nicht zu "Gesamt").
 * `x`: themes.counts, `listRunning`, `releasesRunning`, Sekunden je Paket.
 */
function themeRun(x, enabled) {
  const pending = Math.max(x.themes - x.releases_read, 0);
  const left = pending > ROUTINE_LEFT || !x.synced_at ? pending : 0;
  let state = 'ready';
  if (x.listRunning || (left && x.releasesRunning)) state = 'running';
  else if (!enabled) state = 'off';
  else if (!left && x.synced_at) state = 'done';
  return {
    id: 'themes',
    state,
    done: x.releases_read,
    total: x.themes,
    percent: pct(x.releases_read, x.themes),
    eta_hours: left ? Math.max(0.1, Math.round(((left * x.pace) / 3600) * 10) / 10) : 0,
    detail: { synced_at: x.synced_at, ...(x.usage ? { usage: x.usage } : {}) },
  };
}

/**
 * Dauer der Projektverantwortlichen: die reine Arbeitszeit (eine Seite und meist einige Profile je Projekt, rund 3 Sekunden über
 * der Pause), mindestens aber die Zeit, die die Tagesgrenze zulässt (`MAINTAINER_DAILY_CAP` Projekte je 24 Stunden).
 */
function maintainerHours(pending, delaySeconds, cap = scraper.DAILY_CAP) {
  const work = (pending * (delaySeconds + 3)) / 3600;
  return cap > 0 ? Math.max(work, (pending / cap) * 24) : work;
}

/** läuft | pause | off | window | ready | done */
function stateOf({ running, pause, allowed, enabled, left }) {
  if (running) return pause ? 'pause' : 'running';
  if (!enabled) return 'off';
  if (!left) return 'done';
  return allowed.allowed ? 'ready' : 'window';
}

async function buildProgress(db, now = new Date(), { isRunning = () => false } = {}) {
  const [report, sm, so, sr, scan, control, st, themeCounts] = await Promise.all([buildReport(db), settings.getSettings(db, 'maintainers'),
    settings.getSettings(db, 'organizations'), settings.getSettings(db, 'releases'), dependencies.scanNumbers(db), runControl.getControl(db),
    settings.getSettings(db, 'themes'), themes.counts(db)]);
  const releases = releaseRun({ ...scan, running: scan.running || isRunning('releases') }, sr.enabled);
  const [[tot]] = await db.execute('SELECT COUNT(*) AS c FROM projects');
  const m = report.maintainers;
  const o = report.organizations;
  const totalProjects = Number(tot.c) || 0;
  // Aktuell sind die Projekte, die nicht zum Neulesen anstehen (geändert, zu alt, Fehlversuch). Nur "irgendwann gelesen" zu
  // zählen zeigte 100 %, während die Restzeit noch viele Stunden nannte.
  const readProjects = Math.max(totalProjects - Math.min(Number(m.pending) || 0, totalProjects), 0);

  const orgLeft = o.requests_left > 0;
  const runs = [
    {
      id: 'organizations',
      state: stateOf({ running: orgScraper.isRunning(), pause: orgScraper.pause(), allowed: settings.allowedNow(so, now), enabled: so.enabled, left: orgLeft }),
      done: o.pages_done,
      total: o.pages_total,
      percent: pct(o.pages_done, o.pages_total),
      eta_hours: orgLeft && so.enabled ? o.eta_hours : 0,
      detail: { organizations: o.organizations, links: o.links, unreadable: o.organizations_unreadable },
    },
    {
      id: 'maintainers',
      state: stateOf({ running: scraper.isRunning(), pause: scraper.pause(), allowed: settings.allowedNow(sm, now), enabled: sm.enabled, left: m.pending > 0 }),
      done: readProjects,
      total: totalProjects,
      percent: pct(readProjects, totalProjects),
      // Die Maintainer kommen erst nach den Organisationen dran: ihre Zeit enthält deren Restzeit (siehe dailyReport).
      // Nur die eigene Dauer: eine Seite und meist einige Profile je Projekt, rund 3 Sekunden über der Pause.
      eta_hours: sm.enabled ? maintainerHours(m.pending, sm.delay_seconds) : 0,
      detail: { people: m.people, pending: m.pending },
    },
    releases,
  ];
  // In der Reihenfolge des Rangs, jede Restzeit samt der Läufe davor.
  const eta = chain(control, Object.fromEntries(runs.map((r) => [r.id, r.eta_hours])));
  for (const r of runs) r.eta_hours = eta[r.id];
  // Die Themes zählen in den Release-Daten mit: erst nach der Verkettung und ohne eigenen Anteil an "Gesamt".
  const themeRow = themeRun({
    ...themeCounts, usage: await orgScraper.themeUsageState(db), listRunning: isRunning('themes'),
    releasesRunning: scan.running || isRunning('releases'), pace: paceOf(scan),
  }, st.enabled);
  runs.push(themeRow);
  runs.sort((a, b) => control.order.indexOf(a.id) - control.order.indexOf(b.id));
  const overallHours = Math.max(...runs.map((r) => r.eta_hours || 0));
  const windowed = runs.some((r) => r.state === 'window') || so.mode === 'windows' || sm.mode === 'windows';
  return {
    updated_at: now.toISOString(),
    overall: {
      eta_hours: Math.round(overallHours * 10) / 10,
      finish_at: overallHours > 0 ? new Date(now.getTime() + overallHours * 3600 * 1000).toISOString() : null,
      percent: pct(o.pages_done + readProjects + releases.done, o.pages_total + totalProjects + releases.total),
      // Zeitfenster verlängern die Dauer: die Schätzung rechnet ohne sie.
      windows: windowed,
    },
    runs,
    problems: { blocked: report.trouble.blocked, failed: report.trouble.failed, paused: runs.some((r) => r.state === 'pause') },
  };
}

module.exports = { maintainerHours, buildProgress, releaseRun, themeRun, chain, stateOf, pct };
