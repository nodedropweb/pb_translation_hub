'use strict';

const express = require('express');
const axios = require('axios');

/**
 * Rechtschreib- und Grammatikprüfung über einen eigenen LanguageTool-Container.
 *
 *   GET  /api/languagetool/status?langcode=de   → { available, supported, code }
 *   POST /api/languagetool/check                → { matches: [...] }
 *        { langcode, annotation: [{text}|{markup}, …], ignore?: string[] }
 *
 * Der Browser spricht nur mit dem Hub (mit Login); der Text verlässt den Server nicht.
 * Fällt der Dienst aus, antwortet /status mit available:false und der Editor läuft ohne Prüfung.
 */
module.exports = (ctx) => {
  const { authenticateToken } = ctx;
  const router = express.Router();

  const LT_URL = (process.env.LANGUAGETOOL_URL || 'http://languagetool:8010').replace(/\/$/, '');
  const MAX_CHARS = 120000;

  // Bevorzugte Varianten, wenn der Hub nur einen Basiscode kennt
  const PREFERRED = { de: 'de-DE', en: 'en-US', pt: 'pt-PT', 'pt-br': 'pt-BR', ca: 'ca-ES', nl: 'nl', fr: 'fr', es: 'es', it: 'it', pl: 'pl-PL', ru: 'ru-RU', uk: 'uk-UA', sv: 'sv', da: 'da-DK', el: 'el-GR', ja: 'ja-JP', zh: 'zh-CN', 'zh-hans': 'zh-CN' };

  // Eher störend bei übersetzten Modulbeschreibungen (Stil, Satzanfänge in Stichpunkten …)
  const DISABLED_CATEGORIES = 'STYLE';
  const DISABLED_RULES = 'WHITESPACE_RULE,UPPERCASE_SENTENCE_START';

  let langCache = { at: 0, list: [] };
  async function supportedLanguages() {
    if (Date.now() - langCache.at < 3600e3 && langCache.list.length) return langCache.list;
    const r = await axios.get(`${LT_URL}/v2/languages`, { timeout: 4000 });
    langCache = { at: Date.now(), list: Array.isArray(r.data) ? r.data : [] };
    return langCache.list;
  }

  /** Hub-Sprachcode → LanguageTool-Code (oder null, wenn nicht unterstützt). */
  async function mapLang(hubCode) {
    const list = await supportedLanguages();
    const longCodes = new Set(list.map((l) => l.longCode));
    const lc = String(hubCode || '').toLowerCase();
    const pref = PREFERRED[lc];
    if (pref && longCodes.has(pref)) return pref;
    const exact = list.find((l) => l.longCode.toLowerCase() === lc);
    if (exact) return exact.longCode;
    const base = lc.split(/[-_]/)[0];
    const prefBase = PREFERRED[base];
    if (prefBase && longCodes.has(prefBase)) return prefBase;
    const byBase = list.find((l) => l.code.toLowerCase() === base);
    return byBase ? byBase.longCode : null;
  }

  router.get('/languagetool/status', authenticateToken, async (req, res) => {
    try {
      const code = await mapLang(req.query.langcode);
      res.json({ available: true, supported: !!code, code });
    } catch {
      res.json({ available: false, supported: false, code: null });
    }
  });

  router.post('/languagetool/check', authenticateToken, async (req, res) => {
    const { langcode, annotation, ignore } = req.body || {};
    if (!Array.isArray(annotation) || !annotation.length) return res.status(400).json({ error: 'annotation fehlt' });
    const parts = annotation.map((a) => (typeof a?.text === 'string' ? { text: a.text } : typeof a?.markup === 'string' ? { markup: a.markup, ...(typeof a.interpretAs === 'string' ? { interpretAs: a.interpretAs } : {}) } : null));
    if (parts.some((p) => !p)) return res.status(400).json({ error: 'ungültige annotation' });
    const full = parts.map((p) => p.text ?? p.markup).join('');
    if (full.length > MAX_CHARS) return res.status(413).json({ error: 'Text zu lang für die Prüfung' });

    let code;
    try {
      code = await mapLang(langcode);
    } catch {
      return res.status(503).json({ error: 'Prüfdienst nicht erreichbar' });
    }
    if (!code) return res.json({ supported: false, matches: [] });

    const ignoreSet = new Set((Array.isArray(ignore) ? ignore : []).map((w) => String(w).toLowerCase()));
    try {
      const body = new URLSearchParams({
        language: code,
        data: JSON.stringify({ annotation: parts }),
        disabledCategories: DISABLED_CATEGORIES,
        disabledRules: DISABLED_RULES
      });
      const r = await axios.post(`${LT_URL}/v2/check`, body.toString(), {
        timeout: 20000,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      const matches = [];
      for (const m of r.data.matches || []) {
        const issue = m.rule?.issueType || '';
        const kind = issue === 'misspelling' ? 'spelling' : /style|register|locale-violation/.test(issue) ? 'style' : 'grammar';
        const word = full.substr(m.offset, m.length);
        // Wörter, die so schon im Original stehen (Eigennamen, Modulnamen) oder im Glossar vorkommen
        if (kind === 'spelling' && ignoreSet.has(word.toLowerCase())) continue;
        matches.push({
          offset: m.offset,
          length: m.length,
          kind,
          message: m.message,
          shortMessage: m.shortMessage || '',
          ruleId: m.rule?.id,
          replacements: (m.replacements || []).slice(0, 5).map((x) => x.value)
        });
      }
      res.json({ supported: true, code, matches });
    } catch (e) {
      console.error('[LanguageTool] Anfrage fehlgeschlagen:', e.message);
      res.status(503).json({ error: 'Prüfdienst nicht erreichbar' });
    }
  });

  return router;
};
