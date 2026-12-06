import { t } from '#lib/i18n.svelte.js';
/** Restzeit in einfachen Worten, zum Beispiel „noch ca. 4 Min.“. Leer, solange es nichts zu schätzen gibt. */
export function formatEta(seconds: number | null | undefined): string {
	if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
	if (seconds <= 0) return t('gleich fertig');
	if (seconds < 60) return t('noch unter 1 Min.');
	const minutes = Math.ceil(seconds / 60);
	if (minutes < 60) return t('noch ca. {minutes} Min.', { minutes });
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	return m ? t('noch ca. {h} Std. {m} Min.', { h, m }) : t('noch ca. {h} Std.', { h });
}

/**
 * Schätzt die Restzeit aus dem tatsächlichen Tempo der letzten Minuten (für Läufe, bei denen der Server keine
 * Schätzung liefert). Bei jeder Abfrage `push()` mit dem aktuellen Stand aufrufen.
 */
export class PaceEstimator {
	private samples: { t: number; done: number }[] = [];
	constructor(private readonly windowMs = 5 * 60 * 1000) {}

	reset() {
		this.samples = [];
	}

	push(done: number, now = Date.now()) {
		const last = this.samples.at(-1);
		// Ein Rückschritt (neuer Auftrag, Wiederholung) beginnt die Messung neu.
		if (last && done < last.done) this.samples = [];
		this.samples.push({ t: now, done });
		this.samples = this.samples.filter((s) => now - s.t <= this.windowMs);
	}

	/** Sekunden bis zum Ende, oder null, solange das Tempo noch nicht messbar ist. */
	etaSeconds(total: number): number | null {
		const first = this.samples[0];
		const last = this.samples.at(-1);
		if (!first || !last || last.done <= first.done || last.t <= first.t) return null;
		const rate = (last.done - first.done) / ((last.t - first.t) / 1000);
		const remaining = Math.max(total - last.done, 0);
		return remaining === 0 ? 0 : Math.round(remaining / rate);
	}
}
