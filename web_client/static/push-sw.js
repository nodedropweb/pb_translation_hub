/* Push-Nachrichten des PB Translation Hub (Tagesbericht). Kein Zwischenspeicher, nur Anzeige und Klick. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch (e) {
		data = { body: event.data ? event.data.text() : '' };
	}
	const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
	event.waitUntil(
		self.registration.showNotification(String(data.title || 'PB Hub'), {
			body: String(data.body || ''),
			icon: '/Icon-192.png',
			badge: '/Icon-192.png',
			tag: String(data.tag || 'pb-report'),
			renotify: data.renotify === true,
			vibrate: [150, 80, 150],
			data: { url }
		})
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = (event.notification.data && event.notification.data.url) || '/';
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
			for (const client of list) {
				if ('navigate' in client && 'focus' in client) {
					return client.navigate(url).then((c) => (c || client).focus());
				}
			}
			return self.clients.openWindow(url);
		})
	);
});
