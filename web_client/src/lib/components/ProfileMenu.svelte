<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { page } from '$app/state';
	import { Settings } from '@lucide/svelte';
	import { auth } from '#lib/state/auth.svelte.js';

	let open = $state(false);
	let qrMissing = $state(false);
	let root: HTMLElement | undefined = $state();

	const name = $derived(auth.user?.name || auth.user?.username || '');
	const initial = $derived(name.slice(0, 1).toUpperCase());
	const pic = $derived(auth.user?.avatar_url ?? null);
	// Liegt nur neben Bildern, die von Gravatar übernommen wurden (server/lib/gravatar.js).
	const qr = $derived(pic ? pic.replace(/\.[a-z]+$/i, '-qr.png') : null);

	$effect(() => {
		void qr;
		qrMissing = false;
	});
	$effect(() => {
		void page.url.pathname;
		open = false;
	});

	function outside(e: PointerEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	function escape(e: KeyboardEvent) {
		if (open && e.key === 'Escape') open = false;
	}
</script>

<svelte:window onpointerdown={outside} onkeydown={escape} />

<div class="profile" bind:this={root}>
	<button class="trigger" onclick={() => (open = !open)} aria-expanded={open} aria-haspopup="dialog" aria-label={t('Profilkarte')}>
		{#if pic}
			<img class="small" src={pic} alt="" width="44" height="44" />
		{:else}
			<span class="small ph" aria-hidden="true">{initial}</span>
		{/if}
		<span class="name">{name}</span>
	</button>

	{#if open}
		<div class="card" role="dialog" aria-label={t('Profilkarte')}>
			{#if pic}
				<img class="big" src={pic} alt={name} width="192" height="192" />
			{:else}
				<span class="big ph" aria-hidden="true">{initial}</span>
			{/if}
			<strong>{name}</strong>
			<span class="muted">@{auth.user?.username}</span>
			{#if qr && !qrMissing}
				<figure>
					<img src={qr} alt={t('QR-Code zum Gravatar-Profil')} width="144" height="144" onerror={() => (qrMissing = true)} />
					<figcaption class="muted">{t('QR-Code zum Gravatar-Profil')}</figcaption>
				</figure>
			{/if}
			<a class="btn btn-glass" href="/settings"><Settings class="icon-sm" strokeWidth={1.5} /> {t('Einstellungen')}</a>
		</div>
	{/if}
</div>

<style>
	.profile {
		position: relative;
		display: flex;
	}
	.trigger {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0;
		border: 0;
		background: none;
		color: var(--text-secondary);
		font: inherit;
		font-size: 0.9rem;
		cursor: pointer;
	}
	.small {
		width: 44px;
		height: 44px;
		border-radius: 50%;
		object-fit: cover;
		border: 2px solid var(--accent-primary);
		flex: none;
	}
	.ph {
		display: inline-grid;
		place-items: center;
		background: var(--glass-bg-hover);
		color: var(--text-primary);
		font-weight: 600;
	}
	.card {
		position: absolute;
		top: calc(100% + 0.75rem);
		right: 0;
		z-index: 70;
		width: 17rem;
		max-height: calc(100dvh - 6rem);
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
		padding: 1.25rem;
		text-align: center;
		color: var(--text-primary);
		background: var(--glass-solid-fallback);
		border: 1px solid var(--glass-border-hover);
		border-radius: var(--radius-lg);
		box-shadow: var(--glass-specular), 0 20px 50px rgba(0, 0, 0, 0.5);
	}
	.big {
		width: 192px;
		height: 192px;
		border-radius: 50%;
		object-fit: cover;
		border: 3px solid var(--accent-primary);
		flex: none;
		font-size: 4rem;
		margin-bottom: 0.5rem;
	}
	strong {
		font-family: var(--font-heading);
		font-size: 1.15rem;
	}
	.muted {
		color: var(--text-secondary);
		font-size: 0.85rem;
	}
	figure {
		margin: 0.5rem 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
	}
	/* Weißer Rand, damit Handykameras den Code auf dunklem Grund sicher lesen. */
	figure img {
		background: #fff;
		padding: 8px;
		border-radius: var(--radius-sm);
		box-sizing: content-box;
	}
	/* Schmale Bildschirme: nur das Bild in der Leiste; die Karte klebt am rechten Rand. */
	@media (max-width: 860px) {
		.name {
			display: none;
		}
		.small {
			width: 36px;
			height: 36px;
		}
		.card {
			position: fixed;
			top: 64px;
			right: 0.6rem;
		}
	}
</style>
