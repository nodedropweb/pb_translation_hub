import { motion } from './motion.svelte.js';

/**
 * Konfetti an echten Meilensteinen (alle offenen Hinweise eines Falls erledigt, Review-Liste leer, Hintergrund-Auftrag fertig).
 * Bewusst selten: Es gibt nur zwei Stärken, und bei abgeschalteter Bewegung passiert nichts.
 */
export interface Burst {
	id: number;
	/** Position in Prozent der Fensterbreite/-höhe, von der aus es „knallt“ */
	x: number;
	y: number;
	particleCount: number;
	force: number;
	duration: number;
}

let nextId = 1;

class CelebrateState {
	bursts = $state<Burst[]>([]);

	private fire(b: Omit<Burst, 'id'>) {
		if (!motion.enabled) return;
		const burst = { ...b, id: nextId++ };
		this.bursts = [...this.bursts, burst];
		setTimeout(() => (this.bursts = this.bursts.filter((x) => x.id !== burst.id)), burst.duration + 300);
	}

	/** Kleiner Erfolg: ein Fall ist abgearbeitet. */
	small(x = 50, y = 18) {
		this.fire({ x, y, particleCount: 45, force: 0.4, duration: 2200 });
	}

	/** Großer Erfolg: Review-Liste leer, Auftrag fertig. */
	big() {
		this.fire({ x: 50, y: 30, particleCount: 140, force: 0.6, duration: 3200 });
	}
}

export const celebrate = new CelebrateState();
