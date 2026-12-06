'use strict';

/**
 * Verlauf: Vor jedem Überschreiben einer Übersetzung (Speichern, Gemini, DeepL) wandert die bisherige Fassung in die
 * "Früheren Versionen", falls sie dort noch nicht steht. So geht keine Fassung verloren, auch keine direkt freigegebene.
 */
async function preserveVersion(db, { machineName, langcode, userId }) {
  const [old] = await db.execute(
    'SELECT title, summary, body, source_hash FROM translations WHERE machine_name = ? AND langcode = ?',
    [machineName, langcode]
  );
  const o = old[0];
  if (!o || !((o.body || '').trim() || (o.summary || '').trim())) return false;
  const [dupe] = await db.execute(
    `SELECT id FROM translation_suggestions
      WHERE machine_name = ? AND langcode = ? AND title <=> ? AND summary <=> ? AND body <=> ? LIMIT 1`,
    [machineName, langcode, o.title, o.summary, o.body]
  );
  if (dupe.length) return false;
  await db.execute(
    `INSERT INTO translation_suggestions
       (machine_name, langcode, title, summary, body, source_hash, user_id, suggestion_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', NOW() - INTERVAL 2 SECOND)`,
    [machineName, langcode, o.title, o.summary, o.body, o.source_hash, userId]
  );
  return true;
}

module.exports = { preserveVersion };
