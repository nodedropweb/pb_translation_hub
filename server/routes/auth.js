const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const { encryptSecret, decryptSecret } = require('../lib/secretCrypto');
const { passwordProblem, keyHint, isLangcode } = require('../lib/security');

// 15 attempts / 15 min per IP — generous enough for real users who mistype a
// password a few times, tight enough to make online brute-forcing impractical.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});
// Zusätzlich je Benutzername, damit Versuche von vielen Adressen aus auffallen. Erfolgreiche Anmeldungen zählen nicht.
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${String(req.body?.username || '').trim().toLowerCase().slice(0, 60)}`,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

/** Ein Konto für den Browser: ohne die Schlüssel selbst, nur mit der Angabe, ob sie hinterlegt sind. */
function publicUser(user) {
  const google = decryptSecret(user.google_ai_key);
  const deepl = decryptSecret(user.deepl_api_key);
  let languages = [];
  try { languages = user.target_languages ? JSON.parse(user.target_languages) : []; } catch (e) { languages = []; }
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    avatar_url: user.avatar_url,
    role: user.role,
    user_type: user.user_type,
    target_languages: languages,
    ai_batch_limit: user.ai_batch_limit,
    ai_prompt: user.ai_prompt,
    last_reviewed_project: user.last_reviewed_project,
    has_google_ai_key: !!google,
    google_ai_key_hint: keyHint(google),
    has_deepl_api_key: !!deepl,
    deepl_api_key_hint: keyHint(deepl),
  };
}

const { fetchGravatar, fetchGravatarQr, qrFileName } = require('../lib/gravatar');
const { rejectedKey } = require('../lib/keyCheck');

module.exports = (ctx) => {
  const { db, authenticateToken, JWT_SECRET, uploadAvatar, sniffImage } = ctx;
  const AVATAR_DIR = path.join(__dirname, '../uploads/avatars');
  const sign = (user) => jwt.sign({ id: user.id, username: user.username, tv: Number(user.token_version || 0) }, JWT_SECRET, { expiresIn: '7d' });
  const router = express.Router();

  // Check registration status (public)
  router.get('/auth/registration-status', async (req, res) => {
    try {
      const [settings] = await db.execute('SELECT setting_value FROM site_settings WHERE setting_key = ?', ['registration_enabled']);
      const enabled = !(settings.length > 0 && settings[0].setting_value === '0');
      res.json({ enabled });
    } catch (err) {
      res.json({ enabled: true });
    }
  });

  // Register a new user
  router.post('/auth/register', authLimiter, async (req, res) => {
    const { username, password, email, user_type, target_languages } = req.body;
    try {
      const [settings] = await db.execute('SELECT setting_value FROM site_settings WHERE setting_key = ?', ['registration_enabled']);
      if (settings.length > 0 && settings[0].setting_value === '0') {
        return res.status(403).json({ error: 'Registration is currently disabled by the administrator' });
      }

      if (!username || !password || !email) {
        return res.status(400).json({ error: 'Username, password and email are required' });
      }
      const weak = passwordProblem(password);
      if (weak) return res.status(400).json({ error: weak });
      if (typeof username !== 'string' || !/^[\p{L}\p{N}_.@ -]{2,50}$/u.test(username)) {
        return res.status(400).json({ error: 'Der Benutzername darf Buchstaben, Ziffern, Leerzeichen, Punkt, Bindestrich, Unterstrich und @ enthalten (2 bis 50 Zeichen).' });
      }
      if (!user_type || !['translator', 'reviewer'].includes(user_type)) {
        return res.status(400).json({ error: 'Invalid user type' });
      }
      if (!target_languages || !Array.isArray(target_languages) || target_languages.length === 0 || target_languages.length > 100 || !target_languages.every(isLangcode)) {
        return res.status(400).json({ error: 'At least one target language is required' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const [result] = await db.execute(
        'INSERT INTO users (username, password, name, email, target_languages, user_type, requested_role, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [username, hashedPassword, username, email, JSON.stringify(target_languages), 'translator', user_type, 0]
      );
      res.json({ success: true, userId: result.insertId });
    } catch (err) {
      console.error('Registration Error:', err);
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(400).json({ error: 'Username already exists' });
      }
      res.status(500).json({ error: 'Registration failed' });
    }
  });

  // Login
  router.post('/auth/login', authLimiter, accountLimiter, async (req, res) => {
    const { username, password } = req.body;
    try {
      const [rows] = await db.execute('SELECT * FROM users WHERE username = ?', [username]);
      if (rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

      const user = rows[0];
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) return res.status(401).json({ error: 'Invalid credentials' });

      if (user.is_active === 0) {
        return res.status(403).json({ error: 'Your account is pending approval by an administrator.' });
      }

      res.json({ token: sign(user), user: publicUser(user) });
    } catch (err) {
      res.status(500).json({ error: 'Login failed' });
    }
  });

  // Get current user profile
  router.get('/auth/me', authenticateToken, async (req, res) => {
    try {
      const [rows] = await db.execute('SELECT id, username, name, email, avatar_url, role, user_type, target_languages, is_active, google_ai_key, ai_batch_limit, ai_prompt, deepl_api_key, last_reviewed_project FROM users WHERE id = ?', [req.user.id]);
      if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
      res.json(publicUser(rows[0]));
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch user' });
    }
  });

  // Update profile. Schlüssel: Text = neu setzen, null = löschen, leer oder weggelassen = unverändert lassen.
  router.put('/user/profile', authenticateToken, async (req, res) => {
    const { name, email, google_ai_key, ai_batch_limit, ai_prompt, deepl_api_key } = req.body;
    try {
      const rejected = await rejectedKey({ google: google_ai_key, deepl: deepl_api_key });
      if (rejected) return res.status(400).json({ error: rejected });
      const sets = ['name = ?', 'email = ?', 'ai_batch_limit = ?', 'ai_prompt = ?'];
      const values = [name ?? null, email ?? null, Math.min(Math.max(parseInt(ai_batch_limit, 10) || 5, 1), 100), ai_prompt || null];
      for (const [column, value] of [['google_ai_key', google_ai_key], ['deepl_api_key', deepl_api_key]]) {
        if (value === null) { sets.push(`${column} = NULL`); continue; }
        const key = typeof value === 'string' ? value.trim() : '';
        if (!key) continue;
        if (key.length > 120) return res.status(400).json({ error: 'Dieser Schlüssel ist zu lang.' });
        sets.push(`${column} = ?`);
        values.push(encryptSecret(key));
      }
      await db.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...values, req.user.id]);
      res.json({ success: true });
    } catch (err) {
      console.error('Profile update failed:', err.message);
      res.status(500).json({ error: 'Profile update failed' });
    }
  });

  // Update password
  router.put('/user/password', authLimiter, authenticateToken, async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const weak = passwordProblem(newPassword);
    if (weak) return res.status(400).json({ error: weak });
    try {
      const [rows] = await db.execute('SELECT password FROM users WHERE id = ?', [req.user.id]);
      if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
      
      const isMatch = await bcrypt.compare(currentPassword, rows[0].password);
      if (!isMatch) return res.status(400).json({ error: 'Current password incorrect' });
      
      const hashed = await bcrypt.hash(newPassword, 10);
      // Neue Token-Version: Alle anderen Anmeldungen enden sofort; diese bekommt ein neues Token.
      await db.execute('UPDATE users SET password = ?, token_version = token_version + 1 WHERE id = ?', [hashed, req.user.id]);
      const [fresh] = await db.execute('SELECT id, username, token_version FROM users WHERE id = ?', [req.user.id]);
      res.json({ success: true, token: sign(fresh[0]) });
    } catch (err) {
      res.status(500).json({ error: 'Password update failed' });
    }
  });

  // Profilbild speichern (Upload oder Gravatar): Der Inhalt entscheidet, die Endung vergibt der Server.
  const storeAvatar = async (userId, buffer, ext) => {
    const filename = `avatar-${userId}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
    await fs.ensureDir(AVATAR_DIR);
    await fs.writeFile(path.join(AVATAR_DIR, filename), buffer, { flag: 'wx' });
    const avatarUrl = `/uploads/avatars/${filename}`;
    await db.execute('UPDATE users SET avatar_url = ? WHERE id = ?', [avatarUrl, userId]);
    return avatarUrl;
  };

  router.post('/user/avatar', authenticateToken, uploadAvatar.single('avatar'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const ext = sniffImage(req.file.buffer);
    if (!ext) return res.status(400).json({ error: 'Erlaubt sind nur Bilder im Format PNG, JPEG, WebP oder GIF.' });
    try {
      res.json({ success: true, avatarUrl: await storeAvatar(req.user.id, req.file.buffer, ext) });
    } catch (err) {
      console.error('Avatar update failed:', err.message);
      res.status(500).json({ error: 'Avatar update failed' });
    }
  });

  // Das Gravatar-Bild zur eigenen E-Mail-Adresse einmalig holen (lib/gravatar.js).
  router.post('/user/avatar/gravatar', authenticateToken, async (req, res) => {
    try {
      const [rows] = await db.execute('SELECT email FROM users WHERE id = ?', [req.user.id]);
      const email = rows[0] && rows[0].email;
      if (!email) return res.status(400).json({ error: 'In Ihrem Profil fehlt die E-Mail-Adresse.' });
      let buffer;
      try {
        buffer = await fetchGravatar(email);
      } catch (err) {
        console.error('Gravatar fetch failed:', err.message);
        return res.status(502).json({ error: 'Gravatar ist gerade nicht erreichbar.' });
      }
      if (!buffer) return res.status(404).json({ error: 'Zu Ihrer E-Mail-Adresse gibt es kein Gravatar-Bild.' });
      const ext = sniffImage(buffer);
      if (!ext) return res.status(502).json({ error: 'Gravatar hat kein Bild geliefert.' });
      const avatarUrl = await storeAvatar(req.user.id, buffer, ext);
      // Der QR-Code ist Beiwerk: Fehlt er, bleibt das Bild trotzdem übernommen.
      try {
        const qr = await fetchGravatarQr(email);
        if (qr && sniffImage(qr) === 'png') await fs.writeFile(path.join(AVATAR_DIR, qrFileName(path.basename(avatarUrl))), qr);
      } catch (err) {
        console.error('Gravatar QR fetch failed:', err.message);
      }
      res.json({ success: true, avatarUrl });
    } catch (err) {
      console.error('Avatar update failed:', err.message);
      res.status(500).json({ error: 'Avatar update failed' });
    }
  });

  return router;
};
