<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { tick } from 'svelte';
	import { X, ArrowLeft, ArrowRight } from '@lucide/svelte';
	import { tour } from '#lib/state/tour.svelte.js';

	const PAD = 8;
	const GAP = 14;
	const CARD_W = 340;

	let rect = $state<{ x: number; y: number; w: number; h: number } | null>(null);
	let card: HTMLDivElement | undefined = $state();
	let cardPos = $state({ left: 0, top: 0 });
	let centered = $state(true);

	const step = $derived(tour.current);

	function findTarget(sel: string | undefined): HTMLElement | null {
		if (!sel) return null;
		const el = document.querySelector<HTMLElement>(sel);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return r.width > 0 && r.height > 0 ? el : null;
	}

	async function place() {
		await tick();
		const s = tour.current;
		if (!s) return;
		const el = findTarget(s.target);
		const cw = Math.min(CARD_W, window.innerWidth - 24);
		const ch = card?.offsetHeight ?? 200;

		if (!el) {
			rect = null;
			centered = true;
			return;
		}
		el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
		const r = el.getBoundingClientRect();
		rect = { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
		centered = false;

		// Unter dem Ziel, wenn Platz ist, sonst darüber; horizontal in den Bildschirm klemmen.
		const below = rect.y + rect.h + GAP + ch <= window.innerHeight - 12;
		const top = below ? rect.y + rect.h + GAP : Math.max(12, rect.y - GAP - ch);
		const left = Math.min(Math.max(12, rect.x + rect.w / 2 - cw / 2), window.innerWidth - cw - 12);
		cardPos = { left, top };
	}

	// Neu platzieren: Schritt wechselt, Fenster ändert sich, Seite lädt nach (Seitenwechsel)
	$effect(() => {
		if (!tour.active) return;
		void tour.index;
		let tries = 0;
		// Nach einem Seitenwechsel braucht das Ziel einen Moment, bis es im DOM ist.
		const t = setInterval(() => {
			place();
			if (++tries >= 6) clearInterval(t);
		}, 120);
		place();
		return () => clearInterval(t);
	});

	$effect(() => {
		if (!tour.active) return;
		const onResize = () => place();
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') tour.finish();
			else if (tour.current?.id === 'language') return; // Sprache wird mit den Knöpfen gewählt, nicht mit Enter oder Pfeilen
			else if (e.key === 'ArrowRight' || e.key === 'Enter') {
				e.preventDefault();
				tour.next();
			} else if (e.key === 'ArrowLeft') tour.prev();
		};
		window.addEventListener('resize', onResize);
		window.addEventListener('keydown', onKey);
		// Fokus in die Karte, damit Tastatur/Screenreader sofort passen
		tick().then(() => card?.focus());
		return () => {
			window.removeEventListener('resize', onResize);
			window.removeEventListener('keydown', onKey);
		};
	});
</script>

{#if tour.active && step}
	<div class="layer">
		{#if rect}
			<!-- Spotlight: Rahmen mit riesigem Schatten dunkelt alles außer dem Ziel ab -->
			<div class="spot" style:left="{rect.x}{t('px')}" style:top="{rect.y}{t('px')}" style:width="{rect.w}{t('px')}" style:height="{rect.h}{t('px')}"></div>
		{:else}
			<div class="dim"></div>
		{/if}

		<div
			bind:this={card}
			class="glass-menu card"
			class:center={centered}
			style:left={centered ? undefined : `${cardPos.left}px`}
			style:top={centered ? undefined : `${cardPos.top}px`}
			role="dialog"
			aria-modal="true"
			aria-labelledby="tour-title"
			aria-describedby="tour-text"
			tabindex="-1"
		>
			<div class="top">
				<span class="count">{#if step.id === 'language'}&nbsp;{:else}{t('Schritt')} {tour.index + 1 - (tour.askLanguage ? 1 : 0)} {t('von')} {tour.steps.length - (tour.askLanguage ? 1 : 0)}{/if}</span>
				<button class="btn btn-ghost btn-icon x" onclick={() => tour.finish()} aria-label={t('Tour beenden')}>
					<X class="icon" strokeWidth={1.5} />
				</button>
			</div>
			<h3 id="tour-title">{step.title}</h3>
			<p id="tour-text">{step.text}</p>

			{#if step.id === 'language'}
				<!-- Erster Login: Sprache vor dem ersten Schritt. Bewusst zweisprachig und ohne Übersetzung. -->
				<div class="langs">
					<button class="btn btn-primary" lang="de" onclick={() => tour.chooseLanguage('de')}>Deutsch</button>
					<button class="btn btn-primary" lang="en" onclick={() => tour.chooseLanguage('en')}>English</button>
				</div>
				<p class="hint">Du kannst das später oben mit DE/EN ändern. · You can change this later with DE/EN at the top.</p>
				<div class="actions">
					<button class="btn btn-ghost" onclick={() => tour.finish()}>Tour überspringen · Skip tour</button>
				</div>
			{:else}
			<div class="dots" aria-hidden="true">
				{#each tour.steps as _, i (i)}<span class:on={i === tour.index}></span>{/each}
			</div>

			<div class="actions">
				<button class="btn btn-ghost" onclick={() => tour.finish()}>{tour.isLast ? '' : t('Überspringen')}</button>
				<span class="sp"></span>
				{#if !tour.isFirst}
					<button class="btn btn-glass" onclick={() => tour.prev()}>
						<ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Zurück')}
					</button>
				{/if}
				<button class="btn btn-primary" onclick={() => tour.next()}>
					{tour.isLast ? t('Fertig') : tour.isFirst ? t('Los geht’s') : t('Weiter')}
					{#if !tour.isLast}<ArrowRight class="icon-sm" strokeWidth={1.5} />{/if}
				</button>
			</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.layer {
		position: fixed;
		inset: 0;
		z-index: 1000;
	}
	.dim {
		position: absolute;
		inset: 0;
		background: rgba(0, 0, 0, 0.6);
	}
	.spot {
		position: absolute;
		border-radius: var(--radius-md);
		box-shadow:
			0 0 0 2px var(--accent-primary),
			0 0 0 9999px rgba(0, 0, 0, 0.6);
		pointer-events: none;
		/* nur transform/opacity animieren – Position springt, das reicht und bleibt performant */
	}
	.card {
		position: absolute;
		width: min(340px, calc(100vw - 24px));
		padding: 1.25rem;
		display: grid;
		gap: 0.7rem;
		background: rgba(30, 24, 20, 0.82);
		outline: none;
	}
	.card.center {
		left: 50%;
		top: 50%;
		translate: -50% -50%;
		width: min(420px, calc(100vw - 24px));
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.count {
		font: 500 0.78rem var(--font-body);
		color: var(--text-muted);
	}
	.x {
		width: 36px;
		min-height: 36px;
	}
	h3 {
		font-size: 1.2rem;
	}
	p {
		font-size: 0.95rem;
	}
	.langs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem;
	}
	.hint {
		font-size: 0.8rem;
		color: var(--text-muted);
	}
	.dots {
		display: flex;
		gap: 0.3rem;
	}
	.dots span {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.2);
	}
	.dots span.on {
		background: var(--accent-primary);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.sp {
		flex: 1;
	}
	@media (prefers-reduced-motion: no-preference) {
		.card {
			animation: pop 0.25s var(--ease-spring);
		}
		@keyframes pop {
			from {
				opacity: 0;
				transform: translateY(6px);
			}
		}
	}
</style>
