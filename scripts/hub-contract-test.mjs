#!/usr/bin/env node
/**
 * Vertragstest für das Drupal-Modul pb_localizer.
 *
 * pb_localizer verlässt sich auf genau diese Hub-Endpunkte:
 *   HEAD /api/health                      → Hub erreichbar (Status < 500)
 *   GET  /api/{lang}/{modul}.json         → 200 + JSON mit is_reviewed/title/summary/body, 404 = keine Übersetzung
 *   GET  /api/categories/names?langcode=  → UUID → Kategoriename (+ __label_*-Schlüssel)
 *
 * Der Test fragt dieselben Endpunkte bei zwei Hubs ab (z. B. live und neu) und vergleicht die
 * Antworten. Es werden NUR lesende Anfragen gesendet, nacheinander mit Pause (schonend).
 *
 * Aufruf:
 *   node scripts/hub-contract-test.mjs <referenz-url> <prüfling-url> [--lang de,fr] [--sample 30]
 *   z. B.  node scripts/hub-contract-test.mjs https://pb.drupaltutorials.de http://localhost:5173
 *
 * Exit-Code 0 = Verträge erfüllt (Unterschiede im Inhalt werden nur gemeldet), 1 = Vertragsbruch.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name, def) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : def;
};
const [REF, NEW] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!REF || !NEW) {
	console.error('Aufruf: node hub-contract-test.mjs <referenz-url> <prüfling-url> [--lang de,fr] [--sample 30]');
	process.exit(2);
}
const LANGS = flag('--lang', 'de').split(',');
const SAMPLE = Number(flag('--sample', '30'));
const DELAY_MS = 300;
const UA = 'pb-hub-contract-test/1.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(base, p, method = 'GET') {
	try {
		const res = await fetch(base.replace(/\/$/, '') + p, { method, headers: { 'User-Agent': UA, 'X-PB-Site-Url': 'https://contract-test.invalid' } });
		const text = method === 'HEAD' ? '' : await res.text();
		let json = null;
		try { json = JSON.parse(text); } catch { /* kein JSON */ }
		return { status: res.status, type: res.headers.get('content-type') ?? '', text, json };
	} catch (e) {
		return { status: 0, type: '', text: String(e), json: null };
	}
}

let breaks = 0;
let diffs = 0;
const fail = (msg) => { breaks++; console.log(`  ✗ VERTRAGSBRUCH: ${msg}`); };
const note = (msg) => { diffs++; console.log(`  ~ Inhalt weicht ab: ${msg}`); };
const ok = (msg) => console.log(`  ✓ ${msg}`);

// ── Stichprobe von Modulnamen: aus dem lokalen Übersetzungsbaum, falls vorhanden ──
function sampleModules(lang, n) {
	const dir = path.join(process.cwd(), 'server', 'data', 'translations', lang);
	if (!fs.existsSync(dir)) return [];
	const names = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_') && f !== 'categories.json').map((f) => f.slice(0, -5));
	// gleichmäßig über die Liste verteilt statt nur die ersten n
	const step = Math.max(1, Math.floor(names.length / n));
	return names.filter((_, i) => i % step === 0).slice(0, n);
}

console.log(`Referenz: ${REF}\nPrüfling: ${NEW}\n`);

// 1) Health
console.log('1) HEAD /api/health');
for (const [label, base] of [['Referenz', REF], ['Prüfling', NEW]]) {
	const r = await get(base, '/api/health', 'HEAD');
	r.status > 0 && r.status < 500 ? ok(`${label}: ${r.status}`) : fail(`${label}: Status ${r.status}`);
	await sleep(DELAY_MS);
}

// 2) Kategorien
for (const lang of LANGS) {
	console.log(`\n2) GET /api/categories/names?langcode=${lang}`);
	const a = await get(REF, `/api/categories/names?langcode=${lang}`); await sleep(DELAY_MS);
	const b = await get(NEW, `/api/categories/names?langcode=${lang}`); await sleep(DELAY_MS);
	if (a.status !== b.status) { fail(`Status ${a.status} (Referenz) ≠ ${b.status} (Prüfling)`); continue; }
	if (a.status !== 200) { ok(`beide ${a.status}`); continue; }
	if (!b.type.includes('json')) fail(`Content-Type ${b.type}`);
	const ak = Object.keys(a.json ?? {}); const bk = Object.keys(b.json ?? {});
	const missing = ak.filter((k) => !(k in b.json));
	const wrong = ak.filter((k) => k in b.json && a.json[k] !== b.json[k]);
	if (missing.length) fail(`${missing.length} Kategorie-Schlüssel fehlen im Prüfling (z. B. ${missing.slice(0, 3).join(', ')})`);
	else ok(`alle ${ak.length} Schlüssel vorhanden (Prüfling hat ${bk.length})`);
	if (wrong.length) note(`${wrong.length} Kategorienamen unterscheiden sich (z. B. ${wrong.slice(0, 3).join(', ')})`);
	const labels = ak.filter((k) => k.startsWith('__label_'));
	if (labels.some((k) => !(k in b.json))) fail('__label_*-Schlüssel fehlen');
}

// 3) Modul-Übersetzungen
for (const lang of LANGS) {
	const mods = sampleModules(lang, SAMPLE);
	console.log(`\n3) GET /api/${lang}/<modul>.json — ${mods.length} Stichproben + 3 unbekannte Module`);
	const all = [...mods, 'zzz_does_not_exist_1', 'zzz_does_not_exist_2', 'zzz_does_not_exist_3'];
	let same = 0;
	for (const m of all) {
		const a = await get(REF, `/api/${lang}/${m}.json`); await sleep(DELAY_MS);
		const b = await get(NEW, `/api/${lang}/${m}.json`); await sleep(DELAY_MS);
		if (a.status !== b.status) {
			// Live kann nach dem Datenimport neu freigegeben/zurückgezogen haben → als Hinweis, nicht als Bruch
			if ((a.status === 200 && b.status === 404) || (a.status === 404 && b.status === 200)) note(`${m}: ${a.status} (Referenz) vs ${b.status} (Prüfling)`);
			else fail(`${m}: Status ${a.status} (Referenz) ≠ ${b.status} (Prüfling)`);
			continue;
		}
		if (b.status !== 200) { same++; continue; }
		if (!b.type.includes('json')) { fail(`${m}: Content-Type ${b.type}`); continue; }
		const need = ['title', 'body'];
		const lacks = need.filter((k) => !(k in (b.json ?? {})));
		if (lacks.length) { fail(`${m}: Felder fehlen: ${lacks.join(', ')}`); continue; }
		if (typeof b.json.is_reviewed !== 'boolean') { fail(`${m}: is_reviewed fehlt/kein Boolean (Qualitäts-Gate von pb_localizer!)`); continue; }
		if (JSON.stringify(a.json) === JSON.stringify(b.json)) same++;
		else if (a.json.is_reviewed !== b.json.is_reviewed) note(`${m}: is_reviewed ${a.json.is_reviewed} → ${b.json.is_reviewed}`);
		else note(`${m}: Text/Felder unterscheiden sich`);
	}
	ok(`${same} von ${all.length} Antworten identisch`);
}

console.log(`\nErgebnis: ${breaks} Vertragsbrüche, ${diffs} inhaltliche Abweichungen`);
process.exit(breaks ? 1 : 0);
