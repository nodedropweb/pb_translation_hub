import { t } from '#lib/i18n.svelte.js';
/**
 * Zentraler Schalter für Bewegung (Seitenübergänge, Einblendungen, Konfetti).
 *
 * Aus, wenn das Betriebssystem „weniger Bewegung“ meldet ODER der Nutzer es in den Einstellungen abschaltet.
 * Alle Animationen im Client fragen `motion.enabled`; zusätzlich setzt `apply()` ein Attribut am <html>-Element,
 * über das globale CSS-Regeln (styles/glass.css) Animationen und Übergänge unterdrücken.
 */
export const MOTION_KEY = 'pb-motion';

class MotionState {
	/** Wunsch des Nutzers: 'on' (Standard) oder 'off'. */
	pref = $state<'on' | 'off'>('on');
	/** Betriebssystem meldet „weniger Bewegung“. */
	systemReduced = $state(false);

	/** Darf animiert werden? */
	readonly enabled = $derived(this.pref === 'on' && !this.systemReduced);
	/** Kann der Browser Seitenübergänge (View Transitions)? */
	readonly canTransition = $derived(typeof document !== 'undefined' && 'startViewTransition' in document && this.enabled);

	init() {
		this.pref = localStorage.getItem(MOTION_KEY) === 'off' ? 'off' : 'on';
		const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
		this.systemReduced = mq.matches;
		mq.addEventListener('change', (e) => {
			this.systemReduced = e.matches;
			this.apply();
		});
		this.apply();
	}

	set(pref: 'on' | 'off') {
		this.pref = pref;
		localStorage.setItem(MOTION_KEY, pref);
		this.apply();
	}

	private apply() {
		document.documentElement.dataset.motion = this.enabled ? 'on' : 'off';
	}
}

export const motion = new MotionState();
