import { api, ApiError, getToken, setToken } from '#lib/api/client.js';
import type { LoginResponse, User } from '#lib/api/types.js';

/** Globaler Login-Zustand (Svelte-5-Runes). */
class AuthState {
	user = $state<User | null>(null);
	/** true, sobald geklärt ist, ob ein gespeichertes Token noch gültig ist. */
	ready = $state(false);

	async init() {
		if (!getToken()) {
			this.ready = true;
			return;
		}
		try {
			this.user = await api.get<User>('/auth/me');
		} catch (e) {
			// Nur bei echter Abweisung abmelden — bei Netzwerkfehler Token behalten.
			if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404)) {
				setToken(null);
			}
		} finally {
			this.ready = true;
		}
	}

	async login(username: string, password: string) {
		const res = await api.post<LoginResponse>('/auth/login', { username, password });
		setToken(res.token);
		this.user = res.user;
	}

	/** Eigene Profildaten neu laden (nach Änderungen in den Einstellungen). */
	async refresh() {
		this.user = await api.get<User>('/auth/me');
	}

	logout() {
		setToken(null);
		this.user = null;
	}
}

export const auth = new AuthState();
