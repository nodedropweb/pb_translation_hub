<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import { ArrowLeft, ArrowUp, ArrowDown, X, Plus } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { Language, StoreOrg, StorePerson, StoreProjectEdit } from '#lib/api/types.js';
	import PersonDialog from './PersonDialog.svelte';
	import OrgDialog from './OrgDialog.svelte';

	let { name, languages, onClose }: { name: string; languages: Language[]; onClose: () => void } = $props();

	const URL_FIELDS: [keyof StoreProjectEdit['meta'], string][] = [
		['logo_url', t('Logo (https)')],
		['banner_url', t('Banner-Bild (https)')],
		['homepage_url', t('Webseite (https)')],
		['docs_url', t('Dokumentation (https)')],
		['issues_url', t('Issue-Queue (https)')],
		['source_url', t('Quellcode (https)')],
		['donate_url', t('Spenden (https)')],
		['demo_url', t('Demo (https)')]
	];

	let data = $state<StoreProjectEdit | null>(null);
	let meta = $state<Record<string, string>>({});
	let hidden = $state(false);
	let maintainers = $state<StorePerson[]>([]);
	let supporters = $state<StoreOrg[]>([]);
	// Stand beim Laden: Personen und Organisationen werden nur bei einer Änderung gespeichert, sonst gälten sie
	// nach jedem Speichern als „von Hand“ und der Hub gliche sie nicht mehr ab.
	let loadedPeople = '';
	let loadedOrgs = '';
	const peopleKey = () => JSON.stringify(maintainers.map((m) => m.username));
	const orgsKey = () => JSON.stringify(supporters.map((s) => s.id));
	let taglines = $state<Record<string, string>>({});
	let addLang = $state('');
	type Suggestion = { name: string; url: string | null; context: 'current' | 'past'; marker: string };
	let suggestions = $state<Suggestion[]>([]);
	let adopting = $state('');
	let loading = $state(true);
	let saving = $state(false);
	let error = $state('');
	let saved = $state(false);

	async function load() {
		loading = true;
		error = '';
		saved = false;
		try {
			const d = await api.get<StoreProjectEdit>(`/admin/store/projects/${encodeURIComponent(name)}`);
			data = d;
			meta = Object.fromEntries([...URL_FIELDS.map(([k]) => k), 'license'].map((k) => [k, String((d.meta as unknown as Record<string, unknown>)[k] ?? '')]));
			hidden = d.meta.hidden;
			maintainers = d.maintainers;
			supporters = d.supporters;
			loadedPeople = peopleKey();
			loadedOrgs = orgsKey();
			taglines = { en: '', ...d.taglines };
			// Vorschläge aus dem Beschreibungstext: nur eine Hilfe, ihr Fehlen ist kein Fehler.
			suggestions = await api
				.get<{ suggestions: Suggestion[] }>(`/admin/store/projects/${encodeURIComponent(name)}/supporter-suggestions`)
				.then((r) => r.suggestions)
				.catch(() => []);
		} catch (e) {
			error = e instanceof ApiError && e.status === 404 ? t('Dieses Projekt kennt der Hub nicht.') : t('Das Projekt konnte nicht geladen werden.');
			data = null;
		} finally {
			loading = false;
		}
	}
	$effect(() => {
		void name;
		load();
	});

	// ── Personen und Organisationen auswählen ──
	let personQuery = $state('');
	let personHits = $state<StorePerson[]>([]);
	let orgQuery = $state('');
	let orgHits = $state<StoreOrg[]>([]);
	let personDlg: PersonDialog | undefined = $state();
	let orgDlg: OrgDialog | undefined = $state();
	let pTimer: ReturnType<typeof setTimeout>;
	let oTimer: ReturnType<typeof setTimeout>;

	function searchPeople() {
		clearTimeout(pTimer);
		pTimer = setTimeout(async () => {
			if (!personQuery.trim()) return (personHits = []);
			const r = await api.get<{ people: StorePerson[] }>('/admin/store/people', { query: { search: personQuery.trim(), limit: 8 } }).catch(() => ({ people: [] }));
			personHits = r.people.filter((p) => !maintainers.some((m) => m.username === p.username));
		}, 250);
	}
	function searchOrgs() {
		clearTimeout(oTimer);
		oTimer = setTimeout(async () => {
			if (!orgQuery.trim()) return (orgHits = []);
			const r = await api.get<{ organizations: StoreOrg[] }>('/admin/store/orgs', { query: { search: orgQuery.trim(), limit: 8 } }).catch(() => ({ organizations: [] }));
			orgHits = r.organizations.filter((o) => !supporters.some((s) => s.id === o.id));
		}, 250);
	}
	function addPerson(p: StorePerson) {
		if (!maintainers.some((m) => m.username === p.username)) maintainers.push(p);
		personQuery = '';
		personHits = [];
		saved = false;
	}
	function addOrg(o: StoreOrg) {
		if (!supporters.some((s) => s.id === o.id)) supporters.push(o);
		orgQuery = '';
		orgHits = [];
		saved = false;
	}
	const openSuggestions = $derived(suggestions.filter((x) => !supporters.some((o) => o.name.toLowerCase() === x.name.toLowerCase())));

	/** Übernimmt einen Vorschlag: nimmt die vorhandene Organisation mit diesem Namen oder legt sie neu an. */
	async function adopt(x: Suggestion) {
		adopting = x.name;
		error = '';
		try {
			const r = await api.get<{ organizations: StoreOrg[] }>('/admin/store/orgs', { query: { search: x.name, limit: 20 } });
			const known = r.organizations.find((o) => o.name.toLowerCase() === x.name.toLowerCase());
			addOrg(known ?? (await api.post<StoreOrg>('/admin/store/orgs', { name: x.name, url: x.url, logo_url: null, locked: false })));
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die Organisation konnte nicht übernommen werden.');
		} finally {
			adopting = '';
		}
	}
	function swap<T>(list: T[], i: number, by: number) {
		const j = i + by;
		if (j < 0 || j >= list.length) return;
		[list[i], list[j]] = [list[j], list[i]];
		saved = false;
	}

	const tagLangs = $derived(Object.keys(taglines));
	const addable = $derived(languages.filter((l) => !(l.code in taglines)));
	function addTaglineLang() {
		if (addLang && !(addLang in taglines)) taglines[addLang] = '';
		addLang = '';
	}
	function sourceBadge(field: string): boolean {
		return data?.sources[field] === 'manual';
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		error = '';
		saved = false;
		const metaBody: Record<string, string | boolean | null> = { hidden };
		for (const [k, v] of Object.entries(meta)) metaBody[k] = v.trim() || null;
		try {
			await api.put(`/admin/store/projects/${encodeURIComponent(name)}`, {
				meta: metaBody,
				maintainers: peopleKey() === loadedPeople ? undefined : maintainers.map((m) => m.username),
				supporters: orgsKey() === loadedOrgs ? undefined : supporters.map((s) => s.id),
				taglines
			});
			saved = true;
			await load();
			saved = true;
		} catch (err) {
			error = err instanceof ApiError ? err.message : t('Speichern fehlgeschlagen.');
		} finally {
			saving = false;
		}
	}
