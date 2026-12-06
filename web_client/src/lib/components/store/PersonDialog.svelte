<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { X } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { StorePerson } from '#lib/api/types.js';

	let { onSaved }: { onSaved: (p: StorePerson) => void } = $props();

	let dlg: HTMLDialogElement | undefined = $state();
	let isNew = $state(true);
	let username = $state('');
	let displayName = $state('');
	let profileUrl = $state('');
	let pictureUrl = $state('');
	let locked = $state(false);
	let error = $state('');
	let saving = $state(false);

	/** Öffnet den Dialog. Ohne Person: neue anlegen (optional mit Vorschlag für den Namen). */
	export function open(person?: StorePerson, suggestion = '') {
		isNew = !person;
		username = person?.username ?? suggestion.trim().toLowerCase().replace(/\s+/g, '-');
		displayName = person?.display_name ?? suggestion.trim();
		profileUrl = person?.profile_url ?? '';
		pictureUrl = person?.picture_url ?? '';
		locked = !!person?.locked;
		error = '';
		dlg?.showModal();
	}

	/** Beim Anlegen schlägt der Hub den Profil-Link nach dem drupal.org-Muster vor. */
	function suggestProfile() {
		if (isNew && !profileUrl && username) profileUrl = `https://www.drupal.org/u/${username}`;
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		error = '';
		try {
			const saved = await api.put<StorePerson>(`/admin/store/people/${encodeURIComponent(username.trim().toLowerCase())}`, {
				display_name: displayName,
				profile_url: profileUrl || null,
				picture_url: pictureUrl || null,
				locked
			});
			dlg?.close();
			onSaved(saved);
		} catch (err) {
			error = err instanceof ApiError ? err.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}
</script>

<dialog bind:this={dlg} class="glass-menu dlg" aria-labelledby="sp-h">
	<form class="form" onsubmit={submit}>
		<div class="top">
			<h3 id="sp-h">{isNew ? t('Person anlegen') : t('Person bearbeiten')}</h3>
			<button type="button" class="btn btn-ghost btn-icon" onclick={() => dlg?.close()} aria-label={t('Schließen')}>
				<X class="icon" strokeWidth={1.5} />
			</button>
		</div>
		<p class="hint">{t('Der Name gilt in jeder Sprache gleich und wird nicht übersetzt.')}</p>
		<div class="field">
			<label class="label" for="sp-user">{t('Benutzername auf drupal.org (wie in der Adresse /u/…)')}</label>
			<input id="sp-user" class="input" bind:value={username} onblur={suggestProfile} required disabled={!isNew} placeholder={'dave-reid'} />
		</div>
		<div class="field">
			<label class="label" for="sp-name">{t('Anzeigename')}</label>
			<input id="sp-name" class="input" bind:value={displayName} required placeholder={t('Dave Reid')} />
		</div>
		<div class="field">
			<label class="label" for="sp-profile">{t('Profil-Adresse (https)')}</label>
			<input id="sp-profile" class="input" type="url" bind:value={profileUrl} placeholder={'https://www.drupal.org/u/dave-reid'} />
		</div>
		<div class="field">
			<label class="label" for="sp-pic">{t('Bild-Adresse (https, nur Verweis, keine Kopie)')}</label>
			<input id="sp-pic" class="input" type="url" bind:value={pictureUrl} />
		</div>
		<label class="check"><input type="checkbox" bind:checked={locked} /> {t('Gegen automatisches Überschreiben schützen')}</label>
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		<div class="actions">
			<button type="button" class="btn btn-glass" onclick={() => dlg?.close()}>{t('Abbrechen')}</button>
			<button class="btn btn-primary" disabled={saving || !username.trim() || !displayName.trim()}>{saving ? t('Speichern …') : t('Speichern')}</button>
		</div>
	</form>
</dialog>

<style>
	.dlg { width: min(30rem, calc(100vw - 2rem)); padding: 0; color: var(--text-primary); background: rgba(30, 24, 20, 0.72); }
	.dlg::backdrop { background: rgba(0, 0, 0, 0.5); }
	.form { padding: 1.5rem; display: grid; gap: 1rem; }
	.top { display: flex; justify-content: space-between; align-items: center; }
	.field { display: grid; gap: 0.25rem; }
	.hint { font-size: 0.85rem; color: var(--text-muted); }
	.check { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; }
	.actions { display: flex; justify-content: flex-end; gap: 0.6rem; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
</style>
