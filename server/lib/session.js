'use strict';

/**
 * Anmeldung prüfen: Die Signatur des Tokens genügt nicht. Bei jeder Anfrage werden Status, Rolle und Token-Version
 * aus der Datenbank gelesen. So wirken Sperren, Löschen, Herabstufen und ein neues Passwort sofort.
 */

const jwt = require('jsonwebtoken');

const parseList = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

/** Gibt den aktuellen Benutzer zu einem Token zurück oder null. Fehler der Datenbank werden geworfen. */
async function userForToken(db, token, secret) {
  let claims;
  try {
    claims = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch (e) {
    return null;
  }
  const [rows] = await db.execute(
    'SELECT id, username, role, user_type, target_languages, is_active, token_version FROM users WHERE id = ?', [claims.id ?? 0]);
  const user = rows[0];
  if (!user || !Number(user.is_active) || Number(user.token_version || 0) !== Number(claims.tv || 0)) return null;
  return {
    id: user.id, username: user.username, role: user.role, user_type: user.user_type,
    target_languages: parseList(user.target_languages),
  };
}

const bearer = (req) => {
  const header = req.headers.authorization;
  return header && header.split(' ')[1];
};

/** Die drei Middlewares. 401 = nicht (mehr) angemeldet, 403 = angemeldet, aber nicht berechtigt. */
function createAuth(db, secret) {
  // Je Anfrage nur einmal nachsehen (Anfragebegrenzung und Route fragen beide).
  const resolve = async (req) => {
    if (req.sessionUser === undefined) {
      const token = bearer(req);
      req.sessionUser = token ? await userForToken(db, token, secret) : null;
    }
    return req.sessionUser;
  };
  const authenticateToken = async (req, res, next) => {
    if (!bearer(req)) return res.status(401).json({ error: 'Access denied. No token provided.' });
    try {
      const user = await resolve(req);
      if (!user) return res.status(401).json({ error: 'Invalid or expired token.' });
      req.user = user;
      next();
    } catch (e) {
      console.error('[Auth]', e.message);
      res.status(500).json({ error: 'Authentication failed' });
    }
  };
  const optionalAuth = async (req, res, next) => {
    try {
      req.user = await resolve(req);
    } catch (e) {
      console.error('[Auth]', e.message);
      req.user = null;
    }
    next();
  };
  return { authenticateToken, optionalAuth, resolve };
}

module.exports = { createAuth, userForToken };
