<script lang="ts">
	import { legal } from '#lib/state/legal.svelte.js';
	import { t } from '#lib/i18n.svelte.js';
	import LangSwitch from '#lib/components/LangSwitch.svelte';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { Language } from '#lib/api/types.js';

	let username = $state('');
	let email = $state('');
	let password = $state('');
	let userType = $state<'translator' | 'reviewer'>('translator');
	let languages = $state<Language[]>([]);
	let chosen = $state<string[]>([]);
	let enabled = $state(true);
	let busy = $state(false);
	let error = $state('');
	let done = $state(false);

	onMount(() => {
		api.get<Language[]>('/languages').then((l) => (languages = l)).catch(() => {});
		api.get<{ enabled: boolean }>('/auth/registration-status').then((r) => (enabled = r.enabled)).catch(() => {});
	});

	function toggle(code: string) {
		chosen = chosen.includes(code) ? chosen.filter((c) => c !== code) : [...chosen, code];
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		if (password.length < 8) {
			error = t('Das Passwort braucht mindestens 8 Zeichen.');
			return;
		}
		if (!chosen.length) {
			error = t('Bitte mindestens eine Zielsprache wählen.');
			return;
		}
		busy = true;
		try {
			await api.post('/auth/register', {
				username: username.trim(),
				email: email.trim(),
				password,
				user_type: userType,
				target_languages: chosen
			});
			done = true;
		} catch (err) {
			error =
				err instanceof ApiError && err.status === 400 && /exists/i.test(err.message)
					? t('Dieser Benutzername ist schon vergeben.')
					: err instanceof ApiError && err.status === 403
						? t('Die Registrierung ist derzeit ausgeschaltet.')
						: err instanceof ApiError && err.status === 429
							? t('Zu viele Versuche. Bitte kurz warten.')
							: t('Registrierung fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{t('Registrieren · PB Translation Hub')}</title></svelte:head>

<div class="wrap">
	<div class="langpos"><LangSwitch /></div>
	<form class="glass-card card" onsubmit={submit}>
		<h1>{t('Registrieren')}</h1>

		{#if done}
			<p class="ok" role="status">{t('Danke! Deine Anfrage ist eingegangen. Ein Administrator schaltet dein Konto frei.')}</p>
			<a class="btn btn-glass" href="/login">{t('Zur Anmeldung')}</a>
		{:else if !enabled}
			<p class="err" role="alert">{t('Die Registrierung ist derzeit ausgeschaltet.')}</p>
			<a class="btn btn-glass" href="/login">{t('Zur Anmeldung')}</a>
		{:else}
			<p class="lead">{t('Konto beantragen für den PB Translation Hub')}</p>
			{#if error}<p class="err" role="alert">{error}</p>{/if}

			<div class="field">
				<label class="label" for="r-u">{t('Benutzername')}</label>
				<input id="r-u" class="input" bind:value={username} autocomplete="username" required />
			</div>
			<div class="field">
				<label class="label" for="r-e">{t('E-Mail')}</label>
				<input id="r-e" class="input" type="email" bind:value={email} autocomplete="email" required />
			</div>
			<div class="field">
				<label class="label" for="r-p">{t('Passwort (mind. 8 Zeichen)')}</label>
				<input id="r-p" class="input" type="password" bind:value={password} autocomplete="new-password" required />
			</div>
			<div class="field">
				<label class="label" for="r-t">{t('Gewünschte Rolle')}</label>
				<select id="r-t" class="input" bind:value={userType}>
					<option value="translator">{t('Übersetzer')}</option>
					<option value="reviewer">{t('Reviewer')}</option>
				</select>
			</div>
			<fieldset class="field">
				<legend class="label">{t('Zielsprachen')}</legend>
				<div class="chips">
					{#each languages as l (l.code)}
						<button type="button" class="chip" class:on={chosen.includes(l.code)} aria-pressed={chosen.includes(l.code)} onclick={() => toggle(l.code)}>
							{l.name}
						</button>
					{/each}
				</div>
			</fieldset>

			{#if legal.pages.includes('privacy')}
				<p class="privacy">{t('Wie deine Daten verarbeitet werden, steht in der')} <a href="/legal/privacy">{t('Datenschutzerklärung')}</a>.</p>
			{/if}

			<button class="btn btn-primary" disabled={busy}>{busy ? t('Senden …') : t('Konto beantragen')}</button>
			<p class="alt">{t('Schon ein Konto?')} <a href="/login">{t('Anmelden')}</a></p>
		{/if}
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
		width: min(100%, 28rem);
		padding: 2.25rem;
		display: grid;
		gap: 1rem;
		border-radius: var(--radius-xl);
	}
	h1 {
		font-size: clamp(1.8rem, 5vw, 2.2rem);
	}
	.lead {
		margin-top: -0.5rem;
	}
	.field {
		display: grid;
		gap: 0.25rem;
		border: 0;
		padding: 0;
		margin: 0;
	}
	select.input option {
		color: #111;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		max-height: 10rem;
		overflow: auto;
	}
	.chip {
		min-height: 36px;
		padding: 0 0.9rem;
		border-radius: var(--radius-pill);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		color: var(--text-secondary);
		font: 500 0.85rem var(--font-body);
		cursor: pointer;
	}
	.chip.on {
		background: var(--accent-primary);
		border-color: transparent;
		color: var(--on-accent);
	}
	.err,
	.ok {
		padding: 0.6rem 1rem;
		border-radius: var(--radius-md);
		font-size: 0.9rem;
	}
	.err {
		color: var(--status-missing);
		background: rgba(248, 113, 113, 0.1);
		border: 1px solid rgba(248, 113, 113, 0.3);
	}
	.ok {
		color: var(--status-released);
		background: rgba(74, 222, 128, 0.08);
		border: 1px solid rgba(74, 222, 128, 0.25);
	}
	.alt {
		text-align: center;
		font-size: 0.9rem;
	}
	.privacy {
		font-size: 0.85rem;
		color: var(--text-secondary);
	}
	.privacy a {
		text-decoration: underline;
	}
</style>
