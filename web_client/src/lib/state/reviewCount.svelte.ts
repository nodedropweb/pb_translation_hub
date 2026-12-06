import { api } from '#lib/api/client.js';
import type { FilterCounts } from '#lib/api/types.js';

/**
 * Wie viele Module noch „Im Review“ sind (Sprache, Drupal-Version und Art wie im Dashboard
 * gewählt). Wird in der Navigation und auf der Review-Seite angezeigt.
 */
class ReviewCount {
	n = $state<number | null>(null);
	private token = 0;
	private timer: ReturnType<typeof setInterval> | undefined;
	private onVisible = () => {
		if (document.visibilityState === 'visible') void this.refresh();
	};

	/**
	 * Hält den Zähler aktuell, auch wenn niemand etwas anklickt: alle 45 Sekunden, solange die Seite sichtbar ist, und sofort,
	 * wenn man zum Tab zurückkehrt. So sieht man auch Freigaben, die andere Reviewer gemacht haben.
	 */
	start() {
		if (this.timer) return;
		this.timer = setInterval(this.onVisible, 45000);
		document.addEventListener('visibilitychange', this.onVisible);
		window.addEventListener('focus', this.onVisible);
	}

	stop() {
		if (!this.timer) return;
		clearInterval(this.timer);
		this.timer = undefined;
		document.removeEventListener('visibilitychange', this.onVisible);
		window.removeEventListener('focus', this.onVisible);
	}

	async refresh(lang?: string) {
		const t = ++this.token;
		const langcode = lang ?? localStorage.getItem('pb-lang') ?? 'de';
		const core = localStorage.getItem('pb-core') ?? '';
		const type = localStorage.getItem('pb-type') ?? '';
		try {
			const c = await api.get<FilterCounts>('/projects/filter-counts', {
				query: { langcode, core_version: core, type }
			});
			if (t === this.token) this.n = c.review;
		} catch {
			/* Zähler ist nur Komfort – bei Fehler einfach nichts anzeigen */
		}
	}
}

export const reviewCount = new ReviewCount();
