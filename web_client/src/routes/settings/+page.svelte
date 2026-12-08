<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Upload, Eye, EyeOff, CircleHelp } from '@lucide/svelte';
	import { tour } from '#lib/state/tour.svelte.js';
	import { api, ApiError, setToken } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import { theme, PALETTES } from '#lib/state/theme.svelte.js';
	import { motion } from '#lib/state/motion.svelte.js';
	import { version } from '$app/env';
	const buildDate = new Date(Number(version)).toLocaleString(i18n.bcp47, { dateStyle: 'medium', timeStyle: 'short' });
	import type { ModelInfo } from '#lib/api/types.js';

	let loaded = $state(false);
	let name = $state('');
	let email = $state('');
	let googleKey = $state('');
	let deeplKey = $state('');
	let batchLimit = $state(5);
	let prompt = $state('');
	let showKeys = $state(false);
	let removeGoogle = $state(false);
	let removeDeepl = $state(false);
	let model = $state<ModelInfo | null>(null);

	let profileMsg = $state<{ text: string; ok: boolean } | null>(null);
	let profileBusy = $state(false);

	let curPw = $state('');
	let newPw = $state('');
	let newPw2 = $state('');
	let pwMsg = $state<{ text: string; ok: boolean } | null>(null);
	let pwBusy = $state(false);

	let avatarBusy = $state(false);
	let avatarMsg = $state('');

	onMount(async () => {
		try {
			await auth.refresh();
		} catch {
			/* vorhandene Daten behalten */
		}
		const u = auth.user;
		if (u) {
			name = u.name ?? '';
			email = u.email ?? '';
			batchLimit = u.ai_batch_limit ?? 5;
			prompt = u.ai_prompt ?? '';
		}
		loaded = true;
		api.get<ModelInfo>('/ai/model-info').then((m) => (model = m)).catch(() => {});
	});

	async function saveProfile(e: SubmitEvent) {
		e.preventDefault();
		profileBusy = true;
		profileMsg = null;
		try {
			// Der Server überschreibt alle Felder → immer den kompletten Satz senden.
			await api.put('/user/profile', {
				name,
				email,
				// null = löschen, leer = unverändert
				google_ai_key: removeGoogle ? null : googleKey.trim(),
				ai_batch_limit: Math.min(Math.max(Number(batchLimit) || 5, 1), 100),
				ai_prompt: prompt.trim(),
				deepl_api_key: removeDeepl ? null : deeplKey.trim()
			});
			googleKey = deeplKey = '';
			removeGoogle = removeDeepl = false;
			await auth.refresh();
			profileMsg = { text: t('Gespeichert.'), ok: true };
		} catch (err) {
			profileMsg = { text: err instanceof ApiError ? err.message : t('Speichern fehlgeschlagen.'), ok: false };
		} finally {
			profileBusy = false;
		}
	}

	async function changePassword(e: SubmitEvent) {
		e.preventDefault();
		pwMsg = null;
		if (newPw.length < 8) {
			pwMsg = { text: t('Das neue Passwort braucht mindestens 8 Zeichen.'), ok: false };
			return;
		}
		if (newPw !== newPw2) {
			pwMsg = { text: t('Die neuen Passwörter stimmen nicht überein.'), ok: false };
			return;
		}
		pwBusy = true;
		try {
			const r = await api.put<{ token?: string }>('/user/password', { currentPassword: curPw, newPassword: newPw });
			// Der Server beendet alle anderen Anmeldungen; diese läuft mit dem neuen Token weiter.
			if (r.token) setToken(r.token);
			curPw = newPw = newPw2 = '';
			pwMsg = { text: t('Passwort geändert.'), ok: true };
		} catch (err) {
			pwMsg = {
				text: err instanceof ApiError && err.status === 400 ? t('Das aktuelle Passwort stimmt nicht.') : t('Änderung fehlgeschlagen.'),
				ok: false
			};
		} finally {
			pwBusy = false;
		}
	}

	async function useGravatar() {
		avatarBusy = true;
		avatarMsg = '';
		try {
			await api.post('/user/avatar/gravatar', {});
			await auth.refresh();
		} catch (e) {
			avatarMsg = e instanceof ApiError ? e.message : t('Das hat nicht geklappt.');
		} finally {
			avatarBusy = false;
		}
	}

	async function uploadAvatar(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		if (file.size > 2 * 1024 * 1024) {
			avatarMsg = t('Das Bild darf höchstens 2 MB groß sein.');
			return;
		}
		avatarBusy = true;
		avatarMsg = '';
		try {
			const fd = new FormData();
			fd.append('avatar', file);
			await api.post('/user/avatar', fd);
			await auth.refresh();
		} catch {
			avatarMsg = t('Upload fehlgeschlagen.');
		} finally {
			avatarBusy = false;
			input.value = '';
		}
	}
