<script lang="ts">
	import { t, i18n } from '#lib/i18n.svelte.js';
	import { tick, untrack } from 'svelte';
	import { ArrowUp, ArrowDown, Save, Undo2 } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { ScrapeControl, ScrapeKind, ScrapeRunState } from '#lib/api/types.js';

	/** Welcher Lauf kommt zuerst, welcher danach, und laufen zwei gleichzeitig? */
	let { control, isAdmin, onChanged }: { control: ScrapeControl; isAdmin: boolean; onChanged: () => void } = $props();

	const NAMES: Record<ScrapeKind, string> = {
		themes: t('Themes'),
		organizations: t('Organisationen'),
		maintainers: t('Projektverantwortliche'),
		releases: t('Release-Daten')
	};
	const ABOUT: Record<ScrapeKind, string> = {
		themes: t('Liste der Themes täglich, ihre Installationen wöchentlich'),
		organizations: t('Unterstützer und Ecosystem-Verknüpfungen'),
		maintainers: t('Wer ein Projekt pflegt, mit Name und Bild'),
		releases: t('Releases, Drupal-Versionen und Abhängigkeiten von Modulen und Themes')
	};

	let order = $state<ScrapeKind[]>(untrack(() => [...control.order]));
	let parallel = $state<1 | 2>(untrack(() => control.parallel));
	let dirty = $state(false);
	let busy = $state(false);
	let info = $state('');
	let error = $state('');
	let moved = $state('');
	let list: HTMLOListElement | undefined = $state();

	// Neue Werte vom Server übernehmen, solange nichts bearbeitet wird
	$effect(() => {
		const next = control;
		if (!dirty) {
			order = [...next.order];
			parallel = next.parallel;
		}
	});

	const stateOf = $derived(new Map(control.runs.map((r) => [r.id, r])));
	const time = (iso: string) => new Date(iso).toLocaleTimeString(i18n.bcp47, { hour: '2-digit', minute: '2-digit' });

	function label(r: ScrapeRunState | undefined): string {
		if (!r) return t('wird gleich geplant');
		if (r.state === 'running') return r.manual ? t('läuft, von Hand gestartet') : t('läuft');
		if (r.state === 'next') return r.waits_for ? t('als Nächstes, nach {name}', { name: NAMES[r.waits_for] }) : t('als Nächstes');
		if (r.state === 'waiting') return t('wartet');
		if (r.state === 'rest') return t('macht Pause bis {time}', { time: r.until ? time(r.until) : '' });
		if (r.state === 'window') return t('wartet aufs Zeitfenster');
		if (r.state === 'off') return t('aus');
		return t('nichts zu tun');
	}

	async function move(id: ScrapeKind, by: -1 | 1) {
		const from = order.indexOf(id);
		const to = from + by;
		if (to < 0 || to >= order.length) return;
		const next = [...order];
		[next[from], next[to]] = [next[to], next[from]];
		order = next;
		dirty = true;
		info = '';
		moved = t('{name} steht jetzt an Stelle {n}.', { name: NAMES[id], n: to + 1 });
		await tick();
		// Der Fokus bleibt bei demselben Lauf, am Rand wechselt er auf den anderen Pfeil.
		const row = list?.querySelector(`[data-run="${id}"]`);
		const wanted = row?.querySelector<HTMLButtonElement>(`[data-by="${by}"]`);
		(wanted && !wanted.disabled ? wanted : row?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
	}

	function reset() {
		order = [...control.order];
		parallel = control.parallel;
		dirty = false;
		info = '';
		error = '';
	}

	async function save() {
		busy = true;
		error = '';
		info = '';
		try {
			await api.put('/admin/store/scrape-control', { order, parallel });
			dirty = false;
			info = t('Gespeichert.');
			onChanged();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Das hat nicht geklappt.');
		} finally {
			busy = false;
		}
	}
</script>

<section class="glass-card box" aria-labelledby="ro-h">
	<h3 id="ro-h">{t('Reihenfolge')}</h3>
	<p class="sub">
		{t('Der oberste Lauf mit Arbeit kommt dran. Bekommt ein höherer wieder Arbeit, hört der niedrigere nach dem aktuellen Abruf auf und macht später weiter.')}
	</p>

	<ol bind:this={list}>
		{#each order as id, i (id)}
			{@const r = stateOf.get(id)}
			<li data-run={id} class:on={r?.state === 'running'}>
				<span class="num" aria-hidden="true">{i + 1}</span>
				<span class="what">
					<strong>{NAMES[id]}</strong>
					<span class="sub">{ABOUT[id]} · {id === 'releases' ? 'packages.drupal.org' : 'drupal.org'}</span>
				</span>
				<span class="state {r?.state ?? 'idle'}">{label(r)}</span>
				{#if isAdmin}
					<span class="moves">
						<button type="button" class="btn btn-ghost btn-icon" data-by="-1" disabled={i === 0 || busy} onclick={() => move(id, -1)} aria-label={t('{name} nach oben', { name: NAMES[id] })}><ArrowUp class="icon-sm" strokeWidth={1.5} /></button>
						<button type="button" class="btn btn-ghost btn-icon" data-by="1" disabled={i === order.length - 1 || busy} onclick={() => move(id, 1)} aria-label={t('{name} nach unten', { name: NAMES[id] })}><ArrowDown class="icon-sm" strokeWidth={1.5} /></button>
					</span>
				{/if}
			</li>
		{/each}
	</ol>
	<p class="vh" role="status">{moved}</p>

	{#if isAdmin}
		<fieldset>
			<legend>{t('Gleichzeitig')}</legend>
			<label class="check"><input type="radio" value={2} bind:group={parallel} onchange={() => (dirty = true)} /> {t('Zwei Läufe, aber nie zwei gegen denselben Server')}</label>
			<label class="check"><input type="radio" value={1} bind:group={parallel} onchange={() => (dirty = true)} /> {t('Alles nacheinander')}</label>
		</fieldset>
	{:else}
		<p class="sub">{control.parallel === 1 ? t('Alles nacheinander') : t('Zwei Läufe, aber nie zwei gegen denselben Server')}</p>
	{/if}
	<p class="sub">
		{t('Damit drupal.org nicht überlastet wird, laufen dort nie zwei Läufe nebeneinander. Ein- und ausschalten und Zeitfenster stellst du unten je Lauf ein. Der tägliche Abgleich der Module hat seinen eigenen Zeitplan unter „Sync“.')}
	</p>

	{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{#if info}<p class="msg ok" role="status">{info}</p>{/if}

	{#if isAdmin}
		<div class="row">
			<button class="btn btn-primary" onclick={save} disabled={busy || !dirty}><Save class="icon-sm" strokeWidth={1.5} /> {t('Reihenfolge speichern')}</button>
			{#if dirty}
				<button class="btn btn-glass" onclick={reset} disabled={busy}><Undo2 class="icon-sm" strokeWidth={1.5} /> {t('Verwerfen')}</button>
			{/if}
		</div>
	{/if}
</section>

<style>
	.box { padding: 1.25rem; display: grid; gap: 0.7rem; }
	h3 { margin: 0; font-size: 1.1rem; }
	.sub { font-size: 0.85rem; color: var(--text-secondary); margin: 0; }
	ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
	li { display: grid; grid-template-columns: 2rem minmax(0, 1fr) auto auto; gap: 0.75rem; align-items: center; padding: 0.6rem 0.75rem; border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.14)); border-radius: var(--radius-md); }
	li.on { border-color: var(--accent-primary); }
	.num { width: 1.9rem; height: 1.9rem; border-radius: 999px; display: grid; place-items: center; background: rgba(255, 255, 255, 0.1); font-weight: 700; font-size: 0.9rem; }
	li.on .num { background: var(--accent-primary); color: #fff; }
	.what { display: grid; min-width: 0; }
	.state { font-size: 0.78rem; padding: 0.15rem 0.6rem; border-radius: 999px; border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.2)); color: var(--text-secondary); text-align: center; }
	.state.running { color: var(--accent-primary); border-color: var(--accent-primary); }
	.state.next { color: var(--status-done, #4ade80); border-color: currentColor; }
	.state.rest { color: var(--status-review, #fbbf24); border-color: currentColor; }
	.moves { display: inline-flex; gap: 0.15rem; }
	fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
	legend { font-weight: 600; padding: 0; margin-bottom: 0.3rem; }
	.check { display: flex; gap: 0.5rem; align-items: center; }
	.row { display: flex; gap: 0.75rem; flex-wrap: wrap; }
	.vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); margin: 0; }
	.msg { padding: 0.5rem 0.9rem; border-radius: var(--radius-md); font-size: 0.9rem; margin: 0; }
	.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); }
	.ok { color: var(--status-done, #4ade80); background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); }
	@media (max-width: 40rem) {
		li { grid-template-columns: 2rem minmax(0, 1fr) auto; }
		.state { grid-column: 2; justify-self: start; text-align: left; }
		.moves { grid-column: 3; grid-row: 1 / span 2; flex-direction: column; }
	}
</style>
