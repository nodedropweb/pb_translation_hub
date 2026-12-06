import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Im Dev-Modus leitet Vite /api an den Hub-Server weiter (kein CORS-Gefummel).
// In Produktion macht das nginx (siehe Dockerfile / nginx.conf).
const API_TARGET = process.env.API_TARGET ?? 'http://localhost:9901';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Reine SPA: statische Dateien + index.html als Fallback → trivial per nginx auslieferbar.
			adapter: adapter({ fallback: 'index.html' }),
			// Content-Security-Policy: Skripte nur aus der App selbst (SvelteKit ergänzt die Prüfsumme seines Startskripts).
			// Bilder dürfen von überall per HTTPS kommen (Modulbeschreibungen, Fotos).
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'https:', 'data:', 'blob:'],
					'font-src': ['self', 'data:'],
					'connect-src': ['self'],
					'media-src': ['self', 'https:'],
					'frame-src': ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],
					'worker-src': ['self'],
					'manifest-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'form-action': ['self']
				}
			},
			// PWA: Service Worker (src/service-worker.ts) automatisch registrieren
			serviceWorker: { register: true }
		})
	],
	server: {
		host: true,
		port: 5174,
		proxy: {
			'/api': { target: API_TARGET, changeOrigin: true },
			'/uploads': { target: API_TARGET, changeOrigin: true }
		}
	}
});
