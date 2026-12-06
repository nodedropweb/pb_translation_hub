<script lang="ts">
	import { t, ts } from '#lib/i18n.svelte.js';
	import { ArrowLeft, ArrowRight, ShieldCheck, RefreshCw, Crosshair } from '@lucide/svelte';
	import type { AuditCase, AuditFinding } from '#lib/api/types.js';
	import { CHECK_LABEL } from '#lib/editor/auditRules.js';
	import { vt } from '#lib/state/transition.js';
	import { Motion } from 'svelte-motion';
	import { fly } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import { motion } from '#lib/state/motion.svelte.js';

	interface Props {
		data: AuditCase | null;
		error: string;
		busy: boolean;
		/** Adresse der Audit-Liste mit dem aktuellen Filter */
		listHref: string;
		/** Adresse eines anderen Falls (Modul) mit demselben Filter */
		caseHref: (machine: string) => string;
		onrecheck: () => void;
		/** Zur ersten Markierung dieser Regel im Original springen */
		onreveal: (id: string) => void;
	}
	let { data, error, busy, listHref, caseHref, onrecheck, onreveal }: Props = $props();

	const SEV: Record<string, string> = { high: t('Hoch'), medium: t('Mittel'), low: t('Niedrig') };

	/** Zeigbare Einzelstellen eines Treffers (Regel-ID für die Markierung, Beschriftung) */
	function spots(f: AuditFinding): { id: string; label: string }[] {
		if (f.check === 'links') return [{ id: 'links', label: t('Links im Original zeigen') }];
		if (f.check === 'modules') return (f.items ?? []).map((n) => ({ id: `modules:${n}`, label: n }));
		if (f.check === 'glossary' && f.term) return [{ id: `glossary:${f.term}`, label: `„${f.term}“ zeigen` }];
		if (f.check === 'complete' && (f.srcPre ?? 0) >= 1) return [{ id: 'complete', label: t('Code-Blöcke zeigen') }];
		return [];
	}
	const open = $derived(data?.findings.length ?? 0);
	/** Mit stabilem Schlüssel je Hinweis, damit svelte-motion erledigte Einträge erkennt */
	const items = $derived((data?.findings ?? []).map((f) => ({ key: `${f.check}:${f.term ?? (f.items ?? []).join('|') ?? f.detail}`, f })));
</script>

<section class="glass-card bar" aria-label={t('Audit')}>
	<div class="top">
		<a class="btn btn-ghost" href={listHref}><ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Zur Audit-Liste')}</a>
		<span class="pos">
			<ShieldCheck class="icon-sm" strokeWidth={1.5} />
			{#if data?.position}{t('Fall')} <strong>{data.position}</strong> {t('von')} <strong>{data.total}</strong>{:else if data}{t('Kein offener Treffer')}{:else}{t('Audit')}{/if}
		</span>
		<span class="nav">
			{#if data?.prev}<a class="btn btn-glass" href={caseHref(data.prev)} aria-label={t('Vorheriger Fall')} onclick={() => (vt.direction = 'prev')}><ArrowLeft class="icon-sm" strokeWidth={1.5} /> {t('Vorheriger')}</a>{/if}
			{#if data?.next}<a class="btn btn-primary" href={caseHref(data.next)} aria-label={t('Nächster Fall')} onclick={() => (vt.direction = 'next')}>{t('Nächster')} <ArrowRight class="icon-sm" strokeWidth={1.5} /></a>{/if}
			<button class="btn btn-ghost" onclick={onrecheck} disabled={busy} title={t('Dieses Modul erneut prüfen (läuft nach dem Speichern automatisch)')}>
				<RefreshCw class="icon-sm" strokeWidth={1.5} /> {busy ? t('Prüfe …') : t('Erneut prüfen')}
			</button>
		</span>
	</div>

	{#if error}
		<p class="msg err" role="alert">{error}</p>
	{:else if data}
		{#if open === 0}
			<!-- svelte-motion: kleiner Federeffekt beim Erscheinen (nur Skalierung – fällt die Animation aus, bleibt der Text trotzdem sichtbar) -->
			<Motion
				initial={motion.enabled ? { scale: 0.92 } : false}
				animate={{ scale: 1 }}
				transition={{ type: 'spring', stiffness: 380, damping: 16 }}
				let:motion={m}
			>
				<p class="done" role="status" use:m>{t('Keine offenen Hinweise mehr für dieses Modul.')}{#if data.next}{' '}{t('Weiter mit dem nächsten Fall.')}{/if}</p>
			</Motion>
		{:else}
			<ul class="list">
				<!-- Erledigte Hinweise blenden aus, die übrigen rücken sanft nach (eingebaute Svelte-Übergänge) -->
				{#each items as item (item.key)}
					<li transition:fly={{ x: 24, duration: motion.enabled ? 220 : 0 }} animate:flip={{ duration: motion.enabled ? 220 : 0 }}>
						<span class="sev" data-sev={item.f.severity}>{SEV[item.f.severity]}</span>
						<span class="chk">{CHECK_LABEL[item.f.check] ?? item.f.check}</span>
						<span class="det">{ts(item.f.detail)}</span>
						{#each spots(item.f) as s (s.id)}
							<button class="spot" onclick={() => onreveal(s.id)} title={t('Im Original zur Fundstelle springen')}>
								<Crosshair class="icon-sm" strokeWidth={1.5} /> {s.label}
							</button>
						{/each}
					</li>
				{/each}
			</ul>
			<p class="hint">{t('Rot unterstrichene Stellen im Original und in deinem Text gehören zu diesen Hinweisen. Mit der Maus darüberfahren zeigt die Erklärung.')}</p>
		{/if}
	{/if}
</section>

<style>
	.bar {
		display: grid;
		gap: 0.75rem;
		padding: 0.9rem 1.1rem;
		border-color: rgba(248, 113, 113, 0.4);
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem 1rem;
	}
	.pos {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		color: var(--text-secondary);
	}
	.pos strong {
		color: var(--text-primary);
	}
	.nav {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-left: auto;
	}
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 0.6rem;
	}
	.list li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem 0.6rem;
	}
	.sev,
	.chk {
		font: 600 0.72rem var(--font-body);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		padding: 0.1rem 0.55rem;
		border-radius: var(--radius-pill);
		border: 1px solid var(--glass-border);
		background: var(--glass-bg-hover);
		color: var(--text-secondary);
	}
	.sev[data-sev='high'] {
		color: var(--status-missing);
	}
	.det {
		flex: 1 1 18rem;
		color: var(--text-primary);
		font-size: 0.92rem;
		overflow-wrap: anywhere;
	}
	.spot {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.15rem 0.7rem;
		font: 500 0.8rem var(--font-body);
		color: var(--text-primary);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		border-radius: var(--radius-pill);
		cursor: pointer;
	}
	.spot:hover {
		border-color: var(--glass-border-hover);
		background: var(--glass-bg-hover);
	}
	.done {
		margin: 0;
		color: var(--status-released);
		font-weight: 600;
	}
	.hint {
		margin: 0;
		font-size: 0.82rem;
		color: var(--text-muted);
	}
</style>
