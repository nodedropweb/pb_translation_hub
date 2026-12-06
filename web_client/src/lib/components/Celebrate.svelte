<script lang="ts">
	import { confetti } from '@neoconfetti/svelte';
	import { celebrate } from '#lib/state/celebrate.svelte.js';

	/** Farben aus der aktuellen Farbvariante, damit das Konfetti zur Oberfläche passt. */
	function colors(): string[] {
		const css = getComputedStyle(document.documentElement);
		const pick = (v: string) => css.getPropertyValue(v).trim();
		const list = [pick('--accent-primary'), pick('--accent-secondary'), pick('--status-released'), pick('--status-review'), '#ffffff'].filter(Boolean);
		return list.length >= 3 ? list : ['#f59e0b', '#c2410c', '#4ade80', '#fbbf24', '#ffffff'];
	}
</script>

<div class="layer" aria-hidden="true">
	{#each celebrate.bursts as b (b.id)}
		<div
			class="anchor"
			style:left="{b.x}%"
			style:top="{b.y}%"
			use:confetti={{
				particleCount: b.particleCount,
				force: b.force,
				duration: b.duration,
				colors: colors(),
				stageWidth: Math.max(window.innerWidth, 320),
				stageHeight: Math.max(window.innerHeight, 480),
				particleSize: 10
			}}
		></div>
	{/each}
</div>

<style>
	.layer {
		position: fixed;
		inset: 0;
		z-index: 300;
		pointer-events: none;
		overflow: hidden;
	}
	.anchor {
		position: absolute;
		width: 0;
		height: 0;
	}
</style>
