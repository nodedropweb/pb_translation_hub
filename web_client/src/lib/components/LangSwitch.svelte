<script lang="ts">
	import { i18n, t, type Locale } from '#lib/i18n.svelte.js';

	/** Sprache der Oberfläche wählen. Danach wird neu geladen, damit alle Texte, Zahlen und Daten in einem Zug umstellen. */
	function pick(locale: Locale) {
		if (locale === i18n.locale) return;
		i18n.set(locale);
		location.reload();
	}
</script>

<div class="lang" role="group" aria-label={t('Sprache der Oberfläche')}>
	<button type="button" class:on={i18n.locale === 'de'} aria-pressed={i18n.locale === 'de'} lang="de" title="Deutsch" onclick={() => pick('de')}>DE</button>
	<button type="button" class:on={i18n.locale === 'en'} aria-pressed={i18n.locale === 'en'} lang="en" title="English" onclick={() => pick('en')}>EN</button>
</div>

<style>
	.lang {
		display: inline-flex;
		border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.2));
		border-radius: 999px;
		overflow: hidden;
	}
	button {
		background: transparent;
		color: inherit;
		border: 0;
		padding: 0.25rem 0.6rem;
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		cursor: pointer;
		opacity: 0.7;
	}
	button:hover {
		opacity: 1;
	}
	button.on {
		opacity: 1;
		background: rgba(255, 255, 255, 0.16);
	}
	button:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: -2px;
	}
</style>
