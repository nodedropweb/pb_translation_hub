#!/usr/bin/env node
/**
 * Übersetzt Stichwörter und Anwendungsfälle der Module (store_module_docs) mit Gemini in eine Sprache und speichert sie
 * in store_module_docs_i18n (lib/agentDocsTranslate.js). Der Schlüssel ist der Google-AI-Schlüssel eines Benutzers.
 *
 * Ohne --yes ist es ein TESTLAUF: gezählt und die Kosten geschätzt, nichts geschickt, nichts geschrieben.
 *
 *   node scripts/translate-agent-docs.js --lang de --user 1 --top 500            die 500 beliebtesten ohne Übersetzung (Testlauf)
 *   node scripts/translate-agent-docs.js --lang de --user 1 --top 500 --yes      wirklich übersetzen
 *   node scripts/translate-agent-docs.js --lang de --user 1 --names metatag,token --yes
 *   --redo                                                                       auch schon KI-übersetzte neu machen (Handtexte nie)
 *
 * Läuft nacheinander mit kleiner Pause und macht nach einem Abbruch einfach weiter (Fertiges wird übersprungen).
 */
const mysql = require('mysql2/promise');
const { decryptSecret } = require('../lib/secretCrypto');
const { translateDoc } = require('../lib/agentDocsTranslate');
const jobs = require('../lib/agentDocsJob');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const args = process.argv.slice(2);
  const get = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const lang = get('--lang');
  const userId = Number(get('--user')) || null;
  const top = Number(get('--top')) || 100;
  const names = (get('--names') || '').split(',').map((n) => n.trim()).filter(Boolean);
  const yes = args.includes('--yes');
  const redo = args.includes('--redo');
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(lang || '') || !userId) {
    console.error('Angeben: --lang <code> --user <Benutzer-ID> [--top N | --names a,b] [--redo] [--yes]');
    process.exit(2);
  }
  const langName = jobs.languageName(lang);
  const db = mysql.createPool({ host: process.env.DB_HOST || '127.0.0.1', user: process.env.DB_USER || 'pb_hub', password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'pb_translation_hub' });
  try {
    const [[user]] = await db.execute('SELECT google_ai_key FROM users WHERE id = ?', [userId]);
    const apiKey = user ? decryptSecret(user.google_ai_key) : null;
    if (!apiKey) { console.error('Für diesen Benutzer ist kein Google-AI-Schlüssel gespeichert.'); process.exit(1); }

    const list = await jobs.listToTranslate(db, { lang, top, names, redo });
    const est = await jobs.estimateFor(db, list);
    console.log(`${list.length} Module nach ${langName} (${lang}); etwa ${est.inputTokens} Token hinein, ${est.outputTokens} hinaus; Kosten ${est.cost === null ? 'unbekannt (Preise des Modells nicht hinterlegt)' : `etwa ${est.cost.toFixed(2)} USD`}.`);
    if (!yes) { console.log('Testlauf: nichts geschickt. Mit --yes übersetzen.'); return; }

    const glossary = await jobs.loadGlossary(db, lang);
    const call = jobs.geminiCall(apiKey);
    const stats = { translated: 0, 'skipped-human': 0, 'no-docs': 0, failed: 0 };
    for (const [i, name] of list.entries()) {
      try {
        stats[await translateDoc(db, { name, lang, langName, call, glossary, userId })] += 1;
      } catch (err) {
        stats.failed += 1;
        console.error(`\n${name}: ${err.message}`);
        if (err.response && [401, 403, 429].includes(err.response.status)) { console.error('Schlüssel ungültig oder Limit erreicht: Abbruch (Fertiges bleibt gespeichert).'); break; }
      }
      process.stdout.write(`\r${i + 1}/${list.length}  übersetzt ${stats.translated}, Fehler ${stats.failed}   `);
      await sleep(300);
    }
    console.log(`\nFertig: ${JSON.stringify(stats)}`);
  } finally {
    await db.end();
  }
})().catch((err) => { console.error('Fehler:', err.message); process.exit(1); });
