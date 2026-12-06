<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import LangSwitch from '#lib/components/LangSwitch.svelte';
	import { goto } from '$app/navigation';
	import { auth } from '#lib/state/auth.svelte.js';
	import { ApiError } from '#lib/api/client.js';

	let username = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state('');

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		busy = true;
		try {
			await auth.login(username.trim(), password);
			await goto('/');
		} catch (err) {
			if (err instanceof ApiError && err.status === 401) error = t('Benutzername oder Passwort stimmt nicht.');
			else if (err instanceof ApiError && err.status === 403) error = err.message;
			else if (err instanceof ApiError && err.status === 429) error = t('Zu viele Versuche. Bitte kurz warten.');
			else error = t('Server nicht erreichbar. Bitte später erneut versuchen.');
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{t('Anmelden · PB Translation Hub')}</title></svelte:head>

<div class="wrap">
	<div class="langpos"><LangSwitch /></div>
	<form class="glass-card card" onsubmit={submit}>
		<h1>{t('PB Translation Hub')}</h1>
		<p class="lead">{t('Übersetzungen für den Drupal Project Browser')}</p>

		{#if error}
			<p class="error" role="alert">{error}</p>
		{/if}

		<div class="field">
			<label class="label" for="u">{t('Benutzername')}</label>
			<input id="u" class="input" bind:value={username} autocomplete="username" required />
		</div>
		<div class="field">
			<label class="label" for="p">{t('Passwort')}</label>
			<input id="p" class="input" type="password" bind:value={password} autocomplete="current-password" required />
		</div>

		<button class="btn btn-primary" disabled={busy || !username || !password}>
			{busy ? t('Anmelden …') : t('Anmelden')}
		</button>
		<p class="alt">{t('Noch kein Konto?')} <a href="/register">{t('Registrieren')}</a></p>
	</form>
</div>

<style>
	.langpos {
		position: fixed;
		top: 1rem;
		right: 1rem;
	}
	.wrap {
		min-height: calc(100dvh - var(--footer-height));
		display: grid;
		place-items: center;
		padding: 2rem 1rem;
	}
	.card {
		width: min(100%, 26rem);
		padding: 2.25rem;
		display: grid;
		gap: 1.1rem;
		border-radius: var(--radius-xl);
	}
	h1 {
		font-size: clamp(1.8rem, 5vw, 2.4rem);
	}
	.lead {
		margin-top: -0.5rem;
		margin-bottom: 0.5rem;
	}
	.error {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
		border: 1px solid rgba(248, 113, 113, 0.3);
		border-radius: var(--radius-md);
		padding: 0.6rem 1rem;
		font-size: 0.9rem;
	}
	.btn {
		margin-top: 0.4rem;
	}
	.alt {
		text-align: center;
		font-size: 0.9rem;
	}
</style>
