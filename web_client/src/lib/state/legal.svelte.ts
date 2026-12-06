import { api } from '#lib/api/client.js';

export type LegalSlug = 'imprint' | 'privacy';

/** Welche rechtlichen Seiten veröffentlicht sind (für Fußzeile und Registrierung). */
class Legal {
	pages = $state<LegalSlug[]>([]);
	private loading: Promise<void> | null = null;

	load(force = false): Promise<void> {
		if (force) this.loading = null;
		this.loading ??= api
			.get<{ pages: { page: LegalSlug }[] }>('/legal')
			.then((r) => {
				this.pages = r.pages.map((p) => p.page);
			})
			.catch(() => {
				this.loading = null; // beim nächsten Mal noch einmal versuchen
			});
		return this.loading;
	}
}

export const legal = new Legal();
