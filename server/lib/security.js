'use strict';

/**
 * Prüfungen, die mehrere Routen brauchen: gültige Namen (damit nie ein Pfad aus ungeprüfter Eingabe entsteht),
 * Rechte, Passwortregeln und die Erkennung echter Bilddateien. Reine Funktionen, mit `node --test` geprüft.
 */

const LANGCODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i;
// Maschinennamen werden zu Dateinamen: keine Schrägstriche, kein Anfang mit Punkt.
const MACHINE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

const isLangcode = (v) => typeof v === 'string' && LANGCODE.test(v);
const isMachineName = (v) => typeof v === 'string' && MACHINE_NAME.test(v) && !v.includes('..');

const isAdminUser = (user) => !!user && user.role === 'admin';
const isReviewer = (user) => !!user && (user.role === 'admin' || user.user_type === 'reviewer');

/** Admins dürfen jede Sprache, alle anderen nur die Sprachen ihres Kontos. */
function canEditLanguage(user, langcode) {
  if (!user || !isLangcode(langcode)) return false;
  if (isAdminUser(user)) return true;
  const mine = Array.isArray(user.target_languages) ? user.target_languages : [];
  return mine.some((l) => String(l).toLowerCase() === langcode.toLowerCase());
}

/**
 * Darf diese Person die vorhandene Übersetzung überschreiben? Eine freigegebene, aktuelle Übersetzung ändern nur
 * Reviewer und Admins (jedes Speichern nimmt sie bis zur neuen Freigabe aus der Auslieferung). Veraltete darf jede
 * Person der Sprache aktualisieren, das ist die normale Übersetzungsarbeit.
 * Gibt null (erlaubt) oder eine Meldung zurück.
 */
async function overwriteProblem(db, user, langcode, machineName) {
  if (isReviewer(user)) return null;
  const [rows] = await db.execute(
    `SELECT t.is_reviewed, t.source_hash, p.src_hash FROM translations t
       LEFT JOIN projects p ON p.machine_name = t.machine_name
      WHERE t.machine_name = ? AND t.langcode = ?`, [machineName, langcode]);
  const row = rows[0];
  if (!row || Number(row.is_reviewed) !== 1) return null;
  const stale = !!row.source_hash && !!row.src_hash && row.source_hash !== row.src_hash;
  return stale ? null : 'Diese Übersetzung ist freigegeben. Nur Reviewer und Admins können sie ändern.';
}

/** Gibt null (in Ordnung) oder eine Meldung zurück. */
function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) return `Das Passwort braucht mindestens ${PASSWORD_MIN} Zeichen.`;
  if (password.length > PASSWORD_MAX) return `Das Passwort darf höchstens ${PASSWORD_MAX} Zeichen haben.`;
  return null;
}

/** Erkennt PNG, JPEG, WebP und GIF am Inhalt (nicht an Name oder behauptetem Typ). Gibt die Dateiendung oder null zurück. */
function sniffImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  const gif = buffer.toString('ascii', 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif';
  return null;
}

/** Zeigt von einem gespeicherten Schlüssel nur, dass es ihn gibt, und höchstens die letzten vier Zeichen. */
function keyHint(key) {
  if (typeof key !== 'string' || key === '') return null;
  return key.length >= 12 ? `…${key.slice(-4)}` : '…';
}

module.exports = {
  isLangcode, isMachineName, isAdminUser, isReviewer, canEditLanguage, overwriteProblem,
  passwordProblem, sniffImage, keyHint, PASSWORD_MIN,
};
