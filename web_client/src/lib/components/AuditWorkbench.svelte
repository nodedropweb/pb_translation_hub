<script lang="ts">
	import { t, i18n, ts } from '#lib/i18n.svelte.js';
	import { onMount } from 'svelte';
	import { ArrowRight, Check, SkipForward, Undo2, ListChecks, ExternalLink, ArrowLeft } from '@lucide/svelte';
	import { api, ApiError } from '#lib/api/client.js';
	import type { AuditAction, AuditCase, AuditCheck, AuditFinding, AuditLanes } from '#lib/api/types.js';

	/** Arbeitsstapel für Reviewer: Spuren → Fall für Fall → Weiter. Siehe AUDIT_REVIEWER_PLAN.md (Stufe 1). */
	let { finishedAt, onChanged }: { finishedAt: string | null; onChanged: () => void | Promise<void> } = $props();

	const CHECK_LABEL: Record<AuditCheck, string> = {
		title: t('Titel'),
		modules: t('Modulnamen'),
		links: t('Links'),
		glossary: t('Glossar'),
		complete: t('Unvollständig'),
		markup: t('Code-Tags'),
		structure: t('HTML-Struktur')
	};
	const nf = new Intl.NumberFormat(i18n.bcp47);

	let view = $state<'overview' | 'case' | 'batch'>('overview');
	let lanes = $state<AuditLanes | null>(null);
	let actions = $state<AuditAction[]>([]);
	let error = $state('');
	let notice = $state('');
	let busy = $state(false);

	// Fall-Ansicht
	let current = $state<AuditCase | null>(null);
	let remaining = $state(0);
	let doneCount = $state(0);
	let skipped = $state<string[]>([]);
	let lastBackup = $state('');
	let caseLoading = $state(false);

	// Sammel-Vorschau
	let batch = $state<AuditFinding[]>([]);
	let picked = $state<Record<string, boolean>>({});
	let open = $state<Record<string, AuditCase | 'loading'>>({});
	const BIG = 8;
	const key = (f: { machine_name: string; check: string }) => `${f.machine_name}:${f.check}`;
	const pickedItems = $derived(batch.filter((f) => picked[key(f)]));

	async function loadLanes() {
		try {
			lanes = await api.get<AuditLanes>('/audit/lanes');
			actions = (await api.get<{ actions: AuditAction[] }>('/audit/actions')).actions;
		} catch {
			lanes = null;
		}
	}
	onMount(loadLanes);
	$effect(() => {
		void finishedAt;
		loadLanes();
	});

	async function nextCase() {
		caseLoading = true;
		error = '';
		try {
			const r = await api.get<{ remaining: number; case: AuditCase | null }>('/audit/queue', { query: { lane: 'auto', exclude: skipped.join(',') } });
			current = r.case;
			remaining = r.remaining;
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Der nächste Fall konnte nicht geladen werden.');
			current = null;
		} finally {
			caseLoading = false;
		}
	}

	async function start() {
		view = 'case';
		doneCount = 0;
		skipped = [];
		lastBackup = '';
		notice = '';
		await nextCase();
	}

	async function applyCurrent() {
		if (!current || busy) return;
		busy = true;
		error = '';
		try {
			const r = await api.post<{ backup: string | null }>('/audit/apply', { machine_name: current.machine_name, check: current.check });
			lastBackup = r.backup ?? '';
			doneCount++;
			await onChanged();
			await loadLanes();
			await nextCase();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die Korrektur ist fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}

	async function skipCurrent() {
		if (!current) return;
		skipped = [...skipped, key(current)];
		await nextCase();
	}

	async function undo(name: string) {
		if (busy) return;
		busy = true;
		error = '';
		try {
			const r = await api.post<{ machines: string[] }>('/audit/undo', { name });
			for (const m of r.machines.slice(0, 200)) await api.post('/audit/recheck', { machine_name: m }).catch(() => {});
			notice = r.machines.length === 1 ? t('Rückgängig gemacht (1 Modul).') : t('Rückgängig gemacht ({n} Module).', { n: r.machines.length });
			if (name === lastBackup) lastBackup = '';
			await onChanged();
			await loadLanes();
			if (view === 'case') await nextCase();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Rückgängig fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}

	async function startBatch() {
		view = 'batch';
		notice = '';
		error = '';
		const r = await api.get<{ items: AuditFinding[] }>('/audit/findings', { query: { effort: 'auto', limit: 500 } });
		batch = r.items;
		// Fälle mit sehr vielen Änderungen sind nie vorausgewählt: erst ansehen.
		picked = Object.fromEntries(batch.map((f) => [key(f), (f.changes ?? 0) < BIG]));
		open = {};
	}

	async function toggleOpen(f: AuditFinding) {
		const k = key(f);
		if (open[k]) {
			const { [k]: _gone, ...rest } = open;
			open = rest;
			return;
		}
		open[k] = 'loading';
		try {
			open[k] = await api.get<AuditCase>('/audit/case', { query: { machine_name: f.machine_name, check: f.check } });
		} catch {
			const { [k]: _gone, ...rest } = open;
			open = rest;
		}
	}

	async function applyBatch() {
		if (!pickedItems.length || busy) return;
		busy = true;
		error = '';
		try {
			const r = await api.post<{ fixed: number; failed: number; backup?: string }>('/audit/apply-batch', {
				items: pickedItems.map((f) => ({ machine_name: f.machine_name, check: f.check }))
			});
			notice = `${nf.format(r.fixed)} korrigiert${r.failed ? `, ${r.failed} fehlgeschlagen` : ''}.`;
			lastBackup = r.backup ?? '';
			await onChanged();
			await loadLanes();
			await startBatch();
		} catch (e) {
			error = e instanceof ApiError ? e.message : t('Die Sammelkorrektur ist fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (view !== 'case' || !current || e.ctrlKey || e.metaKey || e.altKey) return;
		const t = e.target as HTMLElement | null;
		if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
		if (e.key === 'Enter' && !(t && t.tagName === 'BUTTON')) { e.preventDefault(); void applyCurrent(); }
		else if (e.key === 's' || e.key === 'S') void skipCurrent();
	}

	const autoTotal = $derived(lanes?.lanes.auto.total ?? 0);
	const checkList = (by: Partial<Record<AuditCheck, number>>) =>
		Object.entries(by).map(([c, n]) => `${CHECK_LABEL[c as AuditCheck] ?? c}: ${nf.format(n ?? 0)}`).join(' · ');
</script>

<svelte:window onkeydown={onKey} />

<section class="wb glass-card" aria-labelledby="wb-h">
	{#if view === 'overview'}
		<h2 id="wb-h">{t('Was ist zu tun?')}</h2>
		{#if !lanes}
			<p class="muted">{t('Noch kein Audit-Lauf. Starte oben einen Lauf, dann erscheint hier die Arbeitsliste.')}</p>
		{:else}
			<div class="lanes">
				<article class="lane primary">
					<h3>{t('Automatisch')}</h3>
					<p class="big">{nf.format(autoTotal)}</p>
					<p class="muted">{t('Der Server kennt die Korrektur. Du prüfst nur das Vorher/Nachher.')}</p>
					{#if autoTotal}<p class="small">{checkList(lanes.lanes.auto.byCheck)}</p>{/if}
					<div class="row">
						<button class="btn btn-primary" onclick={start} disabled={!autoTotal}>{t('Loslegen')} <ArrowRight class="icon-sm" strokeWidth={1.5} /></button>
						<button class="btn btn-glass" onclick={startBatch} disabled={!autoTotal}><ListChecks class="icon-sm" strokeWidth={1.5} /> {t('Sammel-Vorschau')}</button>
					</div>
				</article>
				<article class="lane">
					<h3>{t('Entscheiden')}</h3>
					<p class="big">{nf.format(lanes.lanes.decide.total)}</p>
					<p class="muted">{t('Du wählst zwischen klaren Möglichkeiten (z. B. „Nur Titel“ oder „Übersetzung entfernen“).')}</p>
					{#if lanes.lanes.decide.total}<p class="small">{checkList(lanes.lanes.decide.byCheck)}</p>{/if}
					<p class="small">{t('Weiter unten in der Trefferliste (Stufe 3 bringt sie hierher).')}</p>
				</article>
				<article class="lane">
					<h3>{t('Von Hand')}</h3>
					<p class="big">{nf.format(lanes.lanes.manual.total)}</p>
					<p class="muted">{t('Ein Mensch bearbeitet den Text im Editor (z. B. fehlende Links oder Code-Ausdrücke).')}</p>
					{#if lanes.lanes.manual.total}<p class="small">{checkList(lanes.lanes.manual.byCheck)}</p>{/if}
					<p class="small">{t('Weiter unten in der Trefferliste.')}</p>
				</article>
			</div>
		{/if}

		{#if notice}<p class="msg ok" role="status">{notice}</p>{/if}
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}

		{#if actions.length}
			<details class="recent">
				<summary>{t('Zuletzt gemacht (')}{actions.length})</summary>
				<ul>
					{#each actions as a (a.name)}
						<li>
							<span>{new Date(a.created).toLocaleString(i18n.bcp47)} · {a.label.replace('apply-', '').replace('fix-', '')} · {a.count} {a.count === 1 ? t('Modul') : t('Module')} · {a.by}</span>
							{#if a.undone}<span class="muted">{t('rückgängig gemacht')}</span>
							{:else}<button class="btn btn-ghost" onclick={() => undo(a.name)} disabled={busy}><Undo2 class="icon-sm" strokeWidth={1.5} /> {t('Rückgängig')}</button>{/if}
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	{:else if view === 'case'}
		<div class="top">
			<button class="btn btn-ghost" onclick={() => { view = 'overview'; loadLanes(); }}><ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Übersicht')}</button>
			<p class="progress" aria-live="polite">{nf.format(doneCount)} {t('erledigt · noch')} {nf.format(remaining)} {t('offen')}{skipped.length ? t(' · {skipped} übersprungen', { skipped: skipped.length }) : ''}</p>
		</div>
		{#if caseLoading && !current}
			<p class="muted" role="status">{t('Lade nächsten Fall …')}</p>
		{:else if !current}
			<h2 id="wb-h">{t('Fertig')}</h2>
			<p>{t('In dieser Spur ist nichts mehr offen')}{skipped.length ? t(' (außer den {skipped} übersprungenen)', { skipped: skipped.length }) : ''}.</p>
			<div class="row">
				{#if skipped.length}<button class="btn btn-glass" onclick={() => { skipped = []; nextCase(); }}>{t('Übersprungene noch einmal zeigen')}</button>{/if}
				<button class="btn btn-primary" onclick={() => { view = 'overview'; loadLanes(); }}>{t('Zur Übersicht')}</button>
			</div>
		{:else}
			<h2 id="wb-h">{current.title || current.machine_name} <span class="badge">{CHECK_LABEL[current.check]}</span></h2>
			<p class="mn">{current.machine_name}</p>
			<p class="detail">{ts(current.detail)}</p>
			{#if current.snippets.length}
				<p class="muted">{t('So ändert sich der Text (')}{current.snippets.length} {current.snippets.length === 1 ? t('Stelle') : t('Stellen')}):</p>
				<ol class="snips">
					{#each current.snippets.slice(0, 6) as s, i (i)}
						<li>
							<div class="before"><span class="tag">{t('Vorher')}</span><pre>{s.before || '—'}</pre></div>
							<div class="after"><span class="tag">{t('Nachher')}</span><pre>{s.after || '—'}</pre></div>
						</li>
					{/each}
				</ol>
				{#if current.snippets.length > 6}<p class="muted">{t('… und')} {current.snippets.length - 6} {t('weitere Stellen.')}</p>{/if}
			{/if}
			<div class="row">
				<button class="btn btn-primary" onclick={applyCurrent} disabled={busy}><Check class="icon-sm" strokeWidth={1.5} /> {busy ? t('Übernehme …') : t('Übernehmen & weiter')}</button>
				<button class="btn btn-glass" onclick={skipCurrent} disabled={busy}><SkipForward class="icon-sm" strokeWidth={1.5} /> {t('Überspringen')}</button>
				{#if current.reviewHref}<a class="btn btn-ghost" href={current.reviewHref}><ExternalLink class="icon-sm" strokeWidth={1.5} /> {t('Im Editor öffnen')}</a>{/if}
			</div>
			<p class="keys">{t('Tasten:')} <kbd>Enter</kbd> {t('übernehmen ·')} <kbd>S</kbd> {t('überspringen')}</p>
		{/if}
		{#if lastBackup}
			<p class="msg ok" role="status">{t('Zuletzt übernommen.')} <button class="link" onclick={() => undo(lastBackup)} disabled={busy}>{t('Rückgängig')}</button></p>
		{/if}
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{:else}
		<div class="top">
			<button class="btn btn-ghost" onclick={() => { view = 'overview'; loadLanes(); }}><ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Übersicht')}</button>
			<p class="progress">{nf.format(pickedItems.length)} {t('von')} {nf.format(batch.length)} {t('ausgewählt')}</p>
		</div>
		<h2 id="wb-h">{t('Sammel-Vorschau')}</h2>
		<p class="muted">{t('Haken setzen, bei Bedarf die Änderung aufklappen. Fälle mit')} {BIG} {t('oder mehr Änderungen sind nicht vorausgewählt (gelb). Vorher wird eine Sicherung angelegt.')}</p>
		<ul class="batch">
			{#each batch as f (key(f))}
				<li class:big={(f.changes ?? 0) >= BIG}>
					<label><input type="checkbox" bind:checked={picked[key(f)]} /> <strong>{f.title || f.machine_name}</strong> <span class="badge">{CHECK_LABEL[f.check]}</span>
						{#if f.changes}<span class="muted">{f.changes} {f.changes === 1 ? t('Änderung') : t('Änderungen')}</span>{/if}</label>
					<button class="btn btn-ghost" onclick={() => toggleOpen(f)} aria-expanded={!!open[key(f)]}>{open[key(f)] ? t('Zuklappen') : t('Ansehen')}</button>
					{#if open[key(f)] === 'loading'}<p class="muted">{t('Lade …')}</p>
					{:else if open[key(f)]}
						{@const c = open[key(f)] as AuditCase}
						<ol class="snips">
							{#each c.snippets.slice(0, 4) as s, i (i)}
								<li><div class="before"><span class="tag">{t('Vorher')}</span><pre>{s.before || '—'}</pre></div><div class="after"><span class="tag">{t('Nachher')}</span><pre>{s.after || '—'}</pre></div></li>
							{/each}
						</ol>
					{/if}
				</li>
			{/each}
		</ul>
		<div class="row">
			<button class="btn btn-primary" onclick={applyBatch} disabled={busy || !pickedItems.length}>{busy ? t('Übernehme …') : t('Ausgewählte übernehmen ({pickedItems})', { pickedItems: nf.format(pickedItems.length) })}</button>
		</div>
		{#if notice}<p class="msg ok" role="status">{notice} {#if lastBackup}<button class="link" onclick={() => undo(lastBackup)} disabled={busy}>{t('Rückgängig')}</button>{/if}</p>{/if}
		{#if error}<p class="msg err" role="alert">{error}</p>{/if}
	{/if}
</section>

<style>
	.wb { padding: 1.25rem; margin-bottom: 1.25rem; display: grid; gap: 0.75rem; }
	h2 { margin: 0; font-size: 1.15rem; }
	h3 { margin: 0; font-size: 1rem; }
	.lanes { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.75rem; }
	.lane { padding: 1rem; border-radius: var(--radius-md); border: 1px solid var(--glass-border); display: grid; gap: 0.35rem; align-content: start; }
	.lane.primary { border-color: var(--accent, currentColor); }
	.big { font-size: 2rem; font-weight: 700; margin: 0; }
	.small { font-size: 0.85rem; color: var(--text-secondary); margin: 0; }
	.muted { color: var(--text-secondary); margin: 0; }
	.row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-top: 0.25rem; }
	.top { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; justify-content: space-between; }
	.progress { margin: 0; font-variant-numeric: tabular-nums; }
	.mn { margin: 0; color: var(--text-secondary); font-size: 0.85rem; }
	.detail { margin: 0; }
	.badge { font-size: 0.75rem; padding: 0.1rem 0.5rem; border-radius: 999px; border: 1px solid var(--glass-border); font-weight: 500; }
	.snips { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
	.snips li { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 0.5rem; }
	.before, .after { border-radius: var(--radius-md); padding: 0.5rem 0.75rem; border: 1px solid var(--glass-border); min-width: 0; }
	.before { background: rgba(248, 113, 113, 0.1); }
	.after { background: rgba(74, 222, 128, 0.1); }
	.tag { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-secondary); }
	pre { margin: 0.25rem 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 0.82rem; }
	.keys { margin: 0; font-size: 0.82rem; color: var(--text-secondary); }
	kbd { border: 1px solid var(--glass-border); border-radius: 4px; padding: 0 0.3rem; }
	.msg.ok { color: var(--status-ok, inherit); }
	.msg.err { color: var(--status-missing); background: rgba(248, 113, 113, 0.1); border: 1px solid rgba(248, 113, 113, 0.3); padding: 0.5rem 0.75rem; border-radius: var(--radius-md); }
	.link { background: none; border: 0; padding: 0; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; }
	.recent ul { list-style: none; padding: 0; margin: 0.5rem 0 0; display: grid; gap: 0.25rem; }
	.recent li { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; justify-content: space-between; }
	.batch { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
	.batch li { padding: 0.5rem 0.75rem; border: 1px solid var(--glass-border); border-radius: var(--radius-md); display: grid; gap: 0.35rem; grid-template-columns: 1fr auto; align-items: center; }
	.batch li.big { background: rgba(251, 191, 36, 0.12); }
	.batch li > :nth-child(n + 3) { grid-column: 1 / -1; }
</style>
