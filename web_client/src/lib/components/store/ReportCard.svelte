<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount, onDestroy } from 'svelte';
	import { Bell, BellOff, Send, Save } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import { pushSupported, currentSubscription, subscribe, unsubscribe } from '#lib/push.js';
	import type { ReportOverview, ReportSettings } from '#lib/api/types.js';

	/** Tagesbericht: Fortschritt der Läufe, Verbrauch des Hubs und die Push-Nachricht aufs Handy. */
	const isAdmin = $derived(auth.user?.role === 'admin');
	const nf = new Intl.NumberFormat(i18n.bcp47, { maximumFractionDigits: 1 });
	const when = (iso: string) => new Date(iso).toLocaleString(i18n.bcp47, { dateStyle: 'short', timeStyle: 'short' });
	const num = (v: number | null | undefined, suffix = '') => (v == null ? '–' : `${nf.format(v)}${suffix}`);

	let data = $state<ReportOverview | null>(null);
	let draft = $state<ReportSettings | null>(null);
	let dirty = $state(false);
	let failed = $state(false);
	let info = $state('');
	let error = $state('');
	let busy = $state(false);
	let thisDevice = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;
	const supported = pushSupported();

	async function load() {
		try {
			data = await api.get<ReportOverview>('/admin/store/report');
			if (!dirty) draft = { ...data.settings };
			failed = false;
		} catch {
			failed = true;
		}
		thisDevice = !!(await currentSubscription());
	}

	function eta(hours: number | null | undefined): string {
		if (hours == null) return t('noch nicht abschätzbar');
		if (hours < 48) return t('{h} Std.', { h: Math.max(1, Math.round(hours)) });
		return t('{d} Tage', { d: nf.format(Math.round(hours / 2.4) / 10) });
	}

	async function act(fn: () => Promise<string | void>) {
		busy = true;
		error = '';
		info = '';
		try {
			info = (await fn()) || '';
			await load();
		} catch (e) {
			error = e instanceof ApiError ? e.message : e instanceof Error && e.message === 'denied' ? t('Die Erlaubnis für Benachrichtigungen wurde abgelehnt. Du kannst sie in den Einstellungen des Browsers ändern.') : t('Das hat nicht geklappt.');
		} finally {
			busy = false;
		}
	}

	const saveSettings = () =>
		act(async () => {
			await api.put('/admin/store/report/settings', draft);
			dirty = false;
			return t('Gespeichert.');
		});
	const enableDevice = () =>
		act(async () => {
			if (!data?.push.public_key) throw new Error('no key');
			const sub = await subscribe(data.push.public_key);
			await api.post('/admin/store/report/subscribe', { subscription: sub.toJSON(), label: navigator.userAgent.slice(0, 100) });
			return t('Dieses Gerät bekommt jetzt den Bericht.');
		});
	const disableDevice = () =>
		act(async () => {
			const endpoint = await unsubscribe();
			if (endpoint) await api.post('/admin/store/report/unsubscribe', { endpoint });
			return t('Dieses Gerät bekommt keine Nachrichten mehr.');
		});
	const sendTest = () =>
		act(async () => {
			const r = await api.post<{ sent: number; failed: number; removed: number; devices: number }>('/admin/store/report/test', {});
			return r.devices ? t('Testnachricht an {sent} von {devices} Geräten gesendet.', { sent: r.sent, devices: r.devices }) : t('Es ist noch kein Gerät angemeldet.');
		});

	onMount(() => {
		load();
		timer = setInterval(load, 60000);
	});
	onDestroy(() => timer && clearInterval(timer));
</script>

