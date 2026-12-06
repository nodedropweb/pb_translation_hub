<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { X } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { StoreOrg } from '#lib/api/types.js';

	let { onSaved }: { onSaved: (o: StoreOrg) => void } = $props();

	let dlg: HTMLDialogElement | undefined = $state();
	let id = $state<number | null>(null);
	let name = $state('');
	let url = $state('');
	let logoUrl = $state('');
	let locked = $state(false);
	let profile = $state<Pick<StoreOrg, 'description' | 'headquarters' | 'homepage_url'>>({});
	let error = $state('');
	let saving = $state(false);

	/** Öffnet den Dialog. Ohne Organisation: neue anlegen. */
	export function open(org?: StoreOrg, suggestion = '') {
		id = org?.id ?? null;
		name = org?.name ?? suggestion.trim();
		url = org?.url ?? '';
		logoUrl = org?.logo_url ?? '';
		locked = !!org?.locked;
		profile = { description: org?.description, headquarters: org?.headquarters, homepage_url: org?.homepage_url };
		error = '';
		dlg?.showModal();
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		error = '';
		const body = { name, url: url || null, logo_url: logoUrl || null, locked };
		try {
			const saved = id === null ? await api.post<StoreOrg>('/admin/store/orgs', body) : await api.put<StoreOrg>(`/admin/store/orgs/${id}`, body);
			dlg?.close();
			onSaved(saved);
		} catch (err) {
			error = err instanceof ApiError ? err.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}
</script>

<dialog bind:this={dlg} class="glass-menu dlg" aria-labelledby="so-h">
	<form class="form" onsubmit={submit}>
		<div class="top">
			<h3 id="so-h">{id === null ? t('Organisation anlegen') : t('Organisation bearbeiten')}</h3>
			<button type="button" class="btn btn-ghost btn-icon" onclick={() => dlg?.close()} aria-label={t('Schließen')}>
				<X class="icon" strokeWidth={1.5} />
			</button>
		</div>
		<div class="field">
			<label class="label" for="so-name">{t('Name')}</label>
			<input id="so-name" class="input" bind:value={name} required />
		</div>
		<div class="field">
			<label class="label" for="so-url">{t('Webseite (https)')}</label>
			<input id="so-url" class="input" type="url" bind:value={url} />
		</div>
		<div class="field">
			<label class="label" for="so-logo">{t('Logo-Adresse (https)')}</label>
			<input id="so-logo" class="input" type="url" bind:value={logoUrl} />
		</div>
		{#if profile.description || profile.headquarters || profile.homepage_url}
			<div class="profile">
				<p class="label">{t('Profil von drupal.org (nur lesbar)')}</p>
				{#if profile.headquarters}<p><strong>{t('Sitz')}:</strong> {profile.headquarters}</p>{/if}
				{#if profile.homepage_url}<p><strong>{t('Webseite')}:</strong> <a href={profile.homepage_url} target="_blank" rel="noopener noreferrer">{profile.homepage_url}</a></p>{/if}
				{#if profile.description}<p class="desc">{profile.description}</p>{/if}
			</div>
		{/if}
		<label class="check"><input type="checkbox" bind:checked={locked} /> {t('Gegen automatisches Überschreiben schützen')}</label>
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		<div class="actions">
			<button type="button" class="btn btn-glass" onclick={() => dlg?.close()}>{t('Abbrechen')}</button>
			<button class="btn btn-primary" disabled={saving || !name.trim()}>{saving ? t('Speichern …') : t('Speichern')}</button>
		</div>
	</form>
</dialog>

<style>
	.profile { display: grid; gap: 0.3rem; font-size: 0.9rem; color: var(--text-secondary); }
	.profile p { margin: 0; }
	.desc { white-space: pre-line; max-height: 10rem; overflow: auto; }
	.dlg { width: min(30rem, calc(100vw - 2rem)); padding: 0; color: var(--text-primary); background: rgba(30, 24, 20, 0.72); }
	.dlg::backdrop { background: rgba(0, 0, 0, 0.5); }
	.form { padding: 1.5rem; display: grid; gap: 1rem; }
	.top { display: flex; justify-content: space-between; align-items: center; }
	.field { display: grid; gap: 0.25rem; }
	.check { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; }
	.actions { display: flex; justify-content: flex-end; gap: 0.6rem; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
</style>
