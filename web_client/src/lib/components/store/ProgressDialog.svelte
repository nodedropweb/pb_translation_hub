<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { onMount, onDestroy } from 'svelte';
	import { Gauge, X, CircleCheck, TriangleAlert } from '@lucide/svelte';
	import { api } from '#lib/api/client.js';
	import type { ProgressOverview } from '#lib/api/types.js';

	/** Knopf "Fortschritt" mit Fenster: auf einen Blick, wo die automatischen Läufe stehen und wie lange sie noch brauchen. */
	let data = $state<ProgressOverview | null>(null);
	let failed = $state(false);
	let dlg: HTMLDialogElement | undefined = $state();
	let opened = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	const nf = new Intl.NumberFormat(i18n.bcp47);
	const NAMES = { organizations: t('Organisationen'), maintainers: t('Projektverantwortliche'), releases: t('Release-Daten'), themes: t('Themes') };
	const STATES = $derived({
		running: t('läuft'),
		pause: t('pausiert'),
		off: t('aus'),
		window: t('wartet aufs Zeitfenster'),
		ready: t('bereit'),
		done: t('fertig')
	});

	function left(hours: number): string {
		if (hours <= 0) return '';
		if (hours < 1) return t('unter einer Stunde');
		if (hours < 48) return t('{h} Std.', { h: Math.round(hours) });
		return t('{d} Tage', { d: nf.format(Math.round(hours / 2.4) / 10) });
	}
	const day = (iso: string) => new Date(iso).toLocaleDateString(i18n.bcp47, { weekday: 'short', day: 'numeric', month: 'long' });
	const time = (iso: string) => new Date(iso).toLocaleTimeString(i18n.bcp47, { hour: '2-digit', minute: '2-digit' });

	/** Stand der Installationszahlen der Themes: gerade unterwegs (Seite von Seiten), gelesen oder noch nie. */
	function installs(u: { read_at: string | null; page: number; pages: number | null }): string {
		if (u.page > 0 && u.pages) return t('Installationszahlen: Seite {page} von {pages}.', { page: nf.format(u.page), pages: nf.format(u.pages) });
		if (u.read_at) return t('Installationszahlen gelesen: {day}, {time}.', { day: day(u.read_at), time: time(u.read_at) });
		return t('Installationszahlen noch nicht gelesen.');
	}

	async function load() {
		try {
			data = await api.get<ProgressOverview>('/admin/store/progress');
			failed = false;
		} catch {
			failed = true;
		}
	}
	function open() {
		opened = true;
		dlg?.showModal();
		load();
	}
	function close() {
		opened = false;
		dlg?.close();
	}

	onMount(() => {
		load();
		// Der Knopf zeigt die Restzeit, auch bei geschlossenem Fenster; offen aktualisiert er sich schneller.
		timer = setInterval(load, 30000);
	});
	onDestroy(() => timer && clearInterval(timer));

	const allDone = $derived(!!data && data.overall.eta_hours <= 0);
</script>