<section class="glass-card box" aria-labelledby="rp-h">
	<h3 id="rp-h">{t('Tagesbericht und Verbrauch')}</h3>
	{#if !data}
		<p class="muted">{failed ? t('Der Bericht konnte nicht gelesen werden.') : t('Lade …')}</p>
	{:else}
		{@const r = data.report}
		<p class="sub">{t('Stand: {when}. Die Zahlen beziehen sich auf die letzten {h} Stunden.', { when: when(r.generated_at), h: r.hours })}</p>

		<div class="grid">
			<div>
				<h4>{t('Projektverantwortliche')}</h4>
				<ul>
					<li>{t('{n} Projekte in {h} Std. gelesen (etwa {rate} je Stunde)', { n: nf.format(r.maintainers.read_24h), h: r.hours, rate: nf.format(r.maintainers.per_hour) })}</li>
					<li>{t('{n} Projekte noch offen, das dauert noch etwa {time}', { n: nf.format(r.maintainers.pending), time: eta(r.maintainers.eta_hours) })}</li>
					<li>{t('{n} Personen im Hub, {m} ohne Bild', { n: nf.format(r.maintainers.people), m: nf.format(r.maintainers.people_without_picture) })}</li>
				</ul>
			</div>
			<div>
				<h4>{t('Organisationen')}</h4>
				<ul>
					<li>{t('Listen: {done} von {total} Seiten, {items} Einträge offen', { done: nf.format(r.organizations.pages_done), total: nf.format(r.organizations.pages_total), items: nf.format(r.organizations.items_pending) })}</li>
					<li>{t('{n} Organisationen erfasst, {links} Verweise auf Projekte', { n: nf.format(r.organizations.organizations), links: nf.format(r.organizations.links) })}</li>
					<li>{t('Noch etwa {n} Abrufe, das dauert noch etwa {time}', { n: nf.format(r.organizations.requests_left), time: eta(r.organizations.eta_hours) })}</li>
				</ul>
			</div>
			<div>
				<h4>{t('Probleme')}</h4>
				<ul>
					<li>{t('{n} Läufe beendet, {blocked} Sperren durch drupal.org, {failed} Fehler', { n: r.trouble.runs, blocked: r.trouble.blocked, failed: r.trouble.failed })}</li>
				</ul>
			</div>
		</div>

		<h4>{t('Verbrauch')}</h4>
		{#if r.resources.samples}
			<div class="wrap">
				<table>
					<thead><tr><th></th><th>{t('jetzt')}</th><th>{t('Durchschnitt')}</th><th>{t('Spitze')}</th></tr></thead>
					<tbody>
						<tr><td>{t('Hub-Server: Arbeitsspeicher')}</td><td>{num(r.resources.node.rss_mb, ' MB')}</td><td>{num(r.resources.node.rss_avg_mb, ' MB')}</td><td>{num(r.resources.node.rss_max_mb, ' MB')}</td></tr>
						<tr><td>{t('Hub-Server: CPU (ein Kern = 100 %)')}</td><td>{num(r.resources.node.cpu_pct, ' %')}</td><td>{num(r.resources.node.cpu_avg_pct, ' %')}</td><td>{num(r.resources.node.cpu_max_pct, ' %')}</td></tr>
						<tr><td>{t('Hub-Server: längste Verzögerung')}</td><td>–</td><td>–</td><td>{num(r.resources.node.loop_p99_max_ms, ' ms')}</td></tr>
						<tr><td>{t('Rechner: Last ({cores} Kerne)', { cores: r.resources.cpu_cores })}</td><td>{num(r.resources.host.load1)}</td><td>{num(r.resources.host.load_avg)}</td><td>{num(r.resources.host.load_max)}</td></tr>
						<tr><td>{t('Rechner: Arbeitsspeicher belegt (von {total} MB)', { total: nf.format(r.resources.host.mem_total_mb ?? 0) })}</td><td>{num(r.resources.host.mem_used_mb, ' MB')}</td><td>–</td><td>{num(r.resources.host.mem_max_mb, ' MB')}</td></tr>
						<tr><td>{t('Rechner: Platz frei (von {total} GB)', { total: nf.format(r.resources.host.disk_total_gb ?? 0) })}</td><td>{num(r.resources.host.disk_free_gb, ' GB')}</td><td>–</td><td>{t('min. {n} GB', { n: nf.format(r.resources.host.disk_free_min_gb ?? 0) })}</td></tr>
						<tr><td>{t('Datenbank: Größe, offene Verbindungen')}</td><td>{num(r.resources.db.size_mb, ' MB')} · {num(r.resources.db.threads)}</td><td>–</td><td>–</td></tr>
					</tbody>
				</table>
			</div>
			<p class="sub">{t('Gemessen werden der Hub-Server und der Rechner, alle 5 Minuten. Der Speicher der Datenbank und von LanguageTool wird nicht einzeln erfasst. Messwerte: {n} in {h} Std.', { n: nf.format(r.resources.samples), h: r.resources.hours })}</p>
		{:else}
			<p class="muted">{t('Die ersten Messwerte kommen in wenigen Minuten.')}</p>
		{/if}

		<h4>{t('Nachricht aufs Handy')}</h4>
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
		{#if info}<p class="msg ok" role="status">{info}</p>{/if}

		{#if !isAdmin}
			<p class="sub">{t('Nur Admins können Nachrichten einrichten.')}</p>
		{:else if draft}
			<div class="form">
				<label class="check"><input type="checkbox" bind:checked={draft.enabled} onchange={() => (dirty = true)} /> {t('Täglichen Bericht senden')}</label>
				<div class="row">
					<label>{t('Uhrzeit')} <input class="input time" type="time" bind:value={draft.send_time} onchange={() => (dirty = true)} /></label>
					<label>{t('Zeitzone')} <input class="input tz" bind:value={draft.timezone} onchange={() => (dirty = true)} /></label>
					<label>{t('Sprache')}
						<select class="input lang" bind:value={draft.lang} onchange={() => (dirty = true)}>
							<option value="de">Deutsch</option>
							<option value="en">English</option>
						</select>
					</label>
					<button class="btn btn-primary" onclick={saveSettings} disabled={busy || !dirty}><Save class="icon-sm" strokeWidth={1.5} /> {t('Speichern')}</button>
				</div>
				{#if data.settings.last_sent_date}<p class="sub">{t('Zuletzt gesendet am {date}.', { date: data.settings.last_sent_date })}</p>{/if}
			</div>

			{#if !supported}
				<p class="sub">{t('Dieser Browser kann keine Push-Nachrichten empfangen. Auf dem Handy: Chrome (Android) verwenden; auf dem iPhone die Seite zum Home-Bildschirm hinzufügen.')}</p>
			{:else}
				<p class="sub">{t('{n} Gerät(e) angemeldet. Dieses Gerät: {state}.', { n: data.push.devices.length, state: thisDevice ? t('angemeldet') : t('nicht angemeldet') })}</p>
				<div class="row">
					{#if thisDevice}
						<button class="btn btn-glass" onclick={disableDevice} disabled={busy}><BellOff class="icon-sm" strokeWidth={1.5} /> {t('Auf diesem Gerät ausschalten')}</button>
					{:else}
						<button class="btn btn-glass" onclick={enableDevice} disabled={busy || !data.push.public_key}><Bell class="icon-sm" strokeWidth={1.5} /> {t('Auf diesem Gerät einschalten')}</button>
					{/if}
					<button class="btn btn-glass" onclick={sendTest} disabled={busy}><Send class="icon-sm" strokeWidth={1.5} /> {t('Testnachricht senden')}</button>
				</div>
			{/if}
		{/if}
	{/if}
</section>

<style>
	.box { padding: 1.25rem; display: grid; gap: 0.7rem; }
	h3 { margin: 0; font-size: 1.1rem; }
	h4 { margin: 0.4rem 0 0.2rem; font-size: 0.95rem; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); margin: 0; }
	.muted { color: var(--text-muted); margin: 0; }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 0.5rem 1.5rem; }
	ul { margin: 0; padding-left: 1.1rem; display: grid; gap: 0.2rem; font-size: 0.9rem; }
	.wrap { overflow-x: auto; }
	table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
	th, td { text-align: left; padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--glass-border, rgba(255, 255, 255, 0.1)); }
	th { color: var(--text-secondary); font-weight: 600; }
	.form { display: grid; gap: 0.6rem; }
	.check { display: flex; gap: 0.5rem; align-items: center; }
	.row { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: end; }
	.row label { display: grid; gap: 0.2rem; font-size: 0.85rem; color: var(--text-secondary); }
	.time { width: 7.5rem; }
	.tz { width: 12rem; }
	.lang { width: 8rem; }
	.msg { padding: 0.5rem 0.9rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
</style>
