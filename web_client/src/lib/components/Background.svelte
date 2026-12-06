<!--
	Animierter Blob-Hintergrund. Das Glas davor hat keine Eigenfarbe — alles an
	Stimmung kommt von hier. Animiert wird NUR transform (translate/scale); der
	Blur ist statisch, damit die GPU die Ebene einmal rastert und nur verschiebt.
-->
<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { RefreshCw } from '@lucide/svelte';
	import { theme } from '#lib/state/theme.svelte.js';

	const photo = $derived(theme.bgMode === 'photo' ? theme.bgPhoto : null);
	let loaded = $state(false);
	$effect(() => {
		photo?.url;
		loaded = false;
	});
</script>

<div class="scene" aria-hidden="true">
	{#if photo}
		<img class="photo" class:in={loaded} src={photo.url} alt="" decoding="async" referrerpolicy="no-referrer" onload={() => (loaded = true)} />
		<span class="veil"></span>
	{/if}
	<span class="blob b1" class:soft={!!photo}></span>
	<span class="blob b2" class:soft={!!photo}></span>
	<span class="blob b3" class:soft={!!photo}></span>
</div>

{#if photo}
	<div class="credit glass-card">
		{#if photo.source === 'unsplash' && photo.photographer}
			<span>{t('Foto:')} <a href={photo.photographer.link} target="_blank" rel="noopener noreferrer">{photo.photographer.name}</a> {t('auf')}
				<a href={photo.unsplash_link ?? 'https://unsplash.com/?utm_source=pb_translation_hub&utm_medium=referral'} target="_blank" rel="noopener noreferrer">{t('Unsplash')}</a></span>
		{:else}
			<span>{t('Foto: Picsum')}</span>
		{/if}
		<button type="button" class="again" onclick={() => theme.loadPhoto(true)} disabled={theme.bgLoading} aria-label={t('Neues Hintergrundbild')} title={t('Neues Hintergrundbild')}>
			<RefreshCw class="icon-sm" strokeWidth={1.5} />
		</button>
	</div>
{/if}

<style>
	.scene {
		position: fixed;
		inset: 0;
		z-index: -1;
		overflow: hidden;
		background: linear-gradient(180deg, var(--bg-primary), var(--bg-secondary));
		pointer-events: none;
	}
	.photo {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
		opacity: 0;
		transition: opacity 0.8s ease;
	}
	.photo.in {
		opacity: 1;
	}
	/* Abdunkelung, damit Text auf dem Glas lesbar bleibt (Kontrast!) */
	.veil {
		position: absolute;
		inset: 0;
		background: linear-gradient(180deg, color-mix(in srgb, var(--bg-primary) 72%, transparent), color-mix(in srgb, var(--bg-secondary) 82%, transparent));
	}
	.blob.soft {
		opacity: 0.22;
	}
	.credit {
		position: fixed;
		left: 0.75rem;
		bottom: 0.75rem;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0.4rem 0.3rem 0.85rem;
		border-radius: var(--radius-pill);
		font: 400 0.72rem var(--font-body);
		color: var(--text-secondary);
	}
	.credit a {
		color: var(--text-primary);
		text-decoration: underline;
	}
	.again {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.again:hover:not(:disabled) {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	@media (max-width: 700px) {
		.credit {
			bottom: 4.5rem;
		}
	}
	.blob {
		position: absolute;
		border-radius: 50%;
		filter: blur(90px);
		opacity: 0.55;
		will-change: transform;
		animation: blob-float 10s ease-in-out infinite;
	}
	.b1 {
		width: 650px;
		height: 650px;
		top: -180px;
		left: -180px;
		background: var(--blob-1);
	}
	.b2 {
		width: 450px;
		height: 450px;
		bottom: -120px;
		right: -120px;
		background: var(--blob-2);
		animation-delay: -4s;
	}
	.b3 {
		width: 350px;
		height: 350px;
		top: 45%;
		left: 45%;
		background: var(--blob-3);
		animation-delay: -7s;
	}
	@keyframes blob-float {
		0%,
		100% {
			transform: translate(0, 0) scale(1);
		}
		33% {
			transform: translate(40px, -40px) scale(1.06);
		}
		66% {
			transform: translate(-25px, 25px) scale(0.95);
		}
	}
	@media (max-width: 700px) {
		/* Kleinere Blobs auf Mobilgeräten: weniger GPU-Last, gleicher Eindruck */
		.b1 {
			width: 420px;
			height: 420px;
		}
		.b2 {
			width: 300px;
			height: 300px;
		}
		.b3 {
			display: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.blob {
			animation: none;
		}
	}
</style>
