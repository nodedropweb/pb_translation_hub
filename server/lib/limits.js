'use strict';

/**
 * Anfragebegrenzung je Adresse. Die Werte sind großzügig: Eine Drupal-Website fragt mit PB Localizer je Seite des
 * Project Browsers ein gutes Dutzend Übersetzungen ab, und alle ihre Benutzer teilen sich eine Adresse.
 * Angemeldete (die Redaktion) werden nicht begrenzt.
 */

const rateLimit = require('express-rate-limit');

const MINUTE = 60 * 1000;
const positive = (v, fallback) => (Number(v) > 0 ? Math.floor(Number(v)) : fallback);

function limiter(limit, resolveUser, windowMs = MINUTE) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    skip: async (req) => {
      try { return !!(await resolveUser(req)); } catch (e) { return false; }
    },
    message: { error: 'Too many requests. Please try again in a moment.' },
  });
}

/** Vor allen Routen einhängen. */
function install(app, resolveUser, env = process.env) {
  // Alles unter /api
  app.use('/api', limiter(positive(env.RATE_LIMIT_PER_MINUTE, 2400), resolveUser));
  // Aufwendige Abfragen ohne Anmeldung
  app.use(['/api/projects', '/api/stats', '/api/dashboard'], limiter(positive(env.RATE_LIMIT_LISTS_PER_MINUTE, 240), resolveUser));
  app.use('/api/store/search', limiter(positive(env.RATE_LIMIT_SEARCH_PER_MINUTE, 300), resolveUser));
  // Abrufe, die ein fremdes Kontingent verbrauchen
  app.use('/api/unsplash', limiter(positive(env.RATE_LIMIT_UNSPLASH_PER_HOUR, 60), resolveUser, 60 * MINUTE));
}

module.exports = { install, limiter };
