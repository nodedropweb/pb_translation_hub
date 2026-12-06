import { api } from '#lib/api/client.js';
import type { StoreScrapeStatus } from '#lib/api/types.js';

/**
 * Stand der Maintainer-Suche (Store-Daten). Die Navigation zeigt daraus auf jeder Seite einen Fortschritt mit
 * Restzeit, solange ein Lauf läuft. Fragt alle 4 s, solange einer läuft, sonst alle 30 s; pausiert bei verstecktem Tab.
 */
class ScrapeStatus {
	status = $state<StoreScrapeStatus | null>(null);
	private timer: ReturnType<typeof setTimeout> | undefined;
	private active = false;

	get running(): boolean {
		return !!this.status?.running && !!this.status.progress;
	}

	async refresh() {
		try {
			this.status = await api.get<StoreScrapeStatus>('/admin/store/scrape-status');
		} catch {
			/* Anzeige ist nur Komfort */
		}
	}

	start() {
		if (this.active) return;
		this.active = true;
		const tick = async () => {
			if (!this.active) return;
			if (!document.hidden) await this.refresh();
			if (this.active) this.timer = setTimeout(tick, this.running ? 4000 : 30000);
		};
		void tick();
	}

	stop() {
		this.active = false;
		clearTimeout(this.timer);
		this.status = null;
	}
}

export const scrapeStatus = new ScrapeStatus();
