/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/**
 * Service Worker: macht die App installierbar und startet die Oberfläche sofort
 * (App-Shell aus dem Cache). Daten aus der API werden bewusst NIE gecacht –
 * Übersetzungen und Login-Daten sollen immer frisch und nie veraltet sein.
 */
import { immutable, assets } from '$app/manifest';
import { version } from '$app/env';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `pb-shell-${version}`;
const SHELL: string[] = [...immutable, ...assets].map((a) => '/' + a.path.replace(/^\//, ''));

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((c) => c.addAll(['/', ...SHELL])) // '/' = SPA-Einstiegsseite für Offline-Start
			.then(() => sw.skipWaiting())
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== sw.location.origin) return; // fremde Hosts (z. B. Logos) unberührt lassen
	if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return; // Netzwerk

	// Statische Build-Dateien: Cache zuerst
	if (SHELL.includes(url.pathname)) {
		event.respondWith(caches.match(req).then((hit) => hit ?? fetch(req)));
		return;
	}

	// Seitenaufrufe: Netzwerk zuerst, offline → App-Shell (SPA-Fallback)
	if (req.mode === 'navigate') {
		event.respondWith(
			fetch(req).catch(async () => (await caches.match('/')) ?? (await caches.match('/200.html')) ?? Response.error())
		);
	}
});
