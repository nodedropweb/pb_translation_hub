<script lang="ts">
	import { t } from '#lib/i18n.svelte.js';
	import '#lib/styles/tokens.css';
	import '#lib/styles/glass.css';
	import { onMount } from 'svelte';
	import { goto, onNavigate } from '$app/navigation';
	import Celebrate from '#lib/components/Celebrate.svelte';
	import { Motion } from 'svelte-motion';
	import { motion } from '#lib/state/motion.svelte.js';
	import { vt } from '#lib/state/transition.js';
	import { page } from '$app/state';
	import { LayoutDashboard, RefreshCw, LogOut, BookText, Settings, ClipboardCheck, Tags, Users, ChartColumn, ShieldCheck, Globe, Menu, X, Store } from '@lucide/svelte';
	import Background from '#lib/components/Background.svelte';
	import LangSwitch from '#lib/components/LangSwitch.svelte';
	import Tour from '#lib/components/Tour.svelte';
	import LegalFooter from '#lib/components/LegalFooter.svelte';
	import { tour } from '#lib/state/tour.svelte.js';
	import { auth } from '#lib/state/auth.svelte.js';
	import { theme } from '#lib/state/theme.svelte.js';
	import { reviewCount } from '#lib/state/reviewCount.svelte.js';
	import { aiQueue } from '#lib/state/aiQueue.svelte.js';
	import { scrapeStatus } from '#lib/state/scrapeStatus.svelte.js';
	import { formatEta } from '#lib/eta.js';
	import { setToken } from '#lib/api/client.js';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Öffentliche Seiten ohne Navigation: Anmeldung und Registrierung
	const isLogin = $derived(page.url.pathname.startsWith('/login') || page.url.pathname.startsWith('/register'));
	// Impressum und Datenschutz sieht jeder, angemeldet oder nicht.
	const isLegal = $derived(page.url.pathname.startsWith('/legal/'));

	// Weiche Seitenübergänge (View Transitions). Ohne Browser-Unterstützung oder bei „weniger Bewegung“ passiert nichts.
	// Die Namen für Hintergrund/Navigation/Titel werden nur WÄHREND des Übergangs vergeben (html[data-vt], siehe glass.css):
	// dauerhaft vergeben würden sie feste Elemente (Burger-Menü, Aktionsleiste) verschieben.
	onNavigate((nav) => {
		if (!motion.canTransition || !nav.to) return;
		const from = nav.from?.url.pathname;
		const to = nav.to.url.pathname;
		if (from === to) return; // nur Filter/Parameter geändert: kein Seitenwechsel
		const sequential = !!from && from.startsWith('/review/') && to.startsWith('/review/');
		const dir = sequential ? (vt.direction ?? 'next') : 'fade';
		vt.direction = null;
		const root = document.documentElement;
		root.dataset.vt = dir;
		return new Promise<void>((resolve) => {
			const t = document.startViewTransition(async () => {
				resolve();
				await nav.complete;
			});
			// Sicherung: Rendert der Browser gerade nicht (Hintergrund-Tab, nicht fokussiertes Fenster), bleibt ein Übergang
			// sonst hängen und die Navigation wartet. Nach 0,9 s ohne Fortschritt: Übergang überspringen, Seite wechselt sofort.
			const guard = setTimeout(() => {
				resolve();
				t.skipTransition();
			}, 900);
			const done = () => {
				clearTimeout(guard);
				delete root.dataset.vt;
				document.querySelectorAll<HTMLElement>('[data-vt-shared]').forEach((el) => {
					el.style.removeProperty('view-transition-name');
					el.removeAttribute('data-vt-shared');
				});
			};
			t.finished.then(done, done);
		});
	});

	onMount(() => {
		theme.init();
		motion.init();
		auth.init();
		// 401 von der API → abmelden (siehe api/client.ts)
		const onUnauthorized = () => {
			setToken(null);
			auth.user = null;
		};
		window.addEventListener('pb:unauthorized', onUnauthorized);
		return () => window.removeEventListener('pb:unauthorized', onUnauthorized);
	});

	// Zähler „Im Review“ in der Navigation: bei Anmeldung und bei jedem Seitenwechsel auffrischen
	$effect(() => {
		void page.url.pathname;
		void page.url.search; // auch ein anderer Filter in der Adresse ändert, was gemeint ist
		if (auth.ready && auth.user && !isLogin) {
			void reviewCount.refresh();
			reviewCount.start();
		} else reviewCount.stop();
		if (auth.ready && auth.user && !isLogin) aiQueue.start();
		else aiQueue.stop();
		if (auth.ready && auth.user && !isLogin && (auth.user.role === 'admin' || auth.user.user_type === 'reviewer')) scrapeStatus.start();
		else scrapeStatus.stop();
	});

	// Zugriffsschutz: ohne Login nur die Login-Seite
	$effect(() => {
		if (!auth.ready) return;
		if (!auth.user && !isLogin && !isLegal) goto('/login');
		if (auth.user && isLogin) goto('/');
	});

	// Onboarding: beim ersten Login automatisch (einmal pro Benutzer), danach über Einstellungen
	$effect(() => {
		if (!auth.ready || !auth.user || isLogin) return;
		const t = setTimeout(() => tour.maybeAutoStart(), 900);
		return () => clearTimeout(t);
	});

	// Handy: Navigation als Burger-Menü. Schließt bei jedem Seitenwechsel, mit Escape und beim Tippen daneben.
	let menuOpen = $state(false);
	$effect(() => {
		void page.url.pathname;
		void page.url.search;
		menuOpen = false;
	});
	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') menuOpen = false;
	}

	function logout() {
		tour.active = false;
		auth.logout();
		goto('/login');
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{t('PB Translation Hub')}</title>
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<Background />

{#if auth.ready && auth.user && !isLogin}
	<header class="glass-nav topbar">
		<a class="brand" href="/">
			<span class="brand-title"><span class="long">{t('PB Translation Hub')}</span><span class="short">{t('PB Hub')}</span></span>
		</a>

		{#if aiQueue.open.length}
			<a class="aijob" href="/sync" aria-label={t('KI-Übersetzung {state}: {done} von {total}', { state: aiQueue.running ? t('läuft') : t('pausiert'), done: aiQueue.progress.done, total: aiQueue.progress.total })} title={t('Zur Warteschlange')}>
				<span class="aijob-text">{aiQueue.paused ? t('KI pausiert') : t('KI-Übersetzung')} · {aiQueue.progress.done}/{aiQueue.progress.total}{aiQueue.running && aiQueue.etaSeconds !== null ? t(' · {etaSeconds}', { etaSeconds: formatEta(aiQueue.etaSeconds) }) : ''}</span>
				<span class="aijob-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={aiQueue.progress.pct}>
					<span class="aijob-fill" class:paused={aiQueue.paused} style:transform={`scaleX(${aiQueue.progress.pct / 100})`}></span>
				</span>
			</a>
		{/if}

		{#if scrapeStatus.running && scrapeStatus.status?.progress}
			{@const sp = scrapeStatus.status.progress}
			<a class="aijob" href="/store?tab=gaps" aria-label={t('Suche nach Projektverantwortlichen läuft: {done} von {total}', { done: sp.done, total: sp.total })} title={t('Zum Store-Bereich')}>
				<span class="aijob-text">{t('Verantwortliche ·')} {sp.done}/{sp.total}{sp.eta_seconds !== null ? t(' · {eta_seconds}', { eta_seconds: formatEta(sp.eta_seconds) }) : ''}</span>
				<span class="aijob-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={sp.total ? Math.round((sp.done / sp.total) * 100) : 0}>
					<span class="aijob-fill" style:transform={`scaleX(${sp.total ? sp.done / sp.total : 0})`}></span>
				</span>
			</a>
		{/if}

		{#if menuOpen}<button class="scrim" aria-label={t('Menü schließen')} tabindex="-1" onclick={() => (menuOpen = false)}></button>{/if}
		<nav id="main-nav" aria-label={t('Hauptnavigation')} class:open={menuOpen}>
			<a href="/" data-tour="nav-dashboard" class:active={page.url.pathname === '/' && page.url.searchParams.get('filter') !== 'review'} aria-label={t('Dashboard')}>
				<LayoutDashboard class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Dashboard')}</span>
			</a>
			<a
				href="/?filter=review"
				data-tour="nav-review"
				class:active={(page.url.pathname === '/' && page.url.searchParams.get('filter') === 'review') || page.url.pathname.startsWith('/review')}
				aria-label={t('Review')}
			>
				<ClipboardCheck class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Review')}</span>
				{#if reviewCount.n}
						<!-- svelte-motion: Zähler „federt“ kurz, wenn sich die Zahl ändert (nur Skalierung, also harmlos, falls die Animation ausfällt) -->
						{#key reviewCount.n}
							<Motion initial={motion.enabled ? { scale: 1.5 } : false} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 14 }} let:motion={m}>
								<span class="count" use:m aria-label={t('{n} offen', { n: reviewCount.n })} title={t('{n} Module warten auf Review', { n: reviewCount.n })}>{reviewCount.n > 999 ? '999+' : reviewCount.n}</span>
							</Motion>
						{/key}
					{/if}
			</a>
			<a href="/sync" data-tour="nav-sync" class:active={page.url.pathname.startsWith('/sync')} aria-label={t('Sync')}>
				<RefreshCw class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Sync')}</span>
			</a>
			<a href="/analytics" class:active={page.url.pathname.startsWith('/analytics')} aria-label={t('Analytics')}>
				<ChartColumn class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Analytics')}</span>
			</a>
			<a href="/glossary" data-tour="nav-glossary" class:active={page.url.pathname.startsWith('/glossary')} aria-label={t('Glossar')}>
				<BookText class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Glossar')}</span>
			</a>
			<a href="/categories" data-tour="nav-categories" class:active={page.url.pathname.startsWith('/categories')} aria-label={t('Kategorien')}>
				<Tags class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Kategorien')}</span>
			</a>
			{#if auth.user?.role === 'admin' || auth.user?.user_type === 'reviewer'}
				<a href="/store" class:active={page.url.pathname.startsWith('/store')} aria-label={t('Store-Daten')}>
					<Store class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Store')}</span>
				</a>
			{/if}
			{#if auth.user.role === 'admin' || auth.user.user_type === 'reviewer'}
				<a href="/audit" data-tour="nav-audit" class:active={page.url.pathname.startsWith('/audit')} aria-label={t('Audit')}>
					<ShieldCheck class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Audit')}</span>
				</a>
			{/if}
			{#if auth.user.role === 'admin'}
				<a href="/sites" class:active={page.url.pathname.startsWith('/sites')} aria-label={t('Installationen')}>
						<Globe class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Installationen')}</span>
					</a>
					<a href="/admin" data-tour="nav-admin" class:active={page.url.pathname.startsWith('/admin')} aria-label={t('Verwaltung')}>
					<Users class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Verwaltung')}</span>
				</a>
			{/if}
			<a href="/settings" data-tour="nav-settings" class:active={page.url.pathname.startsWith('/settings')} aria-label={t('Einstellungen')}>
				<Settings class="icon-sm" strokeWidth={1.5} /> <span class="lbl">{t('Einstellungen')}</span>
			</a>
		</nav>

		<div class="tools">
			<LangSwitch />
			<span class="who">
				{#if auth.user.avatar_url}
					<img class="who-pic" src={auth.user.avatar_url} alt="" width="28" height="28" />
				{/if}
				{auth.user.name || auth.user.username}
			</span>
			<button
				class="btn btn-ghost btn-icon burger"
				onclick={() => (menuOpen = !menuOpen)}
				aria-expanded={menuOpen}
				aria-controls="main-nav"
				aria-label={menuOpen ? t('Menü schließen') : t('Menü öffnen')}
			>
				{#if menuOpen}<X class="icon" strokeWidth={1.5} />{:else}<Menu class="icon" strokeWidth={1.5} />{/if}
				{#if !menuOpen && reviewCount.n}<span class="dot" aria-hidden="true"></span>{/if}
			</button>
			<button class="btn btn-ghost btn-icon" onclick={logout} aria-label={t('Abmelden')} title={t('Abmelden')}>
				<LogOut class="icon" strokeWidth={1.5} />
			</button>
		</div>
	</header>
{/if}

<Tour />
<Celebrate />

{#if auth.ready}
	<main class:with-nav={!!auth.user && !isLogin}>
		{@render children()}
	</main>
	<LegalFooter />
{/if}

<style>
	.topbar {
		position: sticky;
		top: 0;
		z-index: 50;
		display: flex;
		align-items: center;
		gap: 1.5rem;
		padding: 0.75rem clamp(1rem, 3vw, 2rem);
	}
	.brand {
		text-decoration: none;
	}
	/* Fortschritt der KI-Übersetzungen im Hintergrund, auf jeder Seite sichtbar */
	.aijob {
		display: grid;
		gap: 0.25rem;
		min-width: 11rem;
		padding: 0.3rem 0.8rem;
		border-radius: var(--radius-md);
		text-decoration: none;
		color: var(--text-primary);
		background: var(--glass-bg);
		border: 1px solid var(--glass-border);
		font-size: 0.78rem;
		font-weight: 600;
	}
	.aijob:hover,
	.aijob:focus-visible {
		border-color: var(--accent-primary);
	}
	.aijob-bar {
		display: block;
		height: 4px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.12);
		overflow: hidden;
	}
	.aijob-fill {
		display: block;
		height: 100%;
		width: 100%;
		transform-origin: left;
		background: var(--accent-primary);
		transition: transform 0.4s ease;
	}
	.aijob-fill.paused {
		background: var(--text-muted);
	}
	.brand-title {
		font: 700 1.15rem var(--font-heading);
		letter-spacing: -0.01em;
		color: var(--text-primary);
	}
	nav {
		display: flex;
		gap: 0.25rem;
		flex: 1;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.5rem 0.9rem;
		border-radius: var(--radius-pill);
		color: var(--text-secondary);
		text-decoration: none;
		font-weight: 500;
		transition: background 0.2s, color 0.2s;
	}
	nav .count {
		min-width: 1.35rem;
		padding: 0 0.4rem;
		border-radius: var(--radius-pill);
		background: var(--status-review);
		color: #1a1206;
		font: 700 0.68rem/1.35rem var(--font-body);
		text-align: center;
	}
	nav a:hover {
		background: var(--glass-bg);
		color: var(--text-primary);
	}
	nav a.active {
		background: var(--glass-bg-hover);
		color: var(--text-primary);
	}
	.tools {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--text-secondary);
		font-size: 0.9rem;
	}
	.who-pic {
		border-radius: 50%;
		object-fit: cover;
	}
	:global(:root) {
		--footer-height: 3.5rem;
	}
	/* Die Fußzeile mit Impressum und Datenschutz bleibt auf kurzen Seiten ohne Scrollen sichtbar. */
	main {
		min-height: calc(100dvh - var(--footer-height));
	}
	main.with-nav {
		min-height: calc(100dvh - 64px - var(--footer-height));
	}
	.brand-title .short {
		display: none;
	}
	.brand-title {
		white-space: nowrap;
	}
	/* Viele Menüpunkte: auf mittleren Breiten nur Icons, damit nichts umbricht */
	@media (max-width: 1180px) {
		nav .lbl {
			display: none;
		}
		nav a {
			padding: 0.55rem 0.7rem;
		}
	}
	nav {
		overflow-x: auto;
		scrollbar-width: none;
	}
	@media (max-width: 860px) {
		.who,
		.lbl,
		.brand-title .long {
			display: none;
		}
		.brand-title .short {
			display: inline;
		}
		.topbar {
			gap: 0.5rem;
			padding-inline: 0.75rem;
		}
		nav a {
			padding: 0.6rem 0.75rem;
		}
	}
	.burger,
	.scrim {
		display: none;
	}
	.burger {
		position: relative;
	}
	.burger .dot {
		position: absolute;
		top: 6px;
		right: 6px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--status-review);
	}
	/* Handy und kleine Tablets: Menüpunkte als Burger-Menü statt einer endlosen Leiste */
	@media (max-width: 860px) {
		.tools {
			margin-left: auto;
		}
		.burger {
			display: inline-flex;
		}
		nav {
			display: none;
		}
		nav.open {
			display: flex;
			flex-direction: column;
			gap: 0.15rem;
			position: fixed;
			z-index: 60;
			top: 64px;
			left: 0.6rem;
			right: 0.6rem;
			max-height: calc(100dvh - 76px);
			overflow-y: auto;
			padding: 0.5rem;
			background: rgba(24, 19, 15, 0.97);
			-webkit-backdrop-filter: blur(24px) saturate(180%);
			backdrop-filter: blur(24px) saturate(180%);
			border: 1px solid var(--glass-border-hover);
			border-radius: var(--radius-lg);
			box-shadow: var(--glass-specular), 0 20px 50px rgba(0, 0, 0, 0.5);
		}
		nav.open a {
			min-height: 46px;
			padding: 0.6rem 0.9rem;
			border-radius: var(--radius-md);
			font-size: 1rem;
		}
		/* Im geöffneten Menü sind die Beschriftungen wieder da */
		nav.open .lbl {
			display: inline;
		}
		.scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 55;
			background: rgba(0, 0, 0, 0.45);
			border: 0;
			cursor: default;
		}
	}
</style>
