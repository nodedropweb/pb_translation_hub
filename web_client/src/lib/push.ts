/** Web-Push im Browser: Dienst im Hintergrund (/push-sw.js) anmelden, Push abonnieren und abbestellen. */

export const pushSupported = (): boolean =>
	typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
	const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
	const raw = atob((base64Url + pad).replace(/-/g, '+').replace(/_/g, '/'));
	const out = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
	return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
	await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
	return navigator.serviceWorker.ready;
}

/** Abo dieses Geräts, falls es eins gibt. */
export async function currentSubscription(): Promise<PushSubscription | null> {
	if (!pushSupported()) return null;
	try {
		return await (await registration()).pushManager.getSubscription();
	} catch {
		return null;
	}
}

/** Fragt nach der Erlaubnis und abonniert. Wirft einen Error mit Schlüssel `denied`, wenn der Nutzer ablehnt. */
export async function subscribe(publicKey: string): Promise<PushSubscription> {
	const permission = await Notification.requestPermission();
	if (permission !== 'granted') throw new Error('denied');
	const reg = await registration();
	const existing = await reg.pushManager.getSubscription();
	if (existing) return existing;
	return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
}

export async function unsubscribe(): Promise<string | null> {
	const sub = await currentSubscription();
	if (!sub) return null;
	const endpoint = sub.endpoint;
	await sub.unsubscribe();
	return endpoint;
}
