'use strict';

/**
 * Steuert, welche automatischen Läufe der Hub macht und in welcher Reihenfolge (Store-Bereich, "Läufe").
 *
 * - Die Reihenfolge ist ein Rang: Der oberste Lauf mit Arbeit kommt dran; weiter unten liegende warten. Bekommt ein höher
 *   liegender wieder Arbeit, hört der niedrigere nach dem aktuellen Abruf auf und macht später weiter.
 * - `parallel` 1: alles nacheinander. 2: zwei Läufe gleichzeitig, aber nie zwei gegen denselben Server. drupal.org erlaubt
 *   einen Abruf alle 10 Sekunden; zwei Läufe dort nebeneinander würden das verdoppeln.
 * - An/aus und Zeitfenster stehen je Lauf in store_scrape_settings (lib/scrapeSettings.js).
 * - Von Hand gestartete Läufe weichen nicht und gelten auch außerhalb der Zeitfenster.
 *
 * Nicht gesteuert werden hier der tägliche Abgleich der Module (eigener Zeitplan unter "Sync"), die Messung der
 * Install-Zahlen und der Neuaufbau des Suchindex.
 *
 * Die Planung (normalize, plan) ist frei von Datenbank und Netz (tests/runControl.test.js).
 */

const scrapeSettings = require('./scrapeSettings');

const RUNS = {
  // `yields: false`: kurz und nicht fortsetzbar, wird zu Ende gelesen.
  themes: { server: 'drupal.org', yields: false },
  organizations: { server: 'drupal.org', yields: true },
  maintainers: { server: 'drupal.org', yields: true },
  releases: { server: 'packages.drupal.org', yields: true },
};
const IDS = Object.keys(RUNS);
const DEFAULTS = { order: IDS, parallel: 2 };
const SETTING = 'run_control';
const TICK_MS = 60 * 1000;
const START_AFTER_MS = 2 * 60 * 1000;
const MINUTE = 60 * 1000;

/** Gespeicherte oder eingegebene Werte in gültige Form: unbekannte Läufe fallen weg, fehlende hängen hinten an. */
function normalize(raw) {
  const given = raw && Array.isArray(raw.order) ? raw.order : [];
  const order = [...new Set([...given.filter((id) => IDS.includes(id)), ...DEFAULTS.order])];
  return { order, parallel: Number(raw && raw.parallel) === 1 ? 1 : DEFAULTS.parallel };
}

/** Strenge Prüfung einer Eingabe; wirft mit einer Meldung, die der Client übersetzt. */
function validate(input) {
  const order = input && input.order;
  if (!Array.isArray(order) || order.length !== IDS.length || new Set(order).size !== IDS.length || !order.every((id) => IDS.includes(id))) {
    throw new Error('The order must name every run once');
  }
  if (![1, 2].includes(Number(input.parallel))) throw new Error('parallel must be 1 or 2');
  return { order: [...order], parallel: Number(input.parallel) };
}

/**
 * Welche Läufe sollen jetzt laufen? `wanted` sind die mit Arbeit, die dürfen; `fixed` laufen in jedem Fall weiter
 * (von Hand gestartet oder nicht unterbrechbar) und belegen ihren Platz zuerst.
 * @returns {string[]} in der Reihenfolge des Rangs
 */
function plan(control, wanted, fixed = []) {
  const chosen = [...fixed];
  const servers = new Set(fixed.map((id) => RUNS[id].server));
  for (const id of control.order) {
    if (chosen.length >= control.parallel) break;
    if (!wanted.includes(id) || chosen.includes(id) || servers.has(RUNS[id].server)) continue;
    chosen.push(id);
    servers.add(RUNS[id].server);
  }
  return control.order.filter((id) => chosen.includes(id));
}

async function getControl(db) {
  const [rows] = await db.execute('SELECT setting_value FROM site_settings WHERE setting_key = ?', [SETTING]);
  let raw = null;
  try { raw = JSON.parse((rows[0] && rows[0].setting_value) || 'null'); } catch (e) { raw = null; }
  return normalize(raw);
}

async function saveControl(db, input) {
  const control = validate(input);
  await db.execute(
    'INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
    [SETTING, JSON.stringify(control)]);
  return control;
}

/** Wie lange ein Lauf nach seinem Ende ruht, bevor er wieder drankommen kann. */
function restAfter(result) {
  if (result.stopped === 'stopped') return 30 * MINUTE; // ein Admin hat abgebrochen
  if (result.stopped === 'blocked') return 6 * 60 * MINUTE;
  if (result.stopped === 'errors' || result.stopped === 'too many gone' || result.stopped === 'page limit') return 60 * MINUTE;
  if (result.idle) return 60 * MINUTE; // nichts gefunden, obwohl Arbeit erwartet wurde
  return 0;
}

const worked = (r) => (r.projects || 0) + (r.steps || 0) + (r.themes || 0) + (r.usage_pages || 0) + (r.checked || 0) + (r.blocked || 0) > 0
  || !!(r.stopped && r.stopped !== 'yield');

/**
 * @param {object} deps {
 *   runners: { id: { hasWork(): Promise<boolean>, run(gate, {manual, delayMs, batch}): Promise<result>, stop?() } },
 *   getControl(), getSettings(id), record(id, trigger, startedAt, result), log, now()
 * }
 */
