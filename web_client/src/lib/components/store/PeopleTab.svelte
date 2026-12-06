<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { Search, Plus, Pencil, Trash2, X, RefreshCw } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import type { StoreOrg, StorePerson } from '#lib/api/types.js';
	import PersonDialog from './PersonDialog.svelte';
	import OrgDialog from './OrgDialog.svelte';

	let people = $state<StorePerson[]>([]);
	let orgs = $state<StoreOrg[]>([]);
	let search = $state('');
	let loading = $state(true);
	let error = $state('');
	let personDlg: PersonDialog | undefined = $state();
	let orgDlg: OrgDialog | undefined = $state();
	let confirm = $state<string | null>(null);
	let info = $state('');
	let refreshing = $state<string | null>(null);

	const isAdmin = $derived(auth.user?.role === 'admin');
	let timer: ReturnType<typeof setTimeout>;

	async function load() {
		loading = true;
		error = '';
		try {
			const [p, o] = await Promise.all([
				api.get<{ people: StorePerson[] }>('/admin/store/people', { query: { search, limit: 100 } }),
				api.get<{ organizations: StoreOrg[] }>('/admin/store/orgs', { query: { search, limit: 100 } })
			]);
			people = p.people;
			orgs = o.organizations;
		} catch {
			error = t('Die Liste konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}
	function onSearch() {
		clearTimeout(timer);
		timer = setTimeout(load, 300);
	}

	/** Name und Bild der Person sofort von drupal.org lesen (ein Abruf). */
	async function refreshPerson(p: StorePerson) {
		refreshing = p.username;
		error = '';
		info = '';
		try {
			const r = await api.post<{ status: string; person?: StorePerson }>(`/admin/store/people/${encodeURIComponent(p.username)}/refresh`, {});
			const name = p.display_name;
			info =
				r.status === 'updated' ? t('{name}: Profil aktualisiert.', { name })
				: r.status === 'unchanged' ? t('{name}: Das Profil ist schon aktuell.', { name })
				: r.status === 'queued' ? t('{name}: Gerade läuft ein Abruf. Das Profil wird als Nächstes gelesen.', { name })
				: r.status === 'manual' ? t('{name}: Von Hand gepflegt oder geschützt, bleibt unverändert.', { name })
				: t('{name}: Die Profilseite ließ sich nicht lesen. Die gespeicherten Werte bleiben.', { name });
			if (r.person) people = people.map((x) => (x.username === p.username ? { ...x, ...r.person } : x));
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Das hat nicht geklappt.');
		} finally {
			refreshing = null;
		}
	}

	async function removePerson(username: string) {
		try {
			await api.delete(`/admin/store/people/${encodeURIComponent(username)}`);
			confirm = null;
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Löschen fehlgeschlagen.');
		}
	}
	async function removeOrg(id: number) {
		try {
			await api.delete(`/admin/store/orgs/${id}`);
			confirm = null;
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Löschen fehlgeschlagen.');
		}
	}

	onMount(load);
</script>

<section aria-labelledby="ppl-h">
	<h2 id="ppl-h">{t('Personen und Organisationen')}</h2>
	<p class="intro">
		{t('Jede Person und jede Organisation gibt es nur einmal und gilt in allen Sprachen gleich. Projekte verweisen darauf. Gespeichert werden nur Name, Profil-Adresse und Bild-Adresse, keine Bild-Kopien.')}
	</p>
	<div class="toolbar">
		<div class="search">
			<Search class="icon search-icon" strokeWidth={1.5} />
			<input class="input" type="search" placeholder={t('Name suchen …')} bind:value={search} oninput={onSearch} aria-label={t('Personen und Organisationen durchsuchen')} />
		</div>
		<button class="btn btn-primary" onclick={() => personDlg?.open()}><Plus class="icon-sm" strokeWidth={1.5} /> {t('Person')}</button>
		<button class="btn btn-glass" onclick={() => orgDlg?.open()}><Plus class="icon-sm" strokeWidth={1.5} /> {t('Organisation')}</button>
	</div>
	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	{#if loading}
		<div class="skeleton sk"></div>
	{:else}
		<h3>{t('Personen (')}{people.length})</h3>
		{#if people.length === 0}<p class="empty">{t('Keine Personen gefunden.')}</p>{/if}
		<ul class="list">
			{#each people as p (p.username)}
				<li class="glass-card item">
					<div class="main">
						<span class="nm">{p.display_name}</span>
						<span class="sub">{p.username} · {p.projects ?? 0} {t('Projekt')}{p.projects === 1 ? '' : 'e'} · {p.source === 'manual' ? t('von Hand') : 'automatisch'}{p.locked ? t(' · geschützt') : ''}</span>
					</div>
					<div class="acts">
						{#if confirm === `p:${p.username}`}
							<button class="btn btn-primary" onclick={() => removePerson(p.username)}>{t('Löschen')}</button>
							<button class="btn btn-ghost btn-icon" onclick={() => (confirm = null)} aria-label={t('Abbrechen')}><X class="icon" strokeWidth={1.5} /></button>
						{:else}
							{#if p.source === 'scraped' && !p.locked}
								<button class="btn btn-ghost btn-icon" onclick={() => refreshPerson(p)} disabled={refreshing !== null} title={t('Profil neu lesen')} aria-label={t('Profil von {name} neu lesen', { name: p.display_name })}><RefreshCw class="icon" strokeWidth={1.5} /></button>
							{/if}
							<button class="btn btn-ghost btn-icon" onclick={() => personDlg?.open(p)} aria-label={`${p.display_name} bearbeiten`}><Pencil class="icon" strokeWidth={1.5} /></button>
							{#if isAdmin}<button class="btn btn-ghost btn-icon" onclick={() => (confirm = `p:${p.username}`)} aria-label={t('{name} löschen', { name: p.display_name })}><Trash2 class="icon" strokeWidth={1.5} /></button>{/if}
						{/if}
					</div>
				</li>
			{/each}
		</ul>

		<h3>{t('Organisationen (')}{orgs.length})</h3>
		{#if orgs.length === 0}<p class="empty">{t('Keine Organisationen gefunden.')}</p>{/if}
		<ul class="list">
			{#each orgs as o (o.id)}
				<li class="glass-card item">
					<div class="main">
						<span class="nm">{o.name}</span>
						<span class="sub">{o.projects ?? 0} {t('Projekt')}{o.projects === 1 ? '' : 'e'} · {o.source === 'manual' ? t('von Hand') : 'automatisch'}{o.locked ? t(' · geschützt') : ''}</span>
					</div>
					<div class="acts">
						{#if confirm === `o:${o.id}`}
							<button class="btn btn-primary" onclick={() => removeOrg(o.id)}>{t('Löschen')}</button>
							<button class="btn btn-ghost btn-icon" onclick={() => (confirm = null)} aria-label={t('Abbrechen')}><X class="icon" strokeWidth={1.5} /></button>
						{:else}
							<button class="btn btn-ghost btn-icon" onclick={() => orgDlg?.open(o)} aria-label={`${o.name} bearbeiten`}><Pencil class="icon" strokeWidth={1.5} /></button>
							{#if isAdmin}<button class="btn btn-ghost btn-icon" onclick={() => (confirm = `o:${o.id}`)} aria-label={t('{name} löschen', { name: o.name })}><Trash2 class="icon" strokeWidth={1.5} /></button>{/if}
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<PersonDialog bind:this={personDlg} onSaved={load} />
<OrgDialog bind:this={orgDlg} onSaved={load} />

<style>
	.intro { color: var(--text-secondary); max-width: 44rem; margin: 0.25rem 0 1rem; }
	h3 { margin: 1.5rem 0 0.5rem; font-size: 1.05rem; }
	.toolbar { display: flex; gap: 0.75rem; flex-wrap: wrap; }
	.search { position: relative; flex: 1 1 16rem; }
	.search :global(.search-icon) { position: absolute; left: 1rem; top: 50%; translate: 0 -50%; z-index: 1; color: var(--text-secondary); pointer-events: none; }
	.search .input { padding-left: 2.8rem; }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
	.item { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.8rem 1.25rem; }
	.main { display: grid; gap: 0.1rem; min-width: 0; }
	.nm { font-weight: 600; overflow-wrap: anywhere; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); }
	.acts { display: flex; gap: 0.25rem; flex: none; }
	.sk { height: 240px; }
	.empty { color: var(--text-muted); padding: 0.5rem 0; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; margin-top: 0.75rem; }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
</style>
