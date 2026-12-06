import { api } from '#lib/api/client.js';
import type { QueueJob } from '#lib/api/types.js';
import { PaceEstimator } from '#lib/eta.js';

/**
 * Stand der KI-Übersetzungen im Hintergrund (Warteschlange auf dem Server).
 * Die Navigation zeigt daraus auf jeder Seite einen Fortschritt, solange etwas läuft oder pausiert ist.
 * Fragt alle 4 s, solange ein Auftrag läuft, sonst alle 45 s; pausiert bei verstecktem Tab.
 */
class AiQueue {
	jobs = $state<QueueJob[]>([]);
	/** Geschätzte Restzeit der laufenden Aufträge in Sekunden, null solange das Tempo nicht messbar ist. */
	etaSeconds = $state<number | null>(null);
	private pace = new PaceEstimator();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private active = false;

	/** Aufträge, die noch nicht beendet sind. */
	get open(): QueueJob[] {
		return this.jobs.filter((j) => j.status === 'running' || j.status === 'paused');
	}
	get running(): boolean {
		return this.jobs.some((j) => j.status === 'running');
	}
	get paused(): boolean {
		return !this.running && this.jobs.some((j) => j.status === 'paused');
	}
	/** Erledigt (ok + fehlgeschlagen) und Gesamtzahl aller offenen Aufträge zusammen. */
	get progress(): { done: number; total: number; pct: number } {
		const open = this.open;
		const total = open.reduce((n, j) => n + j.total, 0);
		const done = open.reduce((n, j) => n + j.ok + j.failed, 0);
		return { done, total, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
	}

	async refresh() {
		try {
			this.jobs = (await api.get<{ jobs: QueueJob[] }>('/ai/queue')).jobs;
			if (this.running) {
				this.pace.push(this.progress.done);
				this.etaSeconds = this.pace.etaSeconds(this.progress.total);
			} else {
				this.pace.reset();
				this.etaSeconds = null;
			}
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
			if (this.active) this.timer = setTimeout(tick, this.running ? 4000 : 45000);
		};
		void tick();
	}

	stop() {
		this.active = false;
		clearTimeout(this.timer);
		this.jobs = [];
	}
}

export const aiQueue = new AiQueue();
