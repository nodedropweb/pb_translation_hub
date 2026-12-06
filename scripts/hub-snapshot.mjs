#!/usr/bin/env node
/**
 * Vorher/Nachher-Vergleich EINES Hubs (z. B. live vor und nach dem Rollout).
 *
 * Speichert Prüfsummen der Antworten, auf die sich pb_localizer verlässt, und vergleicht später
 * gegen einen früheren Snapshot. Nur lesende Anfragen, nacheinander mit Pause.
 *
 *   node scripts/hub-snapshot.mjs snapshot <hub-url> <datei.json> [--lang de,fr] [--sample 60]
 *   node scripts/hub-snapshot.mjs compare  <hub-url> <datei.json>
 *
 * Die Modul-Stichprobe wird beim Snapshot aus dem lokalen Übersetzungsbaum
 * (server/data/translations/<lang>) gewählt und im Snapshot gespeichert, damit „compare“
 * exakt dieselben Module abfragt. Exit-Code 1 bei Abweichungen.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [mode, base, file, ...rest] = process.argv.slice(2);
if (!['snapshot', 'compare'].includes(mode) || !base || !file) {
	console.error('Aufruf: hub-snapshot.mjs snapshot|compare <hub-url> <datei.json> [--lang de,fr] [--sample 60]');
	process.exit(2);
}
const opt = (name, def) => {
	const i = rest.indexOf(name);
	return i >= 0 ? rest[i + 1] : def;
};
const DELAY_MS = 300;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const root = base.replace(/\/$/, '');

async function fetchOne(p, method = 'GET') {
	try {
		const res = await fetch(root + p, { method, headers: { 'User-Agent': 'pb-hub-snapshot/1.0' } });
		const text = method === 'HEAD' ? '' : await res.text();
		return { status: res.status, hash: method === 'HEAD' ? '' : sha(text) };
	} catch (e) {
		return { status: 0, hash: String(e).slice(0, 60) };
	}
}

function pickModules(lang, n) {
	const dir = path.join(process.cwd(), 'server', 'data', 'translations', lang);
	if (!fs.existsSync(dir)) return [];
	const names = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_') && f !== 'categories.json').map((f) => f.slice(0, -5));
	const step = Math.max(1, Math.floor(names.length / n));
	return names.filter((_, i) => i % step === 0).slice(0, n);
}

async function collect(plan) {
	const out = {};
	for (const p of plan) {
		out[p] = await fetchOne(p, p === '/api/health' ? 'HEAD' : 'GET');
		await sleep(DELAY_MS);
	}
	return out;
}

if (mode === 'snapshot') {
	const langs = opt('--lang', 'de').split(',');
	const n = Number(opt('--sample', '60'));
	const plan = ['/api/health'];
	for (const l of langs) plan.push(`/api/categories/names?langcode=${l}`);
	for (const l of langs) for (const m of pickModules(l, n)) plan.push(`/api/${l}/${m}.json`);
	plan.push('/api/de/zzz_does_not_exist_1.json');
	console.log(`Snapshot von ${root}: ${plan.length} Anfragen …`);
	const data = await collect(plan);
	fs.writeFileSync(file, JSON.stringify({ taken: new Date().toISOString(), base: root, plan, data }, null, 1));
	const bad = Object.entries(data).filter(([, v]) => v.status === 0 || v.status >= 500);
	console.log(`Gespeichert: ${file} (${plan.length} Einträge, ${bad.length} Fehler)`);
	process.exit(bad.length ? 1 : 0);
}

// compare
const old = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log(`Vergleiche ${root} mit Snapshot vom ${old.taken} (${old.base}) — ${old.plan.length} Anfragen …`);
const now = await collect(old.plan);
let statusDiff = 0;
let contentDiff = 0;
for (const p of old.plan) {
	const a = old.data[p];
	const b = now[p];
	if (a.status !== b.status) {
		statusDiff++;
		console.log(`  ✗ ${p}: Status ${a.status} → ${b.status}`);
	} else if (a.hash !== b.hash) {
		contentDiff++;
		console.log(`  ~ ${p}: Inhalt geändert`);
	}
}
console.log(`\nStatus-Abweichungen: ${statusDiff} · Inhalts-Abweichungen: ${contentDiff} · unverändert: ${old.plan.length - statusDiff - contentDiff}`);
console.log(statusDiff === 0 && contentDiff === 0 ? 'OK — alles wie vorher.' : 'ACHTUNG — Abweichungen prüfen (Inhalte können sich legitim ändern, z. B. durch Freigaben seit dem Snapshot).');
process.exit(statusDiff ? 1 : 0);
