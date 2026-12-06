/*
 * Aufräum-Skript für den ALTEN Flutter-Client.
 *
 * Browser, die die frühere Flutter-Web-App besucht haben, haben dort einen Service Worker
 * (flutter_service_worker.js) registriert, der die alte App aus dem Cache ausliefert. Dieser
 * Worker prüft regelmäßig dieses Skript auf Änderungen: findet er DIESE Datei, ersetzt sie
 * den alten Worker, löscht dessen Caches, meldet sich selbst ab und lädt die Seite neu –
 * danach läuft die neue App. Der neue Client registriert diese Datei nie selbst.
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			// Nur die alten Flutter-Caches löschen – nicht den Cache der neuen App (pb-shell-…)
			const keys = await caches.keys();
			await Promise.all(keys.filter((k) => !k.startsWith('pb-shell-')).map((k) => caches.delete(k)));
			await self.registration.unregister();
			const clients = await self.clients.matchAll({ type: 'window' });
			for (const c of clients) c.navigate(c.url);
		})()
	);
});