<button class="btn btn-glass prog" onclick={open} aria-haspopup="dialog">
	<Gauge class="icon-sm" strokeWidth={1.5} />
	{t('Fortschritt')}
	{#if data}<span class="chip">{allDone ? t('fertig') : left(data.overall.eta_hours)}</span>{/if}
</button>

<dialog bind:this={dlg} class="glass-menu dlg" aria-labelledby="pg-h" onclose={() => (opened = false)}>
	<div class="top">
		<h3 id="pg-h">{t('Fortschritt der Läufe')}</h3>
		<button type="button" class="btn btn-ghost btn-icon" onclick={close} aria-label={t('Schließen')}><X class="icon" strokeWidth={1.5} /></button>
	</div>

	{#if !data}
		<p class="muted">{failed ? t('Der Fortschritt konnte nicht gelesen werden.') : t('Lade …')}</p>
	{:else}
		<div class="big">
			{#if allDone}
				<span class="num ok"><CircleCheck class="icon" strokeWidth={1.5} /> {t('Alles gelesen')}</span>
			{:else}
				<span class="lbl">{t('Noch etwa')}</span>
				<span class="num">{left(data.overall.eta_hours)}</span>
				{#if data.overall.finish_at}<span class="when">{t('fertig voraussichtlich {day}', { day: day(data.overall.finish_at) })}</span>{/if}
			{/if}
		</div>
		<div class="bar" role="progressbar" aria-valuenow={data.overall.percent} aria-valuemin="0" aria-valuemax="100" aria-label={t('Gesamt')}><span style:width="{data.overall.percent}%"></span></div>
		<p class="muted center">{t('Gesamt {p} %', { p: nf.format(data.overall.percent) })}</p>

		<ul class="runs">
			{#each data.runs as r (r.id)}
				<li>
					<div class="line">
						<strong>{NAMES[r.id]}</strong>
						<span class="state {r.state}">{STATES[r.state]}</span>
						<span class="muted right">{r.eta_hours > 0 ? t('noch {time}', { time: left(r.eta_hours) }) : ''}</span>
					</div>
					<div class="bar small" role="progressbar" aria-valuenow={r.percent} aria-valuemin="0" aria-valuemax="100" aria-label={NAMES[r.id]}><span style:width="{r.percent}%"></span></div>
					<div class="muted">{nf.format(r.done)} {t('von')} {nf.format(r.total)} · {nf.format(r.percent)} %</div>
					{#if r.id === 'themes'}
						<div class="muted">{t('Themes mit gelesenen Releases, auch in den Release-Daten gezählt.')} {r.detail?.synced_at ? t('Liste abgeglichen: {day}, {time}.', { day: day(r.detail.synced_at), time: time(r.detail.synced_at) }) : t('Noch nie abgeglichen.')}</div>
						{#if r.detail?.usage}
							<div class="muted">{installs(r.detail.usage)}</div>
						{/if}
					{/if}
					{#if r.detail?.unreadable}
						<div class="muted">{t('{n} Organisationen auf drupal.org nicht lesbar, neuer Versuch täglich.', { n: nf.format(r.detail.unreadable) })}</div>
					{/if}
				</li>
			{/each}
		</ul>

		<p class="problems" class:warn={data.problems.paused || data.problems.blocked > 0}>
			{#if data.problems.paused || data.problems.blocked > 0}
				<TriangleAlert class="icon-sm" strokeWidth={1.5} /> {t('{b} Sperren und {f} Fehler in 24 Std., ein Lauf pausiert oder wurde gebremst.', { b: data.problems.blocked, f: data.problems.failed })}
			{:else}
				<CircleCheck class="icon-sm" strokeWidth={1.5} /> {t('Keine Sperren in 24 Std. ({f} einzelne Fehler)', { f: data.problems.failed })}
			{/if}
		</p>
		<p class="muted foot">
			{t('Stand {time}, aktualisiert sich selbst.', { time: time(data.updated_at) })}
			{data.overall.windows ? t(' Zeitfenster sind eingestellt, die Dauer kann länger sein.') : ''}
		</p>
	{/if}
</dialog>

<style>
	.prog { display: inline-flex; gap: 0.5rem; align-items: center; }
	.chip { font-size: 0.8rem; padding: 0.05rem 0.55rem; border-radius: 999px; background: rgba(255, 255, 255, 0.15); }
	.dlg { width: min(30rem, calc(100vw - 1.5rem)); padding: 1.25rem; border: 0; color: inherit; }
	.dlg::backdrop { background: rgba(0, 0, 0, 0.6); }
	.top { display: flex; align-items: center; justify-content: space-between; }
	h3 { margin: 0; font-size: 1.15rem; }
	.muted { color: var(--text-secondary); font-size: 0.85rem; margin: 0; }
	.center { text-align: center; margin-block: 0.35rem 1rem; }
	.big { display: grid; justify-items: center; gap: 0.1rem; padding: 1rem 0 0.75rem; }
	.lbl { color: var(--text-secondary); }
	.num { font-size: 2.4rem; font-weight: 700; line-height: 1.1; display: inline-flex; gap: 0.5rem; align-items: center; }
	.num.ok { color: var(--status-done, #4ade80); font-size: 1.6rem; }
	.when { color: var(--text-secondary); }
	.bar { height: 14px; border-radius: 999px; background: rgba(255, 255, 255, 0.12); overflow: hidden; }
	.bar.small { height: 9px; }
	.bar span { display: block; height: 100%; border-radius: 999px; background: var(--accent-primary); transition: width 0.4s; }
	.runs { list-style: none; margin: 0; padding: 0; display: grid; gap: 1rem; }
	.line { display: flex; gap: 0.6rem; align-items: baseline; margin-bottom: 0.35rem; }
	.right { margin-left: auto; }
	.state { font-size: 0.78rem; padding: 0.05rem 0.5rem; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.25); color: var(--text-secondary); }
	.state.running { color: var(--accent-primary); border-color: var(--accent-primary); }
	.state.done { color: var(--status-done, #4ade80); border-color: currentColor; }
	.state.pause { color: var(--status-review, #fbbf24); border-color: currentColor; }
	.problems { display: flex; gap: 0.4rem; align-items: center; margin: 1.1rem 0 0; font-size: 0.9rem; color: var(--status-done, #4ade80); }
	.problems.warn { color: var(--status-review, #fbbf24); }
	.foot { margin-top: 0.8rem; }
</style>