</script>

<div class="editor">
	<button class="btn btn-ghost" onclick={onClose}><ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Zurück zur Suche')}</button>

	{#if loading}
		<div class="skeleton sk"></div>
	{:else if !data}
		<p class="msg err" role="alert">{error}</p>
	{:else}
		<h2>{data.title ?? data.machine_name} <span class="mn">{data.machine_name}</span></h2>
		<p class="intro">
			{t('Alles hier gilt in jeder Sprache gleich, außer dem Kurztext. Felder, die du hier ausfüllst, sind „von Hand“ gesetzt und werden vom Hub nicht automatisch überschrieben.')}
		</p>
		<form onsubmit={save} class="form">
			<fieldset class="glass-card box">
				<legend>{t('Projektverantwortliche (Reihenfolge wie im Store)')}</legend>
				<p class="hint">{t('Der Hub liest diese Liste selbst von drupal.org. Wird sie hier geändert und gespeichert, gilt sie als „von Hand“ und wird nicht mehr abgeglichen. Leer gespeichert, übernimmt der Hub sie später wieder.')}</p>
				<ol class="people">
					{#each maintainers as m, i (m.username)}
						<li>
							<span class="pn">{m.display_name} <span class="un">{m.username}</span></span>
							<span class="acts">
								<button type="button" class="btn btn-ghost btn-icon" onclick={() => swap(maintainers, i, -1)} disabled={i === 0} aria-label={t('Nach oben')}><ArrowUp class="icon" strokeWidth={1.5} /></button>
								<button type="button" class="btn btn-ghost btn-icon" onclick={() => swap(maintainers, i, 1)} disabled={i === maintainers.length - 1} aria-label={t('Nach unten')}><ArrowDown class="icon" strokeWidth={1.5} /></button>
								<button type="button" class="btn btn-ghost btn-icon" onclick={() => { maintainers.splice(i, 1); saved = false; }} aria-label={`${m.display_name} entfernen`}><X class="icon" strokeWidth={1.5} /></button>
							</span>
						</li>
					{/each}
					{#if maintainers.length === 0}<li class="empty">{t('Noch keine Projektverantwortlichen.')}</li>{/if}
				</ol>
				<div class="pick">
					<label class="label" for="pe-q">{t('Person hinzufügen')}</label>
					<input id="pe-q" class="input" bind:value={personQuery} oninput={searchPeople} placeholder={t('Name oder Benutzername suchen …')} autocomplete="off" />
					{#if personHits.length || personQuery.trim()}
						<ul class="hits">
							{#each personHits as p (p.username)}
								<li><button type="button" class="hit" onclick={() => addPerson(p)}>{p.display_name} <span class="un">{p.username}</span></button></li>
							{/each}
							<li><button type="button" class="hit new" onclick={() => personDlg?.open(undefined, personQuery)}><Plus class="icon-sm" strokeWidth={1.5} /> „{personQuery.trim()}{t('“ neu anlegen')}</button></li>
						</ul>
					{/if}
				</div>
			</fieldset>

			<fieldset class="glass-card box">
				<legend>{t('Unterstützer (Organisationen)')}</legend>
				<p class="hint">{t('Der Hub liest die Unterstützer etwa wöchentlich von drupal.org. Wird die Liste hier geändert und gespeichert, gilt sie als „von Hand“ und wird nicht mehr abgeglichen. Leer gespeichert, übernimmt der Hub sie später wieder.')}</p>
				<ol class="people">
					{#each supporters as s, i (s.id)}
						<li>
							<span class="pn">{s.name}</span>
							<span class="acts">
								<button type="button" class="btn btn-ghost btn-icon" onclick={() => swap(supporters, i, -1)} disabled={i === 0} aria-label={t('Nach oben')}><ArrowUp class="icon" strokeWidth={1.5} /></button>
								<button type="button" class="btn btn-ghost btn-icon" onclick={() => swap(supporters, i, 1)} disabled={i === supporters.length - 1} aria-label={t('Nach unten')}><ArrowDown class="icon" strokeWidth={1.5} /></button>
								<button type="button" class="btn btn-ghost btn-icon" onclick={() => { supporters.splice(i, 1); saved = false; }} aria-label={`${s.name} entfernen`}><X class="icon" strokeWidth={1.5} /></button>
							</span>
						</li>
					{/each}
					{#if supporters.length === 0}<li class="empty">{t('Noch keine Unterstützer.')}</li>{/if}
				</ol>
				{#if openSuggestions.length}
					<div class="suggest">
						<p class="label">{t('Vorschläge aus dem Beschreibungstext')}</p>
						<p class="hint">{t('Gefunden, nicht geprüft: Die Texte auf drupal.org sind frei formuliert, „Past sponsors“ kann veraltet sein. Bitte nur übernehmen, was stimmt.')}</p>
						<ul class="hits">
							{#each openSuggestions as x (x.name)}
								<li>
									<button type="button" class="hit" disabled={adopting === x.name} onclick={() => adopt(x)}>
										<Plus class="icon-sm" strokeWidth={1.5} /> {x.name}{x.context === 'past' ? t(' (früher)') : ''}
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
				<div class="pick">
					<label class="label" for="or-q">{t('Organisation hinzufügen')}</label>
					<input id="or-q" class="input" bind:value={orgQuery} oninput={searchOrgs} placeholder={t('Name suchen …')} autocomplete="off" />
					{#if orgHits.length || orgQuery.trim()}
						<ul class="hits">
							{#each orgHits as o (o.id)}
								<li><button type="button" class="hit" onclick={() => addOrg(o)}>{o.name}</button></li>
							{/each}
							<li><button type="button" class="hit new" onclick={() => orgDlg?.open(undefined, orgQuery)}><Plus class="icon-sm" strokeWidth={1.5} /> „{orgQuery.trim()}{t('“ neu anlegen')}</button></li>
						</ul>
					{/if}
				</div>
			</fieldset>

			<fieldset class="glass-card box">
				<legend>{t('Links, Bilder und Lizenz')}</legend>
				<div class="grid">
					<div class="field">
						<label class="label" for="pm-license">{t('Lizenz')} {#if sourceBadge('license')}<span class="badge">{t('von Hand')}</span>{/if}</label>
						<input id="pm-license" class="input" bind:value={meta.license} oninput={() => (saved = false)} placeholder={t('GPL-2.0-or-later')} />
					</div>
					{#each URL_FIELDS as [key, label] (key)}
						<div class="field">
							<label class="label" for={`pm-${key}`}>{label} {#if sourceBadge(key)}<span class="badge">{t('von Hand')}</span>{/if}</label>
							<input id={`pm-${key}`} class="input" type="url" bind:value={meta[key]} oninput={() => (saved = false)} />
						</div>
					{/each}
				</div>
				<label class="check"><input type="checkbox" bind:checked={hidden} onchange={() => (saved = false)} /> {t('Im Store nicht anzeigen')}</label>
			</fieldset>

			<fieldset class="glass-card box">
				<legend>{t('Kurztext (je Sprache)')}</legend>
				<p class="hint">{t('Nur nötig, wo drupal.org keine Kurzbeschreibung hat. Englisch ist der Ausgangstext, andere Sprachen sind optional.')}</p>
				{#each tagLangs as code (code)}
					<div class="field">
						<label class="label" for={`pt-${code}`}>{languages.find((l) => l.code === code)?.name ?? code} ({code})</label>
						<textarea id={`pt-${code}`} class="input" rows="2" maxlength="300" bind:value={taglines[code]} oninput={() => (saved = false)}></textarea>
					</div>
				{/each}
				{#if addable.length}
					<div class="addlang">
						<select class="select" bind:value={addLang} aria-label={t('Sprache hinzufügen')}>
							<option value="">{t('Sprache hinzufügen …')}</option>
							{#each addable as l (l.code)}<option value={l.code}>{l.name} ({l.code})</option>{/each}
						</select>
						<button type="button" class="btn btn-glass" onclick={addTaglineLang} disabled={!addLang}>{t('Hinzufügen')}</button>
					</div>
				{/if}
			</fieldset>

			{#if error}<p class="msg err" role="alert">{error}</p>{/if}
			{#if saved}<p class="msg ok" role="status">{t('Gespeichert.')}</p>{/if}
			<div class="foot"><button class="btn btn-primary" disabled={saving}>{saving ? t('Speichern …') : t('Projekt speichern')}</button></div>
		</form>
	{/if}
</div>

<PersonDialog bind:this={personDlg} onSaved={addPerson} />
<OrgDialog bind:this={orgDlg} onSaved={addOrg} />

<style>
	.editor { display: grid; gap: 1rem; }
	.mn { font-size: 0.9rem; font-weight: 400; color: var(--text-muted); margin-left: 0.5rem; }
	.intro, .hint { color: var(--text-secondary); max-width: 44rem; font-size: 0.9rem; }
	.form { display: grid; gap: 1rem; }
	.box { padding: 1rem 1.25rem; border: 0; display: grid; gap: 0.75rem; }
	legend { font-weight: 700; padding: 0 0.25rem; }
	.people { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
	.people li { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
	.pn { font-weight: 600; }
	.un { font-weight: 400; color: var(--text-muted); font-size: 0.85rem; margin-left: 0.4rem; }
	.acts { display: flex; gap: 0.1rem; }
	.empty { color: var(--text-muted); }
	.pick { display: grid; gap: 0.25rem; position: relative; }
	.hits { list-style: none; margin: 0.25rem 0 0; padding: 0.25rem; border: 1px solid var(--glass-border); border-radius: var(--radius-md); background: var(--glass-bg); display: grid; }
	.hit { width: 100%; text-align: left; background: none; border: 0; color: inherit; padding: 0.5rem 0.75rem; border-radius: var(--radius-sm, 8px); cursor: pointer; font: inherit; display: flex; align-items: center; gap: 0.4rem; }
	.hit:hover, .hit:focus-visible { background: rgba(255, 255, 255, 0.08); }
	.hit.new { color: var(--accent-primary); }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 0.75rem; }
	.field { display: grid; gap: 0.25rem; }
	.badge { font-size: 0.7rem; font-weight: 600; padding: 0.05rem 0.45rem; border-radius: var(--radius-pill); background: rgba(74, 222, 128, 0.15); border: 1px solid rgba(74, 222, 128, 0.4); margin-left: 0.3rem; }
	.check { display: flex; gap: 0.5rem; align-items: center; font-size: 0.9rem; }
	.addlang { display: flex; gap: 0.5rem; flex-wrap: wrap; }
	.select { min-height: 44px; background-color: var(--glass-bg); color: var(--text-primary); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 0 2.2rem 0 1.2rem; font: 500 0.95rem var(--font-body); }
	.foot { display: flex; justify-content: flex-end; }
	.sk { height: 300px; }
	.msg { padding: 0.6rem 1rem; border-radius: var(--radius-md); font-size: 0.9rem; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