</script>

<svelte:head><title>{t('Einstellungen · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Einstellungen')}</h1>
		<p>{t('Profil, KI-Zugang und Passwort.')}</p>
	</div>

	<section class="glass-card block" aria-labelledby="tour-h">
		<h3 id="tour-h">{t('Einführungstour')}</h3>
		<p class="muted">{t('Zeigt dir die wichtigsten Bereiche der App noch einmal.')}</p>
		<div>
			<button class="btn btn-glass" onclick={() => tour.start()}>
				<CircleHelp class="icon-sm" strokeWidth={1.5} /> {t('Tour starten')}
			</button>
		</div>
	</section>

	<section class="glass-card block" aria-labelledby="look-h">
		<h3 id="look-h">{t('Darstellung')}</h3>
		<p class="muted">{t('Farbvariante der Oberfläche. Die Wahl gilt nur für diesen Browser. App-Version vom')} {buildDate}.</p>
		<div class="grp">
			<span class="label">{t('Hintergrund')}</span>
			<div class="seg" role="radiogroup" aria-label={t('Hintergrund')}>
				<button type="button" role="radio" aria-checked={theme.bgMode === 'blobs'} class:on={theme.bgMode === 'blobs'} onclick={() => theme.setBgMode('blobs')}>{t('Farbverlauf')}</button>
				<button type="button" role="radio" aria-checked={theme.bgMode === 'photo'} class:on={theme.bgMode === 'photo'} onclick={() => theme.setBgMode('photo')}>{t('Foto (Unsplash)')}</button>
			</div>
			<p class="muted">{t('„Foto“ zeigt je Farbvariante ein passendes, abgedunkeltes Bild. Dein Browser lädt es dann direkt beim Bilddienst (Unsplash oder Picsum), der dabei deine IP-Adresse sieht. Unten links steht die Quelle; dort kannst du ein neues Bild laden.')}</p>
		</div>
		<div class="grp">
			<span class="label">{t('Animationen')}</span>
			<div class="seg" role="radiogroup" aria-label={t('Animationen')}>
				<button type="button" role="radio" aria-checked={motion.pref === 'on'} class:on={motion.pref === 'on'} onclick={() => motion.set('on')}>{t('An')}</button>
				<button type="button" role="radio" aria-checked={motion.pref === 'off'} class:on={motion.pref === 'off'} onclick={() => motion.set('off')}>{t('Aus')}</button>
			</div>
			<p class="muted">
				{t('Weiche Seitenübergänge, Einblendungen und Konfetti bei erledigten Aufgaben.')}
				{#if motion.systemReduced}{t('Dein Gerät meldet „weniger Bewegung“ – deshalb sind Animationen unabhängig von dieser Wahl aus.')}{/if}
			</p>
		</div>
		{#each ['Ember', t('Weitere')] as group (group)}
			<div class="grp">
				<span class="label">{group === 'Ember' ? t('Ember-Varianten') : t('Weitere Farbwelten')}</span>
				<div class="pal" role="radiogroup" aria-label={group === 'Ember' ? t('Ember-Varianten') : t('Weitere Farbwelten')}>
					{#each PALETTES.filter((p) => p.group === group) as p (p.id)}
						<button
							type="button"
							role="radio"
							aria-checked={theme.palette === p.id}
							class="swatch"
							class:on={theme.palette === p.id}
							onclick={() => theme.set(p.id)}
						>
							<span class="prev" style:background={p.swatch[0]} aria-hidden="true">
								<span class="pb pb1" style:background={p.swatch[1]}></span>
								<span class="pb pb2" style:background={p.swatch[2]}></span>
								<span class="pdot" style:background={p.swatch[3]}></span>
							</span>
							<span class="pn">{p.label}</span>
							<span class="phint">{p.hint}</span>
						</button>
					{/each}
				</div>
			</div>
		{/each}
	</section>

	{#if !loaded}
		<div class="skeleton sk"></div>
	{:else}
		<form class="glass-card block" onsubmit={saveProfile}>
			<h3>{t('Profil')}</h3>

			<div class="avatar-row">
				{#if auth.user?.avatar_url}
					<img class="avatar" src={auth.user.avatar_url} alt="" width="64" height="64" />
				{:else}
					<span class="avatar ph" aria-hidden="true">{(auth.user?.username ?? '?').slice(0, 1).toUpperCase()}</span>
				{/if}
				<div>
					<label class="btn btn-glass">
						<Upload class="icon-sm" strokeWidth={1.5} /> {avatarBusy ? t('Lade hoch …') : t('Bild ändern')}
						<input class="file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange={uploadAvatar} disabled={avatarBusy} />
					</label>
					<button type="button" class="btn btn-ghost" onclick={useGravatar} disabled={avatarBusy}>{t('Von Gravatar übernehmen')}</button>
					<p class="muted">{t('Gravatar: Der Hub holt das Bild zur E-Mail-Adresse aus dem Profil einmal ab und speichert eine Kopie. Dabei erfährt gravatar.com einen Hash dieser Adresse.')}</p>
					{#if avatarMsg}<p class="muted">{avatarMsg}</p>{/if}
				</div>
			</div>

			<div class="grid2">
				<div class="field">
					<span class="label">{t('Benutzername')}</span>
					<p class="val">{auth.user?.username} · {auth.user?.role === 'admin' ? t('Admin') : auth.user?.user_type === 'reviewer' ? t('Reviewer') : t('Übersetzer')}</p>
				</div>
				<div class="field">
					<label class="label" for="s-name">{t('Name')}</label>
					<input id="s-name" class="input" bind:value={name} autocomplete="name" />
				</div>
			</div>
			<div class="field">
				<label class="label" for="s-mail">{t('E-Mail')}</label>
				<input id="s-mail" class="input" type="email" bind:value={email} autocomplete="email" />
			</div>

			<h3 class="sub">{t('KI-Übersetzung')}</h3>
			{#if model}
				<p class="muted">{t('Aktives Modell auf dem Server:')} <strong>{model.label}</strong></p>
			{/if}

			<div class="field">
				<div class="row">
					<label class="label" for="s-g">{t('Google-AI-Schlüssel (Gemini)')}</label>
					<button type="button" class="btn btn-ghost" onclick={() => (showKeys = !showKeys)} aria-pressed={showKeys}>
						{#if showKeys}<EyeOff class="icon-sm" strokeWidth={1.5} /> {t('Verbergen')}{:else}<Eye class="icon-sm" strokeWidth={1.5} /> {t('Anzeigen')}{/if}
					</button>
				</div>
				<input id="s-g" class="input" type={showKeys ? 'text' : 'password'} bind:value={googleKey} autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore spellcheck="false" disabled={removeGoogle}
					placeholder={auth.user?.has_google_ai_key ? t('Hinterlegt ({hint}). Leer lassen, um ihn zu behalten.', { hint: auth.user.google_ai_key_hint ?? '…' }) : ''} />
				{#if auth.user?.has_google_ai_key}
					<label class="chk-remove"><input type="checkbox" bind:checked={removeGoogle} /> {t('Gespeicherten Schlüssel löschen')}</label>
				{/if}
			</div>
			<div class="field">
				<label class="label" for="s-d">{t('DeepL-Schlüssel (optional)')}</label>
				<input id="s-d" class="input" type={showKeys ? 'text' : 'password'} bind:value={deeplKey} autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore spellcheck="false" disabled={removeDeepl}
					placeholder={auth.user?.has_deepl_api_key ? t('Hinterlegt ({hint}). Leer lassen, um ihn zu behalten.', { hint: auth.user.deepl_api_key_hint ?? '…' }) : ''} />
				{#if auth.user?.has_deepl_api_key}
					<label class="chk-remove"><input type="checkbox" bind:checked={removeDeepl} /> {t('Gespeicherten Schlüssel löschen')}</label>
				{/if}
				<p class="muted">{t('Hinweis: DeepL berücksichtigt das Glossar des Hubs nicht (Glossar-Schnittstelle nur mit kostenpflichtigem Abo). Gemini tut es.')}</p>
			</div>
			<div class="field">
				<label class="label" for="s-b">{t('Module pro KI-Stapel')}</label>
				<input id="s-b" class="input narrow" type="number" min="1" max="100" bind:value={batchLimit} />
			</div>
			<div class="field">
				<label class="label" for="s-p">{t('Eigener Prompt (leer = Standard-Prompt des Hubs)')}</label>
				<textarea id="s-p" class="input code" rows="8" bind:value={prompt} spellcheck="false"
					placeholder={t('Platzhalter: {{langcode}}, {{summary}}, {{body}}')}></textarea>
			</div>

			{#if profileMsg}
				<p class="msg" class:ok={profileMsg.ok} class:err={!profileMsg.ok} role="status">{profileMsg.text}</p>
			{/if}
			<div class="actions">
				<button class="btn btn-primary" disabled={profileBusy}>{profileBusy ? t('Speichern …') : t('Speichern')}</button>
			</div>
		</form>

		<form class="glass-card block" onsubmit={changePassword}>
			<h3>{t('Passwort ändern')}</h3>
			<div class="field">
				<label class="label" for="pw0">{t('Aktuelles Passwort')}</label>
				<input id="pw0" class="input" type="password" bind:value={curPw} autocomplete="current-password" required />
			</div>
			<div class="grid2">
				<div class="field">
					<label class="label" for="pw1">{t('Neues Passwort')}</label>
					<input id="pw1" class="input" type="password" bind:value={newPw} autocomplete="new-password" required />
				</div>
				<div class="field">
					<label class="label" for="pw2">{t('Wiederholen')}</label>
					<input id="pw2" class="input" type="password" bind:value={newPw2} autocomplete="new-password" required />
				</div>
			</div>
			{#if pwMsg}<p class="msg" class:ok={pwMsg.ok} class:err={!pwMsg.ok} role="status">{pwMsg.text}</p>{/if}
			<div class="actions">
				<button class="btn btn-primary" disabled={pwBusy || !curPw || !newPw}>{pwBusy ? t('Ändern …') : t('Passwort ändern')}</button>
			</div>
		</form>
	{/if}
</div>

<style>
	.chk-remove {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.85rem;
		color: var(--text-secondary);
	}
	.page {
		max-width: 760px;
		margin: 0 auto;
		padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 1.5rem) 4rem;
		display: grid;
		gap: 1.25rem;
	}
	.head {
		display: grid;
		gap: 0.35rem;
	}
	.block {
		display: grid;
		gap: 1rem;
	}
	.grp {
		display: grid;
		gap: 0.5rem;
	}
	.seg {
		display: inline-flex;
		gap: 0.2rem;
		padding: 0.25rem;
		width: fit-content;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
	}
	.seg button {
		padding: 0.45rem 1rem;
		border: 0;
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-secondary);
		font: 500 0.85rem var(--font-body);
		cursor: pointer;
	}
	.seg button.on {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
		box-shadow: var(--glass-specular);
	}
	.pal {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
		gap: 0.75rem;
	}
	.swatch {
		display: grid;
		gap: 0.15rem;
		text-align: left;
		padding: 0.6rem;
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-md);
		color: var(--text-primary);
		font: inherit;
		cursor: pointer;
		transition: background 0.2s, border-color 0.2s, transform 0.2s var(--ease-spring);
	}
	.swatch:hover {
		background: var(--glass-bg-hover);
		transform: translateY(-2px);
	}
	.swatch.on {
		border-color: var(--accent-primary);
		box-shadow: 0 0 0 1px var(--accent-primary);
	}
	.prev {
		position: relative;
		height: 52px;
		border-radius: var(--radius-sm);
		overflow: hidden;
		margin-bottom: 0.4rem;
	}
	.pb {
		position: absolute;
		border-radius: 50%;
		filter: blur(14px);
		opacity: 0.75;
	}
	.pb1 {
		width: 44px;
		height: 44px;
		left: -8px;
		top: -14px;
	}
	.pb2 {
		width: 38px;
		height: 38px;
		right: -6px;
		bottom: -14px;
	}
	.pdot {
		position: absolute;
		right: 8px;
		top: 8px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
	}
	.pn {
		font-weight: 600;
		font-size: 0.9rem;
	}
	.phint {
		font-size: 0.75rem;
		color: var(--text-muted);
	}
	.sub {
		margin-top: 0.5rem;
		padding-top: 1rem;
		border-top: 1px solid var(--glass-border);
	}
	.sk {
		height: 320px;
	}
	.field {
		display: grid;
		gap: 0.25rem;
	}
	.grid2 {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
		gap: 1rem;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.row .label {
		margin: 0;
	}
	.val {
		color: var(--text-primary);
		min-height: 44px;
		display: flex;
		align-items: center;
	}
	.narrow {
		max-width: 8rem;
	}
	.code {
		font: 400 0.85rem/1.55 var(--font-mono);
	}
	.avatar-row {
		display: flex;
		align-items: center;
		gap: 1rem;
	}
	.avatar {
		width: 64px;
		height: 64px;
		border-radius: 50%;
		object-fit: cover;
		flex: none;
	}
	.ph {
		display: grid;
		place-items: center;
		background: var(--glass-bg-hover);
		border: 1px solid var(--glass-border);
		font: 700 1.4rem var(--font-heading);
		color: var(--text-primary);
	}
	.file {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	label.btn:focus-within {
		outline: 2px solid var(--accent-primary);
		outline-offset: 2px;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.88rem;
	}
	.muted strong {
		color: var(--text-secondary);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
	}
	.msg {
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
</style>
