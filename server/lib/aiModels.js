'use strict';

/**
 * Zentrale Gemini-Konfiguration: Modell-ID, Anzeigename und Preise.
 *
 * Warum zentral: Google stellt Modelle ein (siehe
 * https://ai.google.dev/gemini-api/docs/deprecations). Modell und Preise standen
 * früher fest in ai.js UND im Flutter-Kostendialog. Jetzt gibt es genau eine
 * Quelle; der Client holt sich Modell + Preise per GET /api/ai/model-info.
 *
 * Umstellung ohne Code-Änderung (server/.env):
 *   GEMINI_MODEL=gemini-3.5-flash-lite
 *   GEMINI_MODEL_LABEL=Gemini 3.5 Flash-Lite
 *   GEMINI_PRICE_INPUT_PER_M=...   # USD pro 1 Mio. Input-Token
 *   GEMINI_PRICE_OUTPUT_PER_M=...  # USD pro 1 Mio. Output-Token
 *
 * WICHTIG: Beim Wechsel die Preise von https://ai.google.dev/gemini-api/docs/pricing
 * prüfen und eintragen — die Defaults unten gelten nur für das aktuelle Modell.
 */

const DEFAULT_MODEL = 'gemini-3.1-flash-lite';

// Bekannte Preise (USD / 1 Mio. Token, Standard-Tier). Unbekannte Modelle MÜSSEN
// über die GEMINI_PRICE_*-Variablen bepreist werden, sonst melden wir das offen.
// Quelle: https://ai.google.dev/gemini-api/docs/pricing (Paid Standard, Text-Input,
// Output inkl. Thinking-Token), gelesen am 2026-11-07. Batch/Flex kosten jeweils 50 %.
const KNOWN_PRICING = {
  'gemini-3.1-flash-lite': { label: 'Gemini 3.1 Flash-Lite', input: 0.25, output: 1.5 },
  'gemini-3.5-flash-lite': { label: 'Gemini 3.5 Flash-Lite', input: 0.3, output: 2.5 },
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function getModelInfo() {
  const model = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const known = KNOWN_PRICING[model] || null;

  const input = num(process.env.GEMINI_PRICE_INPUT_PER_M) ?? known?.input ?? null;
  const output = num(process.env.GEMINI_PRICE_OUTPUT_PER_M) ?? known?.output ?? null;

  return {
    model,
    label: process.env.GEMINI_MODEL_LABEL || known?.label || model,
    pricing: { input, output, currency: 'USD', per: 1000000 },
    // false = Preise unbekannt → Client zeigt „Preis unbekannt“ statt zu raten.
    pricingKnown: input !== null && output !== null,
  };
}

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Endpoint + Header für einen Gemini-Aufruf. Der API-Key geht in den Header
 * `x-goog-api-key`, NICHT in die URL: URLs landen in Proxy-/Access-Logs und
 * Fehlermeldungen (axios hängt sie an), Header nicht.
 */
function geminiRequest(apiKey, method) {
  const { model } = getModelInfo();
  return {
    url: `${API_BASE}/${model}:${method}`,
    config: { headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' } },
  };
}

/**
 * Kostenschätzung aus gezählten Input-Token. Output wird aus dem Input
 * abgeleitet (Übersetzung ≈ Länge des Quelltexts); Sicherheitsaufschlag 25 %.
 * Gibt `cost: null` zurück, wenn die Preise des Modells unbekannt sind.
 */
function estimateCost(inputTokens, promptOverheadTokens = 300) {
  const info = getModelInfo();
  const contentTokens = Math.max(inputTokens - promptOverheadTokens, 0);
  const outputTokens = Math.ceil(contentTokens * 1.1);
  if (!info.pricingKnown) {
    return { inputTokens, outputTokens, cost: null, info };
  }
  const per = info.pricing.per;
  const raw = (inputTokens * info.pricing.input + outputTokens * info.pricing.output) / per;
  return { inputTokens, outputTokens, cost: raw * 1.25, info };
}

module.exports = { getModelInfo, geminiRequest, estimateCost };
