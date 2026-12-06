import { t, ts } from '#lib/i18n.svelte.js';
/**
 * Dünner, typisierter fetch-Wrapper für die Hub-API.
 *
 * - Basis ist immer das gleiche Origin + /api (Dev: Vite-Proxy, Prod: nginx).
 * - Token liegt in localStorage, 401 meldet sich per Event ab (Layout leitet um).
 * - Abbruch über AbortSignal: wer schnell tippt/filtert, bricht veraltete
 *   Anfragen ab, statt Antworten in falscher Reihenfolge zu bekommen.
 */

const BASE = '/api';
const TOKEN_KEY = 'pb-token';

export class ApiError extends Error {
	constructor(
		public status: number,
		message: string,
		public body?: unknown
	) {
		super(ts(message));
		this.name = 'ApiError';
	}
}

export function getToken(): string | null {
	return typeof localStorage === 'undefined' ? null : localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
	if (typeof localStorage === 'undefined') return;
	if (token) localStorage.setItem(TOKEN_KEY, token);
	else localStorage.removeItem(TOKEN_KEY);
}

type Query = Record<string, string | number | boolean | null | undefined>;

interface RequestOptions {
	query?: Query;
	/** FormData wird unverändert gesendet (Datei-Upload), alles andere als JSON. */
	body?: unknown;
	signal?: AbortSignal;
}

function buildUrl(path: string, query?: Query): string {
	const url = new URL(BASE + path, window.location.origin);
	for (const [k, v] of Object.entries(query ?? {})) {
		if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
	}
	return url.pathname + url.search;
}

async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
	const headers: Record<string, string> = { Accept: 'application/json' };
	const token = getToken();
	if (token) headers.Authorization = `Bearer ${token}`;
	const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
	if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';

	const res = await fetch(buildUrl(path, opts.query), {
		method,
		headers,
		body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
		signal: opts.signal
	});

	if (res.status === 401) {
		// Abgelaufenes/ungültiges Token → App meldet ab (siehe +layout.svelte).
		// 403 heißt nur „angemeldet, aber nicht berechtigt“ und meldet nicht ab.
		if (token) window.dispatchEvent(new CustomEvent('pb:unauthorized'));
	}

	const text = await res.text();
	let data: unknown = null;
	if (text) {
		try {
			data = JSON.parse(text);
		} catch {
			data = text;
		}
	}
	if (!res.ok) {
		let msg = `HTTP ${res.status}`;
		if (data && typeof data === 'object' && 'error' in data) {
			msg = String((data as { error: unknown }).error);
		}
		throw new ApiError(res.status, msg, data);
	}
	return data as T;
}

export const api = {
	get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts),
	post: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
		request<T>('POST', path, { ...opts, body }),
	put: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
		request<T>('PUT', path, { ...opts, body }),
	patch: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
		request<T>('PATCH', path, { ...opts, body }),
	delete: <T>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts)
};
