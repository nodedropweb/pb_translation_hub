'use strict';
/**
 * clientServer.js — liefert die gebaute Oberfläche (SvelteKit, statische Dateien) selbst aus.
 *
 * Im Normalbetrieb übernimmt das der nginx im Container `client`. Wo es nur einen Container gibt (zum Beispiel als
 * Cloudron-App), setzt man `SERVE_CLIENT_DIR` auf den Build-Ordner; dann macht der Server es selbst:
 *
 *  - Dateien aus dem Build, mit denselben Cache-Regeln wie im nginx (Dateien mit Hash im Namen ewig, Einstiegsseite,
 *    Service Worker und Manifest nie lange).
 *  - Unbekannte Pfade fallen auf index.html zurück (Routing im Browser), außer /api, /uploads und die rohen
 *    Übersetzungsdateien /<sprache>/<modul>.json.
 *  - Dieselben Schutz-Kopfzeilen wie im nginx (security-headers.conf).
 *
 * Muss VOR helmet eingebunden werden: Dessen Richtlinie (`default-src 'none'`) gilt für Daten, nicht für die Oberfläche.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
};

const NO_CACHE = new Set(['/index.html', '/service-worker.js', '/push-sw.js', '/manifest.webmanifest', '/flutter_service_worker.js']);

/** Pfade, die dem Server gehören und nie auf index.html zurückfallen dürfen. */
function isServerPath(p) {
  return p === '/api' || p.startsWith('/api/') || p === '/uploads' || p.startsWith('/uploads/') || /^\/[a-z]{2}\/.+\.json$/.test(p);
}

function install(app, dir) {
  const root = path.resolve(dir);
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) throw new Error(`SERVE_CLIENT_DIR: ${indexFile} fehlt (Oberfläche nicht gebaut?)`);

  const setHeaders = (res, filePath) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.set(k, v);
    const rel = '/' + path.relative(root, filePath).split(path.sep).join('/');
    if (rel.startsWith('/_app/immutable/')) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    else if (NO_CACHE.has(rel)) res.set('Cache-Control', 'no-cache');
  };

  app.use((req, res, next) => (isServerPath(req.path) ? next() : express.static(root, { index: false, setHeaders })(req, res, next)));

  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || isServerPath(req.path)) return next();
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.set(k, v);
    res.set('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
}

module.exports = { install, isServerPath };
