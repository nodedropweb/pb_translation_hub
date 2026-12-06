# Contributing to PB Translation Hub

Thank you for helping. The hub is small and has one operator, so a short message before bigger changes saves everybody time. Open an issue or write to the maintainers first.

## Get it running

1. Clone the repository.
2. `cp server/.env.example server/.env`, set `JWT_SECRET`, `ENCRYPTION_KEY` and the database values, and create `.env` for compose (see the [README](README.md#quick-start-local)).
3. `docker compose up -d --build`
4. Open `http://localhost:5173`, register, and make your account an administrator in the `users` table (`role = 'admin'`, `is_active = 1`).

Please do not run a full sync against drupal.org just to try things out: it is about 1,300 requests. "Reload a single module" on the Sync page is enough. Set `SYNC_CONTACT`.

## Working on the code

The map of the code is in [AGENTS.md](AGENTS.md). The rules that matter most:

- **Interface** (`web_client`, SvelteKit): German text in `t('...')`, English in `src/lib/i18n/en.ts`. Check types with `npm run check`.
- **Server** (`server`, Node.js): prepared statements only. Schema changes as a **new** numbered file in `server/migrations/`, additive (`ADD COLUMN IF NOT EXISTS`). Run the tests with `node --test tests/*.test.js`.
- **drupal.org:** keep the pacing and the contact in the user agent. Document new addresses in chapter 2 of the documentation.
- **No secrets, no personal data:** never commit `.env` files, database dumps, backups or screenshots with real e-mail addresses.
- The earlier Flutter interface (`flutter_client`) is not maintained.

## Documentation

English and German live side by side (`docs/en`, `docs/de`). Change both. Screenshots: `docs/images` (German interface) and `docs/images/en` (English interface). When the interface changes noticeably, retake the affected pictures.

## Commits and pull requests

Small, focused changes with a message that says what and why. Describe in the pull request what you tested. If AI tools helped, say so.
