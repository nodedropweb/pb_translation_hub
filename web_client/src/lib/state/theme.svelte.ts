import { t } from '#lib/i18n.svelte.js';
import { api } from '#lib/api/client.js';

/**
 * Farbvarianten. `swatch` = [Hintergrund, Blob 1, Blob 2, Akzent] – nur für die Vorschau
 * in den Einstellungen; die echten Werte stehen in styles/tokens.css (data-palette).
 * Neue Variante: hier eintragen + Block in tokens.css ergänzen.
 */
export const PALETTES = [
	// ── Ember-Familie ──
	{ id: 'ember', group: 'Ember', label: t('Ember Amber'), hint: t('Standard – warm, rauchig'), swatch: ['#100d0a', '#f59e0b', '#c2410c', '#f59e0b'] },
	{ id: 'ember-glut', group: 'Ember', label: t('Ember Glut'), hint: t('Rot und Orange'), swatch: ['#120808', '#ef4444', '#b91c1c', '#f87171'] },
	{ id: 'ember-gold', group: 'Ember', label: t('Ember Gold'), hint: t('Honig und Oliv'), swatch: ['#0f0e08', '#eab308', '#a16207', '#facc15'] },
	{ id: 'ember-kupfer', group: 'Ember', label: t('Ember Kupfer'), hint: t('Kupfer und Rosé'), swatch: ['#140c0b', '#d9825b', '#9a4a3a', '#e8a07f'] },
	{ id: 'ember-daemmerung', group: 'Ember', label: t('Ember Dämmerung'), hint: t('Amber, Magenta, Violett'), swatch: ['#130c14', '#f59e0b', '#be185d', '#fbbf24'] },
	{ id: 'ember-rauch', group: 'Ember', label: t('Ember Rauch'), hint: t('Zurückhaltend, graublau'), swatch: ['#0e0e10', '#94a3b8', '#475569', '#f59e0b'] },
	// ── Weitere Welten ──
	{ id: 'ocean', group: t('Weitere'), label: t('Ocean Frost'), hint: t('Kühl, Türkis'), swatch: ['#030d1a', '#06b6d4', '#6366f1', '#22d3ee'] },
	{ id: 'bloom', group: t('Weitere'), label: t('Soft Bloom'), hint: t('Violett und Rosa'), swatch: ['#1a0e1c', '#c084fc', '#f472b6', '#d8b4fe'] },
	{ id: 'sunset', group: t('Weitere'), label: t('Warm Sunset'), hint: t('Orange und Magenta'), swatch: ['#1a0a0a', '#f97316', '#ec4899', '#fb923c'] },
	{ id: 'emerald', group: t('Weitere'), label: t('Emerald Mist'), hint: t('Jade und Gold'), swatch: ['#051a0a', '#10b981', '#d4af37', '#34d399'] }
] as const;

export type PaletteId = (typeof PALETTES)[number]['id'];

export const PALETTE_KEY = 'pb-palette';

export const BG_MODE_KEY = 'pb-bg-mode';
const BG_PHOTO_KEY = 'pb-bg-photo';

/** Suchbegriffe für die Unsplash-Fotos je Farbvariante. */
const BG_KEYWORDS: Record<string, string> = {
	ember: 'warm,abstract,dark,fire',
	'ember-glut': 'red,embers,abstract,dark',
	'ember-gold': 'golden,hour,abstract,dark',
	'ember-kupfer': 'copper,abstract,dark',
	'ember-daemmerung': 'dusk,sky,abstract,dark',
	'ember-rauch': 'smoke,fog,dark,minimal',
	ocean: 'ocean,deep,blue,dark',
	bloom: 'violet,abstract,flowers,dark',
	sunset: 'sunset,sky,dark',
	emerald: 'forest,green,mist,dark'
};

export interface BgPhoto {
	url: string;
	source: 'unsplash' | 'picsum';
	photographer?: { name: string; username: string; link: string };
	unsplash_link?: string;
}

class ThemeState {
	palette = $state<PaletteId>('ember');
	/**
	 * 'blobs' = animierter Farbverlauf (Standard), 'photo' = Foto von Unsplash dahinter. Das Foto lädt der Browser
	 * direkt beim Bilddienst; deshalb gibt es das nur, wenn man es selbst wählt.
	 */
	bgMode = $state<'blobs' | 'photo'>('blobs');
	bgPhoto = $state<BgPhoto | null>(null);
	bgLoading = $state(false);

	/** Foto laden (neu oder aus dem Browser-Speicher). */
	async loadPhoto(fresh = false) {
		if (!fresh && this.bgPhoto) return;
		if (!fresh) {
			try {
				const raw = localStorage.getItem(BG_PHOTO_KEY);
				const saved = raw ? (JSON.parse(raw) as { photo: BgPhoto; palette: string }) : null;
				if (saved && saved.palette === this.palette) {
					this.bgPhoto = saved.photo;
					return;
				}
			} catch {
				/* ignorieren */
			}
		}
		this.bgLoading = true;
		try {
			const photo = await api.get<BgPhoto & { download_location?: string }>('/unsplash/random-bg', {
				query: { query: BG_KEYWORDS[this.palette] ?? 'abstract,dark' }
			});
			// Unsplash-Vorgabe: Verwendung melden
			if (photo.source === 'unsplash' && photo.download_location) {
				api.post('/unsplash/track-download', { download_location: photo.download_location }).catch(() => {});
			}
			const { download_location: _d, ...clean } = photo;
			this.bgPhoto = clean;
			localStorage.setItem(BG_PHOTO_KEY, JSON.stringify({ photo: clean, palette: this.palette }));
		} catch {
			/* Ohne Foto bleibt es beim Farbverlauf */
		} finally {
			this.bgLoading = false;
		}
	}

	setBgMode(mode: 'blobs' | 'photo') {
		this.bgMode = mode;
		localStorage.setItem(BG_MODE_KEY, mode);
		if (mode === 'photo') void this.loadPhoto();
	}

	init() {
		// Standard: Farbverlauf, ohne Abruf bei Dritten. Wer „Foto“ gewählt hat, behält das.
		this.bgMode = localStorage.getItem(BG_MODE_KEY) === 'photo' ? 'photo' : 'blobs';
		const saved = localStorage.getItem(PALETTE_KEY) as PaletteId | null;
		if (saved && PALETTES.some((p) => p.id === saved)) this.palette = saved;
		// Gespeicherte Variante gibt es nicht mehr (z. B. die entfernten hellen) → vergessen, Standard verwenden
		else if (saved) localStorage.removeItem(PALETTE_KEY);
		this.apply();
		if (this.bgMode === 'photo') void this.loadPhoto();
	}

	set(id: PaletteId) {
		this.palette = id;
		localStorage.setItem(PALETTE_KEY, id);
		this.apply();
		// Zur neuen Farbwelt passendes Foto holen
		if (this.bgMode === 'photo') void this.loadPhoto(true);
	}

	private apply() {
		document.documentElement.dataset.palette = this.palette;
		// Browser-UI (Adressleiste/PWA-Titelleiste) passend zur Variante einfärben
		const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim();
		document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#100d0a');
	}
}

export const theme = new ThemeState();
