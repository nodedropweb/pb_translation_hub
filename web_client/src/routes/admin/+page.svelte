<script lang="ts">
	import LegalEditor from '#lib/components/LegalEditor.svelte';
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Check, X, UserX, Trash2 } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { AdminUser } from '#lib/api/types.js';

	let pending = $state<AdminUser[]>([]);
	let active = $state<AdminUser[]>([]);
	let registrationOn = $state(true);
	let loading = $state(true);
	let error = $state('');
	let message = $state('');
	/** Rolle, die beim Freischalten vergeben wird (pro Benutzer wählbar) */
	let grant = $state<Record<number, 'translator' | 'reviewer'>>({});
	let confirmId = $state<number | null>(null);
	let busy = $state(false);

	const isAdmin = $derived(auth.user?.role === 'admin');
	const df = new Intl.DateTimeFormat(i18n.bcp47, { dateStyle: 'medium' });
	const TYPE_LABEL = { translator: t('Übersetzer'), reviewer: t('Reviewer') } as const;

	async function load() {
		loading = true;
		error = '';
		try {
			const [p, a, s] = await Promise.all([
				api.get<AdminUser[]>('/admin/users/pending'),
				api.get<AdminUser[]>('/admin/users/active'),
				api.get<Record<string, string>>('/admin/settings')
			]);
			pending = p;
			active = a;
			registrationOn = s.registration_enabled !== '0';
			// Voreinstellung: Übersetzer — Reviewer-Rechte vergibt man bewusst (Server-Regel).
			for (const u of p) grant[u.id] ??= 'translator';
		} catch (e) {
			error = e instanceof ApiError && e.status === 403 ? t('Nur für Administratoren.') : t('Die Benutzerdaten konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function act(fn: () => Promise<unknown>, ok: string) {
		if (busy) return;
		busy = true;
		message = '';
		try {
			await fn();
			message = ok;
			confirmId = null;
			await load();
		} catch {
			error = t('Aktion fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}

	const approve = (u: AdminUser) =>
		act(() => api.post(`/admin/users/${u.id}/approve`, { user_type: grant[u.id] ?? 'translator' }), `${u.username} freigeschaltet.`);
	const reject = (u: AdminUser) => act(() => api.delete(`/admin/users/${u.id}`), t('Anfrage von {username} abgelehnt.', { username: u.username }));
	const deactivate = (u: AdminUser) => act(() => api.patch(`/admin/users/${u.id}/deactivate`), `${u.username} gesperrt.`);
	const remove = (u: AdminUser) => act(() => api.delete(`/admin/users/${u.id}`), t('{username} gelöscht.', { username: u.username }));

	async function toggleRegistration() {
		const next = !registrationOn;
		try {
			await api.put('/admin/settings', { registration_enabled: next ? '1' : '0' });
			registrationOn = next;
			message = next ? t('Registrierung ist aktiv.') : t('Registrierung ist ausgeschaltet.');
		} catch {
			error = t('Einstellung konnte nicht gespeichert werden.');
		}
	}

	onMount(load);
</script>

<svelte:head><title>{t('Verwaltung · PB Translation Hub')}</title></svelte:head>

<div class="page">
	<div class="head">
		<h1>{t('Verwaltung')}</h1>
		<p>{t('Benutzer freischalten, Registrierung steuern und die rechtlichen Seiten pflegen.')}</p>
	</div>

	{#if !isAdmin && auth.ready}
		<p class="msg err" role="alert">{t('Nur für Administratoren.')}</p>
	{:else}
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		{#if message}<p class="msg ok" role="status">{message}</p>{/if}

		{#if loading}
			<div class="skeleton sk"></div>
		{:else}
			<section class="glass-card block">
				<div class="row">
					<div>
						<h3>{t('Registrierung')}</h3>
						<p class="muted">{t('Neue Benutzer können sich')} {registrationOn ? '' : t('derzeit nicht') + ' '}{t('selbst anmelden. Freischalten musst du sie immer selbst.')}</p>
					</div>
					<button class="btn" class:btn-primary={!registrationOn} class:btn-glass={registrationOn} onclick={toggleRegistration}>
						{registrationOn ? t('Ausschalten') : t('Einschalten')}
					</button>
				</div>
			</section>

			<section class="glass-card block">
				<h3>{t('Offene Anfragen')} {#if pending.length}<span class="badge">{pending.length}</span>{/if}</h3>
				{#if pending.length === 0}
					<p class="muted">{t('Keine offenen Anfragen.')}</p>
				{:else}
					<ul class="users">
						{#each pending as u (u.id)}
							<li>
								<div class="who">
									<strong>{u.username}</strong>
									<span class="muted">{u.email ?? ''}</span>
									<span class="muted">
										{t('Wunsch:')} {TYPE_LABEL[u.requested_role ?? 'translator']} {t('· Sprachen:')} {u.target_languages.join(', ') || '—'} · {df.format(new Date(u.created_at))}
									</span>
								</div>
								<div class="acts">
									<label class="sr-only" for={`g-${u.id}`}>{t('Rolle')}</label>
									<select id={`g-${u.id}`} class="select" bind:value={grant[u.id]}>
										<option value="translator">{t('Übersetzer')}</option>
										<option value="reviewer">{t('Reviewer')}</option>
									</select>
									<button class="btn btn-primary" onclick={() => approve(u)} disabled={busy}>
										<Check class="icon-sm" strokeWidth={1.5} /> {t('Freischalten')}
									</button>
									<button class="btn btn-ghost btn-icon" onclick={() => reject(u)} disabled={busy} aria-label={t('Ablehnen')} title={t('Ablehnen (löscht die Anfrage)')}>
										<X class="icon" strokeWidth={1.5} />
									</button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="glass-card block">
				<h3>{t('Aktive Benutzer')} <span class="badge">{active.length}</span></h3>
				{#if active.length === 0}
					<p class="muted">{t('Keine weiteren Benutzer.')}</p>
				{:else}
					<ul class="users">
						{#each active as u (u.id)}
							<li>
								<div class="who">
									<strong>{u.username}</strong>
									<span class="muted">{u.email ?? ''}</span>
									<span class="muted">{TYPE_LABEL[u.user_type]} {t('· Sprachen:')} {u.target_languages.join(', ') || '—'}</span>
								</div>
								<div class="acts">
									{#if confirmId === u.id}
										<button class="btn btn-primary" onclick={() => remove(u)} disabled={busy}>{t('Endgültig löschen')}</button>
										<button class="btn btn-ghost" onclick={() => (confirmId = null)}>{t('Abbrechen')}</button>
									{:else}
										<button class="btn btn-glass" onclick={() => deactivate(u)} disabled={busy} title={t('Sperrt den Zugang, Daten bleiben erhalten')}>
											<UserX class="icon-sm" strokeWidth={1.5} /> {t('Sperren')}
										</button>
										<button class="btn btn-ghost btn-icon" onclick={() => (confirmId = u.id)} aria-label={t('Löschen')} title={t('Benutzer löschen')}>
											<Trash2 class="icon" strokeWidth={1.5} />
										</button>
									{/if}
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}

		<LegalEditor />
	{/if}
</div>

<style>
	.page {
		max-width: 860px;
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
		gap: 0.9rem;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.muted {
		color: var(--text-muted);
		font-size: 0.88rem;
	}
	.users {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
	}
	.users li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 0.8rem 0;
		border-top: 1px solid var(--glass-border);
	}
	.users li:first-child {
		border-top: 0;
	}
	.who {
		display: grid;
		gap: 0.1rem;
		min-width: 0;
	}
	.who strong {
		color: var(--text-primary);
	}
	.acts {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.select {
		min-height: 44px;
		background: var(--glass-bg);
		color: var(--text-primary);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		padding: 0 1rem;
		font: 500 0.9rem var(--font-body);
	}
	.select option {
		color: #111;
	}
	.sk {
		height: 280px;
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
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
</style>