function createController({ runners, getControl: control, getSettings, record, log = console, now = () => Date.now() }) {
  const active = new Map(); // id → { manual, yield, stop }
  const resting = new Map(); // id → bis wann
  let view = [];
  let soon = null;
  let ticking = false;

  function begin(id, manual, settings) {
    const entry = { manual, yield: false, stop: false };
    active.set(id, entry);
    resting.delete(id);
    const startedAt = new Date(now());
    // Vor jedem Abruf gefragt: null = weiter, sonst der Grund zum Aufhören.
    const gate = async () => {
      if (entry.stop) return 'stopped';
      if (entry.manual) return null;
      if (entry.yield) return 'yield';
      const a = scrapeSettings.allowedNow(await getSettings(id), new Date(now()));
      return a.allowed ? null : a.reason;
    };
    const done = (async () => {
      try {
        const result = await runners[id].run(gate, { manual, delayMs: settings.delay_seconds * 1000, batch: settings.batch });
        if (result.skipped) { resting.set(id, now() + 10 * MINUTE); return; }
        if (worked(result) && !result.quiet) await record(id, manual ? 'manual' : 'auto', startedAt, result);
        const rest = restAfter(result);
        if (rest) resting.set(id, now() + rest);
      } catch (err) {
        log.error(`[Läufe] ${id} fehlgeschlagen:`, err.message);
        resting.set(id, now() + 10 * MINUTE);
      } finally {
        active.delete(id);
        kick();
      }
    })();
    entry.done = done;
    return done;
  }

  async function tick() {
    if (ticking) return view;
    ticking = true;
    try {
      const c = await control();
      const states = {};
      for (const id of c.order) {
        const settings = await getSettings(id);
        const allowed = scrapeSettings.allowedNow(settings, new Date(now()));
        const running = active.get(id);
        const rest = resting.get(id) > now() ? resting.get(id) : null;
        let work = !!running;
        if (!running && allowed.allowed && !rest) work = await runners[id].hasWork();
        states[id] = { settings, allowed, running, rest, work };
      }
      const wanted = c.order.filter((id) => {
        const s = states[id];
        return s.work && (s.running ? s.allowed.allowed || s.running.manual : s.allowed.allowed && !s.rest);
      });
      const fixed = c.order.filter((id) => active.has(id) && (active.get(id).manual || !RUNS[id].yields));
      const ideal = plan(c, wanted, fixed);
      for (const [id, entry] of active) entry.yield = !ideal.includes(id);
      for (const id of ideal) {
        if (active.has(id)) continue;
        // Erst wenn der Platz wirklich frei ist; ein weichender Lauf beendet noch seinen Abruf.
        if (active.size >= c.parallel || [...active.keys()].some((other) => RUNS[other].server === RUNS[id].server)) continue;
        begin(id, false, states[id].settings);
      }
      const named = new Set();
      view = c.order.map((id) => {
        const s = states[id];
        const base = { id, server: RUNS[id].server };
        if (active.has(id)) return { ...base, state: 'running', manual: active.get(id).manual };
        if (!s.settings.enabled) return { ...base, state: 'off' };
        if (!s.allowed.allowed) return { ...base, state: 'window' };
        if (s.rest) return { ...base, state: 'rest', until: new Date(s.rest).toISOString() };
        if (!s.work) return { ...base, state: 'idle' };
        const slot = c.parallel === 1 ? 'all' : RUNS[id].server;
        const blocker = [...active.keys()].find((other) => c.parallel === 1 || RUNS[other].server === RUNS[id].server);
        const state = named.has(slot) ? 'waiting' : 'next';
        named.add(slot);
        return { ...base, state, ...(blocker ? { waits_for: blocker } : {}) };
      });
      return view;
    } finally {
      ticking = false;
    }
  }

  /** Bald neu planen (nach einem Ende oder einer Änderung der Einstellungen). */
  function kick(ms = 5000) {
    if (!soon) return;
    clearTimeout(soon.timer);
    soon.schedule(ms);
  }

  function start() {
    soon = {
      timer: null,
      schedule(ms) {
        this.timer = setTimeout(async () => {
          try { await tick(); } catch (err) { log.error('[Läufe] Fehler:', err.message); }
          this.schedule(TICK_MS);
        }, ms);
        this.timer.unref();
      },
    };
    soon.schedule(START_AFTER_MS);
  }

  /** Von Hand: 'started', 'busy' (der Platz ist belegt) oder 'running'. */
  async function startManual(id, extra = {}) {
    if (active.has(id)) return 'running';
    const c = await control();
    if (active.size >= c.parallel || [...active.keys()].some((other) => RUNS[other].server === RUNS[id].server)) return 'busy';
    const settings = { ...(await getSettings(id)), ...extra };
    begin(id, true, settings);
    return 'started';
  }

  function stop(id) {
    const entry = active.get(id);
    if (!entry) return false;
    entry.stop = true;
    if (runners[id].stop) runners[id].stop();
    return true;
  }

  return {
    tick, start, kick, startManual, stop,
    isRunning: (id) => active.has(id),
    status: () => view,
    /** Für Tests: wartet, bis alle begonnenen Läufe beendet sind. */
    settled: () => Promise.all([...active.values()].map((e) => e.done)),
  };
}

module.exports = { RUNS, IDS, DEFAULTS, normalize, validate, plan, restAfter, getControl, saveControl, createController };
